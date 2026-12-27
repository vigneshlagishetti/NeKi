import { createHash } from "node:crypto";
import webpush from "web-push";
import type { DbClient } from "./pg-adapter";
import { check } from "./shop";

export type PushRole = "customer" | "merchant" | "admin";

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  requireInteraction?: boolean;
};

export type PushDispatch = {
  role: PushRole;
  subject?: string;
  storeId?: string;
  payload: PushPayload;
};

let vapidPublic = "";
let vapidPrivate = "";

function vapidSubject(): string {
  const raw = (process.env.VAPID_SUBJECT || "").trim();
  if (raw.startsWith("mailto:") || raw.startsWith("https://")) return raw;
  return "mailto:support@nearbykiranam.in";
}

export function getVapidPublicKey(): string {
  return vapidPublic;
}

export async function initPush(db: DbClient): Promise<string> {
  let pub = (process.env.VAPID_PUBLIC_KEY || "").trim();
  let priv = (process.env.VAPID_PRIVATE_KEY || "").trim();

  if (!pub || !priv) {
    const res = await db.query<{ key: string; val: string }>(
      "select key, val from platform_config where key in ('vapid_public_key', 'vapid_private_key')",
    );
    const map = new Map(res.rows.map((r) => [r.key, r.val]));
    pub = map.get("vapid_public_key") || "";
    priv = map.get("vapid_private_key") || "";
    if (!pub || !priv) {
      const pair = webpush.generateVAPIDKeys();
      pub = pair.publicKey;
      priv = pair.privateKey;
      const now = Date.now();
      await db.query(
        `insert into platform_config(key, val, updated_at) values($1,$2,$3)
         on conflict(key) do update set val=excluded.val, updated_at=excluded.updated_at`,
        ["vapid_public_key", pub, now],
      );
      await db.query(
        `insert into platform_config(key, val, updated_at) values($1,$2,$3)
         on conflict(key) do update set val=excluded.val, updated_at=excluded.updated_at`,
        ["vapid_private_key", priv, now],
      );
    }
  }

  vapidPublic = pub;
  vapidPrivate = priv;
  webpush.setVapidDetails(vapidSubject(), vapidPublic, vapidPrivate);
  return vapidPublic;
}

function endpointId(endpoint: string): string {
  return "sub_" + createHash("sha256").update(endpoint).digest("hex").slice(0, 24);
}

export async function savePushSubscription(
  db: DbClient,
  input: {
    role: PushRole;
    subject: string;
    storeId?: string;
    subscription: any;
    userAgent?: string;
  },
): Promise<{ id: string }> {
  const endpoint = String(input.subscription?.endpoint || "").trim();
  const p256dh = String(input.subscription?.keys?.p256dh || "").trim();
  const auth = String(input.subscription?.keys?.auth || "").trim();
  check(
    /^https:\/\/.+/.test(endpoint) && p256dh.length > 10 && auth.length > 10,
    "Invalid browser push subscription",
  );
  const id = endpointId(endpoint);
  const now = Date.now();
  await db.query(
    `insert into push_subscriptions(id, endpoint, role, subject, store_id, keys_p256dh, keys_auth, user_agent, created_at, updated_at)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)
     on conflict(endpoint) do update set
       role=excluded.role,
       subject=excluded.subject,
       store_id=excluded.store_id,
       keys_p256dh=excluded.keys_p256dh,
       keys_auth=excluded.keys_auth,
       user_agent=excluded.user_agent,
       updated_at=excluded.updated_at`,
    [
      id,
      endpoint,
      input.role,
      input.subject,
      input.storeId || "platform",
      p256dh,
      auth,
      String(input.userAgent || "").slice(0, 180),
      now,
    ],
  );
  return { id };
}

export async function removePushSubscription(
  db: DbClient,
  endpoint: string,
): Promise<void> {
  const clean = String(endpoint || "").trim();
  if (!clean) return;
  await db.query("delete from push_subscriptions where endpoint=$1", [clean]);
}

export async function hasPushSubscription(
  db: DbClient,
  role: PushRole,
  subject: string,
  storeId?: string,
): Promise<boolean> {
  const res =
    role === "merchant" && storeId
      ? await db.query<{ c: any }>(
          "select count(*) as c from push_subscriptions where role='merchant' and (subject=$1 or store_id=$2)",
          [subject, storeId],
        )
      : await db.query<{ c: any }>(
          "select count(*) as c from push_subscriptions where role=$1 and subject=$2",
          [role, subject],
        );
  return Number(res.rows[0]?.c || 0) > 0;
}

export async function sendTestPushNotification(
  db: DbClient,
  target: { role: PushRole; subject: string; storeId?: string },
  storeName?: string,
): Promise<number> {
  if (!vapidPublic || !vapidPrivate) return 0;
  const rows = await querySubscriptions(db, target.role, target.subject, target.storeId);
  if (!rows.length) return 0;
  const label = storeName || "NearbyKiranam";
  const body =
    target.role === "admin"
      ? "Admin phone alerts are active! Partner applications, disputes, lockouts, & compliance alerts will notify here."
      : target.role === "merchant"
        ? `Store phone alerts are active for ${label}. New orders, lists, & UPI payments will notify here.`
        : "Phone alerts are active! You will be notified when orders are kept, packed, ready, paid, or delivered.";
  const results = await Promise.allSettled(
    rows.map((r) =>
      sendSinglePush(db, r, {
        title: "NeKi Phone Alerts Active ✓",
        body,
        url:
          target.role === "admin"
            ? "/admin/"
            : target.role === "merchant"
              ? "/merchant/"
              : "/shop/",
        tag: "neki-test",
      }),
    ),
  );
  return results.filter((x) => x.status === "fulfilled" && x.value).length;
}

type SubRow = {
  endpoint: string;
  keys_p256dh: string;
  keys_auth: string;
};

async function querySubscriptions(
  db: DbClient,
  role: PushRole,
  subject?: string,
  storeId?: string,
): Promise<SubRow[]> {
  if (role === "customer" && subject) {
    return (
      await db.query<SubRow>(
        "select endpoint, keys_p256dh, keys_auth from push_subscriptions where role='customer' and subject=$1",
        [subject],
      )
    ).rows;
  }
  if (role === "merchant" && storeId) {
    return (
      await db.query<SubRow>(
        "select endpoint, keys_p256dh, keys_auth from push_subscriptions where role='merchant' and store_id=$1",
        [storeId],
      )
    ).rows;
  }
  if (role === "admin") {
    return (
      await db.query<SubRow>(
        "select endpoint, keys_p256dh, keys_auth from push_subscriptions where role='admin'",
      )
    ).rows;
  }
  return [];
}

async function sendSinglePush(
  db: DbClient,
  sub: SubRow,
  payload: PushPayload,
): Promise<boolean> {
  try {
    await webpush.sendNotification(
      {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.keys_p256dh, auth: sub.keys_auth },
      },
      JSON.stringify({
        title: payload.title,
        body: payload.body,
        url: payload.url || "/",
        tag: payload.tag || "neki-update",
        requireInteraction: Boolean(payload.requireInteraction),
      }),
      { TTL: 3600, urgency: "high" },
    );
    return true;
  } catch (err: any) {
    const code = Number(err?.statusCode || 0);
    if (code === 404 || code === 410) {
      await removePushSubscription(db, sub.endpoint).catch(() => {});
    }
    return false;
  }
}

export async function dispatchPushEvents(
  db: DbClient,
  events: PushDispatch[],
): Promise<void> {
  if (!events.length || !vapidPublic || !vapidPrivate) return;
  try {
    await Promise.allSettled(
      events.map(async (ev) => {
        const subs = await querySubscriptions(
          db,
          ev.role,
          ev.subject,
          ev.storeId,
        );
        if (!subs.length) return;
        await Promise.allSettled(subs.map((s) => sendSinglePush(db, s, ev.payload)));
      }),
    );
  } catch {
    // Non-fatal; never block order/payment flow if push delivery fails
  }
}

function rupee(paise: number): string {
  return (
    "₹" +
    (Number(paise || 0) / 100).toLocaleString("en-IN", {
      minimumFractionDigits: paise % 100 ? 2 : 0,
    })
  );
}

export function buildStorePushEvents(params: {
  op: string;
  actorIsStaff: boolean;
  storeId: string;
  storeCode: string;
  storeName: string;
  doc: any;
  actionPayload: any;
  result: any;
  beforePackingDone?: boolean;
}): PushDispatch[] {
  const {
    op,
    actorIsStaff,
    storeId,
    storeCode,
    storeName,
    doc,
    actionPayload,
    result,
    beforePackingDone,
  } = params;
  const events: PushDispatch[] = [];
  const storeUrl = "/shop/store/" + encodeURIComponent(storeCode);
  const orderLink = (oid: string, status?: string) =>
    `${storeUrl}?order=${encodeURIComponent(oid)}${status ? "&status=" + encodeURIComponent(status) : ""}`;
  const merchOrderLink = (oid: string) =>
    `/merchant/?tab=Queue&q=${encodeURIComponent(oid)}`;

  if (op === "checkout" && result?.id) {
    const o = doc.orders?.find((x: any) => x.id === result.id);
    if (o) {
      const payNote =
        o.paid > 0
          ? `Paid via ${o.method}`
          : o.method === "UPI"
            ? "Pay via UPI"
            : "Pay at pickup";
      events.push({
        role: "customer",
        subject: o.user.phone,
        payload: {
          title: `Order Kept · ${storeName} (#${o.id})`,
          body: `${rupee(o.total)} · ${payNote} · Pickup PIN: ${o.pin}`,
          url: orderLink(o.id),
          tag: `order-${o.id}`,
        },
      });
      events.push({
        role: "merchant",
        storeId,
        payload: {
          title: actionPayload.request
            ? `Quote Approved · New Order #${o.id} · ${rupee(o.total)}`
            : `New Order #${o.id} · ${rupee(o.total)}`,
          body: `${o.user.name} (${o.user.phone}) · ${o.lines.length} items · ${o.method}`,
          url: merchOrderLink(o.id),
          tag: `merch-order-${o.id}`,
          requireInteraction: true,
        },
      });
    }
    return events;
  }

  if (op === "list") {
    events.push({
      role: "merchant",
      storeId,
      payload: {
        title: `New Grocery List · ${storeName}`,
        body: "A customer uploaded a grocery list to quote.",
        url: "/merchant/?tab=Lists",
        tag: `merch-list-${result?.id || "new"}`,
        requireInteraction: true,
      },
    });
    return events;
  }

  if (op === "list_text") {
    const req = doc.requests?.find((x: any) => x.id === actionPayload.request);
    if (req?.user?.phone) {
      events.push({
        role: "customer",
        subject: req.user.phone,
        payload: {
          title: `Grocery List Scanned · ${storeName}`,
          body: `${storeName} read your photo list and is confirming prices now.`,
          url: `${storeUrl}?panel=Upload+list`,
          tag: `list-${req.id}`,
        },
      });
    }
    return events;
  }

  if (op === "quote" || op === "dismiss") {
    const req = doc.requests?.find((x: any) => x.id === actionPayload.request);
    if (op === "quote" && req?.user?.phone) {
      events.push({
        role: "customer",
        subject: req.user.phone,
        payload: {
          title: `Grocery List Priced · ${storeName}`,
          body: `Your list quote (${req.quote?.length || 0} items) is ready to review & pay.`,
          url: `${storeUrl}?panel=Upload+list`,
          tag: `list-${req.id}`,
          requireInteraction: true,
        },
      });
    } else if (op === "dismiss") {
      if (actorIsStaff && req?.user?.phone) {
        events.push({
          role: "customer",
          subject: req.user.phone,
          payload: {
            title: `List Request Closed · ${storeName}`,
            body: "The shop closed this grocery list request.",
            url: `${storeUrl}?panel=Upload+list`,
            tag: `list-${req.id}`,
          },
        });
      } else if (!actorIsStaff) {
        events.push({
          role: "merchant",
          storeId,
          payload: {
            title: `Customer Declined Quote · ${storeName}`,
            body: "Customer dismissed the grocery list quote.",
            url: "/merchant/?tab=Lists",
            tag: `merch-list-${actionPayload.request || "closed"}`,
          },
        });
      }
    }
    return events;
  }

  const order = doc.orders?.find((x: any) => x.id === actionPayload.id);
  if (!order) return events;

  switch (op) {
    case "accept":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Order Accepted · #${order.id}`,
          body: `${storeName} accepted your order and will pack it soon.`,
          url: orderLink(order.id),
          tag: `order-${order.id}`,
        },
      });
      break;
    case "pack": {
      const allPacked = order.lines?.every((l: any) => l.packed);
      if (allPacked) {
        events.push({
          role: "customer",
          subject: order.user.phone,
          payload: {
            title: `Order Packed · #${order.id}`,
            body: `All ${order.lines.length} items are packed at ${storeName}. Almost ready for pickup!`,
            url: orderLink(order.id),
            tag: `order-${order.id}`,
          },
        });
      } else if (!beforePackingDone && actionPayload.pack === true) {
        const packedCount =
          order.lines?.filter((l: any) => l.packed).length || 1;
        if (packedCount === 1) {
          events.push({
            role: "customer",
            subject: order.user.phone,
            payload: {
              title: `Packing Started · #${order.id}`,
              body: `${storeName} is packing your items now.`,
              url: orderLink(order.id),
              tag: `order-${order.id}`,
            },
          });
        }
      }
      break;
    }
    case "mark_unavailable":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Item Out of Stock · #${order.id}`,
          body: `${order.outOfStock?.[order.outOfStock.length - 1]?.name || "An item"} is out of stock. Packed bill is now ${rupee(order.total)}${order.paid > order.total ? ` (${rupee(order.paid - order.total)} refund at pickup)` : ""}.`,
          url: orderLink(order.id),
          tag: `order-${order.id}`,
        },
      });
      break;
    case "propose":
      if (actorIsStaff) {
        events.push({
          role: "customer",
          subject: order.user.phone,
          payload: {
            title: `Approval Needed · #${order.id}`,
            body: `${storeName} suggested an item replacement or stock update. Tap to approve.`,
            url: orderLink(order.id),
            tag: `order-${order.id}`,
            requireInteraction: true,
          },
        });
      } else {
        events.push({
          role: "merchant",
          storeId,
          payload: {
            title: `Extra Items Requested · #${order.id}`,
            body: `${order.user.name} requested items added to #${order.id}. Tap to approve.`,
            url: merchOrderLink(order.id),
            tag: `merch-order-${order.id}`,
            requireInteraction: true,
          },
        });
      }
      break;
    case "resolve":
      if (actorIsStaff) {
        events.push({
          role: "customer",
          subject: order.user.phone,
          payload: {
            title: actionPayload.approve
              ? `Extra Items Approved · #${order.id}`
              : `Extra Items Declined · #${order.id}`,
            body: `${storeName} ${actionPayload.approve ? "approved" : "declined"} your item change on #${order.id}.`,
            url: orderLink(order.id),
            tag: `order-${order.id}`,
            requireInteraction: true,
          },
        });
      } else {
        events.push({
          role: "merchant",
          storeId,
          payload: {
            title: actionPayload.approve
              ? `Customer Approved Changes · #${order.id}`
              : `Customer Declined Changes · #${order.id}`,
            body: `${order.user.name} ${actionPayload.approve ? "approved" : "declined"} item changes on #${order.id}.`,
            url: merchOrderLink(order.id),
            tag: `merch-order-${order.id}`,
            requireInteraction: true,
          },
        });
      }
      break;
    case "ready":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Order Ready for Pickup! · #${order.id}`,
          body: `Show PIN ${order.pin} or QR pass at ${storeName} (${rupee(order.total)}${order.outOfStock?.length ? ` · ${order.outOfStock.length} out of stock` : ""}${order.paid > order.total ? ` · ${rupee(order.paid - order.total)} refund after pickup` : ""}).`,
          url: orderLink(order.id),
          tag: `order-${order.id}`,
          requireInteraction: true,
        },
      });
      break;
    case "collect":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Order Delivered / Picked Up · #${order.id}`,
          body: `Order #${order.id} (${rupee(order.total)}) completed via ${order.method}${order.refundDue ? ` · Out-of-stock refund ${rupee(order.refundDue)} initiated` : ""}. Thank you!`,
          url: orderLink(order.id, "All"),
          tag: `order-${order.id}`,
        },
      });
      break;
    case "cancel": {
      const refNote =
        order.refundDue && order.refundDue > 0
          ? order.method === "Razorpay"
            ? ` · Auto-refund ${rupee(order.refundDue)} initiated`
            : ` · Refund ${rupee(order.refundDue)}`
          : " · No charge taken";
      if (actorIsStaff) {
        events.push({
          role: "customer",
          subject: order.user.phone,
          payload: {
            title: `Order Cancelled · #${order.id}`,
            body: `${storeName} cancelled #${order.id}${refNote}.`,
            url: orderLink(order.id, "Cancelled"),
            tag: `order-${order.id}`,
            requireInteraction: true,
          },
        });
      } else {
        events.push({
          role: "merchant",
          storeId,
          payload: {
            title: `Order Cancelled · #${order.id}`,
            body: `${order.user.name} cancelled #${order.id}${refNote}.`,
            url: merchOrderLink(order.id),
            tag: `merch-order-${order.id}`,
          },
        });
      }
      break;
    }
    case "missed":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Pickup Missed · #${order.id}`,
          body: `The pickup slot for #${order.id} at ${storeName} closed.`,
          url: orderLink(order.id, "All"),
          tag: `order-${order.id}`,
        },
      });
      break;
    case "submit_upi":
      events.push({
        role: "merchant",
        storeId,
        payload: {
          title: `UPI Payment Submitted · #${order.id}`,
          body: `Verify UTR ${order.upiRef} (${rupee(order.total - order.paid)}) from ${order.user.name}.`,
          url: merchOrderLink(order.id),
          tag: `merch-pay-${order.id}`,
          requireInteraction: true,
        },
      });
      break;
    case "confirm_upi":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Payment Confirmed! · #${order.id}`,
          body: `${storeName} verified your ${rupee(order.total)} UPI payment.`,
          url: orderLink(order.id),
          tag: `order-${order.id}`,
        },
      });
      break;
    case "pay_razorpay":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Payment Confirmed! · #${order.id}`,
          body: `Razorpay payment (${rupee(order.total)}) verified for #${order.id}.`,
          url: orderLink(order.id),
          tag: `order-${order.id}`,
        },
      });
      events.push({
        role: "merchant",
        storeId,
        payload: {
          title: `Payment Received · #${order.id} (${rupee(order.total)})`,
          body: `${order.user.name} paid online via Razorpay (auto-verified).`,
          url: merchOrderLink(order.id),
          tag: `merch-pay-${order.id}`,
          requireInteraction: true,
        },
      });
      break;
    case "mark_upi_refund":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: `Refund Sent · #${order.id}`,
          body: `${storeName} marked your UPI refund as completed.`,
          url: orderLink(order.id, "All"),
          tag: `order-${order.id}`,
        },
      });
      break;
    case "switch_to_counter":
      events.push({
        role: "merchant",
        storeId,
        payload: {
          title: `Pay at Pickup · #${order.id}`,
          body: `${order.user.name} switched #${order.id} to Cash/UPI at counter.`,
          url: merchOrderLink(order.id),
          tag: `merch-order-${order.id}`,
        },
      });
      break;
    case "arrival":
    case "arrived":
      events.push({
        role: "merchant",
        storeId,
        payload: {
          title:
            op === "arrived"
              ? `Customer at Counter · #${order.id}`
              : `Customer On the Way · #${order.id}`,
          body: `${order.user.name} (${order.user.phone}) ${op === "arrived" ? "is at the counter" : "is heading to the shop"}.`,
          url: merchOrderLink(order.id),
          tag: `merch-order-${order.id}`,
        },
      });
      break;
    case "share":
      events.push({
        role: "customer",
        subject: order.user.phone,
        payload: {
          title: actionPayload.revoke
            ? `Family Pass Revoked · #${order.id}`
            : `Family Pass Created · #${order.id}`,
          body: actionPayload.revoke
            ? "Shared family pickup link has been revoked."
            : "Anyone with the shared family pass link can collect your ready order.",
          url: orderLink(order.id),
          tag: `order-${order.id}`,
        },
      });
      break;
    case "set_refund_upi":
      events.push({
        role: "merchant",
        storeId,
        payload: {
          title: `Refund UPI Received · #${order.id}`,
          body: `${order.user.name} shared UPI ${order.customerUpi || ""} for ${rupee(order.refundDue)} refund.`,
          url: merchOrderLink(order.id),
          tag: `merch-refund-${order.id}`,
          requireInteraction: true,
        },
      });
      break;
  }
  return events;
}
