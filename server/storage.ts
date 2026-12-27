import { createHash, createHmac } from "node:crypto";
import type { DbClient } from "./pg-adapter";

export type MediaKind = "product" | "list" | "payment_qr";
export type StorageProvider = "r2" | "supabase" | "database";

function r2Config() {
  const accountId = (process.env.R2_ACCOUNT_ID || "").trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const bucket = (process.env.R2_BUCKET || "neki-media").trim();
  const publicUrl = (process.env.R2_PUBLIC_URL || "")
    .trim()
    .replace(/\/$/, "");
  return {
    enabled: Boolean(accountId && accessKeyId && secretAccessKey && bucket),
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicUrl,
  };
}

function supabaseStorageConfig() {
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

export function getStorageProvider(): StorageProvider {
  if (r2Config().enabled) return "r2";
  if (supabaseStorageConfig().enabled) return "supabase";
  return "database";
}

export function isCloudStorageEnabled(): boolean {
  return getStorageProvider() !== "database";
}

function objectPath(kind: MediaKind, storeId: string, objectId: string) {
  const safeStore = storeId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const safeObj = objectId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${kind}-photos/${safeStore}/${safeObj}.webp`;
}

export function getPublicProductPhotoUrl(
  storeId: string,
  productId: string,
): string | undefined {
  const cfg = r2Config();
  if (!cfg.enabled || !cfg.publicUrl) return undefined;
  return `${cfg.publicUrl}/${objectPath("product", storeId, productId)}`;
}

const sha256Hex = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");

const hmac = (key: Buffer | string, data: string) =>
  createHmac("sha256", key).update(data).digest();

/**
 * Generates AWS Signature V4 headers for Cloudflare R2 S3-compatible requests.
 */
export function signR2Request(params: {
  method: "PUT" | "GET" | "DELETE" | "HEAD";
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  keyPath: string;
  payload?: Buffer;
  contentType?: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const now = params.now || new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const host = `${params.accountId}.r2.cloudflarestorage.com`;
  const cleanKey = params.keyPath
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  const canonicalUri = `/${encodeURIComponent(params.bucket)}/${cleanKey}`;
  const payloadHash = sha256Hex(params.payload || Buffer.alloc(0));

  const headerPairs: [string, string][] = [
    ["host", host],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
  ];
  if (params.contentType) {
    headerPairs.push(["content-type", params.contentType]);
  }
  headerPairs.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = headerPairs
    .map(([k, v]) => `${k}:${v}\n`)
    .join("");
  const signedHeaders = headerPairs.map(([k]) => k).join(";");
  const canonicalRequest = [
    params.method,
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, "auto");
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  const headers: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) headers["Content-Type"] = params.contentType;

  return {
    url: `https://${host}${canonicalUri}`,
    headers,
  };
}

function supabaseAuthHeaders(
  key: string,
  extra?: Record<string, string>,
): Record<string, string> {
  // Supabase secret keys (`sb_secret_...`) are opaque API keys, not JWTs, so
  // passing them in `Authorization: Bearer` triggers 401; only legacy JWTs use Bearer.
  const headers: Record<string, string> = {
    apikey: key,
    ...(extra || {}),
  };
  if (!key.startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

let bucketReady = false;

async function ensureSupabaseBucket(): Promise<void> {
  const cfg = supabaseStorageConfig();
  if (!cfg.enabled || bucketReady) return;
  try {
    const res = await fetch(
      `${cfg.url}/storage/v1/bucket/${encodeURIComponent(cfg.bucket)}`,
      {
        headers: supabaseAuthHeaders(cfg.key),
        signal: AbortSignal.timeout(6000),
      },
    );
    if (res.status === 404 || res.status === 400) {
      await fetch(`${cfg.url}/storage/v1/bucket`, {
        method: "POST",
        headers: supabaseAuthHeaders(cfg.key, {
          "Content-Type": "application/json",
        }),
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

export async function putMedia(
  db: DbClient,
  kind: MediaKind,
  storeId: string,
  objectId: string,
  buf: Buffer,
): Promise<void> {
  const path = objectPath(kind, storeId, objectId);
  const r2 = r2Config();
  if (r2.enabled) {
    try {
      const signed = signR2Request({
        method: "PUT",
        accountId: r2.accountId,
        accessKeyId: r2.accessKeyId,
        secretAccessKey: r2.secretAccessKey,
        bucket: r2.bucket,
        keyPath: path,
        payload: buf,
        contentType: "image/webp",
      });
      const res = await fetch(signed.url, {
        method: "PUT",
        headers: {
          ...signed.headers,
          "Cache-Control": "public, max-age=31536000, immutable",
        },
        body: new Uint8Array(buf),
        signal: AbortSignal.timeout(12000),
      });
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
    } catch {
      // Fall through cleanly
    }
  }

  const supa = supabaseStorageConfig();
  if (supa.enabled) {
    await ensureSupabaseBucket();
    const res = await fetch(
      `${supa.url}/storage/v1/object/${encodeURIComponent(supa.bucket)}/${path}`,
      {
        method: "POST",
        headers: supabaseAuthHeaders(supa.key, {
          "Content-Type": "image/webp",
          "x-upsert": "true",
        }),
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
  const path = objectPath(kind, storeId, objectId);
  const r2 = r2Config();
  if (r2.enabled) {
    try {
      const signed = signR2Request({
        method: "GET",
        accountId: r2.accountId,
        accessKeyId: r2.accessKeyId,
        secretAccessKey: r2.secretAccessKey,
        bucket: r2.bucket,
        keyPath: path,
      });
      const res = await fetch(signed.url, {
        headers: signed.headers,
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        return Buffer.from(await res.arrayBuffer());
      }
    } catch {
      // Fall through cleanly
    }
  }

  const supa = supabaseStorageConfig();
  if (supa.enabled) {
    try {
      const res = await fetch(
        `${supa.url}/storage/v1/object/${encodeURIComponent(supa.bucket)}/${path}`,
        {
          headers: supabaseAuthHeaders(supa.key),
          signal: AbortSignal.timeout(8000),
        },
      );
      if (res.ok) {
        return Buffer.from(await res.arrayBuffer());
      }
    } catch {
      // Fall through to DB check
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
  const path = objectPath(kind, storeId, objectId);
  const r2 = r2Config();
  if (r2.enabled) {
    try {
      const signed = signR2Request({
        method: "DELETE",
        accountId: r2.accountId,
        accessKeyId: r2.accessKeyId,
        secretAccessKey: r2.secretAccessKey,
        bucket: r2.bucket,
        keyPath: path,
      });
      fetch(signed.url, {
        method: "DELETE",
        headers: signed.headers,
        signal: AbortSignal.timeout(6000),
      }).catch(() => {});
    } catch {
      // Ignore network errors on async cleanup
    }
  }

  const supa = supabaseStorageConfig();
  if (supa.enabled) {
    fetch(`${supa.url}/storage/v1/object/${encodeURIComponent(supa.bucket)}`, {
      method: "DELETE",
      headers: supabaseAuthHeaders(supa.key, {
        "Content-Type": "application/json",
      }),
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
