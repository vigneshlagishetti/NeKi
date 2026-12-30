import type { DbClient } from "./pg-adapter";
import {
  assertStrongPassword,
  hashPassword,
  revokeMerchantMemberSessions,
} from "./auth";
import { dispatchPushEvents } from "./push";
import {
  computeBatchWac,
  computeDynamicPrice,
  LedgerEntry,
  loose,
  StaffRole,
  stockSeed,
  StoreStatus,
  StoreSummary,
} from "../src/model";
import {
  findStore,
  listBatches,
  listLedger,
  listMembers,
  listStores,
  saveStoreDoc,
  StoreRecord,
} from "./db";
import { check, seedSettings, Shop, slots, str, token } from "./shop";

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const r = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

export function toStoreSummary(
  store: StoreRecord,
  lat?: number,
  lng?: number,
): StoreSummary {
  const availableSlots =
    store.status === "Approved" ? slots(store.doc) : [];
  const distanceKm =
    lat !== undefined &&
    lng !== undefined &&
    store.lat !== undefined &&
    store.lng !== undefined
      ? haversineKm(lat, lng, store.lat, store.lng)
      : undefined;
  return {
    id: store.id,
    code: store.code,
    name: store.name,
    locality: store.locality,
    postalCode: store.postalCode,
    address: store.doc.settings.address,
    settlementUpi: store.doc.settings.settlementUpi || store.settlementUpi || "",
    status: store.status,
    open: store.doc.settings.open,
    close: store.doc.settings.close,
    paused: store.doc.settings.paused,
    earliestSlot: availableSlots[0],
    lat: store.lat,
    lng: store.lng,
    distanceKm,
  };
}

export async function discoverStores(
  db: DbClient,
  options: { query?: string; lat?: number; lng?: number; includeAll?: boolean },
) {
  const rows = await listStores(db, options.includeAll);
  const q = (options.query || "").trim().toLowerCase();
  const summaries = rows
    .filter((s) => {
      if (!q) return true;
      return [
        s.name,
        s.code,
        s.locality,
        s.postalCode,
        s.doc.settings.address,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q);
    })
    .map((s) => toStoreSummary(s, options.lat, options.lng));

  if (options.lat !== undefined && options.lng !== undefined) {
    summaries.sort(
      (a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999),
    );
  }
  return summaries;
}

export async function applyPartner(db: DbClient, body: any) {
  const shopName = str(body.shopName, 80);
  const ownerName = str(body.ownerName, 60);
  const phone = str(body.phone, 15);
  check(/^[6-9]\d{9}$/.test(phone), "Enter a valid 10-digit mobile number");
  const address = str(body.address, 120);
  const locality = str(body.locality, 60);
  const postalCode = str(body.postalCode, 12);
  const settlementUpi = String(body.settlementUpi || "").trim().slice(0, 60);
  const openNum = Number(body.openHour ?? 7);
  const closeNum = Number(body.closeHour ?? 22);
  const capNum = Number(body.capacity ?? 8);
  const openHour = Math.max(0, Math.min(23, Number.isFinite(openNum) ? Math.trunc(openNum) : 7));
  const closeHour = Math.max(
    openHour + 1,
    Math.min(24, Number.isFinite(closeNum) ? Math.trunc(closeNum) : 22),
  );
  const capacity = Math.max(1, Math.min(100, Number.isFinite(capNum) ? Math.trunc(capNum) : 8));
  const id = "app_" + token().slice(0, 10);
  await db.query(
    `insert into partner_applications(
      id, shop_name, owner_name, phone, address, locality, postal_code,
      settlement_upi, open_hour, close_hour, capacity, status, created_at
    ) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'Pending',$12)`,
    [
      id,
      shopName,
      ownerName,
      phone,
      address,
      locality,
      postalCode,
      settlementUpi,
      openHour,
      closeHour,
      capacity,
      Date.now(),
    ],
  );
  void dispatchPushEvents(db, [
    {
      role: "admin",
      payload: {
        title: `New Store Application · ${shopName}`,
        body: `${ownerName} (${phone}) · ${locality}, ${postalCode}`,
        url: "/admin",
        tag: `app-${id}`,
        requireInteraction: true,
      },
    },
  ]);
  return { id };
}

export async function writeAudit(
  db: DbClient,
  entry: {
    actorRole: string;
    actorId: string;
    storeId: string;
    action: string;
    target: string;
    reason: string;
  },
) {
  await db.query(
    `insert into audit_logs(id, actor_role, actor_id, store_id, action, target, reason, created_at)
     values($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      "aud_" + token().slice(0, 10),
      entry.actorRole,
      entry.actorId,
      entry.storeId,
      entry.action,
      entry.target,
      entry.reason,
      Date.now(),
    ],
  );
}

/**
 * Records a structured Compliance & Security Alert visible to Platform Admins
 * and optionally forwards critical alerts to COMPLIANCE_WEBHOOK_URL.
 */
export async function writeCompliance(
  db: DbClient,
  entry: {
    severity: "critical" | "warning" | "info";
    category: string;
    actorRole: string;
    actorId: string;
    storeId?: string;
    title: string;
    detail: string;
    ip?: string;
  },
) {
  const id = "CMP" + token().slice(0, 7).toUpperCase();
  const now = Date.now();
  const storeId = entry.storeId || "platform";
  const status = entry.severity === "info" ? "Resolved" : "Open";
  const cleanIp = entry.ip ? String(entry.ip).trim().slice(0, 64) : "";
  await db.query(
    `insert into compliance_alerts(id, severity, category, actor_role, actor_id, store_id, title, detail, ip, status, created_at, resolved_at)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [
      id,
      entry.severity,
      String(entry.category || "auth").trim().slice(0, 32),
      String(entry.actorRole || "System").trim().slice(0, 32),
      String(entry.actorId || "unknown").trim().slice(0, 80),
      storeId,
      String(entry.title || "Security Event").trim().slice(0, 120),
      String(entry.detail || "").trim().slice(0, 320),
      cleanIp,
      status,
      now,
      status === "Resolved" ? now : null,
    ],
  );
  if (entry.severity === "critical") {
    console.warn(`[COMPLIANCE-ALERT] ${id} [${entry.category}] ${entry.title}: ${entry.detail}`);
  }
  if (entry.severity === "critical" || entry.severity === "warning") {
    void dispatchPushEvents(db, [
      {
        role: "admin",
        payload: {
          title: `${entry.severity === "critical" ? "Security Alert" : "Compliance"} · ${entry.title}`,
          body: entry.detail,
          url: "/admin",
          tag: `cmp-${id}`,
          requireInteraction: entry.severity === "critical",
        },
      },
    ]);
  }
  const webhook = (process.env.COMPLIANCE_WEBHOOK_URL || "").trim();
  if (webhook && (entry.severity === "critical" || entry.severity === "warning")) {
    fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        severity: entry.severity,
        category: entry.category,
        actorRole: entry.actorRole,
        actorId: entry.actorId,
        storeId,
        title: entry.title,
        detail: entry.detail,
        ip: entry.ip || "",
        createdAt: now,
      }),
      signal: AbortSignal.timeout(4000),
    }).catch(() => {});
  }
  return id;
}

export async function resolveComplianceAlert(
  db: DbClient,
  id: string,
  adminId: string,
  status: "Acknowledged" | "Resolved",
  note?: string,
) {
  const now = Date.now();
  const cleanNote = String(note || "").trim().slice(0, 240);
  await db.query(
    `update compliance_alerts
     set status=$2, resolved_by=$3, resolution_note=coalesce(nullif($4,''), resolution_note), resolved_at=$5
     where id=$1`,
    [id, status, adminId, cleanNote, status === "Resolved" ? now : null],
  );
  await writeAudit(db, {
    actorRole: "PlatformAdmin",
    actorId: adminId,
    storeId: "platform",
    action: "compliance_" + status.toLowerCase(),
    target: id,
    reason: cleanNote || `Marked compliance alert ${status}`,
  });
}

export async function approveApplication(
  db: DbClient,
  appId: string,
  adminId: string,
  ownerPassword?: string,
) {
  const res = await db.query(
    "select * from partner_applications where id=$1",
    [appId],
  );
  const app: any = res.rows[0];
  check(app && app.status === "Pending", "Pending application not found");

  const countRes = await db.query<{ count: string }>(
    "select count(*) as count from stores",
  );
  const nextNum = 1001 + Number(countRes.rows[0].count);
  const code = "PK" + nextNum;
  const storeId = "store_" + token().slice(0, 8);
  const now = Date.now();
  const doc: Shop = {
    settings: {
      ...seedSettings,
      address: app.address,
      locality: app.locality,
      postalCode: app.postal_code,
      settlementUpi: app.settlement_upi,
      open: app.open_hour,
      close: app.close_hour,
      capacity: app.capacity,
      paused: false,
    },
    products: stockSeed().map((p) => ({
      ...p,
      stock: p.unit === "kg" ? 5000 : 15,
    })),
    orders: [],
    requests: [],
  };

  await db.query(
    `insert into stores(id, code, name, locality, postal_code, status, settlement_upi, created_at, doc)
     values($1,$2,$3,$4,$5,'Approved',$6,$7,$8::jsonb)`,
    [
      storeId,
      code,
      app.shop_name,
      app.locality,
      app.postal_code,
      app.settlement_upi,
      now,
      JSON.stringify(doc),
    ],
  );
  const pw = ownerPassword || process.env.NEKI_STAFF_PASSWORD || "neki-demo";
  await db.query(
    `insert into store_memberships(id, store_id, phone, name, role, password_hash, active, created_at)
     values($1,$2,$3,$4,'Owner',$5,true,$6)`,
    [
      "mem_" + token().slice(0, 10),
      storeId,
      app.phone,
      app.owner_name,
      hashPassword(pw),
      now,
    ],
  );
  await db.query(
    `insert into subscriptions(store_id, plan_name, monthly_fee, status, trial_ends_at, renews_at, failed_attempts, updated_at)
     values($1,'Starter Kiranam',29900,'Trial',$2,$2,0,$3)`,
    [storeId, now + 30 * 86400000, now],
  );
  await db.query(
    `update partner_applications set status='Approved', store_id=$2, store_code=$3, reviewed_at=$4 where id=$1`,
    [appId, storeId, code, now],
  );
  await writeAudit(db, {
    actorRole: "PlatformAdmin",
    actorId: adminId,
    storeId,
    action: "approve_partner",
    target: code,
    reason: "Partner onboarding verified and approved",
  });
  return { storeId, code };
}

export async function rejectApplication(
  db: DbClient,
  appId: string,
  adminId: string,
  reason: string,
) {
  const res = await db.query(
    "update partner_applications set status='Rejected', reviewed_at=$2 where id=$1 and status='Pending' returning id",
    [appId, Date.now()],
  );
  check(res.rows.length > 0, "Pending application not found");
  await writeAudit(db, {
    actorRole: "PlatformAdmin",
    actorId: adminId,
    storeId: "platform",
    action: "reject_partner",
    target: appId,
    reason: str(reason || "Application declined", 150),
  });
  return {};
}

export async function setStoreStatus(
  db: DbClient,
  storeId: string,
  status: StoreStatus,
  reason: string,
  adminId: string,
) {
  check(["Approved", "Suspended"].includes(status), "Invalid store status");
  const store = await findStore(db, storeId);
  check(store, "Store not found");
  await db.query("update stores set status=$2 where id=$1", [
    store.id,
    status,
  ]);
  await writeAudit(db, {
    actorRole: "PlatformAdmin",
    actorId: adminId,
    storeId: store.id,
    action: status === "Suspended" ? "suspend_store" : "reactivate_store",
    target: store.code,
    reason: str(reason, 150),
  });
  void dispatchPushEvents(db, [
    {
      role: "merchant",
      storeId: store.id,
      payload: {
        title: `Store ${status} · ${store.name}`,
        body: reason ? str(reason, 120) : `Platform Admin set store status to ${status}.`,
        url: "/merchant",
        tag: `store-status-${store.id}`,
        requireInteraction: true,
      },
    },
  ]);
  return {};
}

export async function upsertMember(
  db: DbClient,
  storeId: string,
  body: any,
) {
  const phone = str(body.phone, 15);
  check(/^[6-9]\d{9}$/.test(phone), "Enter a valid 10-digit mobile number");
  const name = str(body.name, 60);
  const role = body.role as StaffRole;
  check(
    ["Owner", "Manager", "Packer", "Cashier"].includes(role),
    "Invalid staff role",
  );
  const active = body.active !== false;
  const members = await listMembers(db, storeId);
  const existing = members.find((m) => m.phone === phone);
  if (existing && existing.role === "Owner" && (role !== "Owner" || !active)) {
    const activeOwners = members.filter(
      (m) => m.role === "Owner" && m.active && m.phone !== phone,
    );
    check(activeOwners.length > 0, "Store must retain at least one active Owner");
  }
  const customPw = body.password ? str(body.password, 60) : undefined;
  if (customPw) {
    if (process.env.NODE_ENV === "production") {
      assertStrongPassword(customPw, "Staff password");
    } else {
      check(customPw.length >= 8, "Staff password must be at least 8 characters");
    }
  }
  const password = customPw
    ? customPw
    : existing
      ? undefined
      : process.env.NEKI_STAFF_PASSWORD || "neki-demo";
  if (existing) {
    const roleChanged = existing.role !== role;
    const deactivated = existing.active && !active;
    if (password) {
      await db.query(
        "update store_memberships set name=$3, role=$4, active=$5, password_hash=$6, password_custom=true where id=$1 and store_id=$2",
        [existing.id, storeId, name, role, active, hashPassword(password)],
      );
    } else {
      await db.query(
        "update store_memberships set name=$3, role=$4, active=$5 where id=$1 and store_id=$2",
        [existing.id, storeId, name, role, active],
      );
    }
    if (password || roleChanged || deactivated) {
      await revokeMerchantMemberSessions(db, storeId, existing.id);
    }
    if (deactivated) {
      await writeCompliance(db, {
        severity: "info",
        category: "auth",
        actorRole: "Merchant",
        actorId: existing.phone,
        storeId,
        title: "Staff Access Revoked",
        detail: `Deactivated ${existing.name} (${existing.role}) and cleared active sessions.`,
      });
    }
    return { id: existing.id };
  }
  const id = "mem_" + token().slice(0, 10);
  await db.query(
    `insert into store_memberships(id, store_id, phone, name, role, password_hash, active, created_at)
     values($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, storeId, phone, name, role, hashPassword(password!), active, Date.now()],
  );
  return { id };
}

export async function addInventoryBatch(
  db: DbClient,
  store: StoreRecord,
  body: any,
) {
  const productId = Number(body.productId);
  const product = store.doc.products.find((p) => p.id === productId);
  check(product, "Product not found");
  const qty = Number(body.qty);
  check(Number.isSafeInteger(qty) && qty > 0 && qty <= 100000, "Invalid batch quantity");
  const costPrice = Math.round(Number(body.costPrice));
  check(Number.isSafeInteger(costPrice) && costPrice >= 0, "Invalid cost price");
  const batchCode = str(body.batchCode, 40);
  const supplier = str(body.supplier, 80);
  const expiryDate = str(body.expiryDate, 20);
  const now = Date.now();
  const id = "bat_" + token().slice(0, 10);
  const wasZero = product.stock === 0;
  product.stock += qty;
  product.costPrice = costPrice;

  await db.query(
    `insert into inventory_batches(id, store_id, product_id, batch_code, supplier, cost_price, qty, remaining_qty, expiry_date, created_at)
     values($1,$2,$3,$4,$5,$6,$7,$7,$8,$9)`,
    [id, store.id, productId, batchCode, supplier, costPrice, qty, expiryDate, now],
  );

  const batches = await listBatches(db, store.id);
  const wac = computeBatchWac(productId, batches);
  let repriced: { previousPrice: number; newPrice: number; reason: string } | undefined;

  if (body.autoReprice && product.pricingRule && product.pricingRule.mode !== "manual") {
    const effectiveCost =
      product.pricingRule.costBasis === "wac" && wac.wacCost !== undefined
        ? wac.wacCost
        : costPrice;
    const calc = computeDynamicPrice({
      costPrice: effectiveCost,
      currentPrice: product.price,
      mrpPrice: product.mrpPrice,
      looseKg: loose(product),
      rule: product.pricingRule,
    });
    const prevPrice = product.price;
    const reason = calc.heldByFloor
      ? `Batch ${batchCode}: held price (bonus margin on drop)`
      : `Batch ${batchCode}: auto-repriced from ${product.pricingRule.costBasis === "wac" ? "WAC" : "dealer"} cost`;
    product.price = calc.finalPrice;
    product.priceHistory = [
      {
        price: calc.finalPrice,
        costPrice,
        ...(product.mrpPrice ? { mrpPrice: product.mrpPrice } : {}),
        reason,
        at: now,
      },
      ...(product.priceHistory || []),
    ].slice(0, 20);
    if (calc.finalPrice !== prevPrice) {
      repriced = { previousPrice: prevPrice, newPrice: calc.finalPrice, reason };
    }
  } else {
    product.priceHistory = [
      {
        price: product.price,
        costPrice,
        ...(product.mrpPrice ? { mrpPrice: product.mrpPrice } : {}),
        reason: `Batch ${batchCode} received`,
        at: now,
      },
      ...(product.priceHistory || []),
    ].slice(0, 20);
  }

  await saveStoreDoc(db, store);
  if (wasZero && product.stock > 0) {
    await db.query(
      "update restock_subscriptions set notified_at=$3 where store_id=$1 and product_id=$2 and notified_at is null",
      [store.id, productId, now],
    );
  }
  return {
    id,
    stock: product.stock,
    wacCost: wac.wacCost,
    ...(repriced ? { repriced } : {}),
  };
}

/**
 * Decrements supplier batch remaining_qty in FIFO order (oldest expiry / creation first)
 * when an order is collected, keeping Weighted Average Cost (WAC) accurate.
 */
export async function consumeBatchesFifo(
  tx: DbClient,
  storeId: string,
  lines: { id: number; qty: number }[],
): Promise<void> {
  for (const line of lines) {
    let need = Math.max(0, Math.round(Number(line.qty || 0)));
    if (need <= 0) continue;
    const rows = await tx.query<{ id: string; remaining_qty: number }>(
      `select id, remaining_qty from inventory_batches
       where store_id=$1 and product_id=$2 and remaining_qty > 0
       order by expiry_date asc, created_at asc`,
      [storeId, line.id],
    );
    for (const row of rows.rows) {
      if (need <= 0) break;
      const avail = Number(row.remaining_qty || 0);
      const take = Math.min(avail, need);
      if (take > 0) {
        await tx.query(
          "update inventory_batches set remaining_qty = remaining_qty - $2 where id=$1",
          [row.id, take],
        );
        need -= take;
      }
    }
  }
}

export async function updateSubscription(
  db: DbClient,
  storeId: string,
  action: string,
  planName?: string,
) {
  const now = Date.now();
  const res = await db.query("select * from subscriptions where store_id=$1", [
    storeId,
  ]);
  const sub: any = res.rows[0];
  check(sub, "Subscription not found");
  let status = sub.status;
  let failed = sub.failed_attempts;
  let renewsAt = Number(sub.renews_at);
  if (action === "activate" || action === "reactivate") {
    status = "Active";
    failed = 0;
    renewsAt = now + 30 * 86400000;
  } else if (action === "simulate_failure") {
    status = "Grace";
    failed += 1;
  } else if (action === "cancel") {
    status = "Cancelled";
  } else {
    check(false, "Unknown subscription action");
  }
  await db.query(
    "update subscriptions set status=$2, failed_attempts=$3, renews_at=$4, plan_name=$5, updated_at=$6 where store_id=$1",
    [storeId, status, failed, renewsAt, planName || sub.plan_name, now],
  );
  return { status, failedAttempts: failed };
}

async function forwardToDevChannel(payload: Record<string, unknown>) {
  console.warn("[ADMIN/DEV-TICKET]", JSON.stringify(payload));
  const webhook = process.env.DEV_WEBHOOK_URL;
  if (webhook) {
    fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4000),
    }).catch(() => {});
  }
}

export async function createSupportTicket(
  db: DbClient,
  storeId: string,
  customerPhone: string,
  body: any,
  createdByRole: "Customer" | "Merchant" | "Admin" = "Customer",
) {
  const subject = str(body.subject, 90);
  const message = str(body.message, 400);
  const orderId = body.orderId ? String(body.orderId).trim().slice(0, 20) : null;
  const parentTicketId = body.parentTicketId
    ? String(body.parentTicketId).trim().slice(0, 20)
    : null;
  const requestedTarget = ["Store", "Admin", "Developers"].includes(
    String(body.target),
  )
    ? String(body.target)
    : "Store";
  const target = createdByRole === "Admin" ? "Store" : requestedTarget;
  const merchantHidden = createdByRole === "Customer" && target !== "Store";
  const now = Date.now();
  const id = "TKT" + token().slice(0, 6).toUpperCase();
  const initialMsg = {
    id: "MSG" + token().slice(0, 6).toUpperCase(),
    senderRole: createdByRole,
    senderName:
      createdByRole === "Admin"
        ? "Platform Admin"
        : createdByRole === "Merchant"
          ? "Shop"
          : "Customer",
    text: message,
    at: now,
  };
  await db.query(
    `insert into support_tickets(id, store_id, order_id, parent_ticket_id, customer_phone, created_by_role, target, merchant_hidden, subject, message, messages_json, status, created_at, updated_at)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,'Open',$12,$12)`,
    [
      id,
      storeId,
      orderId,
      parentTicketId,
      customerPhone,
      createdByRole,
      target,
      merchantHidden,
      subject,
      message,
      JSON.stringify([initialMsg]),
      now,
    ],
  );
  if (target !== "Store" || createdByRole === "Admin") {
    await writeAudit(db, {
      actorRole: createdByRole,
      actorId: customerPhone,
      storeId,
      action:
        createdByRole === "Admin" ? "admin_to_merchant_ticket" : "forward_ticket",
      target: id,
      reason:
        createdByRole === "Admin"
          ? `Admin sent issue to merchant: ${subject}`
          : `Ticket routed to ${target}: ${subject}`,
    });
    if (target === "Developers") {
      await forwardToDevChannel({ id, storeId, createdByRole, target, subject, message });
    }
  }
  return { id, target, merchantHidden };
}

export async function updateSupportTicket(
  db: DbClient,
  ticketId: string,
  body: any,
  actorId: string,
  actorRole: string,
  storeIdFilter?: string,
) {
  const existing = await db.query<{
    store_id: string;
    customer_phone: string;
    status: string;
    target: string;
    created_by_role: string;
    merchant_hidden: boolean;
    dispute_reason: string | null;
    subject: string;
    message: string;
    reply: string | null;
    messages_json: any[];
  }>(
    "select store_id, customer_phone, status, target, created_by_role, merchant_hidden, dispute_reason, subject, message, reply, messages_json from support_tickets where id=$1",
    [ticketId],
  );
  check(existing.rows.length > 0, "Ticket not found");
  const cur = existing.rows[0];
  const isAdminActor = actorRole === "PlatformAdmin";
  if (!isAdminActor) {
    check(!storeIdFilter || cur.store_id === storeIdFilter, "Wrong store");
    check(
      cur.status !== "Disputed" && !cur.dispute_reason && !cur.merchant_hidden,
      "Customer disputes are handled exclusively by Admin",
    );
  }
  const status = body.status ? str(body.status, 20) : cur.status;
  check(
    ["Open", "In review", "Disputed", "Resolved"].includes(status),
    "Invalid ticket status",
  );
  const nextTarget = body.target
    ? String(body.target)
    : cur.target || "Store";
  check(
    ["Store", "Admin", "Developers"].includes(nextTarget),
    "Invalid ticket route",
  );
  const cleanReply =
    body.reply !== undefined
      ? String(body.reply).trim().slice(0, 300) || null
      : undefined;
  const reply = cleanReply !== undefined ? cleanReply : cur.reply;
  const existingMsgs = Array.isArray(cur.messages_json) ? cur.messages_json : [];
  const nextMsgs =
    cleanReply
      ? [
          ...existingMsgs,
          {
            id: "MSG" + token().slice(0, 6).toUpperCase(),
            senderRole: isAdminActor ? "Admin" : "Merchant",
            senderName: isAdminActor ? "Platform Admin" : "Shop",
            text: cleanReply,
            at: Date.now(),
          },
        ]
      : existingMsgs;
  await db.query(
    "update support_tickets set status=$2, target=$3, reply=$4, messages_json=$5::jsonb, assigned_to=$6, updated_at=$7 where id=$1",
    [
      ticketId,
      status,
      nextTarget,
      reply,
      JSON.stringify(nextMsgs),
      body.assignedTo ? String(body.assignedTo).slice(0, 60) : actorId,
      Date.now(),
    ],
  );
  const escalated = nextTarget !== cur.target;
  await writeAudit(db, {
    actorRole,
    actorId,
    storeId: String(cur.store_id),
    action: escalated ? "forward_ticket" : "update_ticket",
    target: ticketId,
    reason: escalated
      ? `Forwarded to ${nextTarget} (${status})`
      : "Status set to " + status,
  });
  if (escalated && nextTarget === "Developers") {
    await forwardToDevChannel({
      id: ticketId,
      storeId: cur.store_id,
      forwardedBy: actorRole,
      target: nextTarget,
      subject: cur.subject,
      message: cur.message,
      reply,
    });
  }
  return {
    storeId: cur.store_id,
    customerPhone: cur.customer_phone,
    subject: cur.subject,
    status,
    reply,
    escalated: escalated && (nextTarget === "Admin" || nextTarget === "Developers"),
    target: nextTarget,
  };
}

export async function replySupportTicket(
  db: DbClient,
  ticketId: string,
  text: string,
  actorId: string,
  senderRole: "Customer" | "Merchant" | "Admin",
  storeIdFilter?: string,
) {
  const existing = await db.query<{
    store_id: string;
    customer_phone: string;
    created_by_role: string;
    status: string;
    target: string;
    merchant_hidden: boolean;
    dispute_reason: string | null;
    subject: string;
    messages_json: any[];
  }>(
    "select store_id, customer_phone, created_by_role, status, target, merchant_hidden, dispute_reason, subject, messages_json from support_tickets where id=$1",
    [ticketId],
  );
  check(existing.rows.length > 0, "Ticket not found");
  const cur = existing.rows[0];
  if (senderRole === "Customer") {
    check(
      cur.customer_phone === actorId && cur.created_by_role === "Customer",
      "Only the ticket creator can reply",
    );
  } else if (senderRole === "Merchant") {
    check(cur.store_id === storeIdFilter, "Wrong store");
    check(
      cur.status !== "Disputed" && !cur.dispute_reason && !cur.merchant_hidden,
      "Customer disputes are handled exclusively by Admin",
    );
  }
  const cleanText = str(text, 300);
  const now = Date.now();
  const nextMsgs = [
    ...(Array.isArray(cur.messages_json) ? cur.messages_json : []),
    {
      id: "MSG" + token().slice(0, 6).toUpperCase(),
      senderRole,
      senderName:
        senderRole === "Admin"
          ? "Platform Admin"
          : senderRole === "Merchant"
            ? "Shop"
            : "Customer",
      text: cleanText,
      at: now,
    },
  ];
  // Reopen resolved conversation when customer follows up with Admin or Shop
  let nextStatus = cur.status;
  if (senderRole === "Customer" && cur.status === "Resolved") {
    nextStatus = cur.dispute_reason ? "Disputed" : "Open";
  } else if (senderRole === "Admin" && cur.status === "Open") {
    nextStatus = "In review";
  } else if (
    senderRole === "Merchant" &&
    cur.created_by_role === "Admin" &&
    cur.status === "Open"
  ) {
    nextStatus = "In review";
  }
  await db.query(
    "update support_tickets set reply=$2, messages_json=$3::jsonb, status=$4, updated_at=$5 where id=$1",
    [ticketId, cleanText, JSON.stringify(nextMsgs), nextStatus, now],
  );
  return {
    storeId: cur.store_id,
    status: nextStatus,
    customerPhone: cur.customer_phone,
    createdByRole: cur.created_by_role,
    target: cur.target,
    subject: cur.subject,
    merchantHidden: Boolean(cur.merchant_hidden),
  };
}

export async function disputeSupportTicket(
  db: DbClient,
  ticketId: string,
  customerPhone: string,
  reason: string,
) {
  const existing = await db.query<{
    store_id: string;
    customer_phone: string;
    status: string;
    target: string;
    subject: string;
    messages_json: any[];
  }>(
    "select store_id, customer_phone, status, target, subject, messages_json from support_tickets where id=$1",
    [ticketId],
  );
  check(existing.rows.length > 0, "Ticket not found");
  const cur = existing.rows[0];
  check(
    cur.customer_phone === customerPhone,
    "Only the ticket creator can raise a dispute",
  );
  const cleanReason = str(reason || "Customer says issue is not resolved", 250);
  const nextTarget =
    cur.target === "Developers" ? "Developers" : "Admin";
  const now = Date.now();
  const nextMsgs = [
    ...(Array.isArray(cur.messages_json) ? cur.messages_json : []),
    {
      id: "MSG" + token().slice(0, 6).toUpperCase(),
      senderRole: "Customer",
      senderName: "Customer (Dispute)",
      text: cleanReason,
      at: now,
    },
  ];
  await db.query(
    "update support_tickets set status='Disputed', target=$2, merchant_hidden=true, dispute_reason=$3, messages_json=$4::jsonb, updated_at=$5 where id=$1",
    [ticketId, nextTarget, cleanReason, JSON.stringify(nextMsgs), now],
  );
  await writeAudit(db, {
    actorRole: "Customer",
    actorId: customerPhone,
    storeId: String(cur.store_id),
    action: "dispute_ticket",
    target: ticketId,
    reason: `Disputed ticket -> ${nextTarget} (Admin only): ${cleanReason}`,
  });
  await writeCompliance(db, {
    severity: "critical",
    category: "dispute",
    actorRole: "Customer",
    actorId: customerPhone,
    storeId: String(cur.store_id),
    title: `Customer Dispute Raised (#${ticketId})`,
    detail: `${cur.subject}: ${cleanReason}`,
  });
  await forwardToDevChannel({
    id: ticketId,
    storeId: cur.store_id,
    event: "customer_dispute",
    target: nextTarget,
    subject: cur.subject,
    disputeReason: cleanReason,
  });
  return { storeId: cur.store_id, target: nextTarget };
}

export async function auditedInspectStore(
  db: DbClient,
  adminId: string,
  storeId: string,
  reason: string,
) {
  const store = await findStore(db, storeId);
  check(store, "Store not found");
  const cleanReason = str(reason, 150);
  await writeAudit(db, {
    actorRole: "PlatformAdmin",
    actorId: adminId,
    storeId: store.id,
    action: "inspect_store",
    target: store.code,
    reason: cleanReason,
  });
  const [ledger, batches, members] = await Promise.all([
    listLedger(db, store.id),
    listBatches(db, store.id),
    listMembers(db, store.id),
  ]);
  return {
    store: toStoreSummary(store),
    ordersCount: store.doc.orders.length,
    openOrders: store.doc.orders
      .filter((o) => !["Collected", "Cancelled", "No-show"].includes(o.status))
      .map((o) => ({
        id: o.id,
        status: o.status,
        total: o.total,
        paid: o.paid,
        method: o.method,
        created: o.created,
      })),
    ledger: ledger.slice(0, 30),
    batchesCount: batches.length,
    members: members.map(({ id, name, phone, role, active }) => ({
      id,
      name,
      phone,
      role,
      active,
    })),
  };
}

export function computeStatement(entries: LedgerEntry[]) {
  const captures = entries
    .filter((e) => e.kind === "Capture" && e.status === "Captured")
    .reduce((n, e) => n + e.amount, 0);
  const counter = entries
    .filter((e) => e.kind === "Counter" && e.status === "Captured")
    .reduce((n, e) => n + e.amount, 0);
  const refunds = entries
    .filter((e) => e.kind === "Refund" && e.status === "Refunded")
    .reduce((n, e) => n + e.amount, 0);
  const exceptions = entries.filter(
    (e) => e.status === "Failed" || e.status === "Pending",
  );
  return {
    captures,
    counter,
    refunds,
    netSettlement: captures + counter - refunds,
    exceptions,
  };
}
