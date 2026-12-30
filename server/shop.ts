import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import {
  Product,
  Order,
  User,
  Settings,
  StaffRole,
  StockProposal,
  ListRequest,
  Line,
  PricingRule,
  PricingMode,
  PricingRounding,
  CostBasis,
  PriceHistoryEntry,
  ProductPromo,
  ProductPackSpec,
  autoEnrichProductAliases,
  amount,
  bill,
  money,
  loose,
  terminal,
  unchangedLine,
  unavailableIds,
  cats,
} from "../src/model";
export type Shop = {
  settings: Settings;
  products: Product[];
  orders: Order[];
  requests: ListRequest[];
};
export const seedSettings: Settings = {
  address: "Pooja Kiranam · Main Road",
  open: 0,
  close: 24,
  capacity: 8,
  paused: false,
};
export const token = () => randomBytes(24).toString("hex");
function timingSafeStrEqual(expected: string | undefined, provided: unknown): boolean {
  if (!expected || typeof provided !== "string") return false;
  const a = createHash("sha256").update(expected.trim()).digest();
  const b = createHash("sha256").update(provided.trim()).digest();
  return timingSafeEqual(a, b);
}
function issuePass(order: Order) {
  order.pin ??= String(randomInt(100000, 1000000));
  order.pass ??= token();
}

export function backfillPasses(shop: Shop) {
  const pending = shop.orders.filter(
    (o) => !terminal(o) && (!o.pin || !o.pass),
  );
  pending.forEach(issuePass);
  return pending.length;
}
export function check(value: unknown, msg = "Invalid request"): asserts value {
  if (!value) throw new BadRequestException(msg);
}
export function str(v: unknown, max = 90) {
  check(typeof v === "string", "Check the required text fields");
  const clean = v
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  check(clean && clean.length <= max, "Check the required text fields");
  return clean;
}
function int(v: number, min = 0, max = 10000000) {
  check(
    Number.isSafeInteger(v) && v >= min && v <= max,
    "Number outside allowed range",
  );
  return v;
}
export function slots(s: Shop, now = Date.now()) {
  const { open, close, capacity, paused } = s.settings;
  if (paused) return [];
  const result: number[] = [];
  const start = Math.ceil((now + 900000) / 900000) * 900000;
  for (
    let t = start;
    t < start + 172800000 && result.length < 32;
    t += 900000
  ) {
    const h = new Date(t + 19800000).getUTCHours();
    if (
      h >= open &&
      h < close &&
      s.orders.filter(
        (o) => o.slot === t && !["Cancelled", "No-show"].includes(o.status),
      ).length < capacity
    )
      result.push(t);
  }
  return result;
}
export function held(s: Shop, id: number, except?: Order) {
  const get = (ls?: { id: number; qty: number }[]) =>
    ls?.find((l) => l.id === id)?.qty || 0;
  return s.orders
    .filter((o) => !terminal(o) && o !== except)
    .reduce((n, o) => {
      const spQty =
        o.stockProposals?.reduce(
          (sum, sp) =>
            sum + (sp.replacement?.id === id ? sp.replacement.qty : 0),
          0,
        ) || 0;
      return (
        n +
        Math.max(
          0,
          Math.max(get(o.lines) + spQty, get(o.proposal)) - get(o.preDeducted),
        )
      );
    }, 0);
}
export function quoted(s: Shop, id: number) {
  const get = (ls?: { id: number; qty: number }[]) =>
    ls?.find((l) => l.id === id)?.qty || 0;
  return s.requests
    .filter((r) => !r.closed && r.quote)
    .reduce((n, r) => n + Math.max(0, get(r.quote) - get(r.allocated)), 0);
}
export function view(s: Shop, staff: boolean, user?: User) {
  return {
    packDuringReview: true,
    user,
    staff,
    settings: s.settings,
    slots: slots(s),
    products: s.products
      .filter((p) => staff || p.active)
      .map((p) => ({
        ...p,
        ...(staff
          ? {}
          : {
              costPrice: undefined,
              mrpHistory: undefined,
              pricingRule: undefined,
              priceHistory: undefined,
            }),
        stock: Math.max(0, p.stock - (staff ? 0 : held(s, p.id))),
        reserved: staff ? held(s, p.id) : 0,
        quoted: staff ? quoted(s, p.id) : 0,
      })),
    orders: s.orders
      .filter((o) => staff || user?.phone === o.user.phone)
      .map((o) => {
        if (staff) {
          return { ...o, pin: undefined, pass: undefined, family: undefined };
        }
        // Hold out-of-stock item reveals until all packing finishes and order is Ready,
        // so customers aren't notified piecemeal during packing.
        if (
          o.outOfStock?.length &&
          ["Submitted", "Accepted", "Packing"].includes(o.status)
        ) {
          const combinedLines = [...o.lines, ...o.outOfStock];
          return {
            ...o,
            lines: combinedLines,
            outOfStock: undefined,
            total: bill(combinedLines),
            history: o.history.filter(
              (h) => !(typeof h === "string" ? h : h.message).includes("out of stock"),
            ),
          };
        }
        return o;
      }),
    requests: s.requests.filter(
      (r) => !r.closed && (staff || r.user.phone === user?.phone),
    ),
  };
}
function lines(
  s: Shop,
  input: unknown,
  order?: Order,
  request?: ListRequest,
): Line[] {
  check(
    Array.isArray(input) && input.length && input.length <= 100,
    "Choose at least one item",
  );
  const seen = new Set();
  return input.map((i) => {
    const p = s.products.find((x) => x.id === i?.id);
    check(p && !seen.has(p.id), "Invalid or duplicate item");
    seen.add(p.id);
    const prior = order?.lines.find((x) => x.id === p.id);
    check(
      p.active || (prior && i.qty <= prior.qty),
      "Product is no longer available",
    );
    const qty = int(i.qty, 1, loose(p) ? 100000 : 999);
    const rate = prior?.price ?? p.price;
    check(rate === i.price, "A price changed. Review your basket again.");
    const pre =
      request?.allocated?.find((x) => x.id === p.id)?.qty ??
      order?.preDeducted?.find((x) => x.id === p.id)?.qty ??
      0;
    check(
      p.stock + pre - held(s, p.id, order) >= qty,
      "Insufficient stock for " + p.name,
    );
    return {
      ...p,
      price: rate,
      qty,
      packed: (prior?.qty === qty && prior.packed) || false,
    };
  });
}
function reconcilePreDeducted(
  s: Shop,
  allocations?: { id: number; qty: number }[],
  keep?: { id: number; qty: number }[],
) {
  if (!allocations?.length) return undefined;
  const kept: { id: number; qty: number }[] = [];
  for (const alloc of allocations) {
    const target = keep?.find((x) => x.id === alloc.id)?.qty || 0;
    const used = Math.min(alloc.qty, target);
    const excess = alloc.qty - used;
    if (excess > 0) s.products[alloc.id].stock += excess;
    if (used > 0) kept.push({ id: alloc.id, qty: used });
  }
  return kept.length ? kept : undefined;
}
export type LedgerDraft = {
  orderId: string;
  kind: "Capture" | "Refund" | "Counter";
  method: string;
  amount: number;
  status: "Captured" | "Pending" | "Failed" | "Refunded";
  providerRef: string;
};

export type CommandHooks = {
  role?: StaffRole;
  suspended?: boolean;
  onLedger?: (entry: LedgerDraft) => void;
  onRestock?: (productId: number) => void;
};

const ROLE_OPS: Record<StaffRole, Set<string>> = {
  Owner: new Set([
    "settings",
    "product",
    "import_products",
    "bulk_reprice",
    "launch_mrp_variant",
    "index_catalog",
    "deduct",
    "list_text",
    "quote",
    "dismiss",
    "accept",
    "pack",
    "mark_unavailable",
    "restore_unavailable",
    "propose",
    "resolve",
    "ready",
    "verify",
    "collect",
    "confirm_upi",
    "mark_upi_refund",
    "retry_razorpay_refund",
    "missed",
    "cancel",
  ]),
  Manager: new Set([
    "settings",
    "product",
    "import_products",
    "bulk_reprice",
    "launch_mrp_variant",
    "index_catalog",
    "deduct",
    "list_text",
    "quote",
    "dismiss",
    "accept",
    "pack",
    "mark_unavailable",
    "restore_unavailable",
    "propose",
    "resolve",
    "ready",
    "verify",
    "collect",
    "confirm_upi",
    "mark_upi_refund",
    "retry_razorpay_refund",
    "missed",
    "cancel",
  ]),
  Packer: new Set([
    "deduct",
    "list_text",
    "quote",
    "dismiss",
    "accept",
    "pack",
    "mark_unavailable",
    "restore_unavailable",
    "propose",
    "resolve",
    "ready",
  ]),
  Cashier: new Set(["verify", "collect", "confirm_upi", "mark_upi_refund", "retry_razorpay_refund", "missed"]),
};

export function canStaffPerform(role: StaffRole, op: string) {
  return ROLE_OPS[role]?.has(op) ?? false;
}

function sanitizePricingRule(raw: any): PricingRule | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const mode = String(raw.mode || "manual") as PricingMode;
  check(
    ["manual", "markup_pct", "margin_pct", "min_profit"].includes(mode),
    "Invalid pricing rule mode",
  );
  const rounding = String(raw.rounding || "nearest_1") as PricingRounding;
  check(
    ["nearest_1", "ceil_1", "nearest_5", "exact"].includes(rounding),
    "Invalid price rounding",
  );
  const targetRaw = Number(raw.targetValue ?? 0);
  check(
    Number.isFinite(targetRaw) && targetRaw >= 0 && targetRaw <= 1000000,
    "Pricing rule target out of range",
  );
  if (mode === "margin_pct") {
    check(targetRaw < 95, "Gross margin percentage must be under 95%");
  }
  const costBasis = raw.costBasis
    ? (String(raw.costBasis) as CostBasis)
    : undefined;
  if (costBasis) {
    check(["latest", "wac"].includes(costBasis), "Invalid cost basis");
  }
  const minMarginPct =
    raw.minMarginPct !== undefined && raw.minMarginPct !== ""
      ? Number(raw.minMarginPct)
      : undefined;
  if (minMarginPct !== undefined) {
    check(
      Number.isFinite(minMarginPct) && minMarginPct >= 0 && minMarginPct <= 90,
      "Invalid minimum margin percentage",
    );
  }
  return {
    mode,
    targetValue:
      mode === "min_profit"
        ? Math.round(targetRaw)
        : Math.round(targetRaw * 100) / 100,
    holdOnDrop: raw.holdOnDrop !== false,
    rounding,
    ...(costBasis ? { costBasis } : {}),
    ...(minMarginPct !== undefined
      ? { minMarginPct: Math.round(minMarginPct * 10) / 10 }
      : {}),
  };
}

function sanitizePromo(raw: any): ProductPromo | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const kind = String(raw.kind || "").trim();
  if (!kind) return undefined;
  const label =
    typeof raw.label === "string" && raw.label.trim()
      ? raw.label.trim().slice(0, 60)
      : undefined;
  const buyQty = int(Number(raw.buyQty || 1), 1, 100);
  if (kind === "bogo") {
    const getQty = int(Number(raw.getQty || 1), 1, 100);
    return { kind: "bogo", buyQty, getQty, ...(label ? { label } : {}) };
  }
  if (kind === "free_gift") {
    const giftText = str(raw.giftText || "Free small pack", 60);
    return { kind: "free_gift", buyQty, giftText, ...(label ? { label } : {}) };
  }
  if (kind === "bundle_price") {
    const minBuy = int(Number(raw.buyQty || 2), 2, 100);
    const bundlePrice = int(Math.round(Number(raw.bundlePrice || 0)), 1, 10000000);
    return {
      kind: "bundle_price",
      buyQty: minBuy,
      bundlePrice,
      ...(label ? { label } : {}),
    };
  }
  throw new BadRequestException("Invalid product promotion kind");
}

function sanitizePackSpec(raw: any): ProductPackSpec | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const packNameRaw = String(raw.packName || "").trim();
  const packsPerCaseRaw = Number(raw.packsPerCase || 0);
  if (!packNameRaw && (!Number.isFinite(packsPerCaseRaw) || packsPerCaseRaw <= 0)) {
    return undefined;
  }
  const packName = (packNameRaw || "Case").slice(0, 24);
  const packsPerCase = int(packsPerCaseRaw || 1, 1, 10000);
  const itemsPerPackRaw =
    raw.itemsPerPack !== undefined && raw.itemsPerPack !== "" && raw.itemsPerPack !== null
      ? Number(raw.itemsPerPack)
      : undefined;
  const itemsPerPack =
    itemsPerPackRaw !== undefined && Number.isFinite(itemsPerPackRaw) && itemsPerPackRaw > 1
      ? int(itemsPerPackRaw, 2, 1000)
      : undefined;
  return {
    packName,
    packsPerCase,
    ...(itemsPerPack ? { itemsPerPack } : {}),
  };
}

function launchMrpVariantRecord(
  s: Shop,
  prev: Product,
  params: {
    nextMrp: number;
    nextPrice: number;
    nextCost?: number;
    nextStock: number;
    nextRule?: PricingRule;
    deactivateOld: boolean;
    reasonText: string;
    now: number;
    hooks?: { onRestock?: (productId: number) => void };
  },
) {
  const newId = s.products.length;
  const mrpHistory = [...(prev.mrpHistory || [])];
  if (prev.mrpPrice) {
    mrpHistory.unshift({
      price: prev.mrpPrice,
      active: false,
      changedAt: params.now,
    });
  }
  const priceHistory: PriceHistoryEntry[] = [
    {
      price: params.nextPrice,
      ...(params.nextCost !== undefined ? { costPrice: params.nextCost } : {}),
      mrpPrice: params.nextMrp,
      reason: params.reasonText,
      at: params.now,
    },
  ];
  const nextMediaId = prev.mediaId ?? (prev.id < 16 ? prev.id : undefined);
  s.products.push({
    id: newId,
    name: prev.name,
    ...(prev.nameTe ? { nameTe: prev.nameTe } : {}),
    ...(prev.productType ? { productType: prev.productType } : {}),
    unit: prev.unit,
    cat: prev.cat,
    aliases: prev.aliases,
    price: params.nextPrice,
    stock: params.nextStock,
    active: true,
    mrpPrice: params.nextMrp,
    ...(params.nextCost !== undefined ? { costPrice: params.nextCost } : {}),
    ...(prev.barcode ? { barcode: prev.barcode } : {}),
    ...(prev.promo ? { promo: { ...prev.promo } } : {}),
    ...(prev.packSpec ? { packSpec: { ...prev.packSpec } } : {}),
    ...(prev.lowStockThreshold !== undefined
      ? { lowStockThreshold: prev.lowStockThreshold }
      : {}),
    ...(params.nextRule ? { pricingRule: { ...params.nextRule } } : {}),
    ...(prev.photo ? { photo: prev.photo } : {}),
    ...(nextMediaId !== undefined ? { mediaId: nextMediaId } : {}),
    supersedesProductId: prev.id,
    ...(mrpHistory.length ? { mrpHistory: mrpHistory.slice(0, 20) } : {}),
    priceHistory,
  });
  if (params.deactivateOld) {
    prev.active = false;
  }
  prev.supersededById = newId;
  if (params.nextStock > 0) params.hooks?.onRestock?.(newId);
  return newId;
}

export function command(
  s: Shop,
  a: any,
  staff: boolean,
  u?: User,
  hooks?: CommandHooks,
) {
  const op = a.op;
  const role: StaffRole = hooks?.role || "Owner";
  if (staff && op !== "logout" && op !== "login") {
    check(
      canStaffPerform(role, op),
      role + " role is not permitted to perform " + op,
    );
  }
  if (
    op === "settings" ||
    op === "product" ||
    op === "import_products" ||
    op === "bulk_reprice" ||
    op === "launch_mrp_variant" ||
    op === "index_catalog"
  ) {
    check(staff, "Staff login required");
    if (op === "settings") {
      const b = a.settings;
      s.settings = {
        open: int(b.open, 0, 23),
        close: int(b.close, b.open + 1, 24),
        capacity: int(b.capacity, 1, 100),
        address: str(b.address),
        paused: !!b.paused,
        locality: String(b.locality ?? s.settings.locality ?? "")
          .trim()
          .slice(0, 60),
        postalCode: String(b.postalCode ?? s.settings.postalCode ?? "")
          .trim()
          .slice(0, 12),
        settlementUpi: String(b.settlementUpi ?? s.settings.settlementUpi ?? "")
          .trim()
          .slice(0, 60),
        paymentQrVersion: a.removePaymentQr
          ? undefined
          : typeof a.paymentQrVersion === "number"
            ? a.paymentQrVersion
            : s.settings.paymentQrVersion,
        simpleInventory:
          typeof b.simpleInventory === "boolean"
            ? b.simpleInventory
            : s.settings.simpleInventory,
        lat:
          typeof b.lat === "number" && Number.isFinite(b.lat)
            ? b.lat
            : s.settings.lat,
        lng:
          typeof b.lng === "number" && Number.isFinite(b.lng)
            ? b.lng
            : s.settings.lng,
      };
    } else if (op === "import_products") {
      check(
        Array.isArray(a.rows) && a.rows.length > 0 && a.rows.length <= 200,
        "Provide 1 to 200 product rows",
      );
      let created = 0;
      let updated = 0;
      for (const row of a.rows) {
        const name = str(row.name, 90);
        const unit = str(row.unit || "1 pack", 20);
        const barcode = row.barcode
          ? String(row.barcode).trim().slice(0, 40)
          : undefined;
        const price = int(Number(row.price), unit === "kg" ? 500 : 1, 1000000);
        const stock = int(Number(row.stock || 0), 0);
        const costPrice =
          row.costPrice !== undefined && row.costPrice !== ""
            ? int(Number(row.costPrice), 0, 1000000)
            : undefined;
        const cat = int(Number(row.cat || 0), 0, cats.length - 1);
        const aliases = String(row.aliases || "").slice(0, 150);
        const existing = s.products.find(
          (p) =>
            (barcode && p.barcode && p.barcode === barcode) ||
            p.name.toLowerCase() === name.toLowerCase(),
        );
        const enriched = autoEnrichProductAliases(
          name,
          aliases || existing?.aliases || "",
          row.nameTe ? String(row.nameTe).trim().slice(0, 60) : existing?.nameTe,
        );
        if (existing) {
          const wasZero = existing.stock === 0;
          if (unit !== existing.unit)
            check(
              held(s, existing.id) === 0,
              "Cannot change unit while held: " + existing.name,
            );
          const nextStock = int(existing.stock + stock, held(s, existing.id));
          existing.price = price;
          existing.stock = nextStock;
          existing.aliases = enriched.aliases;
          if (enriched.nameTe) existing.nameTe = enriched.nameTe;
          existing.barcode = barcode || existing.barcode;
          existing.costPrice = costPrice ?? existing.costPrice;
          existing.active =
            row.active === undefined ? existing.active : !!row.active;
          if (wasZero && nextStock > 0) hooks?.onRestock?.(existing.id);
          updated++;
        } else {
          const id = s.products.length;
          s.products.push({
            id,
            unit,
            name,
            ...(enriched.nameTe ? { nameTe: enriched.nameTe } : {}),
            aliases: enriched.aliases,
            price,
            stock,
            active: row.active === undefined ? true : !!row.active,
            cat,
            ...(barcode ? { barcode } : {}),
            ...(costPrice !== undefined ? { costPrice } : {}),
          });
          created++;
        }
      }
      return { created, updated };
    } else if (op === "bulk_reprice") {
      check(
        Array.isArray(a.updates) && a.updates.length > 0 && a.updates.length <= 200,
        "Provide 1 to 200 price updates",
      );
      const now = Date.now();
      let updated = 0;
      const launchedVariants: {
        oldId: number;
        newId: number;
        mrpPrice: number;
        costPrice?: number;
        batchQty: number;
        batchCode?: string;
        supplier?: string;
        expiryDate?: string;
      }[] = [];
      const stockBatches: {
        productId: number;
        costPrice: number;
        batchQty: number;
        batchCode?: string;
        supplier?: string;
        expiryDate?: string;
      }[] = [];

      for (const row of a.updates) {
        const pid = Number(row?.id);
        const prev = s.products.find((p) => p.id === pid);
        check(prev, "Product not found for reprice");
        const nextPrice = int(
          Math.round(Number(row.price)),
          loose(prev) ? 500 : 1,
          1000000,
        );
        const nextCost =
          row.costPrice !== undefined && row.costPrice !== ""
            ? int(Math.round(Number(row.costPrice)), 0, 1000000)
            : prev.costPrice;
        const nextMrp =
          row.mrpPrice !== undefined && row.mrpPrice !== ""
            ? int(Math.round(Number(row.mrpPrice)), 1, 1000000)
            : row.mrpPrice === null
              ? undefined
              : prev.mrpPrice;
        check(
          nextMrp === undefined || nextPrice <= nextMrp,
          `Selling price for ${prev.name} cannot exceed MRP`,
        );
        const nextRule =
          row.pricingRule !== undefined
            ? sanitizePricingRule(row.pricingRule)
            : prev.pricingRule;

        if (
          row.launchNewMrp === true &&
          prev.mrpPrice !== undefined &&
          nextMrp !== undefined &&
          nextMrp !== prev.mrpPrice
        ) {
          const batchQty =
            row.batchQty !== undefined && row.batchQty !== ""
              ? int(Math.round(Number(row.batchQty)), 0, 10000000)
              : 0;
          const nextStock =
            row.stock !== undefined && row.stock !== ""
              ? int(Math.round(Number(row.stock)), 0, 10000000)
              : batchQty;
          const reason = String(
            row.reason ||
              `Launched new MRP ${money(nextMrp)} (replaced #${prev.id} @ MRP ${money(prev.mrpPrice)})`,
          )
            .trim()
            .slice(0, 120);
          const newId = launchMrpVariantRecord(s, prev, {
            nextMrp,
            nextPrice,
            nextCost,
            nextStock,
            nextRule,
            deactivateOld: row.deactivateOld !== false,
            reasonText: reason,
            now,
            hooks,
          });
          launchedVariants.push({
            oldId: prev.id,
            newId,
            mrpPrice: nextMrp,
            costPrice: nextCost,
            batchQty,
            batchCode: row.batchCode,
            supplier: row.supplier,
            expiryDate: row.expiryDate,
          });
          updated++;
          continue;
        }

        const mrpHistory = [...(prev.mrpHistory || [])];
        if (prev.mrpPrice && prev.mrpPrice !== nextMrp) {
          mrpHistory.unshift({
            price: prev.mrpPrice,
            active: false,
            changedAt: now,
          });
        }
        const priceHistory: PriceHistoryEntry[] = [...(prev.priceHistory || [])];
        if (prev.price !== nextPrice || prev.costPrice !== nextCost) {
          const reason = String(row.reason || "Daily rate update")
            .trim()
            .slice(0, 120);
          priceHistory.unshift({
            price: nextPrice,
            ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
            ...(nextMrp !== undefined ? { mrpPrice: nextMrp } : {}),
            reason,
            at: now,
          });
        }
        const addStockQty =
          row.addStockQty !== undefined && row.addStockQty !== ""
            ? int(Math.round(Number(row.addStockQty)), 0, 10000000)
            : 0;
        prev.price = nextPrice;
        if (nextCost !== undefined) prev.costPrice = nextCost;
        if (nextMrp !== undefined) prev.mrpPrice = nextMrp;
        else delete prev.mrpPrice;
        if (addStockQty > 0) {
          prev.stock += addStockQty;
          stockBatches.push({
            productId: prev.id,
            costPrice: nextCost ?? prev.costPrice ?? prev.price,
            batchQty: addStockQty,
            batchCode: row.batchCode,
            supplier: row.supplier,
            expiryDate: row.expiryDate,
          });
          hooks?.onRestock?.(prev.id);
        }
        if (mrpHistory.length) prev.mrpHistory = mrpHistory.slice(0, 20);
        if (nextRule) prev.pricingRule = nextRule;
        if (priceHistory.length) prev.priceHistory = priceHistory.slice(0, 20);
        updated++;
      }
      return {
        updated,
        ...(launchedVariants.length
          ? { launchedCount: launchedVariants.length, launchedVariants }
          : {}),
        ...(stockBatches.length
          ? { stockAddedCount: stockBatches.length, stockBatches }
          : {}),
      };
    } else if (op === "launch_mrp_variant") {
      const oldId = int(Number(a.oldProductId), 0, s.products.length - 1);
      const oldProd = s.products[oldId];
      check(oldProd, "Original product not found");
      const nextMrp = int(Math.round(Number(a.mrpPrice)), 1, 1000000);
      check(
        nextMrp !== oldProd.mrpPrice,
        "New MRP must differ from the current fixed MRP",
      );
      const nextPrice = int(
        Math.round(Number(a.price ?? nextMrp)),
        loose(oldProd) ? 500 : 1,
        1000000,
      );
      check(
        nextPrice <= nextMrp,
        `Selling price cannot exceed new MRP (${money(nextMrp)})`,
      );
      const nextCost =
        a.costPrice !== undefined &&
        a.costPrice !== "" &&
        Number(a.costPrice) >= 0
          ? int(Math.round(Number(a.costPrice)), 0, 1000000)
          : oldProd.costPrice;
      const batchQty =
        a.batchQty !== undefined && a.batchQty !== ""
          ? int(Math.round(Number(a.batchQty)), 0, 10000000)
          : 0;
      const nextStock =
        a.stock !== undefined && a.stock !== ""
          ? int(Math.round(Number(a.stock)), 0, 10000000)
          : batchQty;
      const now = Date.now();
      const reason = String(
        a.reason ||
          `Launched new MRP ${money(nextMrp)} (replaced #${oldProd.id}${oldProd.mrpPrice ? " @ MRP " + money(oldProd.mrpPrice) : ""})`,
      )
        .trim()
        .slice(0, 120);
      const newId = launchMrpVariantRecord(s, oldProd, {
        nextMrp,
        nextPrice,
        nextCost,
        nextStock,
        nextRule: oldProd.pricingRule,
        deactivateOld: a.deactivateOld !== false,
        reasonText: reason,
        now,
        hooks,
      });
      return {
        id: newId,
        retiredId: oldProd.id,
        mrpPrice: nextMrp,
        ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
        batchQty,
      };
    } else if (op === "index_catalog") {
      check(
        Array.isArray(a.items) && a.items.length > 0 && a.items.length <= 200,
        "Provide 1 to 200 catalog index items",
      );
      let updated = 0;
      for (const row of a.items) {
        const p = s.products.find((x) => x.id === Number(row?.id));
        if (!p) continue;
        const nameTe =
          typeof row.nameTe === "string" ? row.nameTe.trim().slice(0, 60) : p.nameTe;
        const aliases =
          typeof row.aliases === "string"
            ? row.aliases.trim().slice(0, 220)
            : p.aliases;
        if (nameTe) p.nameTe = nameTe;
        p.aliases = aliases;
        updated++;
      }
      return { updated };
    } else {
      const b = a.product;
      const id =
        b.id === -1 ? s.products.length : int(b.id, 0, s.products.length - 1);
      const prev = s.products[id];
      if (prev)
        check(prev.stock === a.previous, "Stock changed. Reload inventory.");
      const unit = str(b.unit, 20);
      if (prev && unit !== prev.unit)
        check(
          held(s, id) === 0,
          "Cannot change the unit while this product is held by an order",
        );
      const stock = int(b.stock, held(s, id));
      const barcode = b.barcode
        ? String(b.barcode).trim().slice(0, 40)
        : undefined;
      const costPrice =
        b.costPrice !== undefined &&
        b.costPrice !== "" &&
        Number(b.costPrice) >= 0
          ? int(Math.round(Number(b.costPrice)), 0, 1000000)
          : prev?.costPrice;
      const lowStockThreshold =
        b.lowStockThreshold !== undefined && b.lowStockThreshold !== ""
          ? int(Number(b.lowStockThreshold), 0, 100000)
          : prev?.lowStockThreshold;
      const mrpPrice =
        b.mrpPrice !== undefined && b.mrpPrice !== ""
          ? int(Math.round(Number(b.mrpPrice)), 1, 1000000)
          : undefined;
      const sellingPrice = int(b.price, unit === "kg" ? 500 : 1, 1000000);
      check(
        mrpPrice === undefined || sellingPrice <= mrpPrice,
        "Selling price cannot be higher than MRP",
      );
      const mrpHistory = [...(prev?.mrpHistory || [])];
      if (prev?.mrpPrice && prev.mrpPrice !== mrpPrice) {
        mrpHistory.unshift({
          price: prev.mrpPrice,
          active: false,
          changedAt: Date.now(),
        });
      }
      const pricingRule =
        b.pricingRule !== undefined
          ? sanitizePricingRule(b.pricingRule)
          : prev?.pricingRule;
      const priceHistory: PriceHistoryEntry[] = [...(prev?.priceHistory || [])];
      if (
        !prev ||
        prev.price !== sellingPrice ||
        prev.costPrice !== costPrice
      ) {
        priceHistory.unshift({
          price: sellingPrice,
          ...(costPrice !== undefined ? { costPrice } : {}),
          ...(mrpPrice !== undefined ? { mrpPrice } : {}),
          reason: prev ? "Product price updated" : "Opening product price",
          at: Date.now(),
        });
      }
      const photo = a.removePhoto
        ? undefined
        : typeof a.photoVersion === "number"
          ? a.photoVersion
          : prev?.photo;
      const prodName = str(b.name);
      const productType =
        b.productType !== undefined
          ? String(b.productType || "").trim().slice(0, 48) || undefined
          : prev?.productType;
      const promo =
        b.promo !== undefined ? sanitizePromo(b.promo) : prev?.promo;
      const packSpec =
        b.packSpec !== undefined ? sanitizePackSpec(b.packSpec) : prev?.packSpec;
      const enriched = autoEnrichProductAliases(
        prodName,
        String(b.aliases || "").slice(0, 220),
        typeof b.nameTe === "string" && b.nameTe.trim()
          ? b.nameTe.trim().slice(0, 60)
          : prev?.nameTe,
      );
      s.products[id] = {
        id,
        unit,
        name: prodName,
        ...(enriched.nameTe ? { nameTe: enriched.nameTe } : {}),
        ...(productType ? { productType } : {}),
        aliases: enriched.aliases,
        price: sellingPrice,
        stock,
        active: !!b.active,
        cat: int(b.cat, 0, cats.length - 1),
        ...(barcode ? { barcode } : {}),
        ...(costPrice !== undefined ? { costPrice } : {}),
        ...(mrpPrice !== undefined ? { mrpPrice } : {}),
        ...(mrpHistory.length ? { mrpHistory: mrpHistory.slice(0, 20) } : {}),
        ...(pricingRule ? { pricingRule } : {}),
        ...(promo ? { promo } : {}),
        ...(packSpec ? { packSpec } : {}),
        ...(priceHistory.length
          ? { priceHistory: priceHistory.slice(0, 20) }
          : {}),
        ...(lowStockThreshold !== undefined ? { lowStockThreshold } : {}),
        ...(photo ? { photo } : {}),
      };
      if (prev && prev.stock === 0 && stock > 0) hooks?.onRestock?.(id);
      return { id };
    }
    return {};
  }
  check(staff || u, "Sign in to continue");
  if (op === "deduct") {
    check(staff, "Staff login required");
    const p = s.products.find((x) => x.id === a.id);
    check(p && p.active, "Product not available");
    const qty = int(a.qty, 1, loose(p) ? 100000 : 999);
    const avail = p.stock - held(s, p.id);
    check(
      avail >= qty,
      "Only " + amount(p, Math.max(0, avail)) + " available for " + p.name,
    );
    const previousStock = p.stock;
    p.stock -= qty;
    if (a.request) {
      const req = s.requests.find((x) => x.id === a.request && !x.closed);
      check(req, "List request not found");
      req.allocated ??= [];
      const existing = req.allocated.find((x) => x.id === p.id);
      if (existing) existing.qty += qty;
      else req.allocated.push({ id: p.id, qty });
    }
    return {
      id: p.id,
      name: p.name,
      deducted: qty,
      previousStock,
      stock: p.stock,
    };
  }
  if (op === "list") {
    check(u);
    check(
      !hooks?.suspended,
      "This store is temporarily suspended from new requests",
    );
    const id = token().slice(0, 16);
    s.requests.unshift({
      id,
      user: u,
      note: str(a.note || "Photo list", 5000),
      photo: !!a.photo,
      photoScanned: !!a.photo && !!a.photoScanned,
      version: 1,
      closed: false,
    });
    return { id };
  }
  const r = s.requests.find((x) => x.id === a.request && !x.closed);
  if (op === "list_text") {
    check(staff && r && r.version === a.rev, "List changed. Please reload.");
    check(r.photo, "This list has no photo to scan");
    if (!r.photoScanned && r.note !== "Photo list") r.customerNote = r.note;
    r.note = str(a.note, 5000);
    r.allocated = reconcilePreDeducted(s, r.allocated);
    delete r.allocated;
    delete r.quote;
    r.photoScanned = true;
    r.version++;
    return {};
  }
  if (op === "quote" || op === "dismiss") {
    check(r && r.version === a.rev, "List changed. Please reload.");
    if (op === "quote") {
      check(staff);
      r.quote = lines(s, a.lines, undefined, r);
      r.allocated = reconcilePreDeducted(s, r.allocated, r.quote);
    } else {
      check(staff || u?.phone === r.user.phone);
      r.allocated = reconcilePreDeducted(s, r.allocated);
      r.closed = true;
    }
    r.version++;
    return {};
  }
  if (op === "checkout") {
    check(u && !staff);
    check(
      !hooks?.suspended,
      "This store is temporarily suspended from new orders",
    );
    check(slots(s).includes(a.slot), "Choose another available pickup time");
    if (a.request) {
      check(
        r && r.user.phone === u.phone && r.version === a.rev && r.quote,
        "This list was updated. Review the new quote.",
      );
    }
    const ls = lines(s, a.lines, undefined, a.request ? r : undefined);
    let preDeducted: { id: number; qty: number }[] | undefined;
    if (a.request && r?.quote) {
      check(
        r.quote.every((x) =>
          ls.some(
            (l) => l.id === x.id && l.qty === x.qty && l.price === x.price,
          ),
        ),
        "Please re-open the quote or unlink it to change items",
      );
      preDeducted = reconcilePreDeducted(s, r.allocated, ls);
      delete r.allocated;
      r.closed = true;
    }
    const total = bill(ls);
    check(total === a.total && total > 0, "Confirm the new total");
    check(["Counter", "UPI", "Razorpay", "Demo prepaid"].includes(a.method));
    const isPrepaidOnline =
      a.method === "Demo prepaid" || a.method === "Razorpay";
    const order: Order = {
      id: "PK" + (1001 + s.orders.length),
      user: u,
      lines: ls,
      ...(preDeducted ? { preDeducted } : {}),
      total,
      paid: isPrepaidOnline ? total : 0,
      status: "Submitted",
      created: Date.now(),
      version: 1,
      method: a.method,
      ...(a.method === "Razorpay" && a.razorpayPaymentId
        ? { paymentId: String(a.razorpayPaymentId).slice(0, 60) }
        : {}),
      bag: str(a.bag, 40),
      slot: a.slot,
      history: [
        {
          message:
            "Order placed · " +
            money(total) +
            (a.method === "Razorpay"
              ? " paid via Razorpay"
              : a.method === "UPI"
                ? " due via UPI"
                : a.method === "Counter"
                  ? " due at pickup"
                  : " paid (demo)"),
          at: Date.now(),
        },
      ],
    };
    issuePass(order);
    s.orders.unshift(order);
    if (order.paid > 0) {
      hooks?.onLedger?.({
        orderId: order.id,
        kind: "Capture",
        method: order.method,
        amount: order.paid,
        status: "Captured",
        providerRef:
          order.paymentId || "pay_" + order.id + "_" + token().slice(0, 6),
      });
    }
    return { id: order.id };
  }
  const o = s.orders.find((x) => x.id === a.id);
  check(o && (staff || u?.phone === o.user.phone), "Order not available");
  if (op === "set_refund_upi") {
    check(!staff && Boolean(o.refundDue), "No refund pending");
    const upi = String(a.customerUpi || "")
      .trim()
      .slice(0, 60);
    check(/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(upi), "Enter a valid UPI ID");
    o.customerUpi = upi;
    o.version++;
    o.history.push({ message: "Refund UPI ID shared: " + upi, at: Date.now() });
    return {};
  }
  if (op === "mark_upi_refund") {
    check(
      staff && Boolean(o.refundDue) && o.refundStatus !== "Refunded",
      "No pending refund",
    );
    o.refundStatus = "Refunded";
    o.version++;
    o.history.push({
      message: "UPI refund sent · " + money(o.refundDue!),
      at: Date.now(),
    });
    return {};
  }
  check(!terminal(o), "Order not available");
  check(o.version === a.version, "Order changed. Check the latest details.");
  const packing = ["Submitted", "Packing", "Accepted"].includes(o.status);
  let event: string;
  switch (op) {
    case "cancel":
    case "missed":
      check(staff || o.status === "Submitted", "Contact the store to cancel");
      if (op === "missed")
        check(
          staff && o.status === "Ready" && Date.now() > o.slot + 1800000,
          "Wait until 30 minutes after pickup time",
        );
      o.reason = str(a.reason);
      o.status = op === "missed" ? "No-show" : "Cancelled";
      o.preDeducted = reconcilePreDeducted(s, o.preDeducted);
      event =
        (op === "missed" ? "Pickup missed" : "Order cancelled") +
        " · " +
        o.reason;
      if (o.paid) {
        if (
          o.method === "UPI" &&
          !o.customerUpi &&
          typeof a.defaultCustomerUpi === "string" &&
          /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(a.defaultCustomerUpi)
        ) {
          o.customerUpi = a.defaultCustomerUpi;
        }
        const refLabel =
          o.method === "Demo prepaid"
            ? " · Demo refund "
            : o.method === "UPI"
              ? " · UPI refund pending "
              : " · Refund initiated ";
        event += refLabel + money(o.paid);
        o.refundDue = (o.refundDue || 0) + o.paid;
        o.refundStatus = o.method === "UPI" ? "Pending" : "Refunded";
        hooks?.onLedger?.({
          orderId: o.id,
          kind: "Refund",
          method: o.method,
          amount: o.paid,
          status: o.method === "UPI" ? "Pending" : "Refunded",
          providerRef:
            o.paymentId || "ref_" + o.id + "_" + token().slice(0, 6),
        });
      }
      o.paid = 0;
      break;
    case "accept":
      check(staff && o.status === "Submitted");
      o.status = "Accepted";
      event = "Pooja Kiranam accepted your order";
      break;
    case "pack": {
      check(staff && ["Accepted", "Packing"].includes(o.status));
      const line = o.lines.find((x) => x.id === a.product);
      check(line);
      check(
        unchangedLine(o, line),
        "Wait for approval before packing this item",
      );
      line.packed = !line.packed;
      // Approval swaps in the proposed lines. Keep later packing work on both copies.
      const proposed = o.proposal?.find((x) => x.id === line.id);
      if (proposed) proposed.packed = line.packed;
      o.status = "Packing";
      event =
        (line.packed ? "Packed " : "Unpacked ") +
        line.name +
        " · " +
        o.lines.filter((l) => l.packed).length +
        " of " +
        o.lines.length +
        " packed";
      break;
    }
    case "mark_unavailable": {
      check(staff && packing, "Order cannot be edited now");
      check(o.lines.length > 1, "Cancel order when all items are out of stock");
      const missingLine = o.lines.find((x) => x.id === Number(a.product));
      check(missingLine && !missingLine.packed, "Choose an unpacked item");
      o.lines = o.lines.filter((x) => x.id !== missingLine.id);
      o.outOfStock = [...(o.outOfStock || []), { ...missingLine, packed: false }];
      o.preDeducted = reconcilePreDeducted(s, o.preDeducted, o.lines);
      o.total = bill(o.lines);
      const prod = s.products.find((p) => p.id === missingLine.id);
      if (prod) prod.stock = 0;
      event = `${missingLine.name} marked out of stock · Packed bill ${money(o.total)}`;
      break;
    }
    case "restore_unavailable": {
      check(staff && packing, "Order cannot be edited now");
      const dropped = o.outOfStock?.find((x) => x.id === Number(a.product));
      check(dropped, "Item is not marked out of stock");
      o.outOfStock = o.outOfStock!.filter((x) => x.id !== dropped.id);
      if (!o.outOfStock.length) delete o.outOfStock;
      const existingLine = o.lines.find((x) => x.id === dropped.id);
      if (existingLine) existingLine.qty += dropped.qty;
      else o.lines.push({ ...dropped, packed: false });
      o.preDeducted = reconcilePreDeducted(s, o.preDeducted, o.lines);
      o.total = bill(o.lines);
      const prod = s.products.find((p) => p.id === dropped.id);
      if (prod) {
        const needed = held(s, prod.id);
        if (prod.stock < needed) prod.stock = needed;
      }
      event = `${dropped.name} restored to order · Bill ${money(o.total)}`;
      break;
    }
    case "propose": {
      if (Array.isArray(a.stockIssues) && a.stockIssues.length > 0) {
        check(staff && packing && !o.proposal);
        o.stockProposals ??= [];
        const added: StockProposal[] = [];
        for (const issue of a.stockIssues) {
          const mid = Number(issue?.missingId);
          const missing = o.lines.find((l) => l.id === mid);
          check(
            missing &&
              !missing.packed &&
              !o.stockProposals.some((sp) => sp.missingId === mid) &&
              !added.some((sp) => sp.missingId === mid),
            "Choose an unpacked item to mark out of stock",
          );
          let replacement: Line | undefined;
          if (issue?.replacement) {
            const repList = lines(s, [issue.replacement], o);
            replacement = repList[0];
          }
          const issueNote =
            typeof issue?.note === "string"
              ? issue.note.trim().slice(0, 140)
              : "";
          added.push({
            id: token().slice(0, 10),
            missingId: mid,
            missingName: missing.name,
            ...(replacement ? { replacement } : {}),
            ...(issueNote ? { note: issueNote } : {}),
          });
        }
        const combinedProposals = [...o.stockProposals, ...added];
        const remainingIfAllRemoved = o.lines.filter(
          (l) => !combinedProposals.some((sp) => sp.missingId === l.id),
        );
        const addedReplacements = combinedProposals
          .map((sp) => sp.replacement)
          .filter((x): x is Line => Boolean(x));
        check(
          bill([...remainingIfAllRemoved, ...addedReplacements]) > 0,
          "Choose a replacement or cancel the order",
        );
        o.stockProposals = combinedProposals;
        o.by = "Store";
        const names = added.map((sp) => sp.missingName).join(", ");
        const firstNote = added.find((sp) => sp.note)?.note;
        event =
          (added.length === 1
            ? `${names} is out of stock`
            : `${names} are out of stock`) +
          " · Review separately" +
          (firstNote ? ` · ${firstNote}` : "");
        break;
      }
      const incomingMissing: number[] = Array.isArray(a.unavailables)
        ? a.unavailables.map(Number)
        : a.unavailable !== undefined
          ? [Number(a.unavailable)]
          : [];
      const amendingStore =
        staff && o.proposal && o.by === "Store" && incomingMissing.length > 0;
      check(packing && (!o.proposal || amendingStore));
      const proposal = lines(s, a.lines, o);
      check(bill(proposal) > 0, "Choose a positive order total");
      if (!staff)
        check(
          o.lines.every((l) =>
            proposal.some((x) => x.id === l.id && x.qty >= l.qty),
          ),
          "Customers may only add items",
        );
      event = staff
        ? "Review the shop’s proposed changes"
        : "Extra items requested · Awaiting shop approval";
      if (incomingMissing.length > 0) {
        check(staff);
        const allMissing = Array.from(
          new Set([
            ...(amendingStore ? unavailableIds(o) : []),
            ...incomingMissing,
          ]),
        );
        for (const mid of incomingMissing) {
          const missing = o.lines.find((l) => l.id === mid);
          check(
            missing &&
              !missing.packed &&
              !proposal.some((l) => l.id === missing.id),
            "Choose an unpacked item to remove",
          );
        }
        check(
          o.lines.every(
            (l) =>
              allMissing.includes(l.id) ||
              proposal.some((p) => p.id === l.id && p.qty === l.qty),
          ) && proposal.length <= o.lines.length + allMissing.length,
          "Keep or update only the unavailable items",
        );
        const missingNames = o.lines
          .filter((l) => allMissing.includes(l.id))
          .map((l) => l.name);
        const replacements = proposal.filter(
          (p) => !o.lines.some((l) => l.id === p.id),
        );
        o.unavailable = allMissing[0];
        o.unavailables = allMissing;
        event =
          (missingNames.length === 1
            ? missingNames[0] + " is out of stock"
            : missingNames.join(", ") + " are out of stock") +
          " · Review " +
          (replacements.length
            ? "replacement with " + replacements.map((r) => r.name).join(", ")
            : "removal");
      }
      const proposalNote =
        typeof a.note === "string" ? a.note.trim().slice(0, 140) : "";
      const mergedNote =
        amendingStore && o.proposalNote && proposalNote
          ? o.proposalNote === proposalNote
            ? o.proposalNote
            : `${o.proposalNote} · ${proposalNote}`.slice(0, 140)
          : proposalNote || (amendingStore ? o.proposalNote : "");
      o.by = staff ? "Store" : "Shopper";
      o.proposal = proposal;
      if (mergedNote) o.proposalNote = mergedNote;
      else delete o.proposalNote;
      if (mergedNote) event += " · " + mergedNote;
      break;
    }
    case "resolve": {
      const applyTotalUpdate = (nextTotal: number, nextLines: Line[]) => {
        let msg = "Changes approved · New total " + money(nextTotal);
        if (o.paid > 0) {
          if (nextTotal < o.paid) {
            const diff = o.paid - nextTotal;
            msg +=
              (o.method === "Demo prepaid"
                ? " · Demo refund "
                : o.method === "UPI"
                  ? " · UPI refund pending "
                  : " · Refund initiated ") + money(diff);
            o.refundDue = (o.refundDue || 0) + diff;
            o.refundStatus = o.method === "UPI" ? "Pending" : "Refunded";
            hooks?.onLedger?.({
              orderId: o.id,
              kind: "Refund",
              method: o.method,
              amount: diff,
              status: o.method === "UPI" ? "Pending" : "Refunded",
              providerRef:
                o.paymentId || "ref_" + o.id + "_" + token().slice(0, 6),
            });
            o.paid = nextTotal;
          } else if (nextTotal > o.paid && o.method === "Demo prepaid") {
            const diff = nextTotal - o.paid;
            msg += " · Demo charge " + money(diff);
            hooks?.onLedger?.({
              orderId: o.id,
              kind: "Capture",
              method: o.method,
              amount: diff,
              status: "Captured",
              providerRef: "pay_" + o.id + "_" + token().slice(0, 6),
            });
            o.paid = nextTotal;
          }
        }
        o.total = nextTotal;
        o.lines = nextLines;
        o.preDeducted = reconcilePreDeducted(s, o.preDeducted, o.lines);
        return msg;
      };

      const targetSp =
        o.stockProposals?.length && typeof a.proposalId === "string"
          ? o.stockProposals.find((sp) => sp.id === a.proposalId)
          : !o.proposal && o.stockProposals?.length === 1
            ? o.stockProposals[0]
            : undefined;
      if (targetSp) {
        if (a.approve) {
          check(!staff, "Waiting on the customer");
          const nextLines = o.lines.filter((l) => l.id !== targetSp.missingId);
          if (targetSp.replacement) {
            const existing = nextLines.find(
              (l) => l.id === targetSp.replacement!.id,
            );
            if (existing) existing.qty += targetSp.replacement.qty;
            else nextLines.push(targetSp.replacement);
          }
          const nextTotal = bill(nextLines);
          check(
            nextTotal > 0 && nextTotal === a.total,
            "Choose a replacement or cancel the order",
          );
          event =
            `${targetSp.missingName}: ` +
            applyTotalUpdate(nextTotal, nextLines);
        } else {
          event = staff
            ? `Withdrew ${targetSp.missingName} change`
            : `Declined ${targetSp.missingName} change`;
        }
        o.stockProposals = o.stockProposals!.filter(
          (sp) => sp.id !== targetSp.id,
        );
        if (!o.stockProposals.length) {
          delete o.stockProposals;
          delete o.by;
        }
        break;
      }

      check(o.proposal);
      if (a.approve) {
        check((o.by === "Store") !== staff, "Waiting on the other party");
        const total = bill(o.proposal);
        check(total > 0 && total === a.total);
        if (o.method === "Demo prepaid") {
          check(total <= o.total || !staff || o.by === "Shopper");
        }
        event = applyTotalUpdate(total, o.proposal);
      } else
        event =
          (o.by === "Store") === staff
            ? "Change request withdrawn"
            : "Change request declined";
      delete o.by;
      delete o.unavailable;
      delete o.unavailables;
      delete o.proposal;
      delete o.proposalNote;
      break;
    }
    case "ready":
      check(
        staff &&
          o.status === "Packing" &&
          !o.proposal &&
          !o.stockProposals?.length &&
          o.lines.every((l) => l.packed),
      );
      o.status = "Ready";
      event = "Ready for pickup · Show your QR or PIN at the counter";
      break;
    case "arrival":
      check(!staff && !o.arrival && !o.atStore);
      o.arrival = true;
      event = "The shop knows you’re on your way";
      break;
    case "arrived":
      check(!staff && !o.atStore);
      o.atStore = true;
      event = "The shop knows you’ve arrived";
      break;
    case "submit_upi": {
      check(!staff && o.paid < o.total, "Order is already paid");
      const utr = String(a.utr || "")
        .trim()
        .replace(/[^A-Za-z0-9]/g, "")
        .slice(0, 24);
      check(utr.length >= 6, "Enter a valid 12-digit UPI UTR / reference number");
      if (typeof a.customerUpi === "string" && a.customerUpi.trim()) {
        const upi = a.customerUpi.trim().slice(0, 60);
        if (/^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(upi)) {
          o.customerUpi = upi;
        }
      }
      o.method = "UPI";
      o.upiRef = utr;
      event = `UPI ref ${utr} submitted · Awaiting shop verification`;
      hooks?.onLedger?.({
        orderId: o.id,
        kind: "Capture",
        method: "UPI",
        amount: o.total - o.paid,
        status: "Pending",
        providerRef: "UTR:" + utr,
      });
      break;
    }
    case "pay_razorpay": {
      check(!staff && o.paid < o.total, "Order is already paid");
      const due = o.total - o.paid;
      const payId = String(a.razorpayPaymentId || "").trim().slice(0, 60);
      check(payId, "Missing Razorpay payment ID");
      o.method = "Razorpay";
      o.paid = o.total;
      o.paymentId = payId;
      delete o.upiRef;
      event = "Paid via Razorpay · " + money(o.total);
      hooks?.onLedger?.({
        orderId: o.id,
        kind: "Capture",
        method: "Razorpay",
        amount: due,
        status: "Captured",
        providerRef: payId,
      });
      break;
    }
    case "confirm_upi": {
      check(staff && o.paid < o.total, "Order is already paid");
      const due = o.total - o.paid;
      o.method = "UPI";
      o.paid = o.total;
      event = "UPI payment verified · " + money(o.total);
      hooks?.onLedger?.({
        orderId: o.id,
        kind: "Capture",
        method: "UPI",
        amount: due,
        status: "Captured",
        providerRef: o.upiRef ? "UTR:" + o.upiRef : "upi_" + o.id,
      });
      break;
    }
    case "switch_to_counter": {
      check(
        !staff && o.method === "UPI" && o.paid === 0 && !o.upiRef,
        "Cannot switch payment after payment is submitted",
      );
      o.method = "Counter";
      event = "Switched to Cash / UPI at pickup";
      break;
    }
    case "share":
      check(!staff && o.status === "Ready");
      o.family = a.revoke ? undefined : token();
      event = a.revoke
        ? "Family pickup pass revoked"
        : "Family pickup pass created";
      break;
    case "verify":
    case "collect":
      check(staff && o.status === "Ready", "Only ready bags can be collected");
      check(Date.now() < o.slot + 7200000, "Pickup code expired");
      check(
        typeof a.proof === "string" &&
          Boolean(a.proof.trim()) &&
          (timingSafeStrEqual(o.pin, a.proof) ||
            timingSafeStrEqual(o.pass, a.proof) ||
            timingSafeStrEqual(o.family, a.proof)),
        "Incorrect pickup code",
      );
      // Preview is read-only. Collection checks the proof again inside its transaction.
      if (op === "verify") return {};
      if (o.paid < o.total) {
        const remaining = o.total - o.paid;
        check(["Cash", "UPI"].includes(a.receipt), "Confirm the payment first");
        o.method = o.paid === 0 ? a.receipt : o.method;
        o.paid = o.total;
        hooks?.onLedger?.({
          orderId: o.id,
          kind: "Counter",
          method: o.method,
          amount: remaining,
          status: "Captured",
          providerRef: "ctr_" + o.id + "_" + token().slice(0, 6),
        });
      } else if (o.paid > o.total) {
        const refundAmt = o.paid - o.total;
        if (
          o.method === "UPI" &&
          !o.customerUpi &&
          typeof a.defaultCustomerUpi === "string" &&
          /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/.test(a.defaultCustomerUpi)
        ) {
          o.customerUpi = a.defaultCustomerUpi;
        }
        o.refundDue = (o.refundDue || 0) + refundAmt;
        o.refundStatus = o.method === "UPI" ? "Pending" : "Refunded";
        o.paid = o.total;
        hooks?.onLedger?.({
          orderId: o.id,
          kind: "Refund",
          method: o.method,
          amount: refundAmt,
          status: o.method === "UPI" ? "Pending" : "Refunded",
          providerRef:
            o.paymentId || "ref_" + o.id + "_" + token().slice(0, 6),
        });
      }
      if (!s.settings.simpleInventory) {
        for (const l of o.lines) {
          const p = s.products.find((x) => x.id === l.id);
          if (!p) continue;
          const pre = o.preDeducted?.find((x) => x.id === l.id)?.qty || 0;
          const need = Math.max(0, l.qty - pre);
          p.stock = Math.max(0, p.stock - need);
        }
      }
      delete o.preDeducted;
      o.status = "Collected";
      event =
        "Order collected · " +
        money(o.paid) +
        " paid via " +
        o.method +
        (o.refundDue
          ? o.method === "UPI"
            ? " · Out-of-stock UPI refund " + money(o.refundDue) + " pending"
            : " · Out-of-stock refund " + money(o.refundDue) + " sent"
          : "");
      break;
    default:
      check(false, "Unknown action");
  }
  if (terminal(o)) {
    delete o.pin;
    delete o.family;
    delete o.pass;
    delete o.by;
    delete o.unavailable;
    delete o.unavailables;
    delete o.stockProposals;
    delete o.proposal;
  }
  o.version++;
  o.history.push({ message: event, at: Date.now() });
  return {};
}
