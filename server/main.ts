import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import {
  ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  Controller,
  ExceptionFilter,
  Get,
  HttpException,
  Module,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { cats, hasCuratedLexiconMatch, scoreProductSearch, StaffRole, StoreStatus, User } from "../src/model";
import { DbClient } from "./pg-adapter";
import {
  deleteMedia,
  getMedia,
  getPublicProductPhotoUrl,
  putMedia,
} from "./storage";
import {
  buildStorePushEvents,
  dispatchPushEvents,
  getVapidPublicKey,
  hasPushSubscription,
  initPush,
  PushDispatch,
  PushRole,
  removePushSubscription,
  savePushSubscription,
  sendTestPushNotification,
} from "./push";
import {
  createRazorpayOrder,
  getRazorpayKeyId,
  isRazorpayEnabled,
  refundRazorpayPayment,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from "./payments";
import {
  runAdminOpsAgent,
  runCatalogIndexAgent,
  runCustomerMealAgent,
  runCustomerReorderAgent,
  runExpiryClearanceAgent,
  runMerchantRestockAgent,
  runPricingCopilotAgent,
  runQuoteBuilderAgent,
  runShopAssistantAgent,
  runSmartSearchAgent,
  runSubstitutionAgent,
  runSupportTriageAgent,
} from "./agents";
import { evaluateAllAiAgents } from "./ai-eval";
import {
  assertNotLocked,
  assertStrongPassword,
  authenticatePlatformAdmin,
  authenticatePlatformAdminWithTotp,
  buildSupabaseGoogleAuthUrl,
  buildTotpUri,
  changeAuthenticatedPassword,
  clearAuthFailure,
  completeDirectGoogleCallback,
  completePasswordReset,
  decryptSecretAtRest,
  deleteSession,
  encryptSecretAtRest,
  generateTotpSecret,
  getAuthCapabilities,
  getCustomerTotpSecret,
  getIdleTimeoutMs,
  getSession,
  hashPassword,
  issueMobileOtp,
  issueSessionToken,
  listPlatformAdmins,
  loginCustomerWithTotp,
  loginWithIdentifierPassword,
  loginWithPhonePin,
  NotRegisteredError,
  recordAuthFailure,
  registerCustomerAccount,
  registerOrLoginCustomerPassword,
  requestPasswordReset,
  resolveGoogleOAuthStart,
  resolveOtpUser,
  revokeSessionsBySubject,
  saveSession,
  sendSupabaseEmailOtp,
  Session,
  upsertPlatformAdmin,
  verifyMobileOtp,
  verifySupabaseEmailOtp,
  verifySupabaseJwt,
  verifyTotpCode,
} from "./auth";
import {
  backfillPasses,
  canStaffPerform,
  command,
  held,
  LedgerDraft,
  view,
  check,
  str,
  token,
} from "./shop";
import {
  authenticateStaff,
  authenticateStaffWithTotp,
  findStore,
  getCustomerProfile,
  getSubscription,
  initDatabase,
  listActiveLockouts,
  listApplications,
  listAudits,
  listBatches,
  listComplianceAlerts,
  listLedger,
  listMaintenanceStats,
  listMembers,
  listRestockAlerts,
  listStores,
  listSupportTickets,
  recordLedger,
  rowToStore,
  runDatabaseMaintenance,
  saveCustomerProfile,
  saveStoreDoc,
  StoreRecord,
} from "./db";
import {
  addInventoryBatch,
  applyPartner,
  approveApplication,
  auditedInspectStore,
  computeStatement,
  consumeBatchesFifo,
  createSupportTicket,
  disputeSupportTicket,
  discoverStores,
  rejectApplication,
  replySupportTicket,
  resolveComplianceAlert,
  setStoreStatus,
  toStoreSummary,
  updateSubscription,
  updateSupportTicket,
  upsertMember,
  writeAudit,
  writeCompliance,
} from "./platform";
import {
  enhanceAmazonStudioPhoto,
  scanListPhoto,
  scanProductInput,
} from "./scanner";
import {
  runMerchantVoiceCopilot,
  VoicePendingDraft,
  VoiceSessionFocus,
} from "./voice-agent";

process.env.NEKI_NO_DOTENV !== "1" &&
  process.loadEnvFile &&
  require("node:fs").existsSync(".env") &&
  process.loadEnvFile(".env");

const listeners = new Set<{ storeId: string; ip: string; res: Response }>();
const ssePerIp = new Map<string, number>();
let db: DbClient;
const defaultStaffPassword = process.env.NEKI_STAFF_PASSWORD || "neki-demo";
const adminPassword = process.env.NEKI_ADMIN_PASSWORD || "neki-admin";
const attempts = new Map<string, number[]>();
let revision = Date.now();

function stripPrototypeKeys(val: any, depth = 0): any {
  if (depth > 16 || val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map((x) => stripPrototypeKeys(x, depth + 1));
  const out: Record<string, any> = {};
  for (const key of Object.keys(val)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      continue;
    }
    out[key] = stripPrototypeKeys(val[key], depth + 1);
  }
  return out;
}

function isAllowedRasterImageDataUrl(val: unknown, maxLen: number): val is string {
  if (typeof val !== "string" || val.length <= 32 || val.length > maxLen) return false;
  const m = val.match(
    /^data:image\/(jpeg|jpg|png|webp|heic|heif|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i,
  );
  if (!m) return false;
  const kind = m[1].toLowerCase();
  const sampleB64 = m[2].replace(/[\r\n]/g, "").slice(0, 32);
  let head: Buffer;
  try {
    head = Buffer.from(sampleB64, "base64");
  } catch {
    return false;
  }
  if (head.length < 8) return false;
  if (kind === "jpeg" || kind === "jpg") {
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (kind === "png") {
    return (
      head[0] === 0x89 &&
      head[1] === 0x50 &&
      head[2] === 0x4e &&
      head[3] === 0x47 &&
      head[4] === 0x0d &&
      head[5] === 0x0a &&
      head[6] === 0x1a &&
      head[7] === 0x0a
    );
  }
  if (kind === "webp") {
    return (
      head.subarray(0, 4).toString("ascii") === "RIFF" &&
      head.length >= 12 &&
      head.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  if (kind === "gif") {
    const hdr = head.subarray(0, 6).toString("ascii");
    return hdr === "GIF87a" || hdr === "GIF89a";
  }
  // HEIC / HEIF ISO Base Media File Format ("ftyp")
  return head.length >= 8 && head.subarray(4, 8).toString("ascii") === "ftyp";
}

async function lockStoreForUpdate(
  tx: DbClient,
  storeId: string,
): Promise<StoreRecord | undefined> {
  const r = (
    await tx.query("select * from stores where id=$1 for update", [storeId])
  ).rows[0];
  return r ? rowToStore(r) : undefined;
}

function limit(key: string, max: number) {
  const now = Date.now();
  if (attempts.size > 5000) {
    for (const [k, list] of attempts) {
      const fresh = list.filter((x) => now - x < 60000);
      if (fresh.length) attempts.set(k, fresh);
      else attempts.delete(k);
    }
  }
  const times = (attempts.get(key) || []).filter((x) => now - x < 60000);
  check(times.length < max, "Too many attempts. Wait one minute.");
  times.push(now);
  attempts.set(key, times);
}

function csvCell(v: unknown): string {
  let s = String(v ?? "").replace(/[\r\n]+/g, " ");
  if (/^[=+\-@\t]/.test(s)) s = "'" + s;
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

@Catch()
class SafeApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === "string") {
        return res.status(status).json({ statusCode: status, message: body });
      }
      return res.status(status).json(body);
    }
    const label =
      exception instanceof Error ? exception.name : "UnhandledError";
    console.error(`[API-ERROR] ${label}`);
    return res
      .status(500)
      .json({ statusCode: 500, message: "Internal server error" });
  }
}

function cookieValue(req: Request, name: string) {
  return (
    req.headers.cookie
      ?.split("; ")
      .find((s) => s.startsWith(name + "="))
      ?.slice(name.length + 1) || ""
  );
}

function setSessionCookie(
  req: Request,
  res: Response,
  name: string,
  sessionId: string,
  maxAgeMs = getIdleTimeoutMs(),
) {
  const isHttps =
    req.secure || req.headers["x-forwarded-proto"] === "https";
  res.cookie(name, sessionId, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    maxAge: maxAgeMs,
  });
}

function resolveOrigin(req: Request) {
  const configured = (process.env.PUBLIC_ORIGIN || "").trim();
  if (configured) return configured.replace(/\/$/, "");
  const proto =
    (typeof req.headers["x-forwarded-proto"] === "string"
      ? req.headers["x-forwarded-proto"].split(",")[0].trim()
      : "") || req.protocol;
  const host = req.get("host") || "127.0.0.1:" + (process.env.PORT || 3177);
  return `${proto}://${host}`;
}

async function identity(req: Request, roleOverride?: string, touch = false) {
  const roleHeader = String(roleOverride || req.headers["x-neki"] || "customer");
  const mode =
    roleHeader === "admin"
      ? "admin"
      : roleHeader === "merchant"
        ? "merchant"
        : "customer";
  const cookie =
    mode === "admin"
      ? "neki_admin"
      : mode === "merchant"
        ? "neki_staff"
        : "neki_user";
  const key = cookieValue(req, cookie);
  const session = await getSession(db, key, { touch });
  const valid =
    session && session.expires > Date.now() && session.kind === mode;
  return {
    key,
    cookie,
    mode,
    staff: !!(valid && mode === "merchant"),
    admin: !!(valid && mode === "admin"),
    user: valid && mode === "customer" ? session.user : undefined,
    storeId: valid ? session.storeId : undefined,
    memberId: valid ? session.memberId : undefined,
    staffName: valid ? session.staffName : undefined,
    staffRole: valid ? session.staffRole : undefined,
    adminId: valid ? session.adminId : undefined,
    adminRole: valid ? session.adminRole : undefined,
  };
}

const fingerprint = (v: string) => createHash("sha256").update(v).digest("hex");

function notifyStore(storeId: string) {
  revision++;
  for (const listener of listeners) {
    if (listener.storeId === "all" || listener.storeId === storeId) {
      listener.res.write("data: sync\n\n");
    }
  }
}

async function resolveTargetStore(
  req: Request,
  idOrCode?: string,
  user?: User,
  staffStoreId?: string,
): Promise<StoreRecord> {
  const requested = (
    idOrCode ||
    String(req.query.store || req.headers["x-neki-store"] || "")
  ).trim();
  if (staffStoreId) {
    if (requested) {
      const explicit = await findStore(db, requested);
      check(
        explicit && explicit.id === staffStoreId,
        "Cross-store access denied",
      );
    }
    const staffStore = await findStore(db, staffStoreId);
    check(staffStore, "Store not found");
    return staffStore;
  }
  if (requested) {
    const found = await findStore(db, requested);
    if (found) return found;
  }
  if (user) {
    const profile = await getCustomerProfile(db, user.phone);
    if (profile.homeStoreId) {
      const home = await findStore(db, profile.homeStoreId);
      if (home) return home;
    }
  }
  const fallback = await findStore(db, "pooja");
  check(fallback, "Store unavailable");
  return fallback;
}

@Controller("api")
class Api {
  @Get("events") async events(@Req() req: Request, @Res() res: Response) {
    const ip = req.ip || "local";
    const activeForIp = ssePerIp.get(ip) || 0;
    if (activeForIp >= 25 || listeners.size >= 2000) {
      return res.status(429).send("Too many live connections");
    }
    const queryRole =
      typeof req.query.role === "string" ? req.query.role : undefined;
    const { staff, admin, user, storeId } = await identity(req, queryRole);
    let scopeStore = "all";
    if (staff && storeId) scopeStore = storeId;
    else if (!admin) {
      const store = await resolveTargetStore(req, undefined, user);
      scopeStore = store.id;
    }
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("Cache-Control", "no-store");
    res.flushHeaders();
    ssePerIp.set(ip, activeForIp + 1);
    const entry = { storeId: scopeStore, ip, res };
    listeners.add(entry);
    res.write("data: sync\n\n");
    const ping = setInterval(() => res.write(": ping\n\n"), 20000);
    res.on("close", () => {
      clearInterval(ping);
      listeners.delete(entry);
      const cur = ssePerIp.get(ip) || 0;
      if (cur <= 1) ssePerIp.delete(ip);
      else ssePerIp.set(ip, cur - 1);
    });
  }

  @Get("health") health() {
    return {
      ok: true,
      app: "nearbykiranam",
      mode: "platform",
      db: db?.kind || "starting",
    };
  }

  @Get("push/vapid") vapidKey() {
    return { publicKey: getVapidPublicKey() };
  }

  @Get("auth/google") async googleAuth(@Req() req: Request, @Res() res: Response) {
    try {
      const started = await resolveGoogleOAuthStart(resolveOrigin(req));
      if (started.mode === "direct" && started.url && started.state) {
        const isHttps =
          req.secure || req.headers["x-forwarded-proto"] === "https";
        res.cookie("neki_oauth_state", started.state, {
          httpOnly: true,
          sameSite: "lax",
          secure: isHttps,
          maxAge: 600000,
        });
        return res.redirect(started.url);
      }
      if (started.mode === "supabase" && started.url) {
        return res.redirect(started.url);
      }
      return res.redirect("/login?oauth=setup");
    } catch {
      return res.redirect("/login?oauth=setup");
    }
  }

  @Get("auth/google/callback") async googleCallback(
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const savedState = cookieValue(req, "neki_oauth_state");
    res.clearCookie("neki_oauth_state");
    if (req.query.error) {
      return res.redirect("/login?oauth=cancelled");
    }
    const reqState = String(req.query.state || "");
    const code = String(req.query.code || "");
    if (!savedState || !reqState || savedState !== reqState || !code) {
      return res.redirect("/login?oauth=failed");
    }
    try {
      const out = await completeDirectGoogleCallback(db, {
        code,
        origin: resolveOrigin(req),
      });
      if (out.user) {
        const sid = issueSessionToken();
        await saveSession(db, sid, {
          kind: "customer",
          subject: `customer:${out.user.phone}`,
          user: out.user,
          expires: Date.now() + getIdleTimeoutMs(),
        });
        setSessionCookie(req, res, "neki_user", sid);
        return res.redirect("/");
      }
      if (out.pendingToken) {
        return res.redirect(
          "/auth/callback#google_token=" + encodeURIComponent(out.pendingToken),
        );
      }
      return res.redirect("/login?oauth=failed");
    } catch {
      return res.redirect("/login?oauth=failed");
    }
  }

  @Get("stores") async stores(@Req() req: Request) {
    limit((req.ip || "local") + ":stores", 120);
    const query = String(req.query.q || "");
    const latRaw = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lngRaw = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const lat = Number.isFinite(latRaw) ? latRaw : undefined;
    const lng = Number.isFinite(lngRaw) ? lngRaw : undefined;
    return {
      stores: await discoverStores(db, { query, lat, lng }),
    };
  }

  @Post("apply") async apply(@Req() req: Request, @Body() body: any) {
    limit((req.ip || "local") + ":apply", 5);
    const appRes = await applyPartner(db, body);
    void dispatchPushEvents(db, [
      {
        role: "admin",
        payload: {
          title: `New Partner Application · ${str(body?.shopName || "Store", 60)}`,
          body: `${str(body?.locality || "", 50)} · Tap to review and approve.`,
          url: "/admin/?tab=Applications",
          tag: `adm-app-${appRes?.id || "new"}`,
          requireInteraction: true,
        },
      },
    ]);
    return appRes;
  }

  @Post("payments/razorpay/order") async razorpayOrder(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + ":rzp_order", 20);
    const id = await identity(req);
    check(id.mode === "customer" && id.user, "Sign in to pay online");
    const amountPaise = Number(body?.amountPaise);
    check(Number.isSafeInteger(amountPaise) && amountPaise >= 100);
    const target = await resolveTargetStore(req, body?.store, id.user).catch(
      () => undefined,
    );
    const notes: Record<string, string> = {};
    if (body?.orderId) {
      const ordId = str(body.orderId, 40);
      if (target) {
        const existing = target.doc.orders.find((o) => o.id === ordId);
        check(!existing || existing.user?.phone === id.user.phone, "Order ownership mismatch");
      }
      notes.neki_order_id = ordId;
    }
    if (target) {
      notes.store_id = target.id;
      notes.store_code = target.code;
    }
    return createRazorpayOrder(
      amountPaise,
      str(body?.receipt || "neki_" + token().slice(0, 8), 40),
      notes,
    );
  }

  @Post("payments/razorpay/webhook") async razorpayWebhook(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + ":rzp_webhook", 120);
    const secret = (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
    const sig = String(req.headers["x-razorpay-signature"] || "");
    const rawBody = (req as any).rawBody || JSON.stringify(body || {});
    if (secret) {
      check(
        verifyRazorpayWebhookSignature(rawBody, sig, secret),
        "Invalid webhook signature",
      );
    } else {
      check(
        process.env.NODE_ENV !== "production",
        "RAZORPAY_WEBHOOK_SECRET is required in production",
      );
    }
    const eventName = String(body?.event || "");
    const payEntity = body?.payload?.payment?.entity;
    const refundEntity = body?.payload?.refund?.entity;
    const notes =
      payEntity?.notes ||
      refundEntity?.notes ||
      body?.payload?.order?.entity?.notes ||
      {};
    const storeIdHint = str(notes?.store_id, 40);
    const orderIdHint = str(notes?.neki_order_id, 40);
    const payId = str(payEntity?.id || refundEntity?.payment_id, 60);

    const stores = storeIdHint
      ? [await findStore(db, storeIdHint)].filter((x): x is NonNullable<typeof x> => Boolean(x))
      : await listStores(db, true);
    for (const st of stores) {
      const ord = st.doc.orders.find(
        (o) =>
          (orderIdHint && o.id === orderIdHint) ||
          (payId && o.paymentId === payId),
      );
      if (!ord) continue;
      if (eventName === "payment.captured" && payEntity && ord.paid < ord.total) {
        await db.transaction(async (tx) => {
          const locked = await lockStoreForUpdate(tx, st.id);
          const lockedOrd = locked?.doc.orders.find((o) => o.id === ord.id);
          if (!locked || !lockedOrd || lockedOrd.paid >= lockedOrd.total) return;
          const due = lockedOrd.total - lockedOrd.paid;
          lockedOrd.method = "Razorpay";
          lockedOrd.paid = lockedOrd.total;
          lockedOrd.paymentId = payId || lockedOrd.paymentId;
          delete lockedOrd.upiRef;
          lockedOrd.version++;
          lockedOrd.history.push({
            message: "Payment captured via Razorpay",
            at: Date.now(),
          });
          await tx.query(
            `insert into payment_ledger(id,store_id,order_id,kind,method,amount,status,provider_ref,created)
             values($1,$2,$3,'Capture','Razorpay',$4,'Captured',$5,$6)`,
            ["led_" + token(), locked.id, lockedOrd.id, due, payId, Date.now()],
          );
          await saveStoreDoc(tx, locked);
        });
        notifyStore(st.id);
        void dispatchPushEvents(db, [
          {
            role: "customer",
            subject: ord.user.phone,
            payload: {
              title: `Payment Confirmed! · #${ord.id}`,
              body: `Razorpay confirmed payment for #${ord.id}.`,
              url: `/shop/store/${encodeURIComponent(st.code)}?order=${encodeURIComponent(ord.id)}`,
              tag: `order-${ord.id}`,
            },
          },
          {
            role: "merchant",
            storeId: st.id,
            payload: {
              title: `Payment Received · #${ord.id}`,
              body: `${ord.user.name} paid online via Razorpay.`,
              url: `/merchant/?tab=Queue&q=${encodeURIComponent(ord.id)}`,
              tag: `merch-pay-${ord.id}`,
            },
          },
        ]);
      } else if (
        (eventName === "refund.processed" || eventName === "refund.failed") &&
        refundEntity
      ) {
        const refId = str(refundEntity.id, 60);
        const succeeded = eventName === "refund.processed";
        await db.transaction(async (tx) => {
          const locked = await lockStoreForUpdate(tx, st.id);
          const lockedOrd = locked?.doc.orders.find((o) => o.id === ord.id);
          if (!locked || !lockedOrd) return;
          if (succeeded) {
            lockedOrd.refundStatus = "Refunded";
            if (refId) lockedOrd.refundId = refId;
            delete lockedOrd.refundError;
            lockedOrd.history.push({
              message: `Auto-refund completed via Razorpay${refId ? ` (${refId})` : ""}`,
              at: Date.now(),
            });
            await tx.query(
              "update payment_ledger set status='Refunded', provider_ref=coalesce(nullif($3,''), provider_ref) where store_id=$1 and order_id=$2 and kind='Refund'",
              [locked.id, lockedOrd.id, refId],
            );
          } else {
            lockedOrd.refundStatus = "Pending";
            lockedOrd.refundError = str(
              refundEntity.status_details_description || "Razorpay refund failed",
              160,
            );
            await tx.query(
              "update payment_ledger set status='Pending' where store_id=$1 and order_id=$2 and kind='Refund'",
              [locked.id, lockedOrd.id],
            );
          }
          lockedOrd.version++;
          await saveStoreDoc(tx, locked);
        });
        notifyStore(st.id);
        void dispatchPushEvents(db, [
          {
            role: "customer",
            subject: ord.user.phone,
            payload: {
              title: succeeded
                ? `Auto-Refund Processed · #${ord.id}`
                : `Refund Delayed · #${ord.id}`,
              body: succeeded
                ? `Your Razorpay refund${refId ? ` (${refId})` : ""} has been processed.`
                : "Razorpay refund is being retried by the platform.",
              url: `/shop/store/${encodeURIComponent(st.code)}?order=${encodeURIComponent(ord.id)}&status=Cancelled`,
              tag: `refund-${ord.id}`,
            },
          },
        ]);
      }
      break;
    }
    return { ok: true };
  }

  @Post("ai/shop-assistant") async aiShopAssistant(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 30);
    const id = await identity(req);
    const store = await resolveTargetStore(
      req,
      body?.store,
      id.user,
      id.staff ? id.storeId : undefined,
    );
    return runShopAssistantAgent({
      message: str(body?.message || "", 1500),
      products: store.doc.products,
      storeName: store.name,
    });
  }

  @Post("ai/merchant-restock") async aiMerchantRestock(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 20);
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await resolveTargetStore(req, body?.store, undefined, id.storeId);
    return runMerchantRestockAgent({
      products: store.doc.products,
      orders: store.doc.orders,
      storeName: store.name,
    });
  }

  @Post("ai/pricing-copilot") async aiPricingCopilot(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 30);
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await resolveTargetStore(req, body?.store, undefined, id.storeId);
    const batches = await listBatches(db, store.id);
    return runPricingCopilotAgent({
      dealerMessage: typeof body?.dealerMessage === "string" ? body.dealerMessage : "",
      products: store.doc.products,
      batches,
      orders: store.doc.orders,
      storeName: store.name,
    });
  }

  @Post("ai/smart-search") async aiSmartSearch(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai-search", 60);
    const id = await identity(req);
    const store = await resolveTargetStore(
      req,
      body?.store,
      id.user,
      id.staff ? id.storeId : undefined,
    );
    const visibleProducts = id.staff
      ? store.doc.products
      : store.doc.products.filter((p) => p.active);
    return runSmartSearchAgent({
      query: typeof body?.query === "string" ? body.query : "",
      products: visibleProducts,
      storeName: store.name,
    });
  }

  @Post("ai/customer-vision-search") async customerVisionSearch(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + ":cust_vision", 35);
    check(
      isAllowedRasterImageDataUrl(body?.image, 10_000_000),
      "Upload or snap a valid JPEG/PNG/WebP packet photo under 8 MB",
    );
    const id = await identity(req);
    const store = await resolveTargetStore(
      req,
      body?.store,
      id.user,
      id.staff ? id.storeId : undefined,
    );
    // Strict public sanitization: active items only, strip dealer cost / pricing rules / MRP history
    const safeProducts = store.doc.products
      .filter((p) => p.active !== false)
      .map((p) => ({
        ...p,
        costPrice: undefined,
        mrpHistory: undefined,
        pricingRule: undefined,
        priceHistory: undefined,
        stock: Math.max(0, p.stock - held(store.doc, p.id)),
      }));
    const draft = await scanProductInput(
      { image: body.image, fast: true },
      safeProducts,
    );
    const byId = new Map(safeProducts.map((p) => [p.id, p]));
    const hits: typeof safeProducts = [];
    if (draft.matchedProductId !== undefined && byId.has(draft.matchedProductId)) {
      hits.push(byId.get(draft.matchedProductId)!);
    }
    const querySeed = [draft.name, draft.productType].filter(Boolean).join(" ").trim();
    if (querySeed) {
      const scored = safeProducts
        .filter((p) => !hits.some((h) => h.id === p.id))
        .map((p) => ({ p, s: scoreProductSearch(draft.name || querySeed, p) }))
        .filter((x) => x.s >= 32)
        .sort((a, b) => {
          if (Boolean(b.p.stock) !== Boolean(a.p.stock)) return b.p.stock - a.p.stock;
          return b.s - a.s;
        })
        .slice(0, 6)
        .map((x) => x.p);
      hits.push(...scored);
    }
    return {
      storeId: store.id,
      storeName: store.name,
      detectedName: draft.name && draft.name !== "Scanned Item" ? draft.name : "",
      detectedNameTe: draft.nameTe || "",
      productType: draft.productType || "",
      unit: draft.unit || "",
      barcode: draft.barcode || "",
      sceneSummary: draft.sceneSummary || "",
      engine: draft.engine || "Vinsa Shop Vision",
      matchedProducts: hits.map((p) => ({
        id: p.id,
        name: p.name,
        ...(p.nameTe ? { nameTe: p.nameTe } : {}),
        unit: p.unit,
        price: p.price,
        ...(p.mrpPrice ? { mrpPrice: p.mrpPrice } : {}),
        stock: p.stock,
        cat: p.cat,
        ...(p.promo ? { promo: p.promo } : {}),
        ...(p.packSpec ? { packSpec: p.packSpec } : {}),
        ...(p.photo ? { photo: p.photo } : {}),
      })),
    };
  }

  @Post("ai/index-catalog") async aiIndexCatalog(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 20);
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await resolveTargetStore(req, body?.store, undefined, id.storeId);
    const rawItems = Array.isArray(body?.items)
      ? body.items.map((x: any) => {
          const pid = Number(x.id ?? -1);
          const stored = store.doc.products.find((p) => p.id === pid);
          return {
            id: pid,
            name: str(x.name || stored?.name || "Item", 90),
            nameTe: typeof x.nameTe === "string" ? x.nameTe : stored?.nameTe,
            aliases: String(x.aliases || stored?.aliases || "").slice(0, 220),
            unit: str(x.unit || stored?.unit || "", 24) || undefined,
            category:
              typeof x.cat === "number" && cats[x.cat]
                ? cats[x.cat]
                : stored
                  ? cats[stored.cat]
                  : undefined,
            productType:
              typeof x.productType === "string"
                ? x.productType.slice(0, 48)
                : stored?.productType,
            clientImage:
              typeof x.image === "string" && x.image.startsWith("data:image/")
                ? x.image
                : undefined,
            hasStoredPhoto: Boolean(stored?.photo),
          };
        })
      : store.doc.products.map((p) => ({
          id: p.id,
          name: p.name,
          nameTe: p.nameTe,
          aliases: p.aliases,
          unit: p.unit,
          category: cats[p.cat],
          productType: p.productType,
          clientImage: undefined as string | undefined,
          hasStoredPhoto: Boolean(p.photo),
        }));

    const hasAiKey = Boolean((process.env.GEMINI_API_KEY || "").trim());
    const targetItems = await Promise.all(
      rawItems.map(async (item: any) => {
        let imageDataUrl = item.clientImage;
        if (hasAiKey && !imageDataUrl && item.hasStoredPhoto && item.id >= 0) {
          try {
            const media = await getMedia(db, "product", store.id, String(item.id));
            if (media?.length) {
              const jpg = await sharp(media)
                .resize({ width: 192, withoutEnlargement: true })
                .jpeg({ quality: 62 })
                .toBuffer();
              imageDataUrl = `data:image/jpeg;base64,${jpg.toString("base64")}`;
            }
          } catch {
            // proceed cleanly with text/category if photo load fails
          }
        } else if (hasAiKey && imageDataUrl) {
          try {
            const m = imageDataUrl.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
            if (m) {
              const jpg = await sharp(Buffer.from(m[1], "base64"))
                .rotate()
                .resize({ width: 192, withoutEnlargement: true })
                .jpeg({ quality: 62 })
                .toBuffer();
              imageDataUrl = `data:image/jpeg;base64,${jpg.toString("base64")}`;
            }
          } catch {
            imageDataUrl = undefined;
          }
        }
        return {
          id: item.id,
          name: item.name,
          nameTe: item.nameTe,
          aliases: item.aliases,
          unit: item.unit,
          category: item.category,
          productType: item.productType,
          ...(imageDataUrl ? { imageDataUrl } : {}),
        };
      }),
    );

    return runCatalogIndexAgent({
      products: targetItems,
      storeName: store.name,
    });
  }

  @Post("ai/ticket-triage") async aiTicketTriage(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 30);
    const id = await identity(req);
    check(id.admin || (id.staff && id.storeId), "Staff or Admin login required");
    const ticketId = str(body?.ticketId, 40);
    const allTickets = await listSupportTickets(
      db,
      id.admin ? {} : { storeId: id.storeId, forMerchant: true },
    );
    const ticket = allTickets.find((t) => t.id === ticketId);
    check(ticket, "Ticket not found or restricted");
    const store = await findStore(db, ticket.storeId);
    check(store, "Store not found");
    const linkedOrder = ticket.orderId
      ? store.doc.orders.find((o) => o.id === ticket.orderId)
      : undefined;
    return runSupportTriageAgent({
      ticket,
      linkedOrder,
      actorRole: id.admin ? "Admin" : "Merchant",
      storeName: store.name,
    });
  }

  @Post("ai/substitutes") async aiSubstitutes(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 40);
    const id = await identity(req);
    check(id.staff && id.storeId && id.staffRole, "Staff login required");
    check(
      canStaffPerform(id.staffRole!, "propose"),
      "Packer, Manager, or Owner role required",
    );
    const store = await resolveTargetStore(req, body?.store, undefined, id.storeId);
    const availableCatalog = store.doc.products.map((p) => ({
      ...p,
      stock: Math.max(0, p.stock - held(store.doc, p.id)),
    }));
    return runSubstitutionAgent({
      missingProductId: Number(body?.missingProductId ?? -1),
      missingName: typeof body?.missingName === "string" ? body.missingName : undefined,
      missingUnit: typeof body?.missingUnit === "string" ? body.missingUnit : undefined,
      missingCat:
        body?.missingCat !== undefined ? Number(body.missingCat) : undefined,
      desiredQty: Number(body?.desiredQty ?? 1),
      products: availableCatalog,
      excludeIds: Array.isArray(body?.excludeIds)
        ? body.excludeIds.map(Number)
        : [],
      storeName: store.name,
    });
  }

  @Post("ai/quote-builder") async aiQuoteBuilder(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 30);
    const id = await identity(req);
    check(id.staff && id.storeId && id.staffRole, "Staff login required");
    check(
      canStaffPerform(id.staffRole!, "quote"),
      "Packer, Manager, or Owner role required",
    );
    const store = await resolveTargetStore(req, body?.store, undefined, id.storeId);
    const availableCatalog = store.doc.products.map((p) => ({
      ...p,
      stock: Math.max(0, p.stock - held(store.doc, p.id)),
    }));
    return runQuoteBuilderAgent({
      note: typeof body?.note === "string" ? body.note : "",
      products: availableCatalog,
      storeName: store.name,
    });
  }

  @Post("ai/expiry-clearance") async aiExpiryClearance(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 20);
    const id = await identity(req);
    check(id.staff && id.storeId && id.staffRole, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await resolveTargetStore(req, body?.store, undefined, id.storeId);
    const batches = await listBatches(db, store.id);
    return runExpiryClearanceAgent({
      products: store.doc.products,
      batches,
      orders: store.doc.orders,
      storeName: store.name,
    });
  }

  @Post("ai/customer-meal") async aiCustomerMeal(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 30);
    const id = await identity(req);
    const store = await resolveTargetStore(
      req,
      body?.store,
      id.user,
      id.staff ? id.storeId : undefined,
    );
    const availableProducts = store.doc.products
      .filter((p) => p.active)
      .map((p) => ({
        ...p,
        costPrice: undefined,
        mrpHistory: undefined,
        pricingRule: undefined,
        priceHistory: undefined,
        stock: Math.max(0, p.stock - held(store.doc, p.id)),
      }));
    return runCustomerMealAgent({
      promptText: typeof body?.prompt === "string" ? body.prompt : "",
      budgetInr: body?.budgetInr !== undefined ? Number(body.budgetInr) : undefined,
      products: availableProducts,
      storeName: store.name,
    });
  }

  @Post("ai/customer-reorder") async aiCustomerReorder(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai", 30);
    const id = await identity(req);
    const store = await resolveTargetStore(
      req,
      body?.store,
      id.user,
      id.staff ? id.storeId : undefined,
    );
    const profile = id.user
      ? await getCustomerProfile(db, id.user.phone)
      : undefined;
    const availableProducts = store.doc.products
      .filter((p) => p.active)
      .map((p) => ({
        ...p,
        costPrice: undefined,
        mrpHistory: undefined,
        pricingRule: undefined,
        priceHistory: undefined,
        stock: Math.max(0, p.stock - held(store.doc, p.id)),
      }));
    return runCustomerReorderAgent({
      customerPhone: id.user?.phone,
      favouriteIds: profile?.favouritesByStore?.[store.id] || [],
      orders: id.user ? store.doc.orders : [],
      products: availableProducts,
      storeName: store.name,
    });
  }

  @Post("ai/admin-ops") async aiAdminOps(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + "ai_admin", 40);
    const id = await identity(req);
    check(id.admin, "Platform admin login required");
    const question =
      typeof body?.question === "string"
        ? body.question.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, 300)
        : undefined;
    const [stores, applications, tickets, compliance, lockouts, ledger, audits, admins] =
      await Promise.all([
        discoverStores(db, { includeAll: true }),
        listApplications(db),
        listSupportTickets(db, {}),
        listComplianceAlerts(db),
        listActiveLockouts(db),
        listLedger(db),
        listAudits(db),
        listPlatformAdmins(db),
      ]);
    return runAdminOpsAgent({
      question,
      stores,
      applications,
      tickets,
      compliance,
      lockouts,
      ledger,
      audits,
      admins,
    });
  }

  @Post("ai/evaluate") async aiEvaluate(@Req() req: Request) {
    limit((req.ip || "local") + "ai_eval", 15);
    const id = await identity(req);
    check(
      id.admin || (id.staff && (id.staffRole === "Owner" || id.staffRole === "Manager")),
      "Admin or Store Owner/Manager login required",
    );
    return evaluateAllAiAgents();
  }

  @Post("scan-list") async scanList(@Req() req: Request, @Body() body: any) {
    limit((req.ip || "local") + "scan-list", 30);
    check(
      isAllowedRasterImageDataUrl(body?.image, 4_500_000),
      "Upload a valid JPEG/PNG/WebP list photo",
    );
    const mode = body?.mode === "dealer_bill" ? "dealer_bill" : "list";
    try {
      return await scanListPhoto(body.image, mode);
    } catch (err: any) {
      throw new BadRequestException(err?.message || "Could not read list");
    }
  }

  @Post("ai/studio-photo") async studioPhoto(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + ":studio_photo", 30);
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    check(
      isAllowedRasterImageDataUrl(body?.image, 16_000_000),
      "Upload or snap a valid JPEG/PNG/WebP product image under 12 MB",
    );
    const mode = body?.mode === "ai_pro" ? "ai_pro" : "standard";
    try {
      return await enhanceAmazonStudioPhoto(body.image, mode);
    } catch (err: any) {
      throw new BadRequestException(
        err?.message || "Could not enhance product photo",
      );
    }
  }

  @Post("ai/batch-studio-photos") async batchStudioPhotos(
    @Req() req: Request,
    @Body() body: any,
  ) {
    const started = Date.now();
    limit((req.ip || "local") + ":batch_studio", 8);
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await resolveTargetStore(req, body?.store, undefined, id.storeId);
    const mode = body?.mode === "ai_pro" ? "ai_pro" : "standard";
    const candidates = store.doc.products.filter((p) => Boolean(p.photo));
    const updatedIds: number[] = [];
    const engines = new Set<string>();

    for (let i = 0; i < candidates.length; i += 3) {
      const slice = candidates.slice(i, i + 3);
      await Promise.all(
        slice.map(async (prod) => {
          try {
            const media = await getMedia(db, "product", store.id, String(prod.id));
            if (!media?.length) return;
            const jpg = await sharp(media)
              .rotate()
              .flatten({ background: "#ffffff" })
              .jpeg({ quality: 90 })
              .toBuffer();
            const studio = await enhanceAmazonStudioPhoto(
              `data:image/jpeg;base64,${jpg.toString("base64")}`,
              mode,
            );
            const rawB64 = studio.image.split(",")[1];
            if (!rawB64) return;
            const webp = await sharp(Buffer.from(rawB64, "base64"))
              .resize({
                width: 600,
                height: 600,
                fit: "contain",
                background: { r: 255, g: 255, b: 255, alpha: 1 },
              })
              .flatten({ background: "#ffffff" })
              .webp({ quality: 90 })
              .toBuffer();
            await putMedia(db, "product", store.id, String(prod.id), webp);
            updatedIds.push(prod.id);
            engines.add(studio.engine);
          } catch {
            // Skip unreadable image smoothly without failing entire batch
          }
        }),
      );
    }

    if (updatedIds.length > 0) {
      await db.transaction(async (tx) => {
        const locked = await lockStoreForUpdate(tx, store.id);
        if (!locked) return;
        const ts = Date.now();
        for (const pid of updatedIds) {
          const item = locked.doc.products.find((p) => p.id === pid);
          if (item) {
            item.photo = Math.max((item.photo || 1) + 1, ts);
          }
        }
        await saveStoreDoc(tx, locked);
      });
      await writeAudit(db, {
        actorRole: "Merchant",
        actorId: id.memberId || id.storeId!,
        storeId: store.id,
        action: "batch_studio_photos",
        target: `${updatedIds.length} products`,
        reason: `Converted ${updatedIds.length} product photos to Amazon white-background studio look (${mode})`,
      });
      revision++;
      notifyStore(store.id);
    }

    return {
      updatedCount: updatedIds.length,
      totalCustomPhotos: candidates.length,
      updatedIds,
      engine: Array.from(engines)[0] || "Vinsa Amazon Studio",
      elapsedMs: Date.now() - started,
    };
  }

  @Post("ai/voice-copilot") async voiceCopilot(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + ":voice_copilot", 180);
    const id = await identity(req, undefined, true);
    check(id.staff && id.storeId, "Staff login required");
    const store = await findStore(db, id.storeId!);
    check(store, "Store not found");
    // Enforce strict tenant isolation: if a client passes body.store, it must match this session's store
    if (body?.store) {
      const requested = await findStore(db, String(body.store));
      check(requested && requested.id === store.id, "Cross-store voice access denied");
    }
    const audioBase64 =
      typeof body?.audioBase64 === "string" && body.audioBase64.length <= 6_000_000
        ? body.audioBase64
        : undefined;
    const audioMime =
      typeof body?.audioMime === "string" ? body.audioMime.slice(0, 40) : undefined;
    if (body?.imageDataUrl !== undefined) {
      check(
        isAllowedRasterImageDataUrl(body.imageDataUrl, 8_000_000),
        "Attach a valid JPEG/PNG/WebP image",
      );
    }
    const imageDataUrl = isAllowedRasterImageDataUrl(body?.imageDataUrl, 8_000_000)
      ? body.imageDataUrl
      : undefined;
    const message =
      typeof body?.message === "string" ? body.message.slice(0, 2000) : undefined;
    const alternatives = Array.isArray(body?.alternatives)
      ? body.alternatives
          .filter((s: unknown) => typeof s === "string" && s.trim().length > 0)
          .slice(0, 6)
          .map((s: string) => s.trim().slice(0, 240))
      : undefined;
    const previousInteractionId =
      typeof body?.previousInteractionId === "string"
        ? body.previousInteractionId.slice(0, 120)
        : undefined;
    const pendingDraft =
      body?.pendingDraft && typeof body.pendingDraft === "object"
        ? (body.pendingDraft as VoicePendingDraft)
        : undefined;
    const sessionFocus =
      body?.sessionFocus && typeof body.sessionFocus === "object"
        ? {
            ...(typeof body.sessionFocus.lastProductName === "string"
              ? { lastProductName: body.sessionFocus.lastProductName.slice(0, 80) }
              : {}),
            ...(typeof body.sessionFocus.lastOrderId === "string"
              ? { lastOrderId: body.sessionFocus.lastOrderId.slice(0, 24) }
              : {}),
            ...(typeof body.sessionFocus.lastTicketId === "string"
              ? { lastTicketId: body.sessionFocus.lastTicketId.slice(0, 32) }
              : {}),
          }
        : undefined;

    const result = await runMerchantVoiceCopilot({
      db,
      storeId: store.id,
      role: id.staffRole || "Packer",
      memberId: id.memberId || store.id,
      staffName: id.staffName || "Merchant",
      message,
      alternatives,
      audioBase64,
      audioMime,
      imageDataUrl,
      previousInteractionId,
      pendingDraft,
      sessionFocus,
    });
    if (result.mutatedStore) {
      revision++;
      notifyStore(store.id);
    }
    return result;
  }

  @Post("scan-product") async scanProduct(
    @Req() req: Request,
    @Body() body: any,
  ) {
    limit((req.ip || "local") + ":scan_product", 120);
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await findStore(db, id.storeId!);
    check(store, "Store not found");
    try {
      const images = Array.isArray(body?.images)
        ? body.images
            .filter((x: any): x is string => isAllowedRasterImageDataUrl(x, 8_000_000))
            .slice(0, 6)
        : undefined;
      const singleImage =
        body?.image !== undefined
          ? (check(
              isAllowedRasterImageDataUrl(body.image, 10_000_000),
              "Upload a valid JPEG/PNG/WebP image",
            ),
            body.image)
          : undefined;
      const draft = await scanProductInput(
        {
          image: singleImage,
          images,
          text: typeof body?.text === "string" ? body.text : undefined,
          barcode: typeof body?.barcode === "string" ? body.barcode : undefined,
          fast: Boolean(body?.fast),
        },
        store.doc.products,
      );
      return draft;
    } catch (err: any) {
      throw new BadRequestException(err?.message || "Could not read packet");
    }
  }

  @Post("session/touch") async sessionTouch(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = await identity(req, undefined, true);
    const valid = Boolean(id.admin || id.staff || id.user);
    if (valid && id.key) {
      setSessionCookie(req, res, id.cookie, id.key);
    } else if (!valid && id.key) {
      res.clearCookie(id.cookie);
    }
    return { active: valid };
  }

  @Get("state") async state(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const id = await identity(req, undefined, false);
    if (id.key && !id.admin && !id.staff && !id.user) {
      res.clearCookie(id.cookie);
    }
    const authCaps = getAuthCapabilities(db.kind);
    const publicAuthCaps = {
      ...authCaps,
      storageMode: undefined,
      dbMode: undefined,
    };
    if (id.mode === "admin") {
      const tag = fingerprint([revision, "admin", id.admin].join("-"));
      if (req.query.tag === tag) return { unchanged: true };
      if (!id.admin) {
        return {
          admin: false,
          auth: publicAuthCaps,
          tag,
        };
      }
      const [stores, applications, tickets, audits, ledger, admins, compliance, lockouts, maintenance, pushSubscribed] =
        await Promise.all([
          discoverStores(db, { includeAll: true }),
          listApplications(db),
          listSupportTickets(db, {}),
          listAudits(db),
          listLedger(db),
          listPlatformAdmins(db),
          listComplianceAlerts(db),
          listActiveLockouts(db),
          listMaintenanceStats(db),
          id.adminId ? hasPushSubscription(db, "admin", id.adminId) : Promise.resolve(false),
        ]);
      const selfAdmin = admins.find((x) => x.username === id.adminId);
      const isHttpsReq =
        req.secure ||
        req.headers["x-forwarded-proto"] === "https" ||
        (process.env.PUBLIC_ORIGIN || "").trim().startsWith("https://");
      const postureChecks = [
        {
          id: "sessions_mfa",
          label: "SHA-256 Sessions & AES-256-GCM 2FA",
          ok: true,
          detail: "Session tokens hashed; MFA secrets encrypted at rest",
        },
        {
          id: "headers_csp",
          label: "CSP, HSTS, COOP & CSRF Shields",
          ok: true,
          detail: "Strict origin/header & prototype pollution guards enabled",
        },
        {
          id: "admin_2fa",
          label: "Admin 2FA Authenticator",
          ok: Boolean(selfAdmin?.hasTotp),
          detail: selfAdmin?.hasTotp ? "TOTP 2FA enabled on current Admin" : "Enable TOTP 2FA on your Admin account",
        },
        {
          id: "admin_pw",
          label: "Custom Admin Credentials",
          ok: adminPassword !== "neki-admin",
          detail: adminPassword !== "neki-admin" ? "NEKI_ADMIN_PASSWORD customized" : "Set strong NEKI_ADMIN_PASSWORD env var",
        },
        {
          id: "staff_pw",
          label: "Custom Store Default Password",
          ok: defaultStaffPassword !== "neki-demo",
          detail: defaultStaffPassword !== "neki-demo" ? "NEKI_STAFF_PASSWORD customized" : "Set strong NEKI_STAFF_PASSWORD env var",
        },
        {
          id: "master_key",
          label: "Dedicated Encryption Key",
          ok: Boolean((process.env.NEKI_MASTER_KEY || "").trim().length >= 16) || Boolean(db),
          detail: (process.env.NEKI_MASTER_KEY || "").trim().length >= 16
            ? "NEKI_MASTER_KEY active"
            : "Using DB-persisted 256-bit key (set NEKI_MASTER_KEY in prod)",
        },
        {
          id: "https_tls",
          label: "HTTPS / HSTS Transport",
          ok: isHttpsReq,
          detail: isHttpsReq ? "TLS / HSTS active" : "Use HTTPS + PUBLIC_ORIGIN=https://... in production",
        },
        {
          id: "webhook_sig",
          label: "Payment Webhook HMAC",
          ok: !isRazorpayEnabled() || Boolean((process.env.RAZORPAY_WEBHOOK_SECRET || "").trim()),
          detail: Boolean((process.env.RAZORPAY_WEBHOOK_SECRET || "").trim())
            ? "RAZORPAY_WEBHOOK_SECRET configured"
            : isRazorpayEnabled()
              ? "Set RAZORPAY_WEBHOOK_SECRET for live webhooks"
              : "Razorpay not enabled (Counter/UPI active)",
        },
      ];
      const postureScorePct = Math.round(
        (postureChecks.filter((c) => c.ok).length / postureChecks.length) * 100,
      );
      return {
        admin: true,
        adminId: id.adminId,
        adminRole: id.adminRole,
        adminTotpEnabled: Boolean(selfAdmin?.hasTotp),
        pushSubscribed,
        admins,
        stores,
        applications,
        tickets,
        audits,
        compliance,
        lockouts,
        maintenance,
        ledger,
        statement: computeStatement(ledger),
        securityPosture: { scorePct: postureScorePct, checks: postureChecks },
        defaultAdminPassword: adminPassword === "neki-admin",
        auth: authCaps,
        tag,
      };
    }

    const store = await resolveTargetStore(
      req,
      undefined,
      id.user,
      id.staff ? id.storeId : undefined,
    );
    const tag = fingerprint(
      [
        revision,
        id.mode,
        id.staff,
        id.staffRole,
        id.user?.phone,
        store.id,
        Math.floor(Date.now() / 30000),
      ].join("-"),
    );
    if (req.query.tag === tag) return { unchanged: true };

    if (id.mode === "merchant") {
      const base = view(store.doc, id.staff, undefined);
      const summary = toStoreSummary(store);
      if (!id.staff) {
        return {
          ...base,
          store: summary,
          stores: await discoverStores(db, { includeAll: true }),
          tag,
          auth: publicAuthCaps,
        };
      }
      const canViewSensitive =
        id.staffRole === "Owner" || id.staffRole === "Manager";
      const [members, batches, ledger, subscription, tickets, pushSubscribed] =
        await Promise.all([
          canViewSensitive ? listMembers(db, store.id) : Promise.resolve([]),
          canViewSensitive ? listBatches(db, store.id) : Promise.resolve([]),
          canViewSensitive ? listLedger(db, store.id) : Promise.resolve([]),
          canViewSensitive ? getSubscription(db, store.id) : Promise.resolve(undefined),
          canViewSensitive
            ? listSupportTickets(db, { storeId: store.id, forMerchant: true })
            : Promise.resolve([]),
          hasPushSubscription(
            db,
            "merchant",
            id.memberId || store.id,
            store.id,
          ),
        ]);
      const scopedBase = canViewSensitive
        ? base
        : {
            ...base,
            products: base.products.map((p) => ({
              ...p,
              costPrice: undefined,
              mrpHistory: undefined,
              pricingRule: undefined,
              priceHistory: undefined,
            })),
          };
      return {
        ...scopedBase,
        store: summary,
        staffRole: id.staffRole,
        staffName: id.staffName,
        memberId: id.memberId,
        pushSubscribed,
        merchantTotpEnabled: Boolean(
          members.find((m) => m.id === id.memberId)?.hasTotp,
        ),
        members,
        batches,
        ledger,
        statement: canViewSensitive ? computeStatement(ledger) : undefined,
        subscription,
        tickets,
        tag,
        auth: publicAuthCaps,
        defaultPassword: defaultStaffPassword === "neki-demo",
      };
    }

    const base = view(store.doc, false, id.user);
    const stores = await discoverStores(db, {});
    const profile = id.user
      ? await getCustomerProfile(db, id.user.phone)
      : undefined;
    const homeStoreRecord = profile?.homeStoreId
      ? await findStore(db, profile.homeStoreId)
      : undefined;
    const [restockAlerts, tickets, customerTotpSecret, pushSubscribed] = id.user
      ? await Promise.all([
          listRestockAlerts(db, store.id, id.user.phone),
          listSupportTickets(db, { customerPhone: id.user.phone }),
          getCustomerTotpSecret(db, id.user.phone),
          hasPushSubscription(db, "customer", id.user.phone),
        ])
      : [[], [], undefined, false];

    return {
      ...base,
      store: toStoreSummary(store),
      homeStore: homeStoreRecord ? toStoreSummary(homeStoreRecord) : undefined,
      stores,
      profile,
      customerTotpEnabled: Boolean(customerTotpSecret),
      pushSubscribed,
      restockAlerts: restockAlerts.map((a) => ({
        ...a,
        productName: store.doc.products.find((p) => p.id === a.productId)?.name,
        inStock:
          (store.doc.products.find((p) => p.id === a.productId)?.stock || 0) > 0,
      })),
      tickets,
      tag,
      auth: publicAuthCaps,
      payments: {
        razorpay: isRazorpayEnabled(),
        razorpayKeyId: getRazorpayKeyId() || undefined,
      },
    };
  }

  @Get("export") async exportCsv(@Req() req: Request, @Res() res: Response) {
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await findStore(db, id.storeId!);
    check(store, "Store not found");
    const ledger = await listLedger(db, store.id);
    const lines = [
      "store_code,order_id,status,method,total_inr,paid_inr,created_iso",
      ...store.doc.orders.map(
        (o) =>
          [
            csvCell(store.code),
            csvCell(o.id),
            csvCell(o.status),
            csvCell(o.method),
            csvCell((o.total / 100).toFixed(2)),
            csvCell((o.paid / 100).toFixed(2)),
            csvCell(new Date(o.created).toISOString()),
          ].join(","),
      ),
      "",
      "ledger_id,order_id,kind,method,amount_inr,status,provider_ref,created_iso",
      ...ledger.map(
        (l) =>
          [
            csvCell(l.id),
            csvCell(l.orderId),
            csvCell(l.kind),
            csvCell(l.method),
            csvCell((l.amount / 100).toFixed(2)),
            csvCell(l.status),
            csvCell(l.providerRef),
            csvCell(new Date(l.createdAt).toISOString()),
          ].join(","),
      ),
    ].join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${store.code}-export.csv"`,
    );
    res.send(lines);
  }

  @Get("product-photo/:storeId/:productId") async productPhoto(
    @Req() req: Request,
    @Param("storeId") storeId: string,
    @Param("productId") productIdRaw: string,
    @Res() res: Response,
  ) {
    const productId = Number(productIdRaw);
    check(Number.isSafeInteger(productId) && productId >= 0);
    const store = await findStore(db, storeId);
    const prod = store?.doc.products.find((p) => p.id === productId);
    check(store && prod, "Photo not found");
    if (store.status !== "Approved" || prod.active === false) {
      const staffId = await identity(req, "merchant");
      const adminId = await identity(req, "admin");
      const allowed =
        (staffId.staff && staffId.storeId === store.id) || adminId.admin;
      check(allowed, "Photo not found");
    }
    const cdnUrl = getPublicProductPhotoUrl(store.id, String(productId));
    if (cdnUrl) {
      res.setHeader(
        "Cache-Control",
        "public, max-age=86400, stale-while-revalidate=604800",
      );
      return res.redirect(302, cdnUrl);
    }
    const image = await getMedia(db, "product", store.id, String(productId));
    check(image);
    res.setHeader(
      "Cache-Control",
      "public, max-age=86400, stale-while-revalidate=604800",
    );
    res.type("image/webp").send(image);
  }

  @Get("payment-qr/:storeId") async paymentQr(
    @Param("storeId") storeIdRaw: string,
    @Res() res: Response,
  ) {
    const target = await findStore(db, storeIdRaw);
    check(target, "Store not found");
    const storeId = target.id;
    const image = await getMedia(db, "payment_qr", storeId, "scanner");
    check(image);
    res.setHeader(
      "Cache-Control",
      "public, max-age=86400, stale-while-revalidate=604800",
    );
    res.type("image/webp").send(image);
  }

  @Get("photo/:id") async photo(
    @Req() req: Request,
    @Param("id") photoId: string,
    @Res() res: Response,
  ) {
    const staffKey = cookieValue(req, "neki_staff");
    const staffSession = await getSession(db, staffKey);
    const validStaff =
      staffSession &&
      staffSession.expires > Date.now() &&
      staffSession.kind === "merchant" &&
      staffSession.storeId;
    const userKey = cookieValue(req, "neki_user");
    const userSession = await getSession(db, userKey);
    const validUser =
      userSession &&
      userSession.expires > Date.now() &&
      userSession.kind === "customer"
        ? userSession.user
        : undefined;
    const data = await db.query<{ store_id: string }>(
      "select store_id from photos where id=$1",
      [photoId],
    );
    check(data.rows[0]);
    const store = await findStore(db, data.rows[0].store_id);
    check(store);
    const reqItem = store.doc.requests.find(
      (r) => r.id === photoId && !r.closed && r.photo,
    );
    check(
      reqItem &&
        ((validStaff && staffSession!.storeId === store.id) ||
          (validUser && reqItem.user.phone === validUser.phone)),
    );
    const image = await getMedia(db, "list", store.id, photoId);
    check(image);
    res.type("image/webp").send(image);
  }

  @Post("action") async act(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() a: any,
  ) {
    const ip = req.ip || "local";
    limit(ip + ":act_all", 120);
    const id = await identity(req, undefined, a?.op !== "logout" && a?.op !== "logout_all");
    check(
      a &&
        typeof a.op === "string" &&
        ["merchant", "customer", "admin"].includes(
          String(req.headers["x-neki"] || "customer"),
        ),
    );

    if (a.op === "logout") {
      await deleteSession(db, id.key);
      res.clearCookie(id.cookie, { path: "/" });
      return {};
    }

    if (
      a.op === "push_subscribe" ||
      a.op === "push_unsubscribe" ||
      a.op === "push_test"
    ) {
      const pushRole: PushRole | undefined =
        id.mode === "admin" && id.admin
          ? "admin"
          : id.mode === "merchant" && id.staff
            ? "merchant"
            : id.mode === "customer" && id.user
              ? "customer"
              : undefined;
      check(pushRole, "Please sign in to manage phone notifications");
      const subject =
        pushRole === "admin"
          ? id.adminId!
          : pushRole === "merchant"
            ? id.memberId || id.storeId!
            : id.user!.phone;
      const storeId = pushRole === "merchant" ? id.storeId! : "platform";
      if (a.op === "push_subscribe") {
        const saved = await savePushSubscription(db, {
          role: pushRole!,
          subject,
          storeId,
          subscription: a.subscription,
          userAgent: req.headers["user-agent"],
        });
        revision++;
        return { ok: true, id: saved.id };
      }
      if (a.op === "push_unsubscribe") {
        await removePushSubscription(db, String(a.endpoint || ""), {
          role: pushRole!,
          subject,
          storeId,
        });
        revision++;
        return { ok: true };
      }
      const st =
        pushRole === "merchant" && id.storeId
          ? await findStore(db, id.storeId)
          : undefined;
      const sent = await sendTestPushNotification(
        db,
        { role: pushRole!, subject, storeId },
        st?.name,
      );
      return { ok: true, sent };
    }

    if (a.op === "logout_all") {
      const subject =
        id.admin && id.adminId
          ? `admin:${id.adminId}`
          : id.staff && id.storeId
            ? `merchant:${id.storeId}`
            : id.user
              ? `customer:${id.user.phone}`
              : "";
      if (subject) {
        await revokeSessionsBySubject(db, subject);
        await writeAudit(db, {
          actorRole: id.admin ? "PlatformAdmin" : id.staff ? "Merchant" : "Customer",
          actorId: id.adminId || id.memberId || id.user?.phone || "unknown",
          storeId: id.storeId || "platform",
          action: "logout_all_devices",
          target: subject,
          reason: "Signed out across all active sessions",
        });
        await writeCompliance(db, {
          severity: "warning",
          category: "session",
          actorRole: id.admin ? "PlatformAdmin" : id.staff ? "Merchant" : "Customer",
          actorId: id.adminId || id.memberId || id.user?.phone || "unknown",
          storeId: id.storeId || "platform",
          title: "Global Device Sign-Out",
          detail: `All active sessions revoked for ${subject}`,
          ip,
        });
        revision++;
        notifyStore("all");
      }
      await deleteSession(db, id.key);
      res.clearCookie(id.cookie);
      return {};
    }

    if (a.op === "request_password_reset") {
      limit(ip + "pw_reset", 10);
      const resetTargetKey = String(a.identifier || a.phone || a.username || a.adminId || a.store || "")
        .trim()
        .toLowerCase();
      if (resetTargetKey) {
        limit("pw_reset_tgt:" + resetTargetKey, 5);
      }
      const role =
        id.mode === "admin"
          ? "admin"
          : id.mode === "merchant"
            ? "merchant"
            : "customer";
      const targetStore =
        role === "merchant" ? await resolveTargetStore(req, a.store) : undefined;
      const out = await requestPasswordReset(db, {
        role,
        identifier: a.identifier,
        storeId: targetStore?.id,
        phone: a.phone,
        username: a.username || a.adminId,
      });
      await writeCompliance(db, {
        severity: role === "admin" ? "critical" : role === "merchant" ? "warning" : "info",
        category: "password_reset",
        actorRole:
          role === "admin"
            ? "PlatformAdmin"
            : role === "merchant"
              ? "Merchant"
              : "Customer",
        actorId: out.actorId,
        storeId: out.storeId,
        title: `${role === "admin" ? "Admin" : role === "merchant" ? "Store" : "Customer"} Password Reset Requested`,
        detail: `Verification requested via ${out.method.toUpperCase()} (${out.targetLabel})`,
        ip,
      });
      revision++;
      notifyStore("all");
      return {
        resetId: out.resetId,
        method: out.method,
        targetLabel: out.targetLabel,
        ...(out.code ? { code: out.code } : {}),
      };
    }

    if (a.op === "reset_password") {
      limit(ip + "pw_reset_done", 10);
      const role =
        id.mode === "admin"
          ? "admin"
          : id.mode === "merchant"
            ? "merchant"
            : "customer";
      const targetStore =
        role === "merchant" ? await resolveTargetStore(req, a.store) : undefined;
      const done = await completePasswordReset(db, {
        role,
        resetId: str(a.resetId, 60),
        code: str(a.code, 12),
        newPassword: String(a.newPassword || ""),
        newPin: a.newPin ? String(a.newPin) : undefined,
        storeId: targetStore?.id,
        storeCode: a.storeCode ? str(a.storeCode, 20) : undefined,
        expectedStoreCode: targetStore?.code,
        identifier: a.identifier ? str(a.identifier, 80) : undefined,
        phone: a.phone ? str(a.phone, 15) : undefined,
        username: a.username || a.adminId,
      });
      await writeAudit(db, {
        actorRole:
          role === "admin"
            ? "PlatformAdmin"
            : role === "merchant"
              ? "Merchant"
              : "Customer",
        actorId: done.actorId,
        storeId: done.storeId,
        action: "password_reset_completed",
        target: done.actorId,
        reason: `Completed self-service password reset (${done.revokedSessions} sessions revoked)`,
      });
      await writeCompliance(db, {
        severity: role === "admin" ? "critical" : "warning",
        category: "password_reset",
        actorRole:
          role === "admin"
            ? "PlatformAdmin"
            : role === "merchant"
              ? "Merchant"
              : "Customer",
        actorId: done.actorId,
        storeId: done.storeId,
        title: `${role === "admin" ? "Platform Admin" : role === "merchant" ? "Merchant / Staff" : "Customer"} Password Reset Completed`,
        detail: `Password reset verified & saved for ${done.actorId}; revoked ${done.revokedSessions} old session(s).`,
        ip,
      });
      void dispatchPushEvents(db, [
        {
          role,
          subject: done.actorId,
          storeId: done.storeId,
          payload: {
            title: "Security Alert · Password Reset",
            body: "Your password was reset and earlier sessions were signed out.",
            url: role === "admin" ? "/admin/?tab=Compliance" : role === "merchant" ? "/merchant/" : "/shop/",
            tag: "sec-pw-reset",
          },
        },
      ]);
      res.clearCookie(id.cookie);
      revision++;
      notifyStore("all");
      return { ok: true };
    }

    if (a.op === "change_password") {
      check(
        (id.mode === "admin" && id.admin && id.adminId) ||
          (id.mode === "merchant" && id.staff && id.memberId && id.storeId) ||
          (id.mode === "customer" && id.user?.phone),
        "Please sign in to change your password",
      );
      const role = id.admin ? "admin" : id.staff ? "merchant" : "customer";
      const subjectKey = id.admin
        ? id.adminId!
        : id.staff
          ? id.memberId!
          : id.user!.phone;
      const done = await changeAuthenticatedPassword(db, {
        role,
        subjectKey,
        storeId: id.storeId,
        currentPassword: a.currentPassword ? String(a.currentPassword) : undefined,
        newPassword: String(a.newPassword || ""),
        newPin: a.newPin ? String(a.newPin) : undefined,
      });
      // Re-issue current device session after revoking all prior sessions
      const curSession = await getSession(db, id.key);
      if (curSession) {
        const freshTok = issueSessionToken();
        await saveSession(db, freshTok, {
          ...curSession,
          expires: Date.now() + getIdleTimeoutMs(),
          createdAt: Date.now(),
        });
        setSessionCookie(req, res, id.cookie, freshTok);
      }
      await writeAudit(db, {
        actorRole: id.admin ? "PlatformAdmin" : id.staff ? "Merchant" : "Customer",
        actorId: done.actorId,
        storeId: done.storeId,
        action: "password_changed",
        target: done.actorId,
        reason: "Updated password cleanly & revoked other sessions",
      });
      await writeCompliance(db, {
        severity: id.admin ? "warning" : "info",
        category: "password_reset",
        actorRole: id.admin ? "PlatformAdmin" : id.staff ? "Merchant" : "Customer",
        actorId: done.actorId,
        storeId: done.storeId,
        title: `${id.admin ? "Admin" : id.staff ? "Merchant" : "Customer"} Password Updated`,
        detail: `Changed password from active dashboard (${done.revokedSessions} previous session(s) cleared).`,
        ip,
      });
      void dispatchPushEvents(db, [
        {
          role,
          subject: subjectKey,
          storeId: done.storeId,
          payload: {
            title: "Security Alert · Password Updated",
            body: "Your password was changed and other active sessions were signed out.",
            url: role === "admin" ? "/admin/?tab=Compliance" : role === "merchant" ? "/merchant/" : "/shop/",
            tag: "sec-pw-change",
          },
        },
      ]);
      revision++;
      notifyStore("all");
      return { ok: true };
    }

    if (a.op === "otp") {
      check(id.mode === "customer");
      limit(ip + "otp", 15);
      if (typeof a.phone === "string" && a.phone.trim()) {
        limit("otp_tgt:" + a.phone.trim(), 5);
      }
      try {
        return await issueMobileOtp(db, a.phone);
      } catch (err) {
        if (err instanceof NotRegisteredError) {
          return { notRegistered: true, message: err.message };
        }
        throw err;
      }
    }

    if (a.op === "email_otp") {
      check(id.mode === "customer");
      limit(ip + "email_otp", 15);
      if (typeof a.email === "string" && a.email.trim()) {
        limit("email_otp_tgt:" + a.email.trim().toLowerCase(), 5);
      }
      try {
        await sendSupabaseEmailOtp(db, a.email);
      } catch (err) {
        if (err instanceof NotRegisteredError) {
          return { notRegistered: true, message: err.message };
        }
        throw err;
      }
      return { sent: true };
    }

    if (a.op === "login") {
      const sessionId = issueSessionToken();
      let sessionData: Session;
      if (id.mode === "admin") {
        limit(ip + "admin_portal", 12);
        const lockKey =
          "admin:" + String(a.username || a.adminId || "adm_primary").trim().toLowerCase();
        await assertNotLocked(db, lockKey);
        let adminAcc: Awaited<ReturnType<typeof authenticatePlatformAdmin>>;
        if (a.authType === "totp") {
          const authTotp = await authenticatePlatformAdminWithTotp(
            db,
            a.username || a.adminId,
            String(a.totpCode || a.code || ""),
          );
          if (authTotp.status === "not_enabled") {
            check(
              false,
              "2FA Authenticator is not enabled on this Admin account yet. Sign in with User ID & Password first.",
            );
          }
          if (authTotp.status !== "ok" || !authTotp.admin) {
            const fail = await recordAuthFailure(db, lockKey);
            await writeAudit(db, {
              actorRole: "PlatformAdmin",
              actorId: lockKey,
              storeId: "platform",
              action: fail.locked ? "security_lockout" : "login_failed",
              target: lockKey,
              reason: `Failed admin 2FA login (${fail.fails}/5)`,
            });
            check(false, "Invalid User ID or 6-digit 2FA Authenticator code");
          }
          adminAcc = authTotp.admin;
        } else {
          adminAcc = await authenticatePlatformAdmin(
            db,
            a.username || a.adminId,
            String(a.password || ""),
          );
          if (!adminAcc) {
            const fail = await recordAuthFailure(db, lockKey);
            await writeAudit(db, {
              actorRole: "PlatformAdmin",
              actorId: lockKey,
              storeId: "platform",
              action: fail.locked ? "security_lockout" : "login_failed",
              target: lockKey,
              reason: `Failed admin login (${fail.fails}/5)`,
            });
            if (fail.locked || fail.fails >= 3) {
              await writeCompliance(db, {
                severity: fail.locked ? "critical" : "warning",
                category: fail.locked ? "lockout" : "auth",
                actorRole: "PlatformAdmin",
                actorId: lockKey,
                storeId: "platform",
                title: fail.locked
                  ? "Platform Admin Account Locked"
                  : "Repeated Failed Admin Logins",
                detail: `${fail.fails}/5 consecutive wrong Admin login attempts${fail.locked ? " — locked for 15 min" : ""}`,
                ip,
              });
              revision++;
              notifyStore("all");
            }
            check(false, "Wrong platform admin ID or password");
          }
          if (adminAcc.totpSecret) {
            if (!a.totpCode) {
              return { totpRequired: true };
            }
            if (!verifyTotpCode(adminAcc.totpSecret, String(a.totpCode))) {
              await recordAuthFailure(db, lockKey);
              check(false, "Invalid 2FA authenticator code");
            }
          }
        }
        await clearAuthFailure(db, lockKey);
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: adminAcc.username,
          storeId: "platform",
          action: "login_success",
          target: adminAcc.username,
          reason: a.authType === "totp"
            ? "Admin signed in with 2FA"
            : adminAcc.totpSecret
              ? "Admin login with 2FA"
              : "Admin login",
        });
        sessionData = {
          kind: "admin",
          subject: `admin:${adminAcc.username}`,
          adminId: adminAcc.username,
          adminRole: adminAcc.role,
          expires: Date.now() + getIdleTimeoutMs(),
        };
      } else if (id.mode === "merchant") {
        limit(ip + "admin", 12);
        const store = await resolveTargetStore(req, a.store);
        const lockKey =
          "merchant:" + store.id + ":" + (a.phone ? String(a.phone).trim() : "owner");
        await assertNotLocked(db, lockKey);
        if (a.authType === "totp") {
          const authTotp = await authenticateStaffWithTotp(
            db,
            store.id,
            String(a.totpCode || a.code || ""),
            a.phone ? String(a.phone).trim() : undefined,
          );
          if (authTotp.status === "not_enabled") {
            check(
              false,
              "2FA Authenticator is not enabled on this store account yet. Sign in with Password and enable 2FA in Store Settings.",
            );
          }
          if (authTotp.status !== "ok") {
            const fail = await recordAuthFailure(db, lockKey);
            await writeAudit(db, {
              actorRole: "Merchant",
              actorId: lockKey,
              storeId: store.id,
              action: fail.locked ? "security_lockout" : "login_failed",
              target: store.code,
              reason: `Failed merchant 2FA login (${fail.fails}/5)`,
            });
            if (fail.locked || fail.fails >= 3) {
              await writeCompliance(db, {
                severity: fail.locked ? "critical" : "warning",
                category: fail.locked ? "lockout" : "auth",
                actorRole: "Merchant",
                actorId: lockKey,
                storeId: store.id,
                title: fail.locked
                  ? `Merchant 2FA Locked (${store.code})`
                  : `Repeated Failed Merchant 2FA (${store.code})`,
                detail: `${fail.fails}/5 wrong 2FA codes on ${store.name}${fail.locked ? " — locked 15 min" : ""}`,
                ip,
              });
              revision++;
              notifyStore("all");
            }
            check(false, "Invalid 6-digit 2FA Authenticator code");
          }
          await clearAuthFailure(db, lockKey);
          await writeAudit(db, {
            actorRole: "Merchant",
            actorId: authTotp.member.id,
            storeId: store.id,
            action: "login_success",
            target: store.code,
            reason: "Merchant signed in directly with 2FA Authenticator",
          });
          sessionData = {
            kind: "merchant",
            subject: `merchant:${store.id}`,
            storeId: store.id,
            memberId: authTotp.member.id,
            staffName: authTotp.member.name,
            staffRole: authTotp.member.role,
            expires: Date.now() + getIdleTimeoutMs(),
          };
        } else {
          const member = await authenticateStaff(
            db,
            store.id,
            String(a.password || ""),
            a.phone ? String(a.phone).trim() : undefined,
          );
          if (!member) {
            const fail = await recordAuthFailure(db, lockKey);
            await writeAudit(db, {
              actorRole: "Merchant",
              actorId: lockKey,
              storeId: store.id,
              action: fail.locked ? "security_lockout" : "login_failed",
              target: store.code,
              reason: `Failed merchant login (${fail.fails}/5)`,
            });
            if (fail.locked || fail.fails >= 3) {
              await writeCompliance(db, {
                severity: fail.locked ? "critical" : "warning",
                category: fail.locked ? "lockout" : "auth",
                actorRole: "Merchant",
                actorId: lockKey,
                storeId: store.id,
                title: fail.locked
                  ? `Merchant Account Locked (${store.code})`
                  : `Repeated Failed Merchant Logins (${store.code})`,
                detail: `${fail.fails}/5 wrong merchant login attempts on ${store.name}${fail.locked ? " — locked 15 min" : ""}`,
                ip,
              });
              revision++;
              notifyStore("all");
            }
            check(false, "Wrong staff credentials for " + store.name);
          }
          if (member.totpSecret) {
            if (!a.totpCode) {
              return { totpRequired: true };
            }
            if (!verifyTotpCode(member.totpSecret, String(a.totpCode))) {
              await recordAuthFailure(db, lockKey);
              check(false, "Invalid 2FA authenticator code");
            }
          }
          await clearAuthFailure(db, lockKey);
          sessionData = {
            kind: "merchant",
            subject: `merchant:${store.id}`,
            storeId: store.id,
            memberId: member.id,
            staffName: member.name,
            staffRole: member.role,
            expires: Date.now() + getIdleTimeoutMs(),
          };
        }
      } else {
        limit(ip + "customer_login", 20);
        let person: User;
        if (a.mfaToken) {
          const chId = str(a.mfaToken, 60);
          const ch = await db.query<{
            target: string;
            code_hash: string;
            tries: number;
            expires: any;
          }>(
            "select target, code_hash, tries, expires from otp_challenges where id=$1 and channel='customer_mfa'",
            [chId],
          );
          const row = ch.rows[0];
          check(
            row && Number(row.expires) > Date.now() && Number(row.tries) < 5,
            "2FA session expired. Please sign in again.",
          );
          const custTotp = await getCustomerTotpSecret(db, row.target);
          check(custTotp, "2FA Authenticator not active on this account");
          if (!verifyTotpCode(custTotp, String(a.totpCode || a.code || ""))) {
            const nextTries = Number(row.tries) + 1;
            await db.query("update otp_challenges set tries=tries+1 where id=$1", [
              chId,
            ]);
            if (nextTries >= 5) {
              await writeCompliance(db, {
                severity: "critical",
                category: "mfa",
                actorRole: "Customer",
                actorId: row.target,
                title: "Customer 2FA Brute-Force Attempt",
                detail: `5 failed 2FA verification attempts on customer ${row.target}`,
                ip,
              });
              revision++;
              notifyStore("all");
            }
            check(false, "Invalid 6-digit 2FA Authenticator code");
          }
          await db.query("delete from otp_challenges where id=$1", [chId]);
          person = { phone: row.target, name: row.code_hash || "Customer" };
        } else if (a.authType === "totp") {
          const ident = String(a.identifier || a.phone || "")
            .trim()
            .toLowerCase();
          const lockKey = "cust_totp:" + ident;
          await assertNotLocked(db, lockKey);
          try {
            person = await loginCustomerWithTotp(db, {
              identifier: String(a.identifier || a.phone || ""),
              code: String(a.totpCode || a.code || ""),
            });
            await clearAuthFailure(db, lockKey);
            await writeAudit(db, {
              actorRole: "Customer",
              actorId: person.phone,
              storeId: "platform",
              action: "login_success",
              target: person.phone,
              reason: "Customer signed in directly with 2FA Authenticator",
            });
          } catch (err) {
            if (err instanceof NotRegisteredError) {
              return { notRegistered: true, message: err.message };
            }
            const fail = await recordAuthFailure(db, lockKey);
            if (fail.locked || fail.fails >= 3) {
              await writeCompliance(db, {
                severity: fail.locked ? "critical" : "warning",
                category: fail.locked ? "lockout" : "auth",
                actorRole: "Customer",
                actorId: lockKey,
                title: fail.locked
                  ? "Customer 2FA Locked"
                  : "Repeated Wrong Customer 2FA",
                detail: `${fail.fails}/5 failed 2FA login attempts for ${lockKey}`,
                ip,
              });
              revision++;
              notifyStore("all");
            }
            throw err;
          }
        } else {
          if (a.authType === "register") {
            person = await registerCustomerAccount(db, {
              username: a.username,
              email: a.email,
              phone: a.phone,
              name: a.name,
              password: a.password,
              pin: a.pin,
            });
          } else if (a.authType === "userid") {
            const lockKey = "cust:" + String(a.identifier || "").trim().toLowerCase();
            await assertNotLocked(db, lockKey);
            try {
              person = await loginWithIdentifierPassword(db, {
                identifier: a.identifier,
                password: a.password,
              });
              await clearAuthFailure(db, lockKey);
            } catch (err) {
              if (err instanceof NotRegisteredError) {
                return { notRegistered: true, message: err.message };
              }
              const fail = await recordAuthFailure(db, lockKey);
              if (fail.locked || fail.fails >= 3) {
                await writeCompliance(db, {
                  severity: fail.locked ? "critical" : "warning",
                  category: fail.locked ? "lockout" : "auth",
                  actorRole: "Customer",
                  actorId: lockKey,
                  title: fail.locked
                    ? "Customer Account Locked"
                    : "Repeated Failed Customer Logins",
                  detail: `${fail.fails}/5 wrong login attempts for ${lockKey}`,
                  ip,
                });
                revision++;
                notifyStore("all");
              }
              throw err;
            }
          } else if (a.authType === "pin") {
            const lockKey = "pin:" + String(a.phone || "").trim();
            await assertNotLocked(db, lockKey);
            try {
              person = await loginWithPhonePin(db, {
                phone: a.phone,
                pin: a.pin || a.password,
              });
              await clearAuthFailure(db, lockKey);
            } catch (err) {
              if (err instanceof NotRegisteredError) {
                return { notRegistered: true, message: err.message };
              }
              const fail = await recordAuthFailure(db, lockKey);
              if (fail.locked || fail.fails >= 3) {
                await writeCompliance(db, {
                  severity: fail.locked ? "critical" : "warning",
                  category: fail.locked ? "lockout" : "auth",
                  actorRole: "Customer",
                  actorId: lockKey,
                  title: fail.locked ? "Customer PIN Locked" : "Repeated Wrong Customer PIN",
                  detail: `${fail.fails}/5 wrong PIN attempts for ${lockKey}`,
                  ip,
                });
                revision++;
                notifyStore("all");
              }
              throw err;
            }
          } else if (a.authType === "password") {
            const lockKey = "cust:" + String(a.phone || "").trim();
            await assertNotLocked(db, lockKey);
            try {
              person = await registerOrLoginCustomerPassword(db, {
                phone: a.phone,
                name: a.name,
                password: a.password,
                register: Boolean(a.register),
              });
              await clearAuthFailure(db, lockKey);
            } catch (err) {
              await recordAuthFailure(db, lockKey);
              throw err;
            }
          } else if (a.authType === "email_otp") {
            person = await verifySupabaseEmailOtp(db, {
              email: a.email,
              code: a.code || a.password,
              phone: a.phone,
              name: a.name,
            });
          } else if (a.authType === "oauth") {
            const verified = await verifySupabaseJwt(
              db,
              String(a.accessToken || ""),
              a.phone,
              a.name,
            );
            if (verified.needsPhone || !verified.user) {
              return verified;
            }
            person = verified.user;
          } else {
            await verifyMobileOtp(db, a.phone, a.code);
            try {
              person = await resolveOtpUser(db, a.phone, a.name);
            } catch (err) {
              if (err instanceof NotRegisteredError) {
                return { notRegistered: true, message: err.message };
              }
              throw err;
            }
          }
          if (a.authType !== "register") {
            const custTotp = await getCustomerTotpSecret(db, person.phone);
            if (custTotp) {
              if (a.totpCode) {
                check(
                  verifyTotpCode(custTotp, String(a.totpCode)),
                  "Invalid 6-digit 2FA Authenticator code",
                );
              } else {
                const mfaToken = "mfa_" + token();
                await db.query(
                  `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
                   values($1,$2,'customer_mfa',$3,0,$4)`,
                  [mfaToken, person.phone, person.name || "Customer", Date.now() + 180000],
                );
                return { totpRequired: true, mfaToken };
              }
            }
          }
        }
        sessionData = {
          kind: "customer",
          subject: `customer:${person.phone}`,
          user: person,
          expires: Date.now() + getIdleTimeoutMs(),
        };
      }
      await deleteSession(db, id.key);
      await saveSession(db, sessionId, sessionData);
      setSessionCookie(req, res, id.cookie, sessionId);
      return {};
    }

    // Platform Admin actions
    if (id.mode === "admin") {
      check(id.admin, "Platform admin login required");
      let result: any = {};
      if (a.op === "approve_application") {
        result = await approveApplication(db, str(a.id, 40), id.adminId!, a.password);
        if (result?.storeId) {
          void dispatchPushEvents(db, [
            {
              role: "merchant",
              storeId: result.storeId,
              payload: {
                title: `Store Approved · ${result.storeCode || "NeKi"}`,
                body: "Your kiranam store application was approved! Open Merchant Portal.",
                url: "/merchant/",
                tag: `merch-approved-${result.storeId}`,
                requireInteraction: true,
              },
            },
          ]);
        }
      } else if (a.op === "reject_application") {
        result = await rejectApplication(db, str(a.id, 40), id.adminId!, a.reason);
      } else if (a.op === "store_status") {
        result = await setStoreStatus(
          db,
          str(a.storeId, 40),
          a.status as StoreStatus,
          str(a.reason, 150),
          id.adminId!,
        );
        void dispatchPushEvents(db, [
          {
            role: "merchant",
            storeId: str(a.storeId, 40),
            payload: {
              title: `Store Status: ${a.status}`,
              body: str(a.reason || `Platform updated store status to ${a.status}.`, 110),
              url: "/merchant/",
              tag: `merch-status-${str(a.storeId, 40)}`,
              requireInteraction: true,
            },
          },
        ]);
      } else if (a.op === "inspect_store") {
        result = await auditedInspectStore(
          db,
          id.adminId!,
          str(a.storeId, 40),
          str(a.reason, 150),
        );
      } else if (a.op === "update_ticket") {
        const resTicket = await updateSupportTicket(
          db,
          str(a.id, 40),
          a,
          id.adminId!,
          "PlatformAdmin",
        );
        if (resTicket?.storeId) notifyStore(String(resTicket.storeId));
        if (resTicket?.customerPhone && !String(resTicket.customerPhone).startsWith("admin")) {
          void dispatchPushEvents(db, [
            {
              role: "customer",
              subject: resTicket.customerPhone,
              payload: {
                title: `Support Ticket ${resTicket.status} · #${str(a.id, 40)}`,
                body: resTicket.reply || resTicket.subject || "Admin updated your support request.",
                url: "/shop/?panel=Support",
                tag: `tkt-${str(a.id, 40)}`,
              },
            },
          ]);
        }
      } else if (a.op === "reply_ticket") {
        const replyText = str(a.message || a.reply, 300);
        const resTicket = await replySupportTicket(
          db,
          str(a.id, 40),
          replyText,
          id.adminId!,
          "Admin",
        );
        if (resTicket?.storeId) notifyStore(String(resTicket.storeId));
        if (resTicket?.createdByRole === "Customer") {
          void dispatchPushEvents(db, [
            {
              role: "customer",
              subject: resTicket.customerPhone,
              payload: {
                title: `Admin Reply · Ticket #${str(a.id, 40)}`,
                body: replyText,
                url: "/shop/?panel=Support",
                tag: `tkt-${str(a.id, 40)}`,
              },
            },
          ]);
        } else {
          void dispatchPushEvents(db, [
            {
              role: "merchant",
              storeId: String(resTicket.storeId),
              payload: {
                title: `Admin Reply · #${str(a.id, 40)}`,
                body: replyText,
                url: "/merchant/?tab=Tickets&ticketFilter=From+Admin",
                tag: `merch-tkt-${str(a.id, 40)}`,
              },
            },
          ]);
        }
      } else if (a.op === "create_merchant_ticket") {
        const targetStore = await findStore(db, str(a.storeId, 40));
        check(targetStore, "Store not found");
        result = await createSupportTicket(
          db,
          targetStore.id,
          id.adminId || "Platform Admin",
          { ...a, target: "Store" },
          "Admin",
        );
        notifyStore(targetStore.id);
        void dispatchPushEvents(db, [
          {
            role: "merchant",
            storeId: targetStore.id,
            payload: {
              title: `Message from NeKi Admin · #${result.id}`,
              body: str(a.subject, 90),
              url: "/merchant/?tab=Tickets&ticketFilter=From+Admin",
              tag: `merch-tkt-${result.id}`,
              requireInteraction: true,
            },
          },
        ]);
      } else if (a.op === "update_subscription") {
        result = await updateSubscription(
          db,
          str(a.storeId, 40),
          str(a.action, 30),
          a.planName,
        );
      } else if (a.op === "open_merchant_as_admin") {
        const targetStore = await findStore(db, str(a.storeId, 40));
        check(targetStore, "Store not found");
        const merchToken = issueSessionToken();
        const impTtl = Math.min(getIdleTimeoutMs(), 60 * 60 * 1000);
        await saveSession(db, merchToken, {
          kind: "merchant",
          subject: `admin-impersonate:${targetStore.id}:${id.adminId}`,
          storeId: targetStore.id,
          memberId: "admin:" + id.adminId,
          staffName: `${id.adminId || "Admin"} (Platform Admin)`,
          staffRole: "Owner",
          expires: Date.now() + impTtl,
        });
        setSessionCookie(req, res, "neki_staff", merchToken, impTtl);
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: targetStore.id,
          action: "admin_open_merchant",
          target: targetStore.code,
          reason: str(a.reason || "Platform admin opened merchant workspace", 150),
        });
        await writeCompliance(db, {
          severity: "warning",
          category: "impersonation",
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: targetStore.id,
          title: `Admin Opened Store Portal (${targetStore.code})`,
          detail: `Platform Admin @${id.adminId} opened ${targetStore.name} as Owner (60m max session).`,
          ip,
        });
        result = { url: "/merchant?store=" + targetStore.code };
      } else if (a.op === "set_merchant_password") {
        const targetStore = await findStore(db, str(a.storeId, 40));
        check(targetStore, "Store not found");
        const pw = str(a.password, 60);
        assertStrongPassword(pw, "Store password");
        check(
          pw !== adminPassword,
          "Store password must be different from Platform Admin password",
        );
        const ownerRows = await db.query<{ id: string }>(
          "select id from store_memberships where store_id=$1 and role='Owner' and active=true order by created_at asc limit 1",
          [targetStore.id],
        );
        check(ownerRows.rows[0], "Store owner account not found");
        await db.query(
          "update store_memberships set password_hash=$2, password_custom=true where id=$1",
          [ownerRows.rows[0].id, hashPassword(pw)],
        );
        await clearAuthFailure(db, `merchant:${targetStore.id}:owner`);
        await revokeSessionsBySubject(db, `merchant:${targetStore.id}`);
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: targetStore.id,
          action: "admin_reset_merchant_password",
          target: targetStore.code,
          reason: "Reset merchant owner password cleanly",
        });
        await writeCompliance(db, {
          severity: "warning",
          category: "password_reset",
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: targetStore.id,
          title: `Admin Reset Store Password (${targetStore.code})`,
          detail: `SuperAdmin @${id.adminId} reset Owner password & revoked store sessions`,
          ip,
        });
        result = { ok: true };
      } else if (a.op === "resolve_compliance") {
        await resolveComplianceAlert(
          db,
          str(a.id, 40),
          id.adminId!,
          a.status === "Acknowledged" ? "Acknowledged" : "Resolved",
          String(a.note || "").trim().slice(0, 240) || undefined,
        );
        result = { ok: true };
      } else if (a.op === "unlock_account") {
        const key = str(a.key, 120);
        await clearAuthFailure(db, key);
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: "platform",
          action: "unlock_account",
          target: key,
          reason: "Cleared brute-force login lockout",
        });
        await writeCompliance(db, {
          severity: "info",
          category: "lockout",
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          title: "Lockout Cleared by Admin",
          detail: `Admin @${id.adminId} unlocked ${key}`,
          ip,
        });
        result = { ok: true };
      } else if (a.op === "upsert_admin") {
        result = await upsertPlatformAdmin(db, id.adminRole, a);
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: "platform",
          action: "upsert_admin",
          target: str(a.username, 40),
          reason: `Updated ${a.role || "Admin"} account`,
        });
      } else if (a.op === "setup_totp") {
        const secret = generateTotpSecret();
        await db.query(
          `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
           values($1,$2,'totp_setup',$3,0,$4)
           on conflict(id) do update set code_hash=excluded.code_hash, tries=0, expires=excluded.expires`,
          ["totp:admin:" + id.adminId, id.adminId, encryptSecretAtRest(secret), Date.now() + 600000],
        );
        result = {
          secret,
          uri: buildTotpUri(`Admin-${id.adminId}`, secret),
        };
      } else if (a.op === "confirm_totp") {
        const chId = "totp:admin:" + id.adminId;
        const ch = await db.query<{ code_hash: string; expires: any }>(
          "select code_hash, expires from otp_challenges where id=$1",
          [chId],
        );
        const pending = ch.rows[0];
        check(
          pending && Number(pending.expires) > Date.now(),
          "2FA setup expired. Click Enable 2FA again.",
        );
        const plainSecret = decryptSecretAtRest(pending.code_hash);
        check(
          plainSecret && verifyTotpCode(plainSecret, String(a.code || "")),
          "Invalid 6-digit authenticator code",
        );
        await db.query(
          "update platform_admins set totp_secret=$2 where username=$1",
          [id.adminId, encryptSecretAtRest(plainSecret)],
        );
        await db.query("delete from otp_challenges where id=$1", [chId]);
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: "platform",
          action: "mfa_enabled",
          target: id.adminId!,
          reason: "Enabled TOTP 2FA on Admin account",
        });
        result = { enabled: true };
      } else if (a.op === "disable_totp") {
        await db.query(
          "update platform_admins set totp_secret=null where username=$1",
          [id.adminId],
        );
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: "platform",
          action: "mfa_disabled",
          target: id.adminId!,
          reason: "Disabled TOTP 2FA on Admin account",
        });
        await writeCompliance(db, {
          severity: "critical",
          category: "mfa",
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          title: "Admin 2FA Disabled",
          detail: `TOTP 2FA Authenticator was disabled on Admin @${id.adminId}`,
          ip,
        });
        result = { enabled: false };
      } else if (a.op === "run_maintenance") {
        const summary = await runDatabaseMaintenance(db);
        await writeAudit(db, {
          actorRole: "PlatformAdmin",
          actorId: id.adminId!,
          storeId: "platform",
          action: "db_maintenance",
          target: "database",
          reason: `Cleaned OTP(${summary.expiredOtp}), Sessions(${summary.expiredSessions}), Ops(${summary.prunedOperations}), Archived orders(${summary.archivedOrders})`,
        });
        result = summary;
      } else if (a.op === "reconcile_ledger") {
        const lid = str(a.id, 40);
        await db.query(
          "update payment_ledger set status='Captured' where id=$1 and status in ('Pending','Failed')",
          [lid],
        );
      } else {
        check(false, "Unknown admin action");
      }
      revision++;
      notifyStore("all");
      return result;
    }

    check(id.staff || id.user, "Please sign in again");
    check(
      typeof a.key === "string" && a.key.length <= 80 && a.key.length >= 10,
    );

    // Customer profile & retention operations
    if (
      id.mode === "customer" &&
      id.user &&
      [
        "set_home_store",
        "set_language",
        "toggle_favourite",
        "subscribe_restock",
        "create_ticket",
        "reply_ticket",
        "dispute_ticket",
        "setup_totp",
        "confirm_totp",
        "disable_totp",
      ].includes(a.op)
    ) {
      const profile = await getCustomerProfile(db, id.user.phone);
      if (a.op === "set_home_store") {
        if (!a.store) profile.homeStoreId = undefined;
        else {
          const target = await findStore(db, String(a.store));
          check(target && target.status === "Approved", "Store not available");
          profile.homeStoreId = target.id;
        }
        await saveCustomerProfile(db, profile);
      } else if (a.op === "set_language") {
        check(a.language === "en" || a.language === "te");
        profile.language = a.language;
        await saveCustomerProfile(db, profile);
      } else if (a.op === "toggle_favourite") {
        const target = await resolveTargetStore(req, a.store, id.user);
        const list = profile.favouritesByStore[target.id] || [];
        const pid = Number(a.productId);
        profile.favouritesByStore[target.id] = list.includes(pid)
          ? list.filter((x) => x !== pid)
          : [...list, pid];
        await saveCustomerProfile(db, profile);
      } else if (a.op === "subscribe_restock") {
        const target = await resolveTargetStore(req, a.store, id.user);
        const pid = Number(a.productId);
        check(target.doc.products.some((p) => p.id === pid), "Product not found");
        await db.query(
          `insert into restock_subscriptions(store_id, product_id, customer_phone, notified_at)
           values($1,$2,$3,null)
           on conflict(store_id, product_id, customer_phone) do update set notified_at=null`,
          [target.id, pid, id.user.phone],
        );
      } else if (a.op === "create_ticket") {
        const target = await resolveTargetStore(req, a.store, id.user);
        const created = await createSupportTicket(
          db,
          target.id,
          id.user.phone,
          a,
          "Customer",
        );
        notifyStore(target.id);
        void dispatchPushEvents(db, [
          created.target === "Store" && !created.merchantHidden
            ? {
                role: "merchant",
                storeId: target.id,
                payload: {
                  title: `New Customer Ticket #${created.id}`,
                  body: str(a.subject, 90),
                  url: "/merchant/?tab=Tickets",
                  tag: `merch-tkt-${created.id}`,
                },
              }
            : {
                role: "admin",
                payload: {
                  title: `New Customer Ticket #${created.id}`,
                  body: str(a.subject, 90),
                  url: "/admin/?tab=Support&ticketFilter=Escalated",
                  tag: `adm-tkt-${created.id}`,
                },
              },
        ]);
        return created;
      } else if (a.op === "reply_ticket") {
        const replyText = str(a.message || a.reply, 300);
        const resTicket = await replySupportTicket(
          db,
          str(a.id, 40),
          replyText,
          id.user.phone,
          "Customer",
        );
        notifyStore(resTicket.storeId);
        void dispatchPushEvents(db, [
          resTicket.merchantHidden || resTicket.status === "Disputed"
            ? {
                role: "admin",
                payload: {
                  title: `Customer Reply · #${str(a.id, 40)}`,
                  body: replyText,
                  url: "/admin/?tab=Support&ticketFilter=Escalated",
                  tag: `adm-tkt-${str(a.id, 40)}`,
                },
              }
            : {
                role: "merchant",
                storeId: resTicket.storeId,
                payload: {
                  title: `Customer Reply · #${str(a.id, 40)}`,
                  body: replyText,
                  url: "/merchant/?tab=Tickets",
                  tag: `merch-tkt-${str(a.id, 40)}`,
                },
              },
        ]);
        return resTicket;
      } else if (a.op === "dispute_ticket") {
        const resTicket = await disputeSupportTicket(
          db,
          str(a.id, 40),
          id.user.phone,
          str(a.reason || "Not resolved yet", 250),
        );
        notifyStore(resTicket.storeId);
        void dispatchPushEvents(db, [
          {
            role: "admin",
            payload: {
              title: `Dispute Raised · #${str(a.id, 40)}`,
              body: str(a.reason || "Issue unresolved", 120),
              url: "/admin/?tab=Support&ticketFilter=Disputed",
              tag: `adm-tkt-${str(a.id, 40)}`,
              requireInteraction: true,
            },
          },
        ]);
        return resTicket;
      } else if (a.op === "setup_totp") {
        const secret = generateTotpSecret();
        await db.query(
          `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
           values($1,$2,'totp_setup',$3,0,$4)
           on conflict(id) do update set code_hash=excluded.code_hash, tries=0, expires=excluded.expires`,
          ["totp:customer:" + id.user.phone, id.user.phone, encryptSecretAtRest(secret), Date.now() + 600000],
        );
        return {
          secret,
          uri: buildTotpUri(`Customer-${id.user.phone}`, secret),
        };
      } else if (a.op === "confirm_totp") {
        const chId = "totp:customer:" + id.user.phone;
        const ch = await db.query<{ code_hash: string; expires: any }>(
          "select code_hash, expires from otp_challenges where id=$1",
          [chId],
        );
        const pending = ch.rows[0];
        check(
          pending && Number(pending.expires) > Date.now(),
          "2FA setup expired. Click Enable 2FA again.",
        );
        const plainSecret = decryptSecretAtRest(pending.code_hash);
        check(
          plainSecret && verifyTotpCode(plainSecret, String(a.code || "")),
          "Invalid 6-digit authenticator code",
        );
        await db.query(
          "update customer_accounts set totp_secret=$2, updated_at=$3 where phone=$1",
          [id.user.phone, encryptSecretAtRest(plainSecret), Date.now()],
        );
        await db.query("delete from otp_challenges where id=$1", [chId]);
        await writeAudit(db, {
          actorRole: "Customer",
          actorId: id.user.phone,
          storeId: "platform",
          action: "mfa_enabled",
          target: id.user.phone,
          reason: "Enabled TOTP 2FA on Customer account",
        });
        void dispatchPushEvents(db, [
          {
            role: "customer",
            subject: id.user.phone,
            payload: {
              title: "2FA Authenticator Enabled ✓",
              body: "Two-factor security is now active on your NeKi account.",
              url: "/",
              tag: "sec-mfa",
            },
          },
        ]);
        revision++;
        return { enabled: true };
      } else if (a.op === "disable_totp") {
        await db.query(
          "update customer_accounts set totp_secret=null, updated_at=$2 where phone=$1",
          [id.user.phone, Date.now()],
        );
        await writeCompliance(db, {
          severity: "warning",
          category: "mfa",
          actorRole: "Customer",
          actorId: id.user.phone,
          storeId: "platform",
          title: "Customer 2FA Disabled",
          detail: `Customer ${id.user.name} (${id.user.phone}) disabled 2FA Authenticator`,
          ip,
        });
        revision++;
        notifyStore("all");
        return { enabled: false };
      }
      revision++;
      return {};
    }

    // Merchant platform management operations (RBAC enforced)
    if (
      id.staff &&
      id.storeId &&
      [
        "upsert_member",
        "add_batch",
        "update_subscription",
        "create_ticket",
        "update_ticket",
        "reply_ticket",
        "record_ledger_exception",
        "reconcile_ledger",
        "setup_totp",
        "confirm_totp",
        "disable_totp",
      ].includes(a.op)
    ) {
      const targetStore = await resolveTargetStore(
        req,
        a.store,
        undefined,
        id.storeId,
      );
      let resData: any = {};
      if (a.op === "upsert_member") {
        check(id.staffRole === "Owner", "Only store Owner can manage staff");
        resData = await upsertMember(db, targetStore.id, a);
      } else if (a.op === "add_batch") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        resData = await addInventoryBatch(db, targetStore, a);
      } else if (a.op === "update_subscription") {
        check(id.staffRole === "Owner", "Only store Owner can manage billing");
        resData = await updateSubscription(
          db,
          targetStore.id,
          str(a.action, 30),
          a.planName,
        );
        void dispatchPushEvents(db, [
          {
            role: "admin",
            payload: {
              title: `Store Plan Updated · ${targetStore.name}`,
              body: `${targetStore.code}: ${str(a.action, 30)}${a.planName ? " (" + str(a.planName, 40) + ")" : ""}`,
              url: "/admin/?tab=Stores",
              tag: `adm-sub-${targetStore.id}`,
            },
          },
        ]);
      } else if (a.op === "create_ticket") {
        resData = await createSupportTicket(
          db,
          targetStore.id,
          id.staffName || id.memberId || targetStore.code,
          { ...a, target: a.target === "Developers" ? "Developers" : "Admin" },
          "Merchant",
        );
        void dispatchPushEvents(db, [
          {
            role: "admin",
            payload: {
              title: `Merchant Ticket #${resData.id} · ${targetStore.name}`,
              body: str(a.subject, 90),
              url: "/admin/?tab=Support&ticketFilter=Escalated",
              tag: `adm-tkt-${resData.id}`,
              requireInteraction: true,
            },
          },
        ]);
      } else if (a.op === "update_ticket") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        resData = await updateSupportTicket(
          db,
          str(a.id, 40),
          a,
          id.memberId!,
          id.staffRole!,
          targetStore.id,
        );
        if (resData?.escalated) {
        void dispatchPushEvents(db, [
          {
            role: "admin",
            payload: {
              title: `Ticket Escalated to ${resData.target} · #${str(a.id, 40)}`,
              body: `${targetStore.name}: ${resData.subject || "Needs Admin assistance"}`,
              url: "/admin/?tab=Support&ticketFilter=Escalated",
              tag: `adm-tkt-${str(a.id, 40)}`,
              requireInteraction: true,
            },
          },
        ]);
      }
      if (resData?.customerPhone) {
          void dispatchPushEvents(db, [
            {
              role: "customer",
              subject: resData.customerPhone,
              payload: {
                title: `${targetStore.name} · Ticket ${resData.status}`,
                body: resData.reply || resData.subject || "Your support ticket was updated.",
                url: "/shop/store/" + encodeURIComponent(targetStore.code) + "?panel=Support",
                tag: `tkt-${str(a.id, 40)}`,
              },
            },
          ]);
        }
      } else if (a.op === "reply_ticket") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        const replyText = str(a.message || a.reply, 300);
        resData = await replySupportTicket(
          db,
          str(a.id, 40),
          replyText,
          id.memberId!,
          "Merchant",
          targetStore.id,
        );
        if (resData?.createdByRole === "Admin") {
          void dispatchPushEvents(db, [
            {
              role: "admin",
              payload: {
                title: `${targetStore.name} replied · #${str(a.id, 40)}`,
                body: replyText,
                url: "/admin/?tab=Support&ticketFilter=Admin+-%3E+Merchant",
                tag: `adm-tkt-${str(a.id, 40)}`,
              },
            },
          ]);
        } else if (resData?.customerPhone) {
          void dispatchPushEvents(db, [
            {
              role: "customer",
              subject: resData.customerPhone,
              payload: {
                title: `${targetStore.name} replied · #${str(a.id, 40)}`,
                body: replyText,
                url: "/shop/store/" + encodeURIComponent(targetStore.code) + "?panel=Support",
                tag: `tkt-${str(a.id, 40)}`,
              },
            },
          ]);
        }
      } else if (a.op === "record_ledger_exception") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        const excAmount = Number(a.amount ?? 100);
        check(
          Number.isSafeInteger(excAmount) && excAmount >= 100 && excAmount <= 10000000,
          "Invalid amount",
        );
        await recordLedger(db, {
          storeId: targetStore.id,
          orderId: str(a.orderId || "MANUAL", 30),
          kind: a.kind === "Refund" ? "Refund" : "Capture",
          method: str(a.method || "Demo prepaid", 30),
          amount: excAmount,
          status: a.status === "Pending" ? "Pending" : "Failed",
          providerRef: "exc_" + token().slice(0, 8),
        });
        await writeCompliance(db, {
          severity: "critical",
          category: "payment",
          actorRole: "Merchant",
          actorId: id.memberId!,
          storeId: targetStore.id,
          title: `Payment Ledger Exception (${targetStore.code})`,
          detail: `Order #${str(a.orderId || "MANUAL", 30)} flagged ${a.status || "Failed"} for ${Math.round(Number(a.amount || 100) / 100)} INR`,
          ip,
        });
        revision++;
        notifyStore("all");
      } else if (a.op === "reconcile_ledger") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        await db.query(
          "update payment_ledger set status='Captured' where id=$1 and store_id=$2 and status in ('Pending','Failed')",
          [str(a.id, 40), targetStore.id],
        );
      } else if (a.op === "setup_totp") {
        check(id.memberId, "Staff account required to set up 2FA");
        const secret = generateTotpSecret();
        await db.query(
          `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
           values($1,$2,'totp_setup',$3,0,$4)
           on conflict(id) do update set code_hash=excluded.code_hash, tries=0, expires=excluded.expires`,
          ["totp:member:" + id.memberId, id.memberId, encryptSecretAtRest(secret), Date.now() + 600000],
        );
        resData = {
          secret,
          uri: buildTotpUri(
            `${targetStore.code}-${id.staffName || id.staffRole || "Owner"}`,
            secret,
          ),
        };
      } else if (a.op === "confirm_totp") {
        check(id.memberId, "Staff account required to confirm 2FA");
        const chId = "totp:member:" + id.memberId;
        const ch = await db.query<{ code_hash: string; expires: any }>(
          "select code_hash, expires from otp_challenges where id=$1",
          [chId],
        );
        const pending = ch.rows[0];
        check(
          pending && Number(pending.expires) > Date.now(),
          "2FA setup expired. Click Enable 2FA again.",
        );
        const plainSecret = decryptSecretAtRest(pending.code_hash);
        check(
          plainSecret && verifyTotpCode(plainSecret, String(a.code || "")),
          "Invalid 6-digit authenticator code",
        );
        await db.query(
          "update store_memberships set totp_secret=$2 where id=$1 and store_id=$3",
          [id.memberId, encryptSecretAtRest(plainSecret), targetStore.id],
        );
        await db.query("delete from otp_challenges where id=$1", [chId]);
        await writeAudit(db, {
          actorRole: "Merchant",
          actorId: id.memberId!,
          storeId: targetStore.id,
          action: "mfa_enabled",
          target: targetStore.code,
          reason: `Enabled TOTP 2FA on ${id.staffRole || "Store"} account`,
        });
        resData = { enabled: true };
      } else if (a.op === "disable_totp") {
        check(id.memberId, "Staff account required to disable 2FA");
        await db.query(
          "update store_memberships set totp_secret=null where id=$1 and store_id=$2",
          [id.memberId, targetStore.id],
        );
        await writeCompliance(db, {
          severity: "critical",
          category: "mfa",
          actorRole: "Merchant",
          actorId: id.memberId!,
          storeId: targetStore.id,
          title: `Store 2FA Disabled (${targetStore.code})`,
          detail: `${id.staffName || id.staffRole || "Owner"} disabled 2FA Authenticator on ${targetStore.name}`,
          ip,
        });
        revision++;
        notifyStore("all");
        resData = { enabled: false };
      }
      notifyStore(targetStore.id);
      return resData;
    }

    const targetStore = await resolveTargetStore(
      req,
      a.store,
      id.user,
      id.staff ? id.storeId : undefined,
    );

    if (a.op === "collect" || a.op === "verify") {
      check(id.staff, "Staff login required");
      const pickupLockKey = `pickup:${targetStore.id}:${str(String(a.id || ""), 40)}`;
      limit(ip + "pickup" + targetStore.id + a.id, 8);
      await assertNotLocked(db, pickupLockKey);
      try {
        if (a.op === "verify") {
          const vRes = command(targetStore.doc, a, id.staff, undefined, {
            role: id.staffRole,
          });
          await clearAuthFailure(db, pickupLockKey);
          return vRes;
        }
      } catch (err) {
        const fail = await recordAuthFailure(db, pickupLockKey);
        if (fail.locked) {
          await writeCompliance(db, {
            severity: "critical",
            category: "auth",
            actorRole: "Merchant",
            actorId: id.memberId || id.storeId || "staff",
            storeId: targetStore.id,
            title: `Pickup Verification Locked (#${str(String(a.id || ""), 30)})`,
            detail: "5 consecutive wrong pickup codes entered on order verification",
            ip,
          });
          revision++;
          notifyStore("all");
        }
        throw err;
      }
    }

    if (
      (a.op === "checkout" && a.method === "Razorpay") ||
      a.op === "pay_razorpay"
    ) {
      check(
        verifyRazorpaySignature({
          razorpayOrderId: String(a.razorpayOrderId || ""),
          razorpayPaymentId: String(a.razorpayPaymentId || ""),
          razorpaySignature: String(a.razorpaySignature || ""),
        }),
        "Payment signature verification failed",
      );
    }

    if (a.op === "retry_razorpay_refund") {
      check(id.staff && id.staffRole, "Staff login required");
      check(
        canStaffPerform(id.staffRole!, "retry_razorpay_refund"),
        "Permission denied",
      );
      check(isRazorpayEnabled(), "Razorpay API keys are not configured");
      const ordId = str(a.id, 40);
      const existingOrd = targetStore.doc.orders.find((o) => o.id === ordId);
      check(
        existingOrd &&
          existingOrd.method === "Razorpay" &&
          existingOrd.refundDue &&
          existingOrd.refundDue > 0 &&
          existingOrd.refundStatus !== "Refunded" &&
          existingOrd.paymentId,
        "No pending Razorpay refund on this order",
      );
      const retryRes = await refundRazorpayPayment(
        existingOrd!.paymentId!,
        existingOrd!.refundDue!,
      );
      await db.transaction(async (tx) => {
        const locked = await lockStoreForUpdate(tx, targetStore.id);
        const ord = locked?.doc.orders.find((o) => o.id === ordId);
        if (!locked || !ord) return;
        if (retryRes.ok) {
          ord.refundStatus = "Refunded";
          if (retryRes.refundId) ord.refundId = retryRes.refundId;
          delete ord.refundError;
          ord.history.push({
            message: `Auto-refund sent via Razorpay${retryRes.refundId ? ` (${retryRes.refundId})` : ""}`,
            at: Date.now(),
          });
          await tx.query(
            "update payment_ledger set status='Refunded', provider_ref=coalesce(nullif($3,''), provider_ref) where store_id=$1 and order_id=$2 and kind='Refund'",
            [locked.id, ord.id, retryRes.refundId || ""],
          );
        } else {
          ord.refundStatus = "Pending";
          ord.refundError = retryRes.error || "Razorpay refund failed";
        }
        ord.version++;
        await saveStoreDoc(tx, locked);
      });
      notifyStore(targetStore.id);
      if (!retryRes.ok) {
        throw new BadRequestException(retryRes.error || "Razorpay refund failed");
      }
      return { ok: true, refundId: retryRes.refundId };
    }

    const actorKey = id.staff
      ? "merchant:" + targetStore.id
      : "customer:" + id.user!.phone;
    const scope = targetStore.id + ":" + actorKey + ":" + a.key;
    const hash = fingerprint(JSON.stringify(a));

    let image: Buffer | undefined;
    if (a.photo) {
      check(
        (a.op === "list" || a.op === "product" || a.op === "settings") &&
          isAllowedRasterImageDataUrl(a.photo, 4_500_000),
        "Photo must be a valid JPEG/PNG/WebP image under 3 MB on list requests, products, and shop scanner",
      );
      try {
        image = await sharp(Buffer.from(a.photo.split(",")[1], "base64"), {
          limitInputPixels: 24000000,
        })
          .rotate()
          .resize(
            a.op === "product"
              ? {
                  width: 600,
                  height: 600,
                  fit: "contain",
                  background: { r: 255, g: 255, b: 255, alpha: 1 },
                }
              : a.op === "settings"
                ? { width: 720, height: 720, fit: "inside", withoutEnlargement: true }
                : { width: 1400, withoutEnlargement: true },
          )
          .flatten(a.op === "product" ? { background: "#ffffff" } : false)
          .webp({ quality: 90 })
          .toBuffer();
      } catch {
        throw new BadRequestException("Choose a valid photo under 3 MB");
      }
    }

    let defaultCustomerUpi: string | undefined;
    if (a.op === "cancel" || a.op === "missed" || a.op === "collect") {
      const targetOrd = targetStore.doc.orders.find((o) => o.id === a.id);
      if (targetOrd?.user?.phone) {
        const prof = await getCustomerProfile(db, targetOrd.user.phone);
        defaultCustomerUpi = prof.defaultUpi;
      }
    }

    let preEnrichedAction = a;
    if (
      (process.env.GEMINI_API_KEY || "").trim() &&
      (a.op === "product" || a.op === "launch_mrp_variant")
    ) {
      const targetProd = a.op === "product" ? a.product : undefined;
      const existingStored =
        a.op === "product" && Number(targetProd?.id ?? -1) >= 0
          ? targetStore.doc.products.find((p) => p.id === Number(targetProd?.id))
          : undefined;
      const candidateName = String(
        a.op === "product" ? targetProd?.name || "" : a.newName || "",
      ).trim();
      const rawUserTe = String(
        a.op === "product" ? targetProd?.nameTe || "" : a.nameTe || "",
      ).trim();
      const hasTeluguChars = /[\u0C00-\u0C7F]/.test(rawUserTe);
      const renamedWithStaleTe = Boolean(
        existingStored &&
          existingStored.name !== candidateName &&
          rawUserTe === (existingStored.nameTe || ""),
      );
      if (
        candidateName &&
        (!hasTeluguChars || renamedWithStaleTe)
      ) {
        let productImageUrl: string | undefined;
        try {
          if (image) {
            const jpg = await sharp(image)
              .rotate()
              .resize({ width: 192, withoutEnlargement: true })
              .jpeg({ quality: 62 })
              .toBuffer();
            productImageUrl = `data:image/jpeg;base64,${jpg.toString("base64")}`;
          } else if (existingStored?.photo) {
            const media = await getMedia(
              db,
              "product",
              targetStore.id,
              String(existingStored.id),
            );
            if (media?.length) {
              const jpg = await sharp(media)
                .resize({ width: 192, withoutEnlargement: true })
                .jpeg({ quality: 62 })
                .toBuffer();
              productImageUrl = `data:image/jpeg;base64,${jpg.toString("base64")}`;
            }
          }
        } catch {
          productImageUrl = undefined;
        }
        try {
          const inlineIndexed = await Promise.race([
            runCatalogIndexAgent({
              products: [
                {
                  id: Number(targetProd?.id ?? -1),
                  name: candidateName,
                  nameTe: hasTeluguChars && !renamedWithStaleTe ? rawUserTe : undefined,
                  aliases: String(targetProd?.aliases || ""),
                  unit: String(targetProd?.unit || existingStored?.unit || ""),
                  category:
                    typeof targetProd?.cat === "number" && cats[targetProd.cat]
                      ? cats[targetProd.cat]
                      : existingStored
                        ? cats[existingStored.cat]
                        : undefined,
                  productType: targetProd?.productType || existingStored?.productType,
                  ...(productImageUrl ? { imageDataUrl: productImageUrl } : {}),
                },
              ],
              storeName: targetStore.name,
            }),
            new Promise<undefined>((resolve) =>
              setTimeout(() => resolve(undefined), 1800),
            ),
          ]);
          const first = inlineIndexed?.items?.[0];
          if (first?.nameTe && a.op === "product" && a.product) {
            preEnrichedAction = {
              ...a,
              product: {
                ...a.product,
                nameTe: first.nameTe,
                aliases: first.aliases || a.product.aliases,
              },
            };
          } else if (first?.nameTe && a.op === "launch_mrp_variant") {
            preEnrichedAction = { ...a, nameTe: first.nameTe };
          }
        } catch {
          // fall back seamlessly to compositional/phonetic Telugu + async retry
        }
      }
    }

    return db
      .transaction(async (tx) => {
        const saved = await tx.query<{ response: object; hash: string }>(
          "select response,hash from operations where key=$1",
          [scope],
        );
        if (saved.rows.length) {
          check(saved.rows[0].hash === hash, "Retry with original details");
          return { result: saved.rows[0].response, mediaAction: undefined };
        }
        const row = (
          await tx.query("select * from stores where id=$1 for update", [
            targetStore.id,
          ])
        ).rows[0];
        const lockedStore = rowToStore(row);
        const beforeOrder = a.id
          ? lockedStore.doc.orders.find((x) => x.id === a.id)
          : undefined;
        const beforePackingDone = beforeOrder
          ? beforeOrder.status === "Packing" ||
            beforeOrder.lines.some((l) => l.packed)
          : false;
        let txLedgerQueue: LedgerDraft[] = [];
        const ledgerQueue: LedgerDraft[] = [];
        const restockedIds: number[] = [];
        const cmdPayload =
          preEnrichedAction.op === "product" && image
            ? { ...preEnrichedAction, photoVersion: Date.now() }
            : preEnrichedAction.op === "settings" && image
              ? { ...preEnrichedAction, paymentQrVersion: Date.now() }
              : defaultCustomerUpi
                ? { ...preEnrichedAction, defaultCustomerUpi }
                : preEnrichedAction;
        const result = command(lockedStore.doc, cmdPayload, id.staff, id.user, {
          role: id.staffRole,
          suspended: lockedStore.status === "Suspended",
          onLedger: (entry) => ledgerQueue.push(entry),
          onRestock: (pid) => restockedIds.push(pid),
        });
        txLedgerQueue = ledgerQueue;
        const pushEvents: PushDispatch[] = buildStorePushEvents({
          op: a.op,
          actorIsStaff: Boolean(id.staff),
          storeId: lockedStore.id,
          storeCode: lockedStore.code,
          storeName: lockedStore.name,
          doc: lockedStore.doc,
          actionPayload: a,
          result,
          beforePackingDone,
        });
        let mediaAction:
          | {
              kind: "put" | "delete";
              media: "list" | "product" | "payment_qr";
              id: string;
            }
          | undefined;
        if (image && a.op === "list")
          mediaAction = { kind: "put", media: "list", id: String(result.id) };
        if (image && a.op === "product")
          mediaAction = { kind: "put", media: "product", id: String(result.id) };
        if (image && a.op === "settings")
          mediaAction = { kind: "put", media: "payment_qr", id: "scanner" };
        if (a.removePhoto && a.op === "product")
          mediaAction = {
            kind: "delete",
            media: "product",
            id: String(a.product?.id),
          };
        if (a.removePaymentQr && a.op === "settings")
          mediaAction = {
            kind: "delete",
            media: "payment_qr",
            id: "scanner",
          };
        if (
          ["checkout", "dismiss"].includes(a.op) &&
          a.request &&
          lockedStore.doc.requests.find((r) => r.id === a.request)?.closed
        ) {
          mediaAction = {
            kind: "delete",
            media: "list",
            id: String(a.request),
          };
        }
        for (const l of ledgerQueue) {
          if (
            a.op === "confirm_upi" &&
            l.kind === "Capture" &&
            l.status === "Captured"
          ) {
            const upd = await tx.query(
              "update payment_ledger set status='Captured', provider_ref=$3 where store_id=$1 and order_id=$2 and kind='Capture' and method='UPI' and status='Pending'",
              [lockedStore.id, l.orderId, l.providerRef],
            );
            if ((upd.rowCount || 0) > 0) continue;
          }
          await tx.query(
            `insert into payment_ledger(id, store_id, order_id, kind, method, amount, status, provider_ref, created_at)
             values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [
              "led_" + token().slice(0, 12),
              lockedStore.id,
              l.orderId,
              l.kind,
              l.method,
              l.amount,
              l.status,
              l.providerRef,
              Date.now(),
            ],
          );
        }
        if (a.op === "mark_upi_refund") {
          await tx.query(
            "update payment_ledger set status='Refunded' where store_id=$1 and order_id=$2 and kind='Refund' and status='Pending'",
            [lockedStore.id, String(a.id)],
          );
        }
        for (const pid of restockedIds) {
          const subs = await tx.query<{ customer_phone: string }>(
            "select customer_phone from restock_subscriptions where store_id=$1 and product_id=$2 and notified_at is null",
            [lockedStore.id, pid],
          );
          if (subs.rows.length) {
            const pName =
              lockedStore.doc.products.find((x) => x.id === pid)?.name ||
              "An item you follow";
            for (const subRow of subs.rows) {
              pushEvents.push({
                role: "customer",
                subject: subRow.customer_phone,
                payload: {
                  title: `Back in Stock · ${lockedStore.name}`,
                  body: `${pName} is back on shelves! Tap to order before it runs out.`,
                  url: "/shop/store/" + encodeURIComponent(lockedStore.code) + "?product=" + pid,
                  tag: `restock-${lockedStore.id}-${pid}`,
                },
              });
            }
          }
          await tx.query(
            "update restock_subscriptions set notified_at=$3 where store_id=$1 and product_id=$2 and notified_at is null",
            [lockedStore.id, pid, Date.now()],
          );
        }
        await saveStoreDoc(tx, lockedStore);
        const variantsToBatch: {
          oldId: number;
          newId: number;
          mrpPrice: number;
          costPrice: number;
          batchQty: number;
          batchCode: string;
          supplier: string;
          expiryDate: string;
        }[] = [];
        const defaultExpIso = new Date(Date.now() + 180 * 86400000)
          .toISOString()
          .slice(0, 10);
        if (
          a.op === "launch_mrp_variant" &&
          result &&
          "id" in result &&
          typeof result.id === "number" &&
          Number((result as any).batchQty) > 0
        ) {
          variantsToBatch.push({
            oldId: Number(a.oldProductId),
            newId: result.id,
            mrpPrice: Number((result as any).mrpPrice || a.mrpPrice),
            costPrice: Number((result as any).costPrice ?? a.costPrice ?? 0),
            batchQty: Number((result as any).batchQty),
            batchCode: String(
              a.batchCode || `MRP-${Math.round(Number(a.mrpPrice || 0) / 100)}`,
            )
              .trim()
              .slice(0, 40),
            supplier: String(a.supplier || "Wholesale Bill")
              .trim()
              .slice(0, 80),
            expiryDate: String(a.expiryDate || defaultExpIso)
              .trim()
              .slice(0, 20),
          });
        } else if (
          a.op === "bulk_reprice" &&
          result
        ) {
          if (
            "launchedVariants" in result &&
            Array.isArray((result as any).launchedVariants)
          ) {
            for (const lv of (result as any).launchedVariants) {
              if (Number(lv.batchQty) > 0) {
                variantsToBatch.push({
                  oldId: Number(lv.oldId),
                  newId: Number(lv.newId),
                  mrpPrice: Number(lv.mrpPrice),
                  costPrice: Number(lv.costPrice ?? 0),
                  batchQty: Number(lv.batchQty),
                  batchCode: String(
                    lv.batchCode || `MRP-${Math.round(Number(lv.mrpPrice) / 100)}`,
                  )
                    .trim()
                    .slice(0, 40),
                  supplier: String(lv.supplier || "Wholesale Bill")
                    .trim()
                    .slice(0, 80),
                  expiryDate: String(lv.expiryDate || defaultExpIso)
                    .trim()
                    .slice(0, 20),
                });
              }
            }
          }
          if (
            "stockBatches" in result &&
            Array.isArray((result as any).stockBatches)
          ) {
            for (const sb of (result as any).stockBatches) {
              if (Number(sb.batchQty) > 0) {
                variantsToBatch.push({
                  oldId: Number(sb.productId),
                  newId: Number(sb.productId),
                  mrpPrice: 0,
                  costPrice: Number(sb.costPrice ?? 0),
                  batchQty: Number(sb.batchQty),
                  batchCode: String(sb.batchCode || "BILL-REC")
                    .trim()
                    .slice(0, 40),
                  supplier: String(sb.supplier || "Dealer Receipt")
                    .trim()
                    .slice(0, 80),
                  expiryDate: String(sb.expiryDate || defaultExpIso)
                    .trim()
                    .slice(0, 20),
                });
              }
            }
          }
        }
        for (const vb of variantsToBatch) {
          await tx.query(
            `insert into inventory_batches(id, store_id, product_id, batch_code, supplier, cost_price, qty, remaining_qty, expiry_date, created_at)
             values($1,$2,$3,$4,$5,$6,$7,$7,$8,$9)`,
            [
              "bat_" + token().slice(0, 10),
              lockedStore.id,
              vb.newId,
              vb.batchCode,
              vb.supplier,
              vb.costPrice,
              vb.batchQty,
              vb.expiryDate,
              Date.now(),
            ],
          );
        }
        if (a.op === "collect" && a.id) {
          const collectedOrder = lockedStore.doc.orders.find(
            (o) => o.id === String(a.id) && o.status === "Collected",
          );
          if (collectedOrder) {
            await consumeBatchesFifo(tx, lockedStore.id, collectedOrder.lines);
          }
        }
        await tx.query(
          "insert into operations(key,hash,action,response) values($1,$2,$3,$4::jsonb)",
          [scope, hash, a.op, JSON.stringify(result)],
        );
        const aiTeluguCandidates =
          preEnrichedAction === a &&
          (process.env.GEMINI_API_KEY || "").trim() &&
          (a.op === "product" || a.op === "launch_mrp_variant" || a.op === "import_products")
            ? (() => {
                const explicitUserTe =
                  typeof a.product?.nameTe === "string" && a.product.nameTe.trim();
                const newId =
                  typeof (result as any)?.id === "number"
                    ? Number((result as any).id)
                    : undefined;
                return lockedStore.doc.products
                  .filter((p) => {
                    if (hasCuratedLexiconMatch(p.name)) return false;
                    if (a.op === "product" || a.op === "launch_mrp_variant") {
                      return !explicitUserTe && (newId === undefined || p.id === newId);
                    }
                    return true;
                  })
                  .slice(-6)
                  .map((p) => ({
                    id: p.id,
                    name: p.name,
                    nameTe: p.nameTe,
                    aliases: p.aliases,
                  }));
              })()
            : [];
        return { result, mediaAction, txLedgerQueue, pushEvents, aiTeluguCandidates };
      })
      .then(async ({ result, mediaAction, txLedgerQueue, pushEvents, aiTeluguCandidates }) => {
        const photoCopyPairs: { oldId: number; newId: number }[] = [];
        if (
          a.op === "launch_mrp_variant" &&
          result &&
          "id" in result &&
          typeof result.id === "number" &&
          a.oldProductId !== undefined
        ) {
          photoCopyPairs.push({
            oldId: Number(a.oldProductId),
            newId: result.id,
          });
        } else if (
          a.op === "bulk_reprice" &&
          result &&
          "launchedVariants" in result &&
          Array.isArray((result as any).launchedVariants)
        ) {
          for (const lv of (result as any).launchedVariants) {
            photoCopyPairs.push({
              oldId: Number(lv.oldId),
              newId: Number(lv.newId),
            });
          }
        }
        for (const pair of photoCopyPairs) {
          const oldProd = targetStore.doc.products.find(
            (x) => x.id === pair.oldId,
          );
          if (oldProd?.photo) {
            const copied = await getMedia(
              db,
              "product",
              targetStore.id,
              String(oldProd.id),
            );
            if (copied) {
              await putMedia(
                db,
                "product",
                targetStore.id,
                String(pair.newId),
                copied,
              );
            }
          }
        }
        if (mediaAction?.kind === "put" && image) {
          await putMedia(
            db,
            mediaAction.media,
            targetStore.id,
            mediaAction.id,
            image,
          );
        } else if (mediaAction?.kind === "delete") {
          await deleteMedia(
            db,
            mediaAction.media,
            targetStore.id,
            mediaAction.id,
          );
        }
        if (aiTeluguCandidates && aiTeluguCandidates.length > 0) {
          const storeId = targetStore.id;
          const storeName = targetStore.name;
          void runCatalogIndexAgent({ products: aiTeluguCandidates, storeName })
            .then(async (indexed) => {
              if (!indexed?.items?.length) return;
              await db
                .transaction(async (tx) => {
                  const locked = await lockStoreForUpdate(tx, storeId);
                  if (!locked) return;
                  let changed = false;
                  for (const item of indexed.items) {
                    const prod = locked.doc.products.find((x) => x.id === item.id);
                    if (!prod) continue;
                    if (item.nameTe && item.nameTe !== prod.nameTe) {
                      prod.nameTe = item.nameTe;
                      changed = true;
                    }
                    if (item.aliases && item.aliases !== prod.aliases) {
                      prod.aliases = item.aliases;
                      changed = true;
                    }
                  }
                  if (changed) {
                    await tx.query(
                      "update stores set doc=$2::jsonb where id=$1",
                      [storeId, JSON.stringify(locked.doc)],
                    );
                  }
                })
                .catch(() => {});
              notifyStore(storeId);
            })
            .catch(() => {});
        }
        if (
          id.user &&
          (a.op === "submit_upi" || a.op === "set_refund_upi") &&
          typeof a.customerUpi === "string" &&
          /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(a.customerUpi.trim())
        ) {
          const prof = await getCustomerProfile(db, id.user.phone);
          await saveCustomerProfile(db, {
            ...prof,
            defaultUpi: a.customerUpi.trim().slice(0, 60),
          });
        }
        if (txLedgerQueue && isRazorpayEnabled()) {
          for (const l of txLedgerQueue) {
            if (l.kind === "Refund" && l.method === "Razorpay") {
              const rzpRes = await refundRazorpayPayment(l.providerRef, l.amount);
              await db.transaction(async (tx) => {
                const locked = await lockStoreForUpdate(tx, targetStore.id);
                const ord = locked?.doc.orders.find((o) => o.id === l.orderId);
                if (!locked || !ord) return;
                if (rzpRes.ok) {
                  ord.refundStatus = "Refunded";
                  if (rzpRes.refundId) ord.refundId = rzpRes.refundId;
                  delete ord.refundError;
                  ord.history.push({
                    message: `Auto-refund sent via Razorpay${rzpRes.refundId ? ` (${rzpRes.refundId})` : ""}`,
                    at: Date.now(),
                  });
                  await tx.query(
                    "update payment_ledger set status='Refunded', provider_ref=coalesce(nullif($3,''), provider_ref) where store_id=$1 and order_id=$2 and kind='Refund'",
                    [locked.id, ord.id, rzpRes.refundId || ""],
                  );
                } else {
                  ord.refundStatus = "Pending";
                  ord.refundError = rzpRes.error || "Razorpay refund requires retry";
                  await tx.query(
                    "update payment_ledger set status='Pending' where store_id=$1 and order_id=$2 and kind='Refund'",
                    [locked.id, ord.id],
                  );
                }
                ord.version++;
                await saveStoreDoc(tx, locked);
              });
              if (!rzpRes.ok) {
                await writeCompliance(db, {
                  category: "payment",
                  severity: "warning",
                  actorRole: id.staff ? "Staff" : "Customer",
                  actorId: id.memberId || id.user?.phone || targetStore.code,
                  storeId: targetStore.id,
                  title: `Razorpay Auto-Refund Pending (#${l.orderId})`,
                  detail:
                    rzpRes.error ||
                    "Gateway rejected automatic refund; retry from Merchant Queue.",
                });
                pushEvents.push({
                  role: "merchant",
                  storeId: targetStore.id,
                  payload: {
                    title: `Refund Retry Needed · #${l.orderId}`,
                    body: rzpRes.error || "Automatic Razorpay refund failed. Tap to retry.",
                    url: `/merchant/?tab=Queue&q=${encodeURIComponent(l.orderId)}`,
                    tag: `merch-refund-${l.orderId}`,
                    requireInteraction: true,
                  },
                });
              }
            }
          }
        }
        if (pushEvents?.length) {
          void dispatchPushEvents(db, pushEvents);
        }
        notifyStore(targetStore.id);
        return result;
      });
  }
}

@Module({ controllers: [Api] })
class App {}

async function openDatabase() {
  db = await initDatabase(process.env.NEKI_DATA || "./data");
  await initPush(db);
  if (
    process.env.NODE_ENV === "production" &&
    (adminPassword === "neki-admin" || defaultStaffPassword === "neki-demo")
  ) {
    await writeCompliance(db, {
      severity: "critical",
      category: "auth",
      actorRole: "System",
      actorId: "startup-guard",
      storeId: "platform",
      title: "Production Running Default Credentials",
      detail:
        "Configure strong NEKI_ADMIN_PASSWORD and NEKI_STAFF_PASSWORD environment variables immediately.",
    });
  }
  const allStores = await listStores(db, true);
  for (const store of allStores) {
    let migrated = false;
    for (const row of [store.doc.settings, ...store.doc.orders]) {
      for (const key of ["shelf", "shelves"]) {
        if (Object.hasOwn(row, key)) {
          Reflect.deleteProperty(row, key);
          migrated = true;
        }
      }
    }
    if (backfillPasses(store.doc) || migrated) {
      await saveStoreDoc(db, store);
    }
  }
}

async function main() {
  let ready = false;
  if (process.env.NODE_ENV === "production") {
    if (
      !process.env.NEKI_ADMIN_PASSWORD ||
      process.env.NEKI_ADMIN_PASSWORD === "neki-admin" ||
      process.env.NEKI_ADMIN_PASSWORD.length < 8
    ) {
      console.warn(
        "[SECURITY-WARN] NEKI_ADMIN_PASSWORD is missing, weak (<8 chars), or set to default in production.",
      );
    }
    if (
      !process.env.NEKI_STAFF_PASSWORD ||
      process.env.NEKI_STAFF_PASSWORD === "neki-demo" ||
      process.env.NEKI_STAFF_PASSWORD.length < 8
    ) {
      console.warn(
        "[SECURITY-WARN] NEKI_STAFF_PASSWORD is missing, weak (<8 chars), or set to default in production.",
      );
    }
  }
  const app = await NestFactory.create<NestExpressApplication>(App, {
    logger: ["error"],
    bodyParser: false,
  });
  app.disable("x-powered-by");
  app.useGlobalFilters(new SafeApiExceptionFilter());
  app.set("trust proxy", 1);
  (app as any).useBodyParser("json", {
    limit: "12mb",
    verify: (req: any, _res: any, buf: Buffer) => {
      req.rawBody = buf;
    },
  });
  app.use((req: Request, res: Response, next: () => void) => {
    if (!ready)
      return res.status(503).send("NeKi is starting. Please retry shortly.");
    if (req.body && typeof req.body === "object") {
      req.body = stripPrototypeKeys(req.body);
    }
    const isHttps =
      req.secure ||
      req.headers["x-forwarded-proto"] === "https" ||
      (process.env.PUBLIC_ORIGIN || "").trim().startsWith("https://");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Origin-Agent-Cluster", "?1");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader(
      "Permissions-Policy",
      "geolocation=(self), camera=(self), microphone=(self)",
    );
    if (isHttps) {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    const publicHost = (process.env.PUBLIC_ORIGIN || "").trim()
      ? new URL(process.env.PUBLIC_ORIGIN!.trim()).hostname.toLowerCase()
      : "";
    if (req.path.startsWith("/api/")) {
      res.setHeader("X-Request-Id", randomUUID().slice(0, 12));
      res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
      const reqHost = (req.hostname || "").toLowerCase();
      const rawHost = String(req.headers.host || "")
        .split(":")[0]
        .toLowerCase();
      const isAllowedHostname = (h: string) =>
        /^(localhost|127\.0\.0\.1|\[::1\]|::1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)$/.test(
          h,
        ) ||
        (publicHost
          ? h === publicHost
          : /\.(onrender\.com|koyeb\.app|fly\.dev)$/.test(h));
      const isHostAllowed =
        isAllowedHostname(reqHost) && (!rawHost || isAllowedHostname(rawHost));
      if (!isHostAllowed) return res.sendStatus(403);

      const isWebhook = req.path === "/api/payments/razorpay/webhook";
      if (req.method !== "GET" && req.method !== "HEAD" && !isWebhook) {
        if (req.headers["sec-fetch-site"] === "cross-site") {
          return res.sendStatus(403);
        }
        const ct = String(req.headers["content-type"] || "").toLowerCase();
        if (
          ct.includes("application/x-www-form-urlencoded") ||
          ct.includes("multipart/form-data") ||
          ct.includes("text/plain")
        ) {
          return res.sendStatus(403);
        }
        const originHdr = String(req.headers.origin || "").trim();
        if (originHdr) {
          try {
            const originHost = new URL(originHdr).hostname.toLowerCase();
            const allowedOrigin =
              originHost === reqHost ||
              originHost === rawHost ||
              (publicHost && originHost === publicHost);
            if (!allowedOrigin) return res.sendStatus(403);
          } catch {
            return res.sendStatus(403);
          }
        }
      }
    }
    if (req.method === "GET" && req.path === "/robots.txt") {
      res.setHeader("Cache-Control", "public, max-age=3600");
      return res
        .type("text/plain; charset=utf-8")
        .send("User-agent: *\nDisallow: /admin/\nDisallow: /merchant/\nDisallow: /api/\n");
    }
    if (req.method === "GET" && req.path === "/.well-known/security.txt") {
      res.setHeader("Cache-Control", "public, max-age=3600");
      return res
        .type("text/plain; charset=utf-8")
        .send(
          `Contact: mailto:security@nearbykiranam.in\nExpires: 2027-12-31T23:59:59Z\nPreferred-Languages: en, te\nCanonical: ${resolveOrigin(req)}/.well-known/security.txt\n`,
        );
    }
    if (
      req.method === "GET" &&
      (req.path === "/shop/sw.js" ||
        req.path === "/merchant/sw.js" ||
        req.path === "/admin/sw.js")
    ) {
      res.setHeader("Cache-Control", "no-store");
      res.type("application/javascript; charset=utf-8");
      return res.send(readFileSync(resolve("dist/sw.js"), "utf8"));
    }
    if (
      req.method === "GET" &&
      (req.path === "/shop/manifest.webmanifest" ||
        req.path === "/merchant/manifest.webmanifest" ||
        req.path === "/admin/manifest.webmanifest" ||
        req.path === "/app.webmanifest")
    ) {
      const sub =
        req.path === "/merchant/manifest.webmanifest"
          ? "dist/merchant/manifest.webmanifest"
          : req.path === "/admin/manifest.webmanifest"
            ? "dist/admin/manifest.webmanifest"
            : "dist/shop/manifest.webmanifest";
      res.setHeader("Cache-Control", "no-cache");
      res.type("application/manifest+json; charset=utf-8");
      return res.send(readFileSync(resolve(sub), "utf8"));
    }
    if (req.method === "GET") {
      const queryStr = req.originalUrl.includes("?")
        ? req.originalUrl.slice(req.originalUrl.indexOf("?"))
        : "";
      if (req.path === "/") {
        return res.redirect(302, "/shop/" + queryStr);
      }
      if (req.path === "/login" || req.path === "/signin") {
        return res.redirect(302, "/shop/login" + queryStr);
      }
      if (
        req.path === "/privacy" ||
        req.path === "/terms" ||
        req.path === "/apply"
      ) {
        return res.redirect(302, "/shop" + req.path + queryStr);
      }
      if (req.path.startsWith("/store/")) {
        return res.redirect(302, "/shop" + req.path + queryStr);
      }
      if (req.path === "/merchant") {
        return res.redirect(302, "/merchant/" + queryStr);
      }
      if (req.path === "/admin") {
        return res.redirect(302, "/admin/" + queryStr);
      }
    }
    const cleanPath = req.path.replace(/\/+$/, "") || "/";
    if (
      cleanPath === "/index.html" ||
      cleanPath === "/shop" ||
      cleanPath === "/shop/login" ||
      cleanPath === "/shop/signin" ||
      cleanPath === "/shop/privacy" ||
      cleanPath === "/shop/terms" ||
      cleanPath === "/shop/apply" ||
      cleanPath.startsWith("/shop/store/") ||
      cleanPath === "/merchant" ||
      cleanPath === "/admin" ||
      cleanPath === "/auth/callback"
    ) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' https://checkout.razorpay.com 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' blob: https://api.razorpay.com https://lumberjack.razorpay.com https://*.supabase.co; frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
      );
      if (cleanPath === "/merchant" || cleanPath === "/admin") {
        res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
        let html = readFileSync(resolve("dist/index.html"), "utf8");
        if (cleanPath === "/merchant") {
          html = html
            .replace("<title>NeKi · Pooja Kiranam</title>", "<title>NeKi Merchant · Store Portal</title>")
            .replace('content="#006448"', 'content="#0a4f39"')
            .replace('content="NeKi"', 'content="NeKi Merchant"')
            .replace('href="/logo.svg"', 'href="/merchant-logo.svg"')
            .replace('href="/192.png"', 'href="/merchant-192.png"')
            .replace('href="/shop/manifest.webmanifest"', 'href="/merchant/manifest.webmanifest"');
        } else {
          html = html
            .replace("<title>NeKi · Pooja Kiranam</title>", "<title>NeKi Admin · Platform Ops</title>")
            .replace('content="#006448"', 'content="#1a2b4b"')
            .replace('content="NeKi"', 'content="NeKi Admin"')
            .replace('href="/logo.svg"', 'href="/admin-logo.svg"')
            .replace('href="/192.png"', 'href="/admin-192.png"')
            .replace('href="/shop/manifest.webmanifest"', 'href="/admin/manifest.webmanifest"');
        }
        return res.type("html").send(html);
      }
      return res.sendFile(resolve("dist/index.html"));
    }
    next();
  });
  app.useStaticAssets(resolve("dist"));
  const port = Number(process.env.PORT || 3177);
  const host =
    process.env.HOST ||
    (process.env.DATABASE_URL || process.env.NODE_ENV === "production"
      ? "0.0.0.0"
      : "127.0.0.1");
  await app.listen(port, host);
  await openDatabase();
  ready = true;
  const runScheduledMaintenance = async () => {
    try {
      const m = await runDatabaseMaintenance(db);
      const total =
        m.expiredOtp +
        m.expiredSessions +
        m.expiredLockouts +
        m.prunedOperations +
        m.archivedOrders +
        m.prunedRequests;
      if (total > 0) {
        console.log(
          `[DB-MAINTENANCE] pruned otp=${m.expiredOtp} sess=${m.expiredSessions} ops=${m.prunedOperations} archivedOrders=${m.archivedOrders}`,
        );
      }
    } catch {
      // Non-fatal scheduled maintenance
    }
  };
  const bootMaint = setTimeout(runScheduledMaintenance, 15000);
  bootMaint.unref?.();
  const periodicMaint = setInterval(runScheduledMaintenance, 6 * 3600 * 1000);
  periodicMaint.unref?.();
  async function shutdown() {
    if (!ready) return;
    ready = false;
    clearTimeout(bootMaint);
    clearInterval(periodicMaint);
    for (const entry of listeners) entry.res.end();
    await app.close();
    await db.close();
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  console.log(`NeKi ready at http://${host}:${port} (db: ${db.kind})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
