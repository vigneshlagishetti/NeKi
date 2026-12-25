import {
  createHash,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { StaffRole, User } from "../src/model";
import type { DbClient } from "./pg-adapter";
import { check, str, token } from "./shop";

export type Session = {
  kind: "customer" | "merchant" | "admin";
  user?: User;
  storeId?: string;
  memberId?: string;
  staffName?: string;
  staffRole?: StaffRole;
  adminId?: string;
  expires: number;
};

export type AuthCapabilities = {
  demoOtp: boolean;
  smsOtp: boolean;
  emailOtp: boolean;
  googleOAuth: boolean;
  passwordAuth: boolean;
  storageMode: "supabase" | "database";
  dbMode: "postgres" | "pglite";
};

const sessionCache = new Map<string, Session>();

export const legacyHash = (v: string) =>
  createHash("sha256").update("neki:" + v).digest("hex");

/**
 * Generates a salted scrypt password hash safe for PostgreSQL storage.
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  if (!stored) return false;
  if (stored.startsWith("scrypt$")) {
    const parts = stored.split("$");
    if (parts.length !== 3) return false;
    const [, salt, hex] = parts;
    const actual = scryptSync(password, salt, 64);
    const expected = Buffer.from(hex, "hex");
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }
  const legacy = Buffer.from(legacyHash(password));
  const candidate = Buffer.from(stored);
  return (
    legacy.length === candidate.length && timingSafeEqual(legacy, candidate)
  );
}

export async function getSession(
  db: DbClient,
  key: string,
): Promise<Session | undefined> {
  if (!key) return undefined;
  const cached = sessionCache.get(key);
  if (cached) {
    if (cached.expires > Date.now()) return cached;
    sessionCache.delete(key);
  }
  const res = await db.query<{ kind: string; data: Session; expires: any }>(
    "select kind, data, expires from user_sessions where token=$1",
    [key],
  );
  const row = res.rows[0];
  if (!row) return undefined;
  const expires = Number(row.expires);
  if (expires <= Date.now()) {
    await db.query("delete from user_sessions where token=$1", [key]);
    return undefined;
  }
  const sess: Session = { ...row.data, expires };
  sessionCache.set(key, sess);
  return sess;
}

export async function saveSession(
  db: DbClient,
  key: string,
  session: Session,
): Promise<void> {
  sessionCache.set(key, session);
  await db.query(
    `insert into user_sessions(token, kind, data, expires)
     values($1,$2,$3::jsonb,$4)
     on conflict(token) do update set kind=excluded.kind, data=excluded.data, expires=excluded.expires`,
    [key, session.kind, JSON.stringify(session), session.expires],
  );
}

export async function deleteSession(db: DbClient, key: string): Promise<void> {
  if (!key) return;
  sessionCache.delete(key);
  await db.query("delete from user_sessions where token=$1", [key]);
}

function supabaseAuthConfig() {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const anonKey = (process.env.SUPABASE_ANON_KEY || "").trim();
  return { enabled: Boolean(url && anonKey), url, anonKey };
}

function birdSmsConfig() {
  const apiKey = (process.env.BIRD_API_KEY || "").trim();
  const workspaceId = (process.env.BIRD_WORKSPACE_ID || "").trim();
  const channelId = (process.env.BIRD_CHANNEL_ID || "").trim();
  return {
    enabled: Boolean(apiKey && workspaceId && channelId),
    apiKey,
    workspaceId,
    channelId,
  };
}

export function getAuthCapabilities(dbKind: "postgres" | "pglite"): AuthCapabilities {
  const supa = supabaseAuthConfig();
  const bird = birdSmsConfig();
  const demoOtp =
    !bird.enabled &&
    (process.env.AUTH_ALLOW_DEMO_OTP === "true" ||
      (process.env.NODE_ENV !== "production" &&
        process.env.AUTH_ALLOW_DEMO_OTP !== "false"));
  const googleOAuth =
    supa.enabled && process.env.SUPABASE_GOOGLE_AUTH !== "false";
  const storageMode =
    process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
      ? "supabase"
      : "database";
  return {
    demoOtp,
    smsOtp: bird.enabled,
    emailOtp: supa.enabled,
    googleOAuth,
    passwordAuth: true,
    storageMode,
    dbMode: dbKind,
  };
}

async function sendBirdSmsOtp(phone: string, code: string): Promise<void> {
  const bird = birdSmsConfig();
  const res = await fetch(
    `https://api.bird.com/workspaces/${encodeURIComponent(bird.workspaceId)}/channels/${encodeURIComponent(bird.channelId)}/messages`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `AccessKey ${bird.apiKey}`,
      },
      body: JSON.stringify({
        receiver: { contacts: [{ identifierValue: `+91${phone}` }] },
        body: {
          type: "text",
          text: { text: `Your NeKi verification code is ${code}. Valid for 5 minutes.` },
        },
      }),
      signal: AbortSignal.timeout(10000),
    },
  );
  check(res.ok, "Could not send SMS OTP. Try Mobile + PIN or Email login.");
}

export async function issueMobileOtp(
  db: DbClient,
  phone: string,
): Promise<{ mode: "bird" | "demo"; code?: string }> {
  check(
    typeof phone === "string" && /^[6-9]\d{9}$/.test(phone),
    "Enter a valid 10-digit Indian mobile number",
  );
  const code = String(randomInt(100000, 1000000));
  const bird = birdSmsConfig();
  const allowDemo =
    process.env.AUTH_ALLOW_DEMO_OTP === "true" ||
    (process.env.NODE_ENV !== "production" &&
      process.env.AUTH_ALLOW_DEMO_OTP !== "false");

  check(
    bird.enabled || allowDemo,
    "SMS OTP is not configured. Use Mobile + PIN or Email login.",
  );

  if (bird.enabled) {
    await sendBirdSmsOtp(phone, code);
  }

  await db.query(
    `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
     values($1,$2,'mobile',$3,0,$4)
     on conflict(id) do update set code_hash=excluded.code_hash, tries=0, expires=excluded.expires`,
    ["mobile:" + phone, phone, legacyHash(code), Date.now() + 300000],
  );

  return bird.enabled ? { mode: "bird" } : { mode: "demo", code };
}

export async function verifyMobileOtp(
  db: DbClient,
  phone: string,
  code: string,
): Promise<void> {
  const challengeId = "mobile:" + phone;
  const res = await db.query<{ code_hash: string; tries: number; expires: any }>(
    "select code_hash, tries, expires from otp_challenges where id=$1",
    [challengeId],
  );
  const row = res.rows[0];
  check(
    row && Number(row.expires) > Date.now() && Number(row.tries) < 5,
    "Invalid or expired verification code",
  );
  if (row.code_hash !== legacyHash(String(code || "").trim())) {
    await db.query("update otp_challenges set tries=tries+1 where id=$1", [
      challengeId,
    ]);
    check(false, "Invalid or expired verification code");
  }
  await db.query("delete from otp_challenges where id=$1", [challengeId]);
}

export async function registerOrLoginCustomerPassword(
  db: DbClient,
  body: { phone: string; name?: string; password: string; register?: boolean },
): Promise<User> {
  const phone = String(body.phone || "").trim();
  check(
    /^[6-9]\d{9}$/.test(phone),
    "Enter a valid 10-digit Indian mobile number",
  );
  const pw = String(body.password || "");
  check(pw.length >= 4 && pw.length <= 64, "PIN / password must be 4–64 characters");
  const now = Date.now();
  const existing = await db.query<{
    phone: string;
    name: string;
    password_hash: string | null;
  }>(
    "select phone, name, password_hash from customer_accounts where phone=$1",
    [phone],
  );
  const row = existing.rows[0];
  if (row && row.password_hash) {
    check(!body.register, "Account already exists for this mobile. Please sign in.");
    check(
      verifyPassword(pw, row.password_hash),
      "Wrong mobile number or PIN/password",
    );
    return { phone: row.phone, name: row.name };
  }
  check(
    body.register !== false || !row,
    "No PIN set yet for this number. Switch to Create account.",
  );
  const name = str(body.name || row?.name || "", 60);
  const hash = hashPassword(pw);
  await db.query(
    `insert into customer_accounts(phone, name, password_hash, created_at, updated_at)
     values($1,$2,$3,$4,$4)
     on conflict(phone) do update set name=excluded.name, password_hash=excluded.password_hash, updated_at=excluded.updated_at`,
    [phone, name, hash, now],
  );
  return { phone, name };
}

export async function sendSupabaseEmailOtp(email: string): Promise<void> {
  const supa = supabaseAuthConfig();
  check(supa.enabled, "Email login requires SUPABASE_URL & SUPABASE_ANON_KEY");
  const cleanEmail = String(email || "").trim().toLowerCase();
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail), "Enter a valid email address");
  const res = await fetch(`${supa.url}/auth/v1/otp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supa.anonKey,
    },
    body: JSON.stringify({ email: cleanEmail, create_user: true }),
    signal: AbortSignal.timeout(10000),
  });
  check(res.ok, "Could not send email verification code");
}

export async function verifySupabaseEmailOtp(
  db: DbClient,
  body: { email: string; code: string; phone: string; name?: string },
): Promise<User> {
  const supa = supabaseAuthConfig();
  check(supa.enabled, "Email login requires SUPABASE_URL & SUPABASE_ANON_KEY");
  const cleanEmail = String(body.email || "").trim().toLowerCase();
  const phone = String(body.phone || "").trim();
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail), "Enter a valid email address");
  check(/^[6-9]\d{9}$/.test(phone), "Enter a valid 10-digit Indian mobile number");

  const res = await fetch(`${supa.url}/auth/v1/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supa.anonKey,
    },
    body: JSON.stringify({
      email: cleanEmail,
      token: String(body.code || "").trim(),
      type: "email",
    }),
    signal: AbortSignal.timeout(10000),
  });
  check(res.ok, "Invalid or expired email verification code");
  const payload: any = await res.json();
  const supaUser = payload?.user;
  check(supaUser?.id, "Could not verify email account");
  return upsertCustomerFromOAuth(db, {
    supabaseUid: String(supaUser.id),
    email: cleanEmail,
    phone,
    name: body.name || supaUser.user_metadata?.full_name || cleanEmail.split("@")[0],
  });
}

export async function verifySupabaseJwt(
  db: DbClient,
  accessToken: string,
  phone?: string,
  name?: string,
): Promise<{ user?: User; needsPhone?: boolean; email?: string; suggestedName?: string }> {
  const supa = supabaseAuthConfig();
  check(supa.enabled, "Google login requires SUPABASE_URL & SUPABASE_ANON_KEY");
  const res = await fetch(`${supa.url}/auth/v1/user`, {
    headers: {
      apikey: supa.anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(10000),
  });
  check(res.ok, "Invalid or expired Google session");
  const supaUser: any = await res.json();
  const uid = String(supaUser?.id || "");
  check(uid, "Could not load Google account");

  const byUid = await db.query<{ phone: string; name: string }>(
    "select phone, name from customer_accounts where supabase_uid=$1 limit 1",
    [uid],
  );
  if (byUid.rows[0]) {
    return { user: { phone: byUid.rows[0].phone, name: byUid.rows[0].name } };
  }
  const cleanPhone = String(phone || "").trim();
  if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
    return {
      needsPhone: true,
      email: supaUser.email,
      suggestedName:
        supaUser.user_metadata?.full_name ||
        supaUser.user_metadata?.name ||
        (supaUser.email ? String(supaUser.email).split("@")[0] : "Customer"),
    };
  }
  const user = await upsertCustomerFromOAuth(db, {
    supabaseUid: uid,
    email: supaUser.email,
    phone: cleanPhone,
    name:
      name ||
      supaUser.user_metadata?.full_name ||
      supaUser.user_metadata?.name ||
      "Customer",
  });
  return { user };
}

async function upsertCustomerFromOAuth(
  db: DbClient,
  input: { supabaseUid: string; email?: string; phone: string; name: string },
): Promise<User> {
  const cleanName = str(input.name || "Customer", 60);
  const now = Date.now();
  await db.query(
    `insert into customer_accounts(phone, name, email, supabase_uid, created_at, updated_at)
     values($1,$2,$3,$4,$5,$5)
     on conflict(phone) do update set name=excluded.name, email=coalesce(excluded.email, customer_accounts.email), supabase_uid=excluded.supabase_uid, updated_at=excluded.updated_at`,
    [input.phone, cleanName, input.email || null, input.supabaseUid, now],
  );
  return { phone: input.phone, name: cleanName };
}

export function buildSupabaseGoogleAuthUrl(origin: string): string {
  const supa = supabaseAuthConfig();
  check(supa.enabled, "Google login requires SUPABASE_URL & SUPABASE_ANON_KEY");
  const redirectTo = `${origin.replace(/\/$/, "")}/auth/callback`;
  return `${supa.url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;
}

export function issueSessionToken() {
  return token();
}
