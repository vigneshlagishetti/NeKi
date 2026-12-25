import { createHash } from "node:crypto";
import { createDbClient, DbClient } from "./pg-adapter";
import { hashPassword, verifyPassword } from "./auth";
import {
  AuditEntry,
  CustomerProfile,
  InventoryBatch,
  LedgerEntry,
  PartnerApplication,
  RestockAlert,
  StaffMember,
  StaffRole,
  stockSeed,
  StoreStatus,
  Subscription,
  SupportTicket,
} from "../src/model";
import { seedSettings, Shop, token } from "./shop";

export type StoreRecord = {
  id: string;
  code: string;
  name: string;
  locality: string;
  postalCode: string;
  lat?: number;
  lng?: number;
  status: StoreStatus;
  settlementUpi: string;
  createdAt: number;
  doc: Shop;
};

export const hashSecret = (v: string) =>
  createHash("sha256").update("neki:" + v).digest("hex");

export async function initDatabase(dataDir: string): Promise<DbClient> {
  const db = await createDbClient(dataDir);
  await db.exec(`
    create table if not exists shops(
      id text primary key,
      doc jsonb not null
    );
    create table if not exists operations(
      key text primary key,
      hash text,
      action text,
      response jsonb,
      created timestamptz default now()
    );
    create table if not exists photos(
      id text primary key,
      store_id text not null default 'pooja',
      image bytea
    );
    alter table photos add column if not exists store_id text not null default 'pooja';
    create table if not exists stores(
      id text primary key,
      code text unique not null,
      name text not null,
      locality text not null default '',
      postal_code text not null default '',
      lat double precision,
      lng double precision,
      status text not null default 'Approved',
      settlement_upi text not null default '',
      created_at bigint not null,
      doc jsonb not null
    );
    create table if not exists store_memberships(
      id text primary key,
      store_id text not null references stores(id) on delete cascade,
      phone text not null,
      name text not null,
      role text not null,
      password_hash text not null,
      active boolean not null default true,
      created_at bigint not null,
      unique(store_id, phone)
    );
    create table if not exists partner_applications(
      id text primary key,
      shop_name text not null,
      owner_name text not null,
      phone text not null,
      address text not null,
      locality text not null,
      postal_code text not null,
      settlement_upi text not null default '',
      open_hour int not null default 7,
      close_hour int not null default 22,
      capacity int not null default 8,
      status text not null default 'Pending',
      store_id text,
      store_code text,
      created_at bigint not null,
      reviewed_at bigint
    );
    create table if not exists customer_profiles(
      phone text primary key,
      home_store_id text,
      language text not null default 'en',
      favourites_json jsonb not null default '{}'::jsonb,
      updated_at bigint not null
    );
    create table if not exists support_tickets(
      id text primary key,
      store_id text not null,
      order_id text,
      customer_phone text not null,
      created_by_role text not null default 'Customer',
      target text not null default 'Store',
      subject text not null,
      message text not null,
      reply text,
      status text not null default 'Open',
      assigned_to text,
      created_at bigint not null,
      updated_at bigint not null
    );
    alter table support_tickets add column if not exists created_by_role text not null default 'Customer';
    alter table support_tickets add column if not exists target text not null default 'Store';
    alter table support_tickets add column if not exists reply text;
    alter table support_tickets add column if not exists dispute_reason text;
    alter table support_tickets add column if not exists parent_ticket_id text;
    alter table support_tickets add column if not exists merchant_hidden boolean not null default false;
    alter table support_tickets add column if not exists messages_json jsonb not null default '[]'::jsonb;
    create table if not exists audit_logs(
      id text primary key,
      actor_role text not null,
      actor_id text not null,
      store_id text not null,
      action text not null,
      target text not null,
      reason text not null,
      created_at bigint not null
    );
    create table if not exists payment_ledger(
      id text primary key,
      store_id text not null,
      order_id text not null,
      kind text not null,
      method text not null,
      amount int not null,
      status text not null,
      provider_ref text not null,
      created_at bigint not null
    );
    create table if not exists subscriptions(
      store_id text primary key,
      plan_name text not null default 'Starter Kiranam',
      monthly_fee int not null default 29900,
      status text not null default 'Trial',
      trial_ends_at bigint not null,
      renews_at bigint not null,
      failed_attempts int not null default 0,
      updated_at bigint not null
    );
    create table if not exists inventory_batches(
      id text primary key,
      store_id text not null,
      product_id int not null,
      batch_code text not null,
      supplier text not null,
      cost_price int not null,
      qty int not null,
      remaining_qty int not null,
      expiry_date text not null,
      created_at bigint not null
    );
    create table if not exists restock_subscriptions(
      store_id text not null,
      product_id int not null,
      customer_phone text not null,
      notified_at bigint,
      primary key(store_id, product_id, customer_phone)
    );
    create table if not exists product_photos(
      store_id text not null,
      product_id int not null,
      image bytea not null,
      primary key(store_id, product_id)
    );
    create table if not exists user_sessions(
      token text primary key,
      kind text not null,
      data jsonb not null,
      expires bigint not null
    );
    create table if not exists otp_challenges(
      id text primary key,
      target text not null,
      channel text not null,
      code_hash text not null,
      tries int not null default 0,
      expires bigint not null
    );
    create table if not exists customer_accounts(
      phone text primary key,
      name text not null,
      email text unique,
      password_hash text,
      supabase_uid text,
      created_at bigint not null,
      updated_at bigint not null
    );
  `);

  const poojaDoc: Shop = {
    settings: {
      ...seedSettings,
      locality: "Main Road",
      postalCode: "500001",
      settlementUpi: "pooja.kiranam@upi",
      lat: 17.385,
      lng: 78.4867,
    },
    products: stockSeed(),
    requests: [],
    orders: [],
  };

  // Preserve any existing pilot shop snapshot if migrating an existing data directory.
  const legacy = await db.query<{ doc: Shop }>(
    "select doc from shops where id=$1",
    ["pooja"],
  );
  const initialPooja = legacy.rows[0]?.doc
    ? {
        ...legacy.rows[0].doc,
        settings: {
          ...poojaDoc.settings,
          ...legacy.rows[0].doc.settings,
        },
      }
    : poojaDoc;

  const now = Date.now();
  await db.query(
    `insert into stores(id, code, name, locality, postal_code, lat, lng, status, settlement_upi, created_at, doc)
     values($1, $2, $3, $4, $5, $6, $7, 'Approved', $8, $9, $10::jsonb)
     on conflict(id) do nothing`,
    [
      "pooja",
      "PK1001",
      "Pooja Kiranam",
      initialPooja.settings.locality || "Main Road",
      initialPooja.settings.postalCode || "500001",
      initialPooja.settings.lat ?? 17.385,
      initialPooja.settings.lng ?? 78.4867,
      initialPooja.settings.settlementUpi || "pooja.kiranam@upi",
      now,
      JSON.stringify(initialPooja),
    ],
  );
  await db.query(
    "insert into shops(id, doc) values($1, $2::jsonb) on conflict do nothing",
    ["pooja", JSON.stringify(initialPooja)],
  );
  await db.query(
    `insert into subscriptions(store_id, plan_name, monthly_fee, status, trial_ends_at, renews_at, failed_attempts, updated_at)
     values($1, 'Starter Kiranam', 29900, 'Trial', $2, $2, 0, $3)
     on conflict(store_id) do nothing`,
    ["pooja", now + 30 * 86400000, now],
  );
  const staffPw = process.env.NEKI_STAFF_PASSWORD || "neki-demo";
  await db.query(
    `insert into store_memberships(id, store_id, phone, name, role, password_hash, active, created_at)
     values($1, 'pooja', '9999999999', 'Pooja Owner', 'Owner', $2, true, $3)
     on conflict(store_id, phone) do update set password_hash=excluded.password_hash where store_memberships.id='mem_pooja_owner'`,
    ["mem_pooja_owner", hashPassword(staffPw), now],
  );

  return db;
}

export function rowToStore(row: any): StoreRecord {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    locality: row.locality,
    postalCode: row.postal_code,
    lat: row.lat ?? undefined,
    lng: row.lng ?? undefined,
    status: row.status,
    settlementUpi: row.settlement_upi,
    createdAt: Number(row.created_at),
    doc: row.doc,
  };
}

export async function listStores(db: DbClient, includeAll = false) {
  const res = await db.query(
    includeAll
      ? "select * from stores order by created_at asc"
      : "select * from stores where status='Approved' order by created_at asc",
  );
  return res.rows.map(rowToStore);
}

export async function findStore(db: DbClient, idOrCode: string) {
  const key = idOrCode.trim();
  const res = await db.query(
    "select * from stores where lower(id)=lower($1) or upper(code)=upper($1) limit 1",
    [key],
  );
  return res.rows[0] ? rowToStore(res.rows[0]) : undefined;
}

export async function saveStoreDoc(db: DbClient, store: StoreRecord) {
  await db.query(
    `update stores set name=$2, locality=$3, postal_code=$4, lat=$5, lng=$6, status=$7, settlement_upi=$8, doc=$9::jsonb where id=$1`,
    [
      store.id,
      store.name,
      store.locality,
      store.postalCode,
      store.lat ?? null,
      store.lng ?? null,
      store.status,
      store.settlementUpi,
      JSON.stringify(store.doc),
    ],
  );
  if (store.id === "pooja") {
    await db.query("update shops set doc=$2::jsonb where id=$1", [
      "pooja",
      JSON.stringify(store.doc),
    ]);
  }
}

export async function listMembers(db: DbClient, storeId: string): Promise<StaffMember[]> {
  const res = await db.query(
    "select id, store_id, phone, name, role, active, created_at from store_memberships where store_id=$1 order by created_at asc",
    [storeId],
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    storeId: r.store_id,
    phone: r.phone,
    name: r.name,
    role: r.role as StaffRole,
    active: r.active,
    createdAt: Number(r.created_at),
  }));
}

export async function authenticateStaff(
  db: DbClient,
  storeId: string,
  password: string,
  phone?: string,
): Promise<StaffMember | undefined> {
  const res = phone
    ? await db.query(
        "select id, store_id, phone, name, role, password_hash, active, created_at from store_memberships where store_id=$1 and phone=$2 and active=true limit 1",
        [storeId, phone],
      )
    : await db.query(
        "select id, store_id, phone, name, role, password_hash, active, created_at from store_memberships where store_id=$1 and active=true order by created_at asc",
        [storeId],
      );
  const r: any = res.rows.find((row: any) =>
    verifyPassword(password, String(row.password_hash || "")),
  );
  if (!r) return undefined;
  if (!String(r.password_hash || "").startsWith("scrypt$")) {
    await db.query(
      "update store_memberships set password_hash=$2 where id=$1",
      [r.id, hashPassword(password)],
    );
  }
  return {
    id: r.id,
    storeId: r.store_id,
    phone: r.phone,
    name: r.name,
    role: r.role as StaffRole,
    active: r.active,
    createdAt: Number(r.created_at),
  };
}

export async function listApplications(db: DbClient): Promise<PartnerApplication[]> {
  const res = await db.query(
    "select * from partner_applications order by created_at desc",
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    shopName: r.shop_name,
    ownerName: r.owner_name,
    phone: r.phone,
    address: r.address,
    locality: r.locality,
    postalCode: r.postal_code,
    settlementUpi: r.settlement_upi,
    openHour: r.open_hour,
    closeHour: r.close_hour,
    capacity: r.capacity,
    status: r.status,
    storeId: r.store_id ?? undefined,
    storeCode: r.store_code ?? undefined,
    createdAt: Number(r.created_at),
    reviewedAt: r.reviewed_at ? Number(r.reviewed_at) : undefined,
  }));
}

export async function getCustomerProfile(
  db: DbClient,
  phone: string,
): Promise<CustomerProfile> {
  const res = await db.query(
    "select * from customer_profiles where phone=$1",
    [phone],
  );
  const r: any = res.rows[0];
  if (!r) {
    return { phone, language: "en", favouritesByStore: {} };
  }
  return {
    phone: r.phone,
    homeStoreId: r.home_store_id ?? undefined,
    language: (r.language as "en" | "te") || "en",
    favouritesByStore: r.favourites_json || {},
  };
}

export async function saveCustomerProfile(
  db: DbClient,
  profile: CustomerProfile,
) {
  await db.query(
    `insert into customer_profiles(phone, home_store_id, language, favourites_json, updated_at)
     values($1, $2, $3, $4::jsonb, $5)
     on conflict(phone) do update set
       home_store_id=excluded.home_store_id,
       language=excluded.language,
       favourites_json=excluded.favourites_json,
       updated_at=excluded.updated_at`,
    [
      profile.phone,
      profile.homeStoreId ?? null,
      profile.language,
      JSON.stringify(profile.favouritesByStore || {}),
      Date.now(),
    ],
  );
}

export async function listLedger(
  db: DbClient,
  storeId?: string,
): Promise<LedgerEntry[]> {
  const res = storeId
    ? await db.query(
        "select * from payment_ledger where store_id=$1 order by created_at desc limit 200",
        [storeId],
      )
    : await db.query(
        "select * from payment_ledger order by created_at desc limit 200",
      );
  return res.rows.map((r: any) => ({
    id: r.id,
    storeId: r.store_id,
    orderId: r.order_id,
    kind: r.kind,
    method: r.method,
    amount: r.amount,
    status: r.status,
    providerRef: r.provider_ref,
    createdAt: Number(r.created_at),
  }));
}

export async function recordLedger(
  db: DbClient,
  entry: Omit<LedgerEntry, "id" | "createdAt">,
) {
  await db.query(
    `insert into payment_ledger(id, store_id, order_id, kind, method, amount, status, provider_ref, created_at)
     values($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      "led_" + token().slice(0, 12),
      entry.storeId,
      entry.orderId,
      entry.kind,
      entry.method,
      entry.amount,
      entry.status,
      entry.providerRef,
      Date.now(),
    ],
  );
}

export async function getSubscription(
  db: DbClient,
  storeId: string,
): Promise<Subscription | undefined> {
  const res = await db.query(
    "select * from subscriptions where store_id=$1",
    [storeId],
  );
  const r: any = res.rows[0];
  if (!r) return undefined;
  return {
    storeId: r.store_id,
    planName: r.plan_name,
    monthlyFee: r.monthly_fee,
    status: r.status,
    trialEndsAt: Number(r.trial_ends_at),
    renewsAt: Number(r.renews_at),
    failedAttempts: r.failed_attempts,
    updatedAt: Number(r.updated_at),
  };
}

export async function listBatches(
  db: DbClient,
  storeId: string,
): Promise<InventoryBatch[]> {
  const res = await db.query(
    "select * from inventory_batches where store_id=$1 order by expiry_date asc, created_at desc",
    [storeId],
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    storeId: r.store_id,
    productId: r.product_id,
    batchCode: r.batch_code,
    supplier: r.supplier,
    costPrice: r.cost_price,
    qty: r.qty,
    remainingQty: r.remaining_qty,
    expiryDate: r.expiry_date,
    createdAt: Number(r.created_at),
  }));
}

export async function listSupportTickets(
  db: DbClient,
  filter: { storeId?: string; customerPhone?: string; forMerchant?: boolean },
): Promise<SupportTicket[]> {
  const res =
    filter.storeId && filter.forMerchant
      ? await db.query(
          "select t.*, s.name as store_name from support_tickets t left join stores s on s.id=t.store_id where t.store_id=$1 and t.status <> 'Disputed' and t.dispute_reason is null and not t.merchant_hidden order by t.updated_at desc",
          [filter.storeId],
        )
      : filter.storeId
        ? await db.query(
            "select t.*, s.name as store_name from support_tickets t left join stores s on s.id=t.store_id where t.store_id=$1 order by t.updated_at desc",
            [filter.storeId],
          )
        : filter.customerPhone
          ? await db.query(
              "select t.*, s.name as store_name from support_tickets t left join stores s on s.id=t.store_id where t.customer_phone=$1 and t.created_by_role='Customer' order by t.updated_at desc",
              [filter.customerPhone],
            )
          : await db.query(
              "select t.*, s.name as store_name from support_tickets t left join stores s on s.id=t.store_id order by t.updated_at desc",
            );
  return res.rows.map((r: any) => ({
    id: r.id,
    storeId: r.store_id,
    storeName: r.store_name ?? undefined,
    orderId: r.order_id ?? undefined,
    parentTicketId: r.parent_ticket_id ?? undefined,
    customerPhone: r.customer_phone,
    createdByRole: r.created_by_role || "Customer",
    target: r.target || "Store",
    merchantHidden: Boolean(r.merchant_hidden),
    subject: r.subject,
    message: r.message,
    reply: r.reply ?? undefined,
    disputeReason: r.dispute_reason ?? undefined,
    messages: Array.isArray(r.messages_json) ? r.messages_json : [],
    status: r.status,
    assignedTo: r.assigned_to ?? undefined,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

export async function listAudits(db: DbClient, limit = 100): Promise<AuditEntry[]> {
  const res = await db.query(
    "select * from audit_logs order by created_at desc limit $1",
    [limit],
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    actorRole: r.actor_role,
    actorId: r.actor_id,
    storeId: r.store_id,
    action: r.action,
    target: r.target,
    reason: r.reason,
    createdAt: Number(r.created_at),
  }));
}

export async function listRestockAlerts(
  db: DbClient,
  storeId: string,
  customerPhone: string,
): Promise<RestockAlert[]> {
  const res = await db.query(
    "select * from restock_subscriptions where store_id=$1 and customer_phone=$2",
    [storeId, customerPhone],
  );
  return res.rows.map((r: any) => ({
    storeId: r.store_id,
    productId: r.product_id,
    customerPhone: r.customer_phone,
    notifiedAt: r.notified_at ? Number(r.notified_at) : undefined,
  }));
}
