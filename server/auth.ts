import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { StaffRole, User } from "../src/model";
import type { DbClient } from "./pg-adapter";
import { getStorageProvider, StorageProvider } from "./storage";
import { getVapidPublicKey } from "./push";
import { check, str, token } from "./shop";

export type Session = {
  kind: "customer" | "merchant" | "admin";
  subject?: string;
  user?: User;
  storeId?: string;
  memberId?: string;
  staffName?: string;
  staffRole?: StaffRole;
  adminId?: string;
  adminRole?: string;
  createdAt?: number;
  lastActive?: number;
  expires: number;
};

export type AuthCapabilities = {
  demoOtp: boolean;
  smsOtp: boolean;
  emailOtp: boolean;
  googleOAuth: boolean;
  passwordAuth: boolean;
  vapidPublicKey?: string;
  idleTimeoutMs?: number;
  storageMode: StorageProvider;
  dbMode: "postgres" | "pglite";
};

export class NotRegisteredError extends Error {
  notRegistered = true;
  constructor(message: string) {
    super(message);
  }
}

const sessionCache = new Map<string, Session>();
let masterSecretKey: Buffer | undefined;

export function hashSessionToken(rawToken: string): string {
  return createHash("sha256")
    .update("neki-sess-v1:" + String(rawToken || ""))
    .digest("hex");
}

function getFallbackSecretKey(): Buffer {
  const raw =
    (process.env.NEKI_MASTER_KEY || "").trim() ||
    (process.env.NEKI_ADMIN_PASSWORD || "").trim() ||
    "neki-ephemeral-local-secret";
  return createHash("sha256").update("neki-atrest-v1:" + raw).digest();
}

export async function ensureMasterKey(db: DbClient): Promise<Buffer> {
  const envKey = (process.env.NEKI_MASTER_KEY || "").trim();
  if (envKey.length >= 16) {
    masterSecretKey = createHash("sha256").update("neki-atrest-v1:" + envKey).digest();
    return masterSecretKey;
  }
  const existing = await db.query<{ val: string }>(
    "select val from platform_config where key='master_key_v1' limit 1",
  );
  if (existing.rows[0]?.val) {
    masterSecretKey = createHash("sha256")
      .update("neki-atrest-v1:" + existing.rows[0].val)
      .digest();
    return masterSecretKey;
  }
  const generated = randomBytes(32).toString("hex");
  await db.query(
    `insert into platform_config(key, val, updated_at)
     values('master_key_v1', $1, $2)
     on conflict(key) do nothing`,
    [generated, Date.now()],
  );
  const reread = await db.query<{ val: string }>(
    "select val from platform_config where key='master_key_v1' limit 1",
  );
  const finalSecret = reread.rows[0]?.val || generated;
  masterSecretKey = createHash("sha256").update("neki-atrest-v1:" + finalSecret).digest();
  return masterSecretKey;
}

export function encryptSecretAtRest(plaintext: string): string {
  const clean = String(plaintext || "");
  if (!clean || clean.startsWith("enc$v1$")) return clean;
  const key = masterSecretKey || getFallbackSecretKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(clean, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc$v1$${iv.toString("hex")}$${tag.toString("hex")}$${ct.toString("hex")}`;
}

export function decryptSecretAtRest(stored: string): string {
  const val = String(stored || "");
  if (!val || !val.startsWith("enc$v1$")) return val;
  const parts = val.split("$");
  if (parts.length !== 5) return "";
  try {
    const [, , ivHex, tagHex, ctHex] = parts;
    const keys = [masterSecretKey, getFallbackSecretKey()].filter(
      (k): k is Buffer => Boolean(k),
    );
    for (const key of keys) {
      try {
        const decipher = createDecipheriv(
          "aes-256-gcm",
          key,
          Buffer.from(ivHex, "hex"),
        );
        decipher.setAuthTag(Buffer.from(tagHex, "hex"));
        const plain = Buffer.concat([
          decipher.update(Buffer.from(ctHex, "hex")),
          decipher.final(),
        ]);
        return plain.toString("utf8");
      } catch {
        // Try fallback key cleanly if masterSecretKey changed
      }
    }
    return "";
  } catch {
    return "";
  }
}

export const legacyHash = (v: string) =>
  createHash("sha256").update("neki:" + v).digest("hex");

function hashOtpCode(code: string): string {
  const salt = randomBytes(16).toString("hex");
  const digest = createHmac("sha256", salt)
    .update(String(code || "").trim())
    .digest("hex");
  return `otp$${salt}$${digest}`;
}

function verifyOtpChallengeHash(code: string, stored: string): boolean {
  if (!stored) return false;
  const clean = String(code || "").trim();
  if (stored.startsWith("otp$")) {
    const parts = stored.split("$");
    if (parts.length !== 3) return false;
    const [, salt, hex] = parts;
    const actual = createHmac("sha256", salt).update(clean).digest();
    const expected = Buffer.from(hex, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  const actual = Buffer.from(legacyHash(clean), "utf8");
  const expected = Buffer.from(stored, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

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

export const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

export function getIdleTimeoutMs(): number {
  const rawMs = Number(process.env.NEKI_IDLE_MS || 0);
  if (Number.isFinite(rawMs) && rawMs >= 50) return rawMs;
  const mins = Number(process.env.NEKI_IDLE_MINUTES || 2880);
  const clampedMins = Math.min(43200, Math.max(1, Number.isFinite(mins) ? mins : 2880));
  return clampedMins * 60 * 1000;
}

export async function getSession(
  db: DbClient,
  key: string,
  opts?: { touch?: boolean },
): Promise<Session | undefined> {
  if (!key) return undefined;
  const tokHash = hashSessionToken(key);
  const now = Date.now();
  const idleMs = getIdleTimeoutMs();
  const cached = sessionCache.get(tokHash);
  if (cached) {
    const prevActive = Number(cached.lastActive || cached.createdAt || 0);
    const idleExpired = prevActive > 0 && now - prevActive > idleMs;
    if (cached.expires > now && !idleExpired) {
      if (opts?.touch && now - prevActive >= 1000) {
        cached.lastActive = now;
        cached.expires = Math.max(cached.expires, now + idleMs);
        await db.query(
          "update user_sessions set data=$2::jsonb, expires=$3 where token=$1",
          [tokHash, JSON.stringify(cached), cached.expires],
        );
      }
      return cached;
    }
    sessionCache.delete(tokHash);
  }
  const res = await db.query<{ kind: string; data: Session; expires: any }>(
    "select kind, data, expires from user_sessions where token=$1",
    [tokHash],
  );
  const row = res.rows[0];
  if (!row) return undefined;
  const prevExpires = Number(row.expires);
  const lastActive = Number(row.data?.lastActive || row.data?.createdAt || 0);
  const idleExpired = lastActive > 0 && now - lastActive > idleMs;
  if (prevExpires <= now || idleExpired) {
    await db.query("delete from user_sessions where token=$1", [tokHash]);
    return undefined;
  }
  const nextActive = opts?.touch ? now : lastActive || now;
  const nextExpires = opts?.touch
    ? Math.max(prevExpires, now + idleMs)
    : prevExpires;
  const sess: Session = {
    ...row.data,
    expires: nextExpires,
    lastActive: nextActive,
  };
  sessionCache.set(tokHash, sess);
  if (opts?.touch && now - lastActive >= 1000) {
    await db.query(
      "update user_sessions set data=$2::jsonb, expires=$3 where token=$1",
      [tokHash, JSON.stringify(sess), nextExpires],
    );
  }
  return sess;
}

export async function saveSession(
  db: DbClient,
  key: string,
  session: Session,
): Promise<void> {
  const tokHash = hashSessionToken(key);
  const subject =
    session.subject ||
    (session.kind === "admin"
      ? `admin:${session.adminId || "adm_primary"}`
      : session.kind === "merchant"
        ? `merchant:${session.storeId || "pooja"}`
        : `customer:${session.user?.phone || ""}`);
  const now = Date.now();
  const enriched: Session = {
    ...session,
    subject,
    createdAt: session.createdAt || now,
    lastActive: session.lastActive || now,
  };
  sessionCache.set(tokHash, enriched);
  await db.query(
    `insert into user_sessions(token, kind, subject, data, expires, created_at)
     values($1,$2,$3,$4::jsonb,$5,$6)
     on conflict(token) do update set kind=excluded.kind, subject=excluded.subject, data=excluded.data, expires=excluded.expires`,
    [
      tokHash,
      enriched.kind,
      subject,
      JSON.stringify(enriched),
      enriched.expires,
      enriched.createdAt,
    ],
  );
}

export async function deleteSession(db: DbClient, key: string): Promise<void> {
  if (!key) return;
  const tokHash = hashSessionToken(key);
  sessionCache.delete(tokHash);
  await db.query("delete from user_sessions where token=$1", [tokHash]);
}

export async function revokeMerchantMemberSessions(
  db: DbClient,
  storeId: string,
  memberId: string,
): Promise<number> {
  if (!storeId || !memberId) return 0;
  for (const [tokHash, sess] of sessionCache.entries()) {
    if (sess.kind === "merchant" && sess.storeId === storeId && sess.memberId === memberId) {
      sessionCache.delete(tokHash);
    }
  }
  const res = await db.query(
    "delete from user_sessions where kind='merchant' and data->>'storeId'=$1 and data->>'memberId'=$2",
    [storeId, memberId],
  );
  return res.rowCount || 0;
}

export async function revokeSessionsBySubject(
  db: DbClient,
  subject: string,
): Promise<number> {
  if (!subject) return 0;
  for (const [tok, sess] of sessionCache.entries()) {
    if (sess.subject === subject) sessionCache.delete(tok);
  }
  const res = await db.query(
    "delete from user_sessions where subject=$1",
    [subject],
  );
  return res.rowCount || 0;
}

export function assertStrongPassword(password: string, label = "Password"): void {
  const pw = String(password || "");
  check(
    pw.length >= 8 &&
      pw.length <= 64 &&
      /[A-Z]/.test(pw) &&
      /[a-z]/.test(pw) &&
      /[0-9]/.test(pw) &&
      /[^A-Za-z0-9]/.test(pw),
    `${label} must be 8+ characters with uppercase, lowercase, number, and symbol (e.g. @#!)`,
  );
}

export function assertStrongPin(pin: string): void {
  const p = String(pin || "").trim();
  check(/^\d{4,6}$/.test(p), "PIN must be 4–6 digits");
  const isRepeat = /^(\d)\1+$/.test(p);
  const seqAsc = "0123456789".includes(p);
  const seqDesc = "9876543210".includes(p);
  check(
    !isRepeat && !seqAsc && !seqDesc,
    "Choose a stronger PIN (avoid 0000, 1234, or repeated digits)",
  );
}

const LOCK_THRESHOLD = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

export async function assertNotLocked(db: DbClient, key: string): Promise<void> {
  const res = await db.query<{ fails: number; locked_until: any }>(
    "select fails, locked_until from login_lockouts where key=$1",
    [key],
  );
  const row = res.rows[0];
  if (!row) return;
  const until = Number(row.locked_until || 0);
  if (until > Date.now()) {
    const mins = Math.max(1, Math.ceil((until - Date.now()) / 60000));
    check(
      false,
      `Account temporarily locked after ${LOCK_THRESHOLD} failed attempts. Try again in ${mins} min.`,
    );
  }
}

export async function recordAuthFailure(
  db: DbClient,
  key: string,
): Promise<{ fails: number; locked: boolean }> {
  const now = Date.now();
  const res = await db.query<{ fails: number; locked_until: any; last_fail: any }>(
    "select fails, locked_until, last_fail from login_lockouts where key=$1",
    [key],
  );
  const prev = res.rows[0];
  const expired =
    prev &&
    ((Number(prev.locked_until) > 0 && Number(prev.locked_until) <= now) ||
      now - Number(prev.last_fail) > 30 * 60 * 1000);
  const nextFails = expired ? 1 : Number(prev?.fails || 0) + 1;
  const locked = nextFails >= LOCK_THRESHOLD;
  const lockedUntil = locked ? now + LOCK_DURATION_MS : 0;
  await db.query(
    `insert into login_lockouts(key, fails, locked_until, last_fail)
     values($1,$2,$3,$4)
     on conflict(key) do update set fails=excluded.fails, locked_until=excluded.locked_until, last_fail=excluded.last_fail`,
    [key, nextFails, lockedUntil, now],
  );
  return { fails: nextFails, locked };
}

export async function clearAuthFailure(db: DbClient, key: string): Promise<void> {
  await db.query("delete from login_lockouts where key=$1", [key]);
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecret(): string {
  const bytes = randomBytes(20);
  let out = "";
  let bits = 0;
  let val = 0;
  for (const b of bytes) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}

function decodeBase32(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  const out: number[] = [];
  let bits = 0;
  let val = 0;
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function buildTotpUri(accountLabel: string, secret: string): string {
  const label = encodeURIComponent(`NeKi:${accountLabel}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=NeKi&algorithm=SHA1&digits=6&period=30`;
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const cleanCode = String(code || "").trim();
  if (!/^\d{6}$/.test(cleanCode) || !secret) return false;
  const key = decodeBase32(secret);
  const nowStep = Math.floor(Date.now() / 30000);
  for (const drift of [-1, 0, 1]) {
    const stepBuf = Buffer.alloc(8);
    stepBuf.writeBigUInt64BE(BigInt(nowStep + drift));
    const digest = createHmac("sha1", key).update(stepBuf).digest();
    const offset = digest[digest.length - 1] & 0x0f;
    const bin =
      ((digest[offset] & 0x7f) << 24) |
      ((digest[offset + 1] & 0xff) << 16) |
      ((digest[offset + 2] & 0xff) << 8) |
      (digest[offset + 3] & 0xff);
    const otp = String(bin % 1000000).padStart(6, "0");
    if (
      timingSafeEqual(Buffer.from(otp, "utf8"), Buffer.from(cleanCode, "utf8"))
    ) {
      return true;
    }
  }
  return false;
}

function supabaseAuthConfig() {
  const url = (process.env.SUPABASE_URL || "").trim().replace(/\/$/, "");
  const anonKey = (process.env.SUPABASE_ANON_KEY || "").trim();
  return { enabled: Boolean(url && anonKey), url, anonKey };
}

function googleDirectConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || "").trim();
  return {
    enabled: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
  };
}

let cachedSupaGoogle: { val: boolean; at: number } | undefined;

export async function isSupabaseGoogleEnabled(): Promise<boolean> {
  const supa = supabaseAuthConfig();
  if (!supa.enabled || process.env.SUPABASE_GOOGLE_AUTH === "false") return false;
  if (cachedSupaGoogle && Date.now() - cachedSupaGoogle.at < 30000) {
    return cachedSupaGoogle.val;
  }
  try {
    const res = await fetch(`${supa.url}/auth/v1/settings`, {
      headers: { apikey: supa.anonKey },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return false;
    const data: any = await res.json();
    const enabled = Boolean(data?.external?.google);
    cachedSupaGoogle = { val: enabled, at: Date.now() };
    return enabled;
  } catch {
    return false;
  }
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
  const googleDirect = googleDirectConfig();
  const bird = birdSmsConfig();
  const demoOtp =
    !bird.enabled &&
    (process.env.AUTH_ALLOW_DEMO_OTP === "true" ||
      (process.env.NODE_ENV !== "production" &&
        process.env.AUTH_ALLOW_DEMO_OTP !== "false"));
  const googleOAuth =
    googleDirect.enabled ||
    (supa.enabled && process.env.SUPABASE_GOOGLE_AUTH !== "false");
  const storageMode = getStorageProvider();
  return {
    demoOtp,
    smsOtp: bird.enabled,
    emailOtp: supa.enabled,
    googleOAuth,
    passwordAuth: true,
    vapidPublicKey: getVapidPublicKey() || undefined,
    idleTimeoutMs: getIdleTimeoutMs(),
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
  const acc = await db.query<{ phone: string }>(
    "select phone from customer_accounts where phone=$1 limit 1",
    [phone],
  );
  if (!acc.rows[0]) {
    throw new NotRegisteredError(
      "Mobile number is not registered. Please create an account.",
    );
  }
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
    ["mobile:" + phone, phone, hashOtpCode(code), Date.now() + 300000],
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
  if (!verifyOtpChallengeHash(code, row.code_hash)) {
    await db.query("update otp_challenges set tries=tries+1 where id=$1", [
      challengeId,
    ]);
    check(false, "Invalid or expired verification code");
  }
  await db.query("delete from otp_challenges where id=$1", [challengeId]);
}

export async function resolveOtpUser(
  db: DbClient,
  phone: string,
  _fallbackName?: string,
): Promise<User> {
  const cleanPhone = String(phone || "").trim();
  const res = await db.query<{ phone: string; name: string }>(
    "select phone, name from customer_accounts where phone=$1 limit 1",
    [cleanPhone],
  );
  if (!res.rows[0]) {
    throw new NotRegisteredError(
      "Mobile number is not registered. Please create an account.",
    );
  }
  return { phone: res.rows[0].phone, name: res.rows[0].name };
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

export async function registerCustomerAccount(
  db: DbClient,
  body: {
    username?: string;
    email?: string;
    phone: string;
    name?: string;
    password: string;
    pin?: string;
  },
): Promise<User> {
  const phone = String(body.phone || "").trim();
  check(
    /^[6-9]\d{9}$/.test(phone),
    "Enter a valid 10-digit Indian mobile number",
  );
  const username = String(body.username || "")
    .trim()
    .toLowerCase();
  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  check(
    Boolean(username || email),
    "Enter a Username (User ID) or Email ID to create an account",
  );
  if (username) {
    check(
      /^[a-z0-9._-]{3,32}$/.test(username),
      "Username must be 3–32 letters, numbers, dot, _ or -",
    );
  }
  if (email) {
    check(
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
      "Enter a valid email address",
    );
  }
  const pw = String(body.password || "");
  assertStrongPassword(pw, "Password");
  const rawPin = String(body.pin || "").trim();
  if (rawPin) {
    assertStrongPin(rawPin);
  }

  const byPhone = await db.query<{ phone: string }>(
    "select phone from customer_accounts where phone=$1",
    [phone],
  );
  check(
    byPhone.rows.length === 0,
    "Account already exists for this mobile number. Please sign in.",
  );
  if (username) {
    const byUser = await db.query<{ phone: string }>(
      "select phone from customer_accounts where lower(username)=lower($1)",
      [username],
    );
    check(byUser.rows.length === 0, "Username is already taken");
  }
  if (email) {
    const byEmail = await db.query<{ phone: string }>(
      "select phone from customer_accounts where lower(email)=lower($1)",
      [email],
    );
    check(byEmail.rows.length === 0, "Email address is already registered");
  }

  const displayName = str(
    body.name || username || email.split("@")[0] || "Customer",
    60,
  );
  const now = Date.now();
  await db.query(
    `insert into customer_accounts(phone, name, username, email, password_hash, pin_hash, created_at, updated_at)
     values($1,$2,$3,$4,$5,$6,$7,$7)`,
    [
      phone,
      displayName,
      username || null,
      email || null,
      hashPassword(pw),
      rawPin ? hashPassword(rawPin) : null,
      now,
    ],
  );
  return { phone, name: displayName };
}

export async function loginWithIdentifierPassword(
  db: DbClient,
  body: { identifier: string; password: string },
): Promise<User> {
  const ident = String(body.identifier || "").trim();
  const pw = String(body.password || "");
  check(ident.length >= 3 && pw.length >= 1, "Enter User ID / Email / Phone and Password");
  const res = await db.query<{
    phone: string;
    name: string;
    password_hash: string | null;
  }>(
    `select phone, name, password_hash from customer_accounts
     where phone=$1 or lower(username)=lower($1) or lower(email)=lower($1)
     limit 1`,
    [ident],
  );
  const row = res.rows[0];
  if (!row) {
    throw new NotRegisteredError(
      "Account not registered. Please create an account.",
    );
  }
  check(
    row.password_hash && verifyPassword(pw, row.password_hash),
    "Wrong password for this account",
  );
  if (row.password_hash && !row.password_hash.startsWith("scrypt$")) {
    await db.query(
      "update customer_accounts set password_hash=$2, updated_at=$3 where phone=$1",
      [row.phone, hashPassword(pw), Date.now()],
    );
  }
  return { phone: row.phone, name: row.name };
}

export async function getCustomerTotpSecret(
  db: DbClient,
  phone: string,
): Promise<string | undefined> {
  const res = await db.query<{ totp_secret: string | null }>(
    "select totp_secret from customer_accounts where phone=$1 limit 1",
    [String(phone || "").trim()],
  );
  const raw = res.rows[0]?.totp_secret;
  return raw ? decryptSecretAtRest(raw) : undefined;
}

export async function loginCustomerWithTotp(
  db: DbClient,
  body: { identifier: string; code: string },
): Promise<User> {
  const ident = String(body.identifier || "").trim();
  check(ident.length >= 3, "Enter your Phone number, Email ID, or User ID");
  const res = await db.query<{
    phone: string;
    name: string;
    totp_secret: string | null;
  }>(
    `select phone, name, totp_secret from customer_accounts
     where phone=$1 or lower(username)=lower($1) or lower(email)=lower($1)
     limit 1`,
    [ident],
  );
  const row = res.rows[0];
  if (!row) {
    throw new NotRegisteredError(
      "Account not registered. Please create an account.",
    );
  }
  const secret = row.totp_secret ? decryptSecretAtRest(row.totp_secret) : "";
  check(
    secret,
    "Authenticator 2FA is not enabled on this account yet. Sign in with Password, PIN, or OTP first and enable 2FA in My account.",
  );
  check(
    verifyTotpCode(secret, String(body.code || "")),
    "Invalid 6-digit 2FA Authenticator code",
  );
  return { phone: row.phone, name: row.name };
}

export async function loginWithPhonePin(
  db: DbClient,
  body: { phone: string; pin: string },
): Promise<User> {
  const phone = String(body.phone || "").trim();
  const pin = String(body.pin || "").trim();
  check(/^[6-9]\d{9}$/.test(phone), "Enter a valid 10-digit mobile number");
  check(/^\d{4,6}$/.test(pin), "Enter a valid 4–6 digit PIN");
  const res = await db.query<{
    phone: string;
    name: string;
    pin_hash: string | null;
    password_hash: string | null;
  }>(
    "select phone, name, pin_hash, password_hash from customer_accounts where phone=$1 limit 1",
    [phone],
  );
  const row = res.rows[0];
  if (!row) {
    throw new NotRegisteredError(
      "Mobile number is not registered. Please create an account.",
    );
  }
  const matched =
    (row.pin_hash && verifyPassword(pin, row.pin_hash)) ||
    (!row.pin_hash &&
      row.password_hash &&
      verifyPassword(pin, row.password_hash));
  check(matched, "Wrong PIN for this mobile number");
  if (row.pin_hash && !row.pin_hash.startsWith("scrypt$")) {
    await db.query(
      "update customer_accounts set pin_hash=$2, updated_at=$3 where phone=$1",
      [row.phone, hashPassword(pin), Date.now()],
    );
  }
  return { phone: row.phone, name: row.name };
}

export async function sendSupabaseEmailOtp(
  db: DbClient,
  email: string,
): Promise<void> {
  const supa = supabaseAuthConfig();
  check(supa.enabled, "Email login requires SUPABASE_URL & SUPABASE_ANON_KEY");
  const cleanEmail = String(email || "").trim().toLowerCase();
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail), "Enter a valid email address");
  const acc = await db.query<{ phone: string }>(
    "select phone from customer_accounts where lower(email)=lower($1) limit 1",
    [cleanEmail],
  );
  if (!acc.rows[0]) {
    throw new NotRegisteredError(
      "Email address is not registered. Please create an account.",
    );
  }
  const res = await fetch(`${supa.url}/auth/v1/otp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supa.anonKey,
    },
    body: JSON.stringify({ email: cleanEmail, create_user: false }),
    signal: AbortSignal.timeout(10000),
  });
  check(res.ok, "Could not send email verification code");
}

export async function verifySupabaseEmailOtp(
  db: DbClient,
  body: { email: string; code: string; phone?: string; name?: string },
): Promise<User> {
  const supa = supabaseAuthConfig();
  check(supa.enabled, "Email login requires SUPABASE_URL & SUPABASE_ANON_KEY");
  const cleanEmail = String(body.email || "").trim().toLowerCase();
  const phone = String(body.phone || "").trim();
  check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail), "Enter a valid email address");
  if (phone) {
    check(/^[6-9]\d{9}$/.test(phone), "Enter a valid 10-digit Indian mobile number");
  }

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

  const existing = await db.query<{ phone: string; name: string }>(
    "select phone, name from customer_accounts where lower(email)=lower($1) or supabase_uid=$2 limit 1",
    [cleanEmail, String(supaUser.id)],
  );
  if (existing.rows[0]) {
    await db.query(
      "update customer_accounts set supabase_uid=coalesce(supabase_uid,$2), updated_at=$3 where phone=$1",
      [existing.rows[0].phone, String(supaUser.id), Date.now()],
    );
    return { phone: existing.rows[0].phone, name: existing.rows[0].name };
  }

  check(
    /^[6-9]\d{9}$/.test(phone),
    "No account registered with this email yet. Click 'Create account' first.",
  );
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
  // Handle Direct Google OAuth pending completion tokens ("goog_...")
  if (accessToken.startsWith("goog_")) {
    const ch = await db.query<{ target: string; expires: any }>(
      "select target, expires from otp_challenges where id=$1 and channel='google_pending' limit 1",
      [accessToken],
    );
    const row = ch.rows[0];
    check(
      row && Number(row.expires) > Date.now(),
      "Google sign-in session expired. Please try again.",
    );
    const info = JSON.parse(row.target) as {
      uid: string;
      email?: string;
      name?: string;
    };
    const cleanPhone = String(phone || "").trim();
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      return {
        needsPhone: true,
        email: info.email,
        suggestedName: info.name || "Customer",
      };
    }
    await db.query("delete from otp_challenges where id=$1", [accessToken]);
    const user = await upsertCustomerFromOAuth(db, {
      supabaseUid: info.uid,
      email: info.email,
      phone: cleanPhone,
      name: name || info.name || "Customer",
    });
    return { user };
  }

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

  const email = String(supaUser.email || "").trim().toLowerCase();
  const byUid = await db.query<{ phone: string; name: string }>(
    "select phone, name from customer_accounts where supabase_uid=$1 or ($2 <> '' and lower(email)=lower($2)) limit 1",
    [uid, email],
  );
  if (byUid.rows[0]) {
    await db.query(
      "update customer_accounts set supabase_uid=coalesce(supabase_uid,$2), updated_at=$3 where phone=$1",
      [byUid.rows[0].phone, uid, Date.now()],
    );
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

export async function resolveGoogleOAuthStart(origin: string): Promise<{
  mode: "direct" | "supabase" | "unconfigured";
  url?: string;
  state?: string;
}> {
  const direct = googleDirectConfig();
  const cleanOrigin = origin.replace(/\/$/, "");
  if (direct.enabled) {
    const oauthState = token();
    const params = new URLSearchParams({
      client_id: direct.clientId,
      redirect_uri: `${cleanOrigin}/api/auth/google/callback`,
      response_type: "code",
      scope: "openid email profile",
      prompt: "select_account",
      state: oauthState,
    });
    return {
      mode: "direct",
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      state: oauthState,
    };
  }
  if (await isSupabaseGoogleEnabled()) {
    return {
      mode: "supabase",
      url: buildSupabaseGoogleAuthUrl(cleanOrigin),
    };
  }
  return { mode: "unconfigured" };
}

export async function completeDirectGoogleCallback(
  db: DbClient,
  input: { code: string; origin: string },
): Promise<{ user?: User; pendingToken?: string }> {
  const direct = googleDirectConfig();
  check(direct.enabled, "Google OAuth client not configured");
  const redirectUri = `${input.origin.replace(/\/$/, "")}/api/auth/google/callback`;
  const tokRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: input.code,
      client_id: direct.clientId,
      client_secret: direct.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(10000),
  });
  check(tokRes.ok, "Could not exchange Google authorization code");
  const tokJson: any = await tokRes.json();
  check(tokJson?.access_token, "Missing Google access token");

  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokJson.access_token}` },
    signal: AbortSignal.timeout(10000),
  });
  check(infoRes.ok, "Could not fetch Google profile");
  const info: any = await infoRes.json();
  check(info?.sub && info?.email, "Incomplete Google account details");

  const uid = "google:" + String(info.sub);
  const email = String(info.email).trim().toLowerCase();
  const displayName = String(info.name || email.split("@")[0] || "Customer").slice(0, 60);

  const existing = await db.query<{ phone: string; name: string }>(
    "select phone, name from customer_accounts where supabase_uid=$1 or lower(email)=lower($2) limit 1",
    [uid, email],
  );
  if (existing.rows[0]) {
    await db.query(
      "update customer_accounts set supabase_uid=coalesce(supabase_uid,$2), updated_at=$3 where phone=$1",
      [existing.rows[0].phone, uid, Date.now()],
    );
    return { user: { phone: existing.rows[0].phone, name: existing.rows[0].name } };
  }

  const pendingToken = "goog_" + token().slice(0, 14);
  await db.query(
    `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
     values($1,$2,'google_pending','ok',0,$3)`,
    [
      pendingToken,
      JSON.stringify({ uid, email, name: displayName }),
      Date.now() + 600000,
    ],
  );
  return { pendingToken };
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

export type PlatformAdmin = {
  id: string;
  username: string;
  name: string;
  role: "SuperAdmin" | "Admin";
  hasTotp?: boolean;
  totpSecret?: string;
  active: boolean;
  createdAt: number;
};

export async function authenticatePlatformAdmin(
  db: DbClient,
  username: string | undefined,
  password: string,
): Promise<PlatformAdmin | undefined> {
  const cleanUser = String(username || "")
    .trim()
    .toLowerCase();
  const res = cleanUser
    ? await db.query(
        "select * from platform_admins where lower(username)=lower($1) and active=true limit 1",
        [cleanUser],
      )
    : await db.query(
        "select * from platform_admins where id='adm_primary' and active=true limit 1",
      );
  const r: any = res.rows[0];
  if (!r || !verifyPassword(String(password || ""), String(r.password_hash || ""))) {
    return undefined;
  }
  if (!String(r.password_hash || "").startsWith("scrypt$")) {
    await db.query(
      "update platform_admins set password_hash=$2 where id=$1",
      [r.id, hashPassword(String(password || ""))],
    );
  }
  const adminTotp = r.totp_secret ? decryptSecretAtRest(String(r.totp_secret)) : undefined;
  return {
    id: r.id,
    username: r.username,
    name: r.name,
    role: r.role === "SuperAdmin" ? "SuperAdmin" : "Admin",
    hasTotp: Boolean(adminTotp),
    totpSecret: adminTotp,
    active: Boolean(r.active),
    createdAt: Number(r.created_at),
  };
}

export async function authenticatePlatformAdminWithTotp(
  db: DbClient,
  username: string | undefined,
  code: string,
): Promise<{
  status: "ok" | "not_found" | "not_enabled" | "invalid";
  admin?: PlatformAdmin;
}> {
  const cleanUser = String(username || "")
    .trim()
    .toLowerCase();
  const res = cleanUser
    ? await db.query(
        "select * from platform_admins where lower(username)=lower($1) and active=true limit 1",
        [cleanUser],
      )
    : await db.query(
        "select * from platform_admins where id='adm_primary' and active=true limit 1",
      );
  const r: any = res.rows[0];
  if (!r) return { status: "not_found" };
  if (!r.totp_secret) return { status: "not_enabled" };
  const adminTotp = decryptSecretAtRest(String(r.totp_secret));
  if (!adminTotp || !verifyTotpCode(adminTotp, String(code || ""))) {
    return { status: "invalid" };
  }
  return {
    status: "ok",
    admin: {
      id: r.id,
      username: r.username,
      name: r.name,
      role: r.role === "SuperAdmin" ? "SuperAdmin" : "Admin",
      hasTotp: true,
      totpSecret: adminTotp,
      active: Boolean(r.active),
      createdAt: Number(r.created_at),
    },
  };
}

export async function listPlatformAdmins(db: DbClient): Promise<PlatformAdmin[]> {
  const res = await db.query(
    "select id, username, name, role, totp_secret, active, created_at from platform_admins order by created_at asc",
  );
  return res.rows.map((r: any) => ({
    id: r.id,
    username: r.username,
    name: r.name,
    role: r.role === "SuperAdmin" ? "SuperAdmin" : "Admin",
    hasTotp: Boolean(r.totp_secret),
    active: Boolean(r.active),
    createdAt: Number(r.created_at),
  }));
}

export async function upsertPlatformAdmin(
  db: DbClient,
  actorRole: string | undefined,
  body: any,
): Promise<{ id: string }> {
  check(
    actorRole === "SuperAdmin",
    "Only the primary Platform Owner (SuperAdmin) can manage admin accounts",
  );
  const username = String(body.username || "")
    .trim()
    .toLowerCase();
  check(
    /^[a-z0-9._-]{3,32}$/.test(username),
    "Admin ID must be 3–32 letters, numbers, dot, _ or -",
  );
  const name = str(body.name || username, 60);
  const role = body.role === "SuperAdmin" ? "SuperAdmin" : "Admin";
  const active = body.active !== false;
  const existingRes = await db.query<{ id: string; role: string }>(
    "select id, role from platform_admins where lower(username)=lower($1) limit 1",
    [username],
  );
  const existing = existingRes.rows[0];
  const pw = body.password ? String(body.password) : "";
  if (pw || !existing) {
    assertStrongPassword(pw, "Admin password");
  }
  if (existing) {
    check(
      !(existing.id === "adm_primary" && (!active || role !== "SuperAdmin")),
      "Primary platform owner cannot be disabled or downgraded",
    );
    if (pw) {
      await db.query(
        "update platform_admins set name=$2, role=$3, active=$4, password_hash=$5, password_custom=true where id=$1",
        [existing.id, name, role, active, hashPassword(pw)],
      );
    } else {
      await db.query(
        "update platform_admins set name=$2, role=$3, active=$4 where id=$1",
        [existing.id, name, role, active],
      );
    }
    return { id: existing.id };
  }
  const id = "adm_" + token().slice(0, 10);
  await db.query(
    `insert into platform_admins(id, username, name, role, password_hash, active, created_at)
     values($1,$2,$3,$4,$5,$6,$7)`,
    [id, username, name, role, hashPassword(pw), active, Date.now()],
  );
  return { id };
}

function allowDemoChallenge(): boolean {
  const bird = birdSmsConfig();
  return (
    !bird.enabled &&
    (process.env.AUTH_ALLOW_DEMO_OTP === "true" ||
      (process.env.NODE_ENV !== "production" &&
        process.env.AUTH_ALLOW_DEMO_OTP !== "false"))
  );
}

function maskPhoneOrEmail(val: string): string {
  if (!val) return "account";
  if (val.includes("@")) {
    const [u, d] = val.split("@");
    return `${u.slice(0, 2)}***@${d}`;
  }
  return val.length >= 4 ? `******${val.slice(-4)}` : val;
}

export async function requestPasswordReset(
  db: DbClient,
  input: {
    role: "customer" | "merchant" | "admin";
    identifier?: string;
    storeId?: string;
    phone?: string;
    username?: string;
  },
): Promise<{
  resetId: string;
  method: "totp" | "otp";
  targetLabel: string;
  actorId: string;
  storeId: string;
  code?: string;
}> {
  const code = String(randomInt(100000, 1000000));
  const bird = birdSmsConfig();
  const demo = allowDemoChallenge();
  const now = Date.now();

  if (input.role === "customer") {
    const ident = String(input.identifier || "").trim();
    check(ident.length >= 3, "Enter your Phone number, User ID, or Email ID");
    const res = await db.query<{
      phone: string;
      name: string;
      username: string | null;
      email: string | null;
      totp_secret: string | null;
    }>(
      `select phone, name, username, email, totp_secret from customer_accounts
       where phone=$1 or lower(username)=lower($1) or lower(email)=lower($1)
       limit 1`,
      [ident],
    );
    const acc = res.rows[0];
    check(acc, "No customer account found matching that Phone, User ID, or Email");
    if (acc.totp_secret) {
      return {
        resetId: "totp",
        method: "totp",
        targetLabel: "Authenticator App (2FA)",
        actorId: acc.phone,
        storeId: "platform",
      };
    }
    check(
      bird.enabled || demo,
      "SMS recovery is not configured on this server. Sign in with Email OTP or contact shop support.",
    );
    if (bird.enabled && /^[6-9]\d{9}$/.test(acc.phone)) {
      await sendBirdSmsOtp(acc.phone, code);
    }
    const resetId = "pwr_" + token().slice(0, 12);
    await db.query(
      `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
       values($1,$2,'pw_reset:customer',$3,0,$4)`,
      [resetId, acc.phone, hashOtpCode(code), now + 600000],
    );
    return {
      resetId,
      method: "otp",
      targetLabel: maskPhoneOrEmail(acc.phone),
      actorId: acc.phone,
      storeId: "platform",
      ...(demo ? { code } : {}),
    };
  }

  if (input.role === "merchant") {
    const storeId = String(input.storeId || "pooja").trim();
    const staffPhone = String(input.phone || "").trim();
    const res = staffPhone
      ? await db.query<{
          id: string;
          phone: string;
          name: string;
          role: string;
          totp_secret: string | null;
        }>(
          "select id, phone, name, role, totp_secret from store_memberships where store_id=$1 and phone=$2 and active=true limit 1",
          [storeId, staffPhone],
        )
      : await db.query<{
          id: string;
          phone: string;
          name: string;
          role: string;
          totp_secret: string | null;
        }>(
          "select id, phone, name, role, totp_secret from store_memberships where store_id=$1 and role='Owner' and active=true order by created_at asc limit 1",
          [storeId],
        );
    const member = res.rows[0];
    check(member, "Active store owner or staff member not found for this shop");
    if (member.totp_secret) {
      return {
        resetId: "totp",
        method: "totp",
        targetLabel: "Authenticator App (2FA)",
        actorId: `${member.name} (${member.phone})`,
        storeId,
      };
    }
    const resetId = "pwr_" + token().slice(0, 12);
    await db.query(
      `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
       values($1,$2,'pw_reset:merchant',$3,0,$4)`,
      [resetId, `${storeId}:${member.id}`, hashOtpCode(code), now + 600000],
    );
    if (
      bird.enabled &&
      /^[6-9]\d{9}$/.test(member.phone) &&
      member.phone !== "9999999999"
    ) {
      await sendBirdSmsOtp(member.phone, code);
    }
    if (demo) {
      console.warn(
        `[COMPLIANCE-RESET] Merchant reset code for store=${storeId} (${member.name}): ${code}`,
      );
    }
    return {
      resetId,
      method: "otp",
      targetLabel: maskPhoneOrEmail(member.phone),
      actorId: `${member.name} (${member.phone})`,
      storeId,
      ...(demo ? { code } : {}),
    };
  }

  // Platform Admin
  const uname = String(input.username || "").trim().toLowerCase();
  const res = uname
    ? await db.query<{
        id: string;
        username: string;
        name: string;
        totp_secret: string | null;
      }>(
        "select id, username, name, totp_secret from platform_admins where lower(username)=lower($1) and active=true limit 1",
        [uname],
      )
    : await db.query<{
        id: string;
        username: string;
        name: string;
        totp_secret: string | null;
      }>(
        "select id, username, name, totp_secret from platform_admins where id='adm_primary' and active=true limit 1",
      );
  const adminRow = res.rows[0];
  check(adminRow, "Active Platform Admin ID not found");
  if (adminRow.totp_secret) {
    return {
      resetId: "totp",
      method: "totp",
      targetLabel: "Admin Authenticator App (2FA)",
      actorId: adminRow.username,
      storeId: "platform",
    };
  }
  const resetId = "pwr_" + token().slice(0, 12);
  await db.query(
    `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
     values($1,$2,'pw_reset:admin',$3,0,$4)`,
    [resetId, adminRow.id, hashOtpCode(code), now + 600000],
  );
  if (demo) {
    console.warn(
      `[ADMIN-RECOVERY] Emergency Platform Admin recovery code for @${adminRow.username}: ${code}`,
    );
  }
  return {
    resetId,
    method: "otp",
    targetLabel: "Platform Recovery Log",
    actorId: adminRow.username,
    storeId: "platform",
    ...(demo ? { code } : {}),
  };
}

async function consumeChallengeCode(
  db: DbClient,
  resetId: string,
  expectedChannel: string,
  code: string,
): Promise<string> {
  const res = await db.query<{
    target: string;
    channel: string;
    code_hash: string;
    tries: number;
    expires: any;
  }>(
    "select target, channel, code_hash, tries, expires from otp_challenges where id=$1",
    [resetId],
  );
  const row = res.rows[0];
  check(
    row &&
      row.channel === expectedChannel &&
      Number(row.expires) > Date.now() &&
      Number(row.tries) < 5,
    "Invalid or expired reset code. Request a new reset code.",
  );
  if (!verifyOtpChallengeHash(code, row.code_hash)) {
    await db.query("update otp_challenges set tries=tries+1 where id=$1", [
      resetId,
    ]);
    check(false, "Wrong reset verification code");
  }
  await db.query("delete from otp_challenges where id=$1", [resetId]);
  return row.target;
}

export async function completePasswordReset(
  db: DbClient,
  input: {
    role: "customer" | "merchant" | "admin";
    resetId: string;
    code: string;
    newPassword: string;
    newPin?: string;
    identifier?: string;
    storeId?: string;
    storeCode?: string;
    expectedStoreCode?: string;
    phone?: string;
    username?: string;
  },
): Promise<{
  actorId: string;
  storeId: string;
  revokedSessions: number;
}> {
  const newPw = String(input.newPassword || "");
  assertStrongPassword(newPw, "New password");

  if (input.role === "customer") {
    const cleanPin = String(input.newPin || "").trim();
    if (cleanPin) assertStrongPin(cleanPin);
    let phone = "";
    if (input.resetId === "totp") {
      const ident = String(input.identifier || "").trim();
      check(ident.length >= 3, "Enter your Phone, User ID, or Email ID");
      const cRes = await db.query<{ phone: string; totp_secret: string | null }>(
        `select phone, totp_secret from customer_accounts
         where phone=$1 or lower(username)=lower($1) or lower(email)=lower($1)
         limit 1`,
        [ident],
      );
      const cust = cRes.rows[0];
      const custSecret = cust?.totp_secret ? decryptSecretAtRest(cust.totp_secret) : "";
      check(cust && custSecret, "Customer 2FA Authenticator not active");
      check(
        verifyTotpCode(custSecret, String(input.code || "")),
        "Invalid 6-digit 2FA Authenticator code",
      );
      phone = cust.phone;
    } else {
      phone = await consumeChallengeCode(
        db,
        String(input.resetId || ""),
        "pw_reset:customer",
        String(input.code || ""),
      );
    }
    const accRes = await db.query<{
      phone: string;
      username: string | null;
      email: string | null;
    }>(
      "select phone, username, email from customer_accounts where phone=$1",
      [phone],
    );
    const acc = accRes.rows[0];
    check(acc, "Customer account not found");
    if (cleanPin) {
      await db.query(
        "update customer_accounts set password_hash=$2, pin_hash=$3, updated_at=$4 where phone=$1",
        [phone, hashPassword(newPw), hashPassword(cleanPin), Date.now()],
      );
    } else {
      await db.query(
        "update customer_accounts set password_hash=$2, updated_at=$3 where phone=$1",
        [phone, hashPassword(newPw), Date.now()],
      );
    }
    await clearAuthFailure(db, "cust:" + phone);
    await clearAuthFailure(db, "pin:" + phone);
    if (acc.username) await clearAuthFailure(db, "cust:" + acc.username.toLowerCase());
    if (acc.email) await clearAuthFailure(db, "cust:" + acc.email.toLowerCase());
    const revoked = await revokeSessionsBySubject(db, "customer:" + phone);
    return { actorId: phone, storeId: "platform", revokedSessions: revoked };
  }

  if (input.role === "merchant") {
    const storeId = String(input.storeId || "pooja").trim();
    if (input.expectedStoreCode) {
      check(
        String(input.storeCode || "").trim().toUpperCase() ===
          input.expectedStoreCode.trim().toUpperCase(),
        `Enter exact Store Code (${input.expectedStoreCode}) to authorize shop reset`,
      );
    }
    let memberId = "";
    let memberPhone = String(input.phone || "").trim();
    if (input.resetId === "totp") {
      const mRes = memberPhone
        ? await db.query<{ id: string; phone: string; totp_secret: string | null }>(
            "select id, phone, totp_secret from store_memberships where store_id=$1 and phone=$2 and active=true limit 1",
            [storeId, memberPhone],
          )
        : await db.query<{ id: string; phone: string; totp_secret: string | null }>(
            "select id, phone, totp_secret from store_memberships where store_id=$1 and role='Owner' and active=true order by created_at asc limit 1",
            [storeId],
          );
      const m = mRes.rows[0];
      const staffSecret = m?.totp_secret ? decryptSecretAtRest(m.totp_secret) : "";
      check(m && staffSecret, "Store 2FA Authenticator not active");
      check(
        verifyTotpCode(staffSecret, String(input.code || "")),
        "Invalid 6-digit 2FA Authenticator code",
      );
      memberId = m.id;
      memberPhone = m.phone;
    } else {
      const target = await consumeChallengeCode(
        db,
        String(input.resetId || ""),
        "pw_reset:merchant",
        String(input.code || ""),
      );
      const [tStore, tMem] = target.split(":");
      check(tStore === storeId && tMem, "Reset token does not match store");
      memberId = tMem;
    }
    await db.query(
      "update store_memberships set password_hash=$2, password_custom=true where id=$1 and store_id=$3",
      [memberId, hashPassword(newPw), storeId],
    );
    await clearAuthFailure(db, `merchant:${storeId}:owner`);
    if (memberPhone) {
      await clearAuthFailure(db, `merchant:${storeId}:${memberPhone}`);
    }
    const revoked = await revokeSessionsBySubject(db, "merchant:" + storeId);
    return {
      actorId: memberPhone || memberId,
      storeId,
      revokedSessions: revoked,
    };
  }

  // Platform Admin
  let adminRow:
    | { id: string; username: string; totp_secret: string | null }
    | undefined;
  const uname = String(input.username || "").trim().toLowerCase();
  if (input.resetId === "totp") {
    const aRes = uname
      ? await db.query<{ id: string; username: string; totp_secret: string | null }>(
          "select id, username, totp_secret from platform_admins where lower(username)=lower($1) and active=true limit 1",
          [uname],
        )
      : await db.query<{ id: string; username: string; totp_secret: string | null }>(
          "select id, username, totp_secret from platform_admins where id='adm_primary' and active=true limit 1",
        );
    adminRow = aRes.rows[0];
    const admSecret = adminRow?.totp_secret ? decryptSecretAtRest(adminRow.totp_secret) : "";
    check(adminRow && admSecret, "Admin 2FA Authenticator not active");
    check(
      verifyTotpCode(admSecret, String(input.code || "")),
      "Invalid 6-digit 2FA Authenticator code",
    );
  } else {
    const targetAdminId = await consumeChallengeCode(
      db,
      String(input.resetId || ""),
      "pw_reset:admin",
      String(input.code || ""),
    );
    const aRes = await db.query<{
      id: string;
      username: string;
      totp_secret: string | null;
    }>(
      "select id, username, totp_secret from platform_admins where id=$1 and active=true limit 1",
      [targetAdminId],
    );
    adminRow = aRes.rows[0];
    check(adminRow, "Platform admin account not found");
  }
  await db.query(
    "update platform_admins set password_hash=$2, password_custom=true where id=$1",
    [adminRow.id, hashPassword(newPw)],
  );
  await clearAuthFailure(db, "admin:" + adminRow.username.toLowerCase());
  await clearAuthFailure(db, "admin:adm_primary");
  const revoked = await revokeSessionsBySubject(db, "admin:" + adminRow.username);
  return {
    actorId: adminRow.username,
    storeId: "platform",
    revokedSessions: revoked,
  };
}

export async function changeAuthenticatedPassword(
  db: DbClient,
  input: {
    role: "customer" | "merchant" | "admin";
    subjectKey: string;
    storeId?: string;
    currentPassword?: string;
    newPassword: string;
    newPin?: string;
  },
): Promise<{ actorId: string; storeId: string; revokedSessions: number }> {
  const newPw = String(input.newPassword || "");
  assertStrongPassword(newPw, "New password");

  if (input.role === "customer") {
    const phone = input.subjectKey;
    const res = await db.query<{
      phone: string;
      password_hash: string | null;
      pin_hash: string | null;
    }>(
      "select phone, password_hash, pin_hash from customer_accounts where phone=$1",
      [phone],
    );
    const acc = res.rows[0];
    check(acc, "Account not found. Create an account or verify mobile first.");
    if (acc.password_hash || acc.pin_hash) {
      const cur = String(input.currentPassword || "");
      const ok =
        (acc.password_hash && verifyPassword(cur, acc.password_hash)) ||
        (acc.pin_hash && verifyPassword(cur, acc.pin_hash));
      check(ok, "Current password or PIN is incorrect");
    }
    const cleanPin = String(input.newPin || "").trim();
    if (cleanPin) assertStrongPin(cleanPin);
    if (cleanPin) {
      await db.query(
        "update customer_accounts set password_hash=$2, pin_hash=$3, updated_at=$4 where phone=$1",
        [phone, hashPassword(newPw), hashPassword(cleanPin), Date.now()],
      );
    } else {
      await db.query(
        "update customer_accounts set password_hash=$2, updated_at=$3 where phone=$1",
        [phone, hashPassword(newPw), Date.now()],
      );
    }
    const revoked = await revokeSessionsBySubject(db, "customer:" + phone);
    return { actorId: phone, storeId: "platform", revokedSessions: revoked };
  }

  if (input.role === "merchant") {
    const storeId = String(input.storeId || "pooja");
    const res = await db.query<{
      id: string;
      phone: string;
      password_hash: string;
    }>(
      "select id, phone, password_hash from store_memberships where id=$1 and store_id=$2 and active=true limit 1",
      [input.subjectKey, storeId],
    );
    const mem = res.rows[0];
    check(mem, "Staff membership not found");
    check(
      verifyPassword(String(input.currentPassword || ""), mem.password_hash),
      "Current merchant password is incorrect",
    );
    await db.query(
      "update store_memberships set password_hash=$2, password_custom=true where id=$1 and store_id=$3",
      [mem.id, hashPassword(newPw), storeId],
    );
    const revoked = await revokeSessionsBySubject(db, "merchant:" + storeId);
    return { actorId: mem.phone, storeId, revokedSessions: revoked };
  }

  const res = await db.query<{
    id: string;
    username: string;
    password_hash: string;
  }>(
    "select id, username, password_hash from platform_admins where lower(username)=lower($1) and active=true limit 1",
    [input.subjectKey],
  );
  const adm = res.rows[0];
  check(adm, "Admin account not found");
  check(
    verifyPassword(String(input.currentPassword || ""), adm.password_hash),
    "Current Admin password is incorrect",
  );
  await db.query(
    "update platform_admins set password_hash=$2, password_custom=true where id=$1",
    [adm.id, hashPassword(newPw)],
  );
  const revoked = await revokeSessionsBySubject(db, "admin:" + adm.username);
  return { actorId: adm.username, storeId: "platform", revokedSessions: revoked };
}
