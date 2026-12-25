import type { DbClient } from "./pg-adapter";

export type MediaKind = "product" | "list";

function storageConfig() {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET || "neki-media").trim();
  return {
    enabled: Boolean(url && key),
    url,
    key,
    bucket,
  };
}

let bucketReady = false;

async function ensureBucket(): Promise<void> {
  const cfg = storageConfig();
  if (!cfg.enabled || bucketReady) return;
  try {
    const res = await fetch(`${cfg.url}/storage/v1/bucket/${encodeURIComponent(cfg.bucket)}`, {
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
      },
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 404 || res.status === 400) {
      await fetch(`${cfg.url}/storage/v1/bucket`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
        },
        body: JSON.stringify({
          id: cfg.bucket,
          name: cfg.bucket,
          public: false,
        }),
        signal: AbortSignal.timeout(6000),
      });
    }
    bucketReady = true;
  } catch {
    // Non-fatal; DB fallback protects uploads when offline
  }
}

export function isCloudStorageEnabled(): boolean {
  return storageConfig().enabled;
}

function objectPath(kind: MediaKind, storeId: string, objectId: string) {
  const safeStore = storeId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeObj = objectId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${kind}-photos/${safeStore}/${safeObj}.webp`;
}

export async function putMedia(
  db: DbClient,
  kind: MediaKind,
  storeId: string,
  objectId: string,
  buf: Buffer,
): Promise<void> {
  const cfg = storageConfig();
  if (cfg.enabled) {
    await ensureBucket();
    const path = objectPath(kind, storeId, objectId);
    const res = await fetch(
      `${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${path}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "image/webp",
          "x-upsert": "true",
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
        },
        body: new Uint8Array(buf),
        signal: AbortSignal.timeout(12000),
      },
    );
    if (res.ok) {
      if (kind === "list") {
        await db.query(
          `insert into photos(id,store_id,image) values($1,$2,null)
           on conflict(id) do update set store_id=excluded.store_id, image=null`,
          [objectId, storeId],
        );
      }
      return;
    }
  }

  // Postgres/PGlite bytea fallback when Supabase Storage is not configured
  if (kind === "product") {
    await db.query(
      `insert into product_photos(store_id,product_id,image) values($1,$2,$3)
       on conflict(store_id,product_id) do update set image=excluded.image`,
      [storeId, Number(objectId), buf],
    );
  } else {
    await db.query(
      `insert into photos(id,store_id,image) values($1,$2,$3)
       on conflict(id) do update set store_id=excluded.store_id,image=excluded.image`,
      [objectId, storeId, buf],
    );
  }
}

export async function getMedia(
  db: DbClient,
  kind: MediaKind,
  storeId: string,
  objectId: string,
): Promise<Buffer | undefined> {
  const cfg = storageConfig();
  if (cfg.enabled) {
    const path = objectPath(kind, storeId, objectId);
    try {
      const res = await fetch(
        `${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}/${path}`,
        {
          headers: {
            apikey: cfg.key,
            Authorization: `Bearer ${cfg.key}`,
          },
          signal: AbortSignal.timeout(8000),
        },
      );
      if (res.ok) {
        return Buffer.from(await res.arrayBuffer());
      }
    } catch {
      // Fall through to DB check for legacy photos
    }
  }

  if (kind === "product") {
    const data = await db.query<{ image: Uint8Array }>(
      "select image from product_photos where store_id=$1 and product_id=$2",
      [storeId, Number(objectId)],
    );
    return data.rows[0]?.image ? Buffer.from(data.rows[0].image) : undefined;
  }

  const data = await db.query<{ image: Uint8Array; store_id: string }>(
    "select image, store_id from photos where id=$1 and store_id=$2",
    [objectId, storeId],
  );
  return data.rows[0]?.image ? Buffer.from(data.rows[0].image) : undefined;
}

export async function deleteMedia(
  db: DbClient,
  kind: MediaKind,
  storeId: string,
  objectId: string,
): Promise<void> {
  const cfg = storageConfig();
  if (cfg.enabled) {
    const path = objectPath(kind, storeId, objectId);
    fetch(`${cfg.url}/storage/v1/object/${encodeURIComponent(cfg.bucket)}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
      },
      body: JSON.stringify({ prefixes: [path] }),
      signal: AbortSignal.timeout(6000),
    }).catch(() => {});
  }

  if (kind === "product") {
    await db.query(
      "delete from product_photos where store_id=$1 and product_id=$2",
      [storeId, Number(objectId)],
    );
  } else {
    await db.query("delete from photos where id=$1 and store_id=$2", [
      objectId,
      storeId,
    ]);
  }
}
