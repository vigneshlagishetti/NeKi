import { PGlite } from "@electric-sql/pglite";
import {
  LedgerEntry,
  StaffRole,
  stockSeed,
  StoreStatus,
  StoreSummary,
} from "../src/model";
import {
  findStore,
  hashSecret,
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
  db: PGlite,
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

export async function applyPartner(db: PGlite, body: any) {
  const shopName = str(body.shopName, 80);
  const ownerName = str(body.ownerName, 60);
  const phone = str(body.phone, 15);
  check(/^[6-9]\d{9}$/.test(phone), "Enter a valid 10-digit mobile number");
  const address = str(body.address, 120);
  const locality = str(body.locality, 60);
  const postalCode = str(body.postalCode, 12);
  const settlementUpi = String(body.settlementUpi || "").trim().slice(0, 60);
  const openHour = Math.max(0, Math.min(23, Number(body.openHour ?? 7)));
  const closeHour = Math.max(
    openHour + 1,
    Math.min(24, Number(body.closeHour ?? 22)),
  );
  const capacity = Math.max(1, Math.min(100, Number(body.capacity ?? 8)));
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
  return { id };
}

export async function writeAudit(
  db: PGlite,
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

export async function approveApplication(
  db: PGlite,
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
      hashSecret(pw),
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
  db: PGlite,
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
  db: PGlite,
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
  return {};
}

export async function upsertMember(
  db: PGlite,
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
  const password = body.password
    ? str(body.password, 60)
    : existing
      ? undefined
      : process.env.NEKI_STAFF_PASSWORD || "neki-demo";
  if (existing) {
    if (password) {
      await db.query(
        "update store_memberships set name=$3, role=$4, active=$5, password_hash=$6 where id=$1 and store_id=$2",
        [existing.id, storeId, name, role, active, hashSecret(password)],
      );
    } else {
      await db.query(
        "update store_memberships set name=$3, role=$4, active=$5 where id=$1 and store_id=$2",
        [existing.id, storeId, name, role, active],
      );
    }
    return { id: existing.id };
  }
  const id = "mem_" + token().slice(0, 10);
  await db.query(
    `insert into store_memberships(id, store_id, phone, name, role, password_hash, active, created_at)
     values($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, storeId, phone, name, role, hashSecret(password!), active, Date.now()],
  );
  return { id };
}

export async function addInventoryBatch(
  db: PGlite,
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
  const wasZero = product.stock === 0;
  product.stock += qty;
  product.costPrice = costPrice;
  await saveStoreDoc(db, store);
  const id = "bat_" + token().slice(0, 10);
  await db.query(
    `insert into inventory_batches(id, store_id, product_id, batch_code, supplier, cost_price, qty, remaining_qty, expiry_date, created_at)
     values($1,$2,$3,$4,$5,$6,$7,$7,$8,$9)`,
    [id, store.id, productId, batchCode, supplier, costPrice, qty, expiryDate, Date.now()],
  );
  if (wasZero && product.stock > 0) {
    await db.query(
      "update restock_subscriptions set notified_at=$3 where store_id=$1 and product_id=$2 and notified_at is null",
      [store.id, productId, Date.now()],
    );
  }
  return { id, stock: product.stock };
}

export async function updateSubscription(
  db: PGlite,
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

export async function createSupportTicket(
  db: PGlite,
  storeId: string,
  customerPhone: string,
  body: any,
) {
  const subject = str(body.subject, 90);
  const message = str(body.message, 400);
  const orderId = body.orderId ? String(body.orderId).trim().slice(0, 20) : null;
  const now = Date.now();
  const id = "TKT" + token().slice(0, 6).toUpperCase();
  await db.query(
    `insert into support_tickets(id, store_id, order_id, customer_phone, subject, message, status, created_at, updated_at)
     values($1,$2,$3,$4,$5,$6,'Open',$7,$7)`,
    [id, storeId, orderId, customerPhone, subject, message, now],
  );
  return { id };
}

export async function updateSupportTicket(
  db: PGlite,
  ticketId: string,
  body: any,
  actorId: string,
  actorRole: string,
) {
  const status = str(body.status, 20);
  check(["Open", "In review", "Resolved"].includes(status), "Invalid ticket status");
  const res = await db.query(
    "update support_tickets set status=$2, assigned_to=$3, updated_at=$4 where id=$1 returning store_id",
    [ticketId, status, body.assignedTo ? String(body.assignedTo).slice(0, 60) : actorId, Date.now()],
  );
  check(res.rows.length > 0, "Ticket not found");
  await writeAudit(db, {
    actorRole,
    actorId,
    storeId: String((res.rows[0] as any).store_id),
    action: "update_ticket",
    target: ticketId,
    reason: "Status set to " + status,
  });
  return {};
}

export async function auditedInspectStore(
  db: PGlite,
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
