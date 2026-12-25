import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import {
  Controller,
  Get,
  Post,
  Req,
  Res,
  Module,
  Body,
  Param,
  BadRequestException,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { StaffRole, StoreStatus, User } from "../src/model";
import { DbClient } from "./pg-adapter";
import { deleteMedia, getMedia, putMedia } from "./storage";
import {
  buildSupabaseGoogleAuthUrl,
  deleteSession,
  getAuthCapabilities,
  getSession,
  issueMobileOtp,
  issueSessionToken,
  registerOrLoginCustomerPassword,
  saveSession,
  sendSupabaseEmailOtp,
  Session,
  verifyMobileOtp,
  verifySupabaseEmailOtp,
  verifySupabaseJwt,
} from "./auth";
import {
  backfillPasses,
  command,
  LedgerDraft,
  view,
  check,
  str,
  token,
} from "./shop";
import {
  authenticateStaff,
  findStore,
  getCustomerProfile,
  getSubscription,
  initDatabase,
  listApplications,
  listAudits,
  listBatches,
  listLedger,
  listMembers,
  listRestockAlerts,
  listStores,
  listSupportTickets,
  recordLedger,
  rowToStore,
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
  createSupportTicket,
  disputeSupportTicket,
  discoverStores,
  rejectApplication,
  replySupportTicket,
  setStoreStatus,
  toStoreSummary,
  updateSubscription,
  updateSupportTicket,
  upsertMember,
} from "./platform";
import { scanListPhoto, scanProductInput } from "./scanner";

process.loadEnvFile &&
  require("node:fs").existsSync(".env") &&
  process.loadEnvFile(".env");

const listeners = new Set<{ storeId: string; res: Response }>();
let db: DbClient;
const defaultStaffPassword = process.env.NEKI_STAFF_PASSWORD || "neki-demo";
const adminPassword = process.env.NEKI_ADMIN_PASSWORD || "neki-admin";
const attempts = new Map<string, number[]>();
let revision = Date.now();

function limit(key: string, max: number) {
  const times = (attempts.get(key) || []).filter((x) => Date.now() - x < 60000);
  check(times.length < max, "Too many attempts. Wait one minute.");
  times.push(Date.now());
  attempts.set(key, times);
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
) {
  const isHttps =
    req.secure || req.headers["x-forwarded-proto"] === "https";
  res.cookie(name, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    maxAge: 43200000,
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

async function identity(req: Request, roleOverride?: string) {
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
  const session = await getSession(db, key);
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
    res.flushHeaders();
    const entry = { storeId: scopeStore, res };
    listeners.add(entry);
    res.write("data: sync\n\n");
    const ping = setInterval(() => res.write(": ping\n\n"), 20000);
    res.on("close", () => {
      clearInterval(ping);
      listeners.delete(entry);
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

  @Get("auth/google") googleAuth(@Req() req: Request, @Res() res: Response) {
    try {
      return res.redirect(buildSupabaseGoogleAuthUrl(resolveOrigin(req)));
    } catch (err: any) {
      throw new BadRequestException(err?.message || "Google sign-in unavailable");
    }
  }

  @Get("stores") async stores(@Req() req: Request) {
    const query = String(req.query.q || "");
    const latRaw = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lngRaw = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const lat = Number.isFinite(latRaw) ? latRaw : undefined;
    const lng = Number.isFinite(lngRaw) ? lngRaw : undefined;
    return {
      stores: await discoverStores(db, { query, lat, lng }),
    };
  }

  @Post("apply") async apply(@Body() body: any) {
    return applyPartner(db, body);
  }

  @Post("scan-list") async scanList(@Req() req: Request, @Body() body: any) {
    limit((req.ip || "local") + "scan-list", 30);
    check(typeof body?.image === "string" && body.image.length < 4500000);
    try {
      return await scanListPhoto(body.image);
    } catch (err: any) {
      throw new BadRequestException(err?.message || "Could not read list");
    }
  }

  @Post("scan-product") async scanProduct(
    @Req() req: Request,
    @Body() body: any,
  ) {
    const id = await identity(req);
    check(id.staff && id.storeId, "Staff login required");
    check(
      id.staffRole === "Owner" || id.staffRole === "Manager",
      "Owner or Manager role required",
    );
    const store = await findStore(db, id.storeId!);
    check(store, "Store not found");
    try {
      const draft = await scanProductInput(
        {
          image: typeof body?.image === "string" ? body.image : undefined,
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

  @Get("state") async state(@Req() req: Request) {
    const id = await identity(req);
    const authCaps = getAuthCapabilities(db.kind);
    if (id.mode === "admin") {
      const tag = fingerprint([revision, "admin", id.admin].join("-"));
      if (req.query.tag === tag) return { unchanged: true };
      if (!id.admin) {
        return {
          admin: false,
          defaultAdminPassword: adminPassword === "neki-admin",
          auth: authCaps,
          tag,
        };
      }
      const [stores, applications, tickets, audits, ledger] = await Promise.all([
        discoverStores(db, { includeAll: true }),
        listApplications(db),
        listSupportTickets(db, {}),
        listAudits(db),
        listLedger(db),
      ]);
      return {
        admin: true,
        adminId: id.adminId,
        stores,
        applications,
        tickets,
        audits,
        ledger,
        statement: computeStatement(ledger),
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
          auth: authCaps,
          defaultPassword: defaultStaffPassword === "neki-demo",
        };
      }
      const [members, batches, ledger, subscription, tickets] =
        await Promise.all([
          listMembers(db, store.id),
          listBatches(db, store.id),
          listLedger(db, store.id),
          getSubscription(db, store.id),
          listSupportTickets(db, { storeId: store.id, forMerchant: true }),
        ]);
      return {
        ...base,
        store: summary,
        staffRole: id.staffRole,
        staffName: id.staffName,
        memberId: id.memberId,
        members,
        batches,
        ledger,
        statement: computeStatement(ledger),
        subscription,
        tickets,
        tag,
        auth: authCaps,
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
    const [restockAlerts, tickets] = id.user
      ? await Promise.all([
          listRestockAlerts(db, store.id, id.user.phone),
          listSupportTickets(db, { customerPhone: id.user.phone }),
        ])
      : [[], []];

    return {
      ...base,
      store: toStoreSummary(store),
      homeStore: homeStoreRecord ? toStoreSummary(homeStoreRecord) : undefined,
      stores,
      profile,
      restockAlerts: restockAlerts.map((a) => ({
        ...a,
        productName: store.doc.products.find((p) => p.id === a.productId)?.name,
        inStock:
          (store.doc.products.find((p) => p.id === a.productId)?.stock || 0) > 0,
      })),
      tickets,
      tag,
      auth: authCaps,
      defaultPassword: defaultStaffPassword === "neki-demo",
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
          `${store.code},${o.id},${o.status},${o.method},${(o.total / 100).toFixed(2)},${(o.paid / 100).toFixed(2)},${new Date(o.created).toISOString()}`,
      ),
      "",
      "ledger_id,order_id,kind,method,amount_inr,status,provider_ref,created_iso",
      ...ledger.map(
        (l) =>
          `${l.id},${l.orderId},${l.kind},${l.method},${(l.amount / 100).toFixed(2)},${l.status},${l.providerRef},${new Date(l.createdAt).toISOString()}`,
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
    @Param("storeId") storeId: string,
    @Param("productId") productIdRaw: string,
    @Res() res: Response,
  ) {
    const productId = Number(productIdRaw);
    check(Number.isSafeInteger(productId) && productId >= 0);
    const image = await getMedia(db, "product", storeId, String(productId));
    check(image);
    res.setHeader("Cache-Control", "public, max-age=86400");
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
    const id = await identity(req);
    check(
      a &&
        typeof a.op === "string" &&
        ["merchant", "customer", "admin"].includes(
          String(req.headers["x-neki"] || "customer"),
        ),
    );
    const ip = req.ip || "local";

    if (a.op === "logout") {
      await deleteSession(db, id.key);
      res.clearCookie(id.cookie);
      return {};
    }

    if (a.op === "otp") {
      check(id.mode === "customer");
      limit(ip + "otp", 15);
      return issueMobileOtp(db, a.phone);
    }

    if (a.op === "email_otp") {
      check(id.mode === "customer");
      limit(ip + "email_otp", 15);
      await sendSupabaseEmailOtp(a.email);
      return { sent: true };
    }

    if (a.op === "login") {
      const sessionId = issueSessionToken();
      let sessionData: Session;
      if (id.mode === "admin") {
        limit(ip + "admin_portal", 12);
        check(adminPassword === a.password, "Wrong platform admin password");
        sessionData = {
          kind: "admin",
          adminId: "platform-admin",
          expires: Date.now() + 43200000,
        };
      } else if (id.mode === "merchant") {
        limit(ip + "admin", 12);
        const store = await resolveTargetStore(req, a.store);
        const member = await authenticateStaff(
          db,
          store.id,
          String(a.password || ""),
          a.phone ? String(a.phone).trim() : undefined,
        );
        check(member, "Wrong staff credentials for " + store.name);
        sessionData = {
          kind: "merchant",
          storeId: store.id,
          memberId: member.id,
          staffName: member.name,
          staffRole: member.role,
          expires: Date.now() + 43200000,
        };
      } else {
        limit(ip + "customer_login", 20);
        let person: User;
        if (a.authType === "password") {
          person = await registerOrLoginCustomerPassword(db, {
            phone: a.phone,
            name: a.name,
            password: a.password,
            register: Boolean(a.register),
          });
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
          person = { phone: a.phone, name: str(a.name, 60) };
        }
        sessionData = {
          kind: "customer",
          user: person,
          expires: Date.now() + 43200000,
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
      } else if (a.op === "reply_ticket") {
        const resTicket = await replySupportTicket(
          db,
          str(a.id, 40),
          str(a.message || a.reply, 300),
          id.adminId!,
          "Admin",
        );
        if (resTicket?.storeId) notifyStore(String(resTicket.storeId));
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
      } else if (a.op === "update_subscription") {
        result = await updateSubscription(
          db,
          str(a.storeId, 40),
          str(a.action, 30),
          a.planName,
        );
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
        return created;
      } else if (a.op === "reply_ticket") {
        const resTicket = await replySupportTicket(
          db,
          str(a.id, 40),
          str(a.message || a.reply, 300),
          id.user.phone,
          "Customer",
        );
        notifyStore(resTicket.storeId);
        return resTicket;
      } else if (a.op === "dispute_ticket") {
        const resTicket = await disputeSupportTicket(
          db,
          str(a.id, 40),
          id.user.phone,
          str(a.reason || "Not resolved yet", 250),
        );
        notifyStore(resTicket.storeId);
        return resTicket;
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
      } else if (a.op === "create_ticket") {
        resData = await createSupportTicket(
          db,
          targetStore.id,
          id.staffName || id.memberId || targetStore.code,
          { ...a, target: a.target === "Developers" ? "Developers" : "Admin" },
          "Merchant",
        );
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
        );
      } else if (a.op === "reply_ticket") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        resData = await replySupportTicket(
          db,
          str(a.id, 40),
          str(a.message || a.reply, 300),
          id.memberId!,
          "Merchant",
          targetStore.id,
        );
      } else if (a.op === "record_ledger_exception") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        await recordLedger(db, {
          storeId: targetStore.id,
          orderId: str(a.orderId || "MANUAL", 30),
          kind: a.kind === "Refund" ? "Refund" : "Capture",
          method: str(a.method || "Demo prepaid", 30),
          amount: Math.max(100, Number(a.amount || 100)),
          status: a.status === "Pending" ? "Pending" : "Failed",
          providerRef: "exc_" + token().slice(0, 8),
        });
      } else if (a.op === "reconcile_ledger") {
        check(
          id.staffRole === "Owner" || id.staffRole === "Manager",
          "Owner or Manager role required",
        );
        await db.query(
          "update payment_ledger set status='Captured' where id=$1 and store_id=$2 and status in ('Pending','Failed')",
          [str(a.id, 40), targetStore.id],
        );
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
      limit(ip + "pickup" + targetStore.id + a.id, 8);
      if (a.op === "verify")
        return command(targetStore.doc, a, id.staff, undefined, {
          role: id.staffRole,
        });
    }

    const actorKey = id.staff
      ? "merchant:" + targetStore.id
      : "customer:" + id.user!.phone;
    const scope = targetStore.id + ":" + actorKey + ":" + a.key;
    const hash = fingerprint(JSON.stringify(a));

    let image: Buffer | undefined;
    if (a.photo) {
      check(
        (a.op === "list" || a.op === "product") && typeof a.photo === "string",
        "Photo is only supported on list requests and products",
      );
      try {
        image = await sharp(Buffer.from(a.photo.split(",")[1], "base64"), {
          limitInputPixels: 24000000,
        })
          .rotate()
          .resize(
            a.op === "product"
              ? { width: 480, height: 480, fit: "inside", withoutEnlargement: true }
              : { width: 1400, withoutEnlargement: true },
          )
          .webp()
          .toBuffer();
      } catch {
        throw new BadRequestException("Choose a valid photo under 3 MB");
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
        const ledgerQueue: LedgerDraft[] = [];
        const restockedIds: number[] = [];
        const cmdPayload =
          a.op === "product" && image
            ? { ...a, photoVersion: Date.now() }
            : a;
        const result = command(lockedStore.doc, cmdPayload, id.staff, id.user, {
          role: id.staffRole,
          suspended: lockedStore.status === "Suspended",
          onLedger: (entry) => ledgerQueue.push(entry),
          onRestock: (pid) => restockedIds.push(pid),
        });
        let mediaAction:
          | { kind: "put" | "delete"; media: "list" | "product"; id: string }
          | undefined;
        if (image && a.op === "list")
          mediaAction = { kind: "put", media: "list", id: String(result.id) };
        if (image && a.op === "product")
          mediaAction = { kind: "put", media: "product", id: String(result.id) };
        if (a.removePhoto && a.op === "product")
          mediaAction = {
            kind: "delete",
            media: "product",
            id: String(a.product?.id),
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
        for (const pid of restockedIds) {
          await tx.query(
            "update restock_subscriptions set notified_at=$3 where store_id=$1 and product_id=$2 and notified_at is null",
            [lockedStore.id, pid, Date.now()],
          );
        }
        await saveStoreDoc(tx, lockedStore);
        await tx.query(
          "insert into operations(key,hash,action,response) values($1,$2,$3,$4::jsonb)",
          [scope, hash, a.op, JSON.stringify(result)],
        );
        return { result, mediaAction };
      })
      .then(async ({ result, mediaAction }) => {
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
        notifyStore(targetStore.id);
        return result;
      });
  }
}

@Module({ controllers: [Api] })
class App {}

async function openDatabase() {
  db = await initDatabase(process.env.NEKI_DATA || "./data");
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
  const app = await NestFactory.create<NestExpressApplication>(App, {
    logger: ["error"],
    bodyParser: false,
  });
  app.set("trust proxy", 1);
  app.useBodyParser("json", { limit: "5mb" });
  app.use((req: Request, res: Response, next: () => void) => {
    if (!ready)
      return res.status(503).send("NeKi is starting. Please retry shortly.");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.path.startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
      const publicHost = (process.env.PUBLIC_ORIGIN || "").trim()
        ? new URL(process.env.PUBLIC_ORIGIN!.trim()).hostname
        : "";
      const reqHost = req.hostname || "";
      const isLocal = /^(localhost|127\.0\.0\.1)$/.test(reqHost);
      const isHostAllowed =
        isLocal ||
        (publicHost && reqHost === publicHost) ||
        Boolean(req.headers.host && req.headers.host.startsWith(reqHost));
      if (
        !isHostAllowed ||
        (req.method === "POST" && req.headers["sec-fetch-site"] === "cross-site")
      )
        return res.sendStatus(403);
    }
    if (
      req.path === "/" ||
      req.path === "/index.html" ||
      req.path === "/merchant" ||
      req.path === "/admin" ||
      req.path === "/apply" ||
      req.path === "/auth/callback" ||
      req.path.startsWith("/store/")
    ) {
      res.setHeader("Cache-Control", "no-store");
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
  async function shutdown() {
    if (!ready) return;
    ready = false;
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
