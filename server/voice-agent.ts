import { randomUUID } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import {
  amount,
  autoEnrichProductAliases,
  bill,
  cats,
  cost,
  formatPackSpecLabel,
  formatPromoBadge,
  grossMarginPercent,
  InventoryBatch,
  LedgerEntry,
  loose,
  money,
  Order,
  priceMarkupPercent,
  PricingMode,
  PricingRule,
  Product,
  ProductPackSpec,
  ProductPromo,
  productTeluguLabel,
  scoreProductSearch,
  StaffRole,
  SupportTicket,
} from "../src/model";
import {
  runCatalogIndexAgent,
  runExpiryClearanceAgent,
  runMerchantRestockAgent,
  runPricingCopilotAgent,
  runSubstitutionAgent,
} from "./agents";
import type { StoreRecord } from "./db";
import type { DbClient } from "./pg-adapter";
import {
  findStore,
  getSubscription,
  listBatches,
  listLedger,
  listMembers,
  listSupportTickets,
  recordLedger,
  saveStoreDoc,
} from "./db";
import {
  addInventoryBatch,
  createSupportTicket,
  replySupportTicket,
  updateSupportTicket,
  upsertMember,
  writeAudit,
} from "./platform";
import { canStaffPerform, check, command, held, LedgerDraft, str } from "./shop";

const VOICE_AGENT_MODELS = [
  process.env.GEMINI_AGENT_MODEL || "gemini-helium",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite-preview",
];

function getAiClient(): GoogleGenAI | undefined {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return undefined;
  return new GoogleGenAI({ apiKey });
}

export type VoicePendingDraft = {
  kind: "create_product" | "update_product" | "launch_mrp";
  data: Record<string, any>;
  missingFields: string[];
};

export type VoiceTabHint =
  | "Queue"
  | "Lists"
  | "Inventory"
  | "Tickets"
  | "Reports"
  | "Settings"
  | "Team";

export type VoiceExecutedAction = {
  tool: string;
  summary: string;
  ok: boolean;
  tabHint?: VoiceTabHint;
};

export type VoiceCopilotResult = {
  storeId: string;
  storeName: string;
  storeCode: string;
  engine: string;
  transcript?: string;
  reply: string;
  spokenReply: string;
  interactionId?: string;
  pendingDraft?: VoicePendingDraft;
  executedActions: VoiceExecutedAction[];
  suggestedTab?: VoiceTabHint;
  quickReplies?: string[];
  mutatedStore: boolean;
};

/**
 * Formats paise into natural Indian Rupee strings with Lakh notation when >= 1,00,000.
 */
export function formatInrWithLakhs(paise: number): string {
  const rs = paise / 100;
  const formatted = money(Math.round(paise));
  if (Math.abs(rs) >= 100000) {
    const lakhs = (rs / 100000).toFixed(2).replace(/\.00$/, "");
    return `${formatted} (${lakhs} lakh${Number(lakhs) === 1 ? "" : "s"})`;
  }
  return formatted;
}

/**
 * Parses spoken Indian currency expressions (lakhs, thousands, rupees, paise) into rupees (float).
 */
export function parseIndianSpokenNumber(raw: string): number | undefined {
  const clean = String(raw || "")
    .toLowerCase()
    .replace(/₹|rs\.?|inr|rupees?|,/g, " ")
    .trim();
  const lakhM = clean.match(/(\d+(?:\.\d+)?)\s*(?:lakhs?|lacs?|laksha|లక్ష(?:లు)?)/i);
  if (lakhM) return Number(lakhM[1]) * 100000;
  const croreM = clean.match(/(\d+(?:\.\d+)?)\s*(?:crores?|cr)/i);
  if (croreM) return Number(croreM[1]) * 10000000;
  const kM = clean.match(/(\d+(?:\.\d+)?)\s*(?:thousands?|k\b|వేలు|వేయి)/i);
  if (kM) return Number(kM[1]) * 1000;
  const numM = clean.match(/(\d+(?:\.\d+)?)/);
  return numM ? Number(numM[1]) : undefined;
}

function inferCategoryIdx(name: string, fallback = 2): number {
  const low = name.toLowerCase();
  if (/(milk|curd|ghee|butter|paneer|egg|paalu|perugu|neyyi)/.test(low)) return 0;
  if (/(atta|rice|flour|pindi|maida|rava|ragi|biyyam|poha|semiya|oats)/.test(low)) return 1;
  if (/(oil|nune|masala|jeera|mustard|aavalu|fenugreek|menthulu|turmeric|salt|uppu|chilli|coriander|pepper)/.test(low)) return 2;
  if (/(chip|biscuit|cookie|noodle|maggi|muesli|snack|namkeen)/.test(low)) return 3;
  if (/(juice|tea|coffee|drink|water|horlicks|boost)/.test(low)) return 4;
  if (/(soap|sabbu|detergent|surf|vim|liquid|shampoo|paste|brush|cleaner|harpic|agarbatti|comfort|soft touch|fabric)/.test(low)) return 5;
  if (/(tomato|onion|potato|banana|apple|lemon|mango|garlic|ginger)/.test(low)) return 6;
  if (/(bread|bun|pav|cake|bakery)/.test(low)) return 7;
  if (/(dal|pappu|sugar|panchadara|jaggery|bellam|chana|peanut)/.test(low)) return 8;
  return fallback;
}

function matchProductByNameOrQuery(
  products: Product[],
  query: string,
): Product | undefined {
  const q = String(query || "").trim();
  if (!q) return undefined;
  const exactId = q.match(/^#?(\d+)$/);
  if (exactId) {
    const byId = products.find((p) => p.id === Number(exactId[1]));
    if (byId) return byId;
  }
  const scored = products
    .map((p) => ({ p, s: scoreProductSearch(q, p) }))
    .filter((x) => x.s >= 32)
    .sort((a, b) => {
      if (b.s !== a.s) return b.s - a.s;
      return Number(b.p.active) - Number(a.p.active);
    });
  return scored[0]?.p;
}

/**
 * Builds strict single-tenant RAG snapshot scoped exclusively to targetStore.id.
 */
export function buildStoreRagContext(params: {
  store: StoreRecord;
  batches: InventoryBatch[];
  tickets: SupportTicket[];
  ledger: LedgerEntry[];
  query: string;
}) {
  const { store, batches, tickets, ledger, query } = params;
  const products = store.doc.products;
  const activeProds = products.filter((p) => p.active);
  const inactiveProds = products.filter((p) => !p.active);
  const outOfStock = activeProds.filter((p) => p.stock === 0);
  const lowStock = activeProds.filter(
    (p) => p.stock > 0 && p.stock <= (p.lowStockThreshold ?? (loose(p) ? 1000 : 3)),
  );

  // Top-K relevant products retrieved by bilingual English+Telugu+phonetic similarity + alert items
  const matchedProducts = products
    .map((p) => ({ p, score: scoreProductSearch(query || "", p) }))
    .sort((a, b) => b.score - a.score || (a.p.stock === 0 ? -1 : 1))
    .slice(0, 28)
    .map(({ p }) => ({
      id: p.id,
      name: p.name,
      nameTe: productTeluguLabel(p),
      unit: p.unit,
      category: cats[p.cat] || "Other",
      sellRs: Number((p.price / 100).toFixed(2)),
      costRs: p.costPrice !== undefined ? Number((p.costPrice / 100).toFixed(2)) : undefined,
      mrpRs: p.mrpPrice !== undefined ? Number((p.mrpPrice / 100).toFixed(2)) : undefined,
      stock: p.stock,
      active: p.active,
      supersededById: p.supersededById,
      packSpec: p.packSpec ? formatPackSpecLabel(p.packSpec) : undefined,
      promo: p.promo,
    }));

  const openOrders = store.doc.orders
    .filter((o) => !["Collected", "Cancelled", "No-show"].includes(o.status))
    .slice(0, 20)
    .map((o) => ({
      id: o.id,
      status: o.status,
      customer: o.user.name || o.user.phone,
      totalRs: Number((o.total / 100).toFixed(2)),
      paidRs: Number((o.paid / 100).toFixed(2)),
      method: o.method,
      pin: o.pin,
      items: o.lines.map((l) => `${l.name} (${amount(l, l.qty)})`),
    }));

  const collectedToday = store.doc.orders.filter((o) => o.status === "Collected");
  const collectedTotalPaise = collectedToday.reduce((a, o) => a + o.total, 0);
  const pendingDuePaise = openOrders.reduce(
    (a, o) => a + Math.max(0, Math.round((o.totalRs - o.paidRs) * 100)),
    0,
  );
  const inventorySellPaise = activeProds.reduce(
    (a, p) => a + cost(p, p.stock),
    0,
  );
  const inventoryCostPaise = activeProds.reduce(
    (a, p) =>
      p.costPrice
        ? a + Math.round((p.costPrice * p.stock) / (loose(p) ? 1000 : 1))
        : a,
    0,
  );

  const openLists = store.doc.requests
    .filter((r) => !r.closed)
    .slice(0, 15)
    .map((r) => ({
      id: r.id,
      customer: r.user.name || r.user.phone,
      note: r.note,
      hasQuote: Boolean(r.quote?.length),
      quoteTotalRs: r.quote?.length ? Number((bill(r.quote) / 100).toFixed(2)) : 0,
    }));

  const openTickets = tickets
    .filter((t) => t.storeId === store.id && !t.merchantHidden && t.status !== "Resolved")
    .slice(0, 15)
    .map((t) => ({
      id: t.id,
      status: t.status,
      subject: t.subject,
      from: t.createdByRole || "Customer",
      lastMsg: t.messages?.[t.messages.length - 1]?.text || t.message,
    }));

  const now = Date.now();
  const expiringSoon = batches
    .filter((b) => {
      if (b.storeId !== store.id || b.remainingQty <= 0 || !b.expiryDate) return false;
      const diffDays = Math.ceil((new Date(b.expiryDate).getTime() - now) / 86400000);
      return diffDays <= 14;
    })
    .slice(0, 12)
    .map((b) => ({
      batchCode: b.batchCode,
      productId: b.productId,
      remainingQty: b.remainingQty,
      expiryDate: b.expiryDate,
    }));

  return {
    store: {
      id: store.id,
      code: store.code,
      name: store.name,
      address: store.doc.settings.address,
      paused: store.doc.settings.paused,
    },
    stats: {
      totalSkus: products.length,
      activeSkus: activeProds.length,
      inactiveOldMrpSkus: inactiveProds.length,
      outOfStockCount: outOfStock.length,
      outOfStockItems: outOfStock.slice(0, 12).map((p) => p.name),
      lowStockCount: lowStock.length,
      lowStockItems: lowStock.slice(0, 12).map((p) => `${p.name} (${loose(p) ? amount(p, p.stock) : p.stock})`),
      openOrdersCount: openOrders.length,
      openListsCount: openLists.length,
      openTicketsCount: openTickets.length,
      collectedSalesFormatted: formatInrWithLakhs(collectedTotalPaise),
      pendingDueFormatted: formatInrWithLakhs(pendingDuePaise),
      inventorySellValueFormatted: formatInrWithLakhs(inventorySellPaise),
      inventoryCostValueFormatted: formatInrWithLakhs(inventoryCostPaise),
      ledgerEntriesCount: ledger.filter((l) => l.storeId === store.id).length,
    },
    retrievedProducts: matchedProducts,
    openOrders,
    openLists,
    openTickets,
    expiringSoon,
  };
}

const VOICE_TOOLS = [
  {
    type: "function",
    name: "find_inventory",
    description:
      "Search this store's inventory by English/Telugu/phonetic name or filter status (all, out_of_stock, low_stock, inactive_old_mrp, thin_margin). Returns stock, free qty, cost, MRP, selling price, margin %, and wholesale case specs.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search term in English, Telugu, or Roman Telugu (optional)" },
        filter: {
          type: "string",
          enum: ["all", "out_of_stock", "low_stock", "inactive_old_mrp", "thin_margin", "promo", "zero_cost"],
        },
      },
    },
  },
  {
    type: "function",
    name: "create_product",
    description:
      "Create a brand new SKU in THIS store only with English name, auto-generated Telugu name + bilingual aliases, pack unit, opening stock (or casesToAdd * packsPerCase), buying costPriceRs, MRP mrpRs, selling priceRs, optional category, promo, and wholesale case/sheet packSpec. If selling price or unit or stock is not yet known, call ask_merchant_clarification instead of guessing.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        nameTe: { type: "string" },
        productType: { type: "string" },
        unit: { type: "string", description: "e.g. 500 ml, 100 g, 1 pack, or kg for loose" },
        priceRs: { type: "number", description: "Selling price per unit in INR" },
        costPriceRs: { type: "number", description: "Buying dealer rate per unit in INR" },
        mrpRs: { type: "number", description: "Printed MRP per unit in INR" },
        stock: { type: "number", description: "Direct units/grams if not using casesToAdd" },
        packName: { type: "string", description: "e.g. Case, Box, Sheet" },
        packsPerCase: { type: "number", description: "Packs/sheets per case" },
        itemsPerPack: { type: "number", description: "Individual items per sheet if sheet->pcs" },
        casesToAdd: { type: "number", description: "Number of cases/sheets to convert into opening stock" },
        categoryIndex: { type: "integer", description: "0..8 category index" },
        promoKind: { type: "string", enum: ["bogo", "free_gift", "bundle_price"] },
        promoBuyQty: { type: "integer" },
        promoGetQty: { type: "integer" },
        promoGiftText: { type: "string" },
        promoBundlePriceRs: { type: "number" },
      },
      required: ["name", "priceRs"],
    },
  },
  {
    type: "function",
    name: "update_product_and_stock",
    description:
      "Update an existing product in this store: add/deduct/set stock (units, grams, OR casesToAdd * packsPerCase), toggle active (mark out of stock / inactive), update buying costPriceRs, selling priceRs, Telugu name, promo, or wholesale packSpec.",
    parameters: {
      type: "object",
      properties: {
        productQuery: { type: "string", description: "Product name, ID, or Telugu name" },
        stockDelta: { type: "number", description: "Positive to add stock, negative to deduct stock" },
        setStock: { type: "number", description: "Absolute stock quantity (set 0 for out of stock)" },
        casesToAdd: { type: "number", description: "Add N wholesale cases/sheets using stored or provided packsPerCase" },
        active: { type: "boolean", description: "Set false to retire/hide old product" },
        priceRs: { type: "number" },
        costPriceRs: { type: "number" },
        mrpRs: { type: "number" },
        nameTe: { type: "string" },
        packName: { type: "string" },
        packsPerCase: { type: "number" },
        itemsPerPack: { type: "number" },
        promoKind: { type: "string", enum: ["bogo", "free_gift", "bundle_price", "clear"] },
        promoBuyQty: { type: "integer" },
        promoGetQty: { type: "integer" },
        promoGiftText: { type: "string" },
        promoBundlePriceRs: { type: "number" },
        pricingMode: { type: "string", enum: ["manual", "markup_pct", "margin_pct", "min_profit"] },
        pricingTargetValue: { type: "number" },
        holdOnDrop: { type: "boolean" },
      },
      required: ["productQuery"],
    },
  },
  {
    type: "function",
    name: "launch_new_mrp",
    description:
      "Handle printed packet MRP change (e.g. ₹60 -> ₹65 or ₹65 -> ₹60). Retires the old MRP SKU to Inactive (hidden from customers, kept in merchant history) and launches a fresh active SKU at the new MRP with optional stock/batch.",
    parameters: {
      type: "object",
      properties: {
        productQuery: { type: "string" },
        newMrpRs: { type: "number" },
        newSellRs: { type: "number" },
        newCostRs: { type: "number" },
        batchQty: { type: "number" },
      },
      required: ["productQuery", "newMrpRs"],
    },
  },
  {
    type: "function",
    name: "update_daily_rates",
    description:
      "Update daily wholesale buying rates & selling prices for one or more items at once (e.g. Freedom oil buying rate 160 sell 175). Auto-clamps within MRP and computes live profit margins.",
    parameters: {
      type: "object",
      properties: {
        updates: {
          type: "array",
          items: {
            type: "object",
            properties: {
              productQuery: { type: "string" },
              costPriceRs: { type: "number" },
              priceRs: { type: "number" },
              markupPct: { type: "number" },
            },
            required: ["productQuery"],
          },
        },
      },
      required: ["updates"],
    },
  },
  {
    type: "function",
    name: "manage_orders",
    description:
      "List orders or autonomously execute an order pipeline step on THIS store's orders: accept, pack, mark ready, verify counter payment, complete pickup, cancel (requires reason), or accept_all_submitted.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "list",
            "accept",
            "pack",
            "ready",
            "verify",
            "collect",
            "confirm_upi",
            "mark_unavailable",
            "propose_replacement",
            "mark_missed",
            "mark_upi_refund",
            "cancel",
            "accept_all_submitted",
          ],
        },
        statusFilter: { type: "string", description: "Optional order status filter when listing" },
        orderId: { type: "string", description: "e.g. PK1001" },
        pin: { type: "string", description: "6-digit customer pickup PIN/code for verify or collect" },
        receiptMethod: { type: "string", enum: ["Cash", "UPI"], description: "Counter collection receipt method" },
        productQuery: { type: "string", description: "Missing item name for mark_unavailable / propose_replacement" },
        replacementQuery: { type: "string", description: "Replacement product name for propose_replacement" },
        reason: { type: "string", description: "Cancellation or replacement reason" },
      },
      required: ["action"],
    },
  },
  {
    type: "function",
    name: "manage_shopping_lists",
    description:
      "List open customer shopping lists or auto-build and send a store quote matching available items in stock.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "auto_quote", "dismiss"] },
        requestId: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    type: "function",
    name: "manage_tickets",
    description:
      "Read this store's support tickets or reply/resolve/escalate a ticket to Platform Admin.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "reply", "resolve", "escalate", "create_admin_ticket"] },
        ticketId: { type: "string" },
        message: { type: "string" },
        subject: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    type: "function",
    name: "record_supplier_batch",
    description:
      "Record a new incoming dealer batch with supplier name, cost price, quantity, and optional expiry date.",
    parameters: {
      type: "object",
      properties: {
        productQuery: { type: "string" },
        qty: { type: "number" },
        costPriceRs: { type: "number" },
        supplier: { type: "string" },
        expiryDate: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["productQuery", "qty", "costPriceRs"],
    },
  },
  {
    type: "function",
    name: "get_store_reports",
    description:
      "Get this store's full financial, margin, order, and stock valuation report (with Indian Rupees and Lakhs breakdown).",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    type: "function",
    name: "ask_merchant_clarification",
    description:
      "Use when creating/updating a product lacks critical details (e.g. unit size, opening stock qty/cases, printed MRP, buying cost, or selling price). Saves a partial draft so the next spoken reply completes it seamlessly.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["create_product", "update_product", "launch_mrp"] },
        partialData: {
          type: "object",
          description: "Fields already known so far (e.g. name, unit, priceRs, costPriceRs, mrpRs, stock, packName, packsPerCase, casesToAdd)",
        },
        missingFields: {
          type: "array",
          items: { type: "string" },
        },
        questionToAsk: { type: "string" },
      },
      required: ["kind", "partialData", "missingFields", "questionToAsk"],
    },
  },
  {
    type: "function",
    name: "manage_store_settings",
    description:
      "Read or update THIS store's operational settings: pause/resume new orders, update open/close hours, hourly order capacity, address, or settlement UPI (Owner/Manager only).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["get", "update"] },
        paused: { type: "boolean" },
        openHour: { type: "integer" },
        closeHour: { type: "integer" },
        capacity: { type: "integer" },
        address: { type: "string" },
        settlementUpi: { type: "string" },
      },
      required: ["action"],
    },
  },
  {
    type: "function",
    name: "manage_staff",
    description:
      "List staff members or add/update/deactivate staff roles (Owner, Manager, Packer, Cashier) strictly inside THIS store (Owner only for mutations).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "upsert", "deactivate", "activate"] },
        name: { type: "string" },
        phone: { type: "string" },
        role: { type: "string", enum: ["Owner", "Manager", "Packer", "Cashier"] },
      },
      required: ["action"],
    },
  },
  {
    type: "function",
    name: "run_store_ai_insights",
    description:
      "Run specialized store AI copilot intelligence: restock planning, margin/daily rate advice, expiry clearance suggestions, smart substitute search for an out-of-stock item, or bulk AI Telugu/English catalog indexing.",
    parameters: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: [
            "restock_plan",
            "pricing_margin_advice",
            "expiry_clearance",
            "index_telugu_catalog",
            "suggest_substitutes",
          ],
        },
        missingProductQuery: { type: "string", description: "For suggest_substitutes mode" },
        dealerMessage: { type: "string", description: "Optional dealer rate note for pricing_margin_advice" },
      },
      required: ["mode"],
    },
  },
];

type ExecutionContext = {
  db: DbClient;
  storeId: string;
  role: StaffRole;
  memberId: string;
  staffName: string;
  executedActions: VoiceExecutedAction[];
  pendingDraft?: VoicePendingDraft;
  mutatedStore: boolean;
  suggestedTab?: VoiceCopilotResult["suggestedTab"];
  quickReplies?: string[];
};

async function resolveTeluguEnrichment(
  name: string,
  unit?: string,
  catIdx?: number,
  productType?: string,
  providedTe?: string,
): Promise<{ nameTe?: string; aliases: string }> {
  const staticEnriched = autoEnrichProductAliases(name, "", providedTe);
  if (staticEnriched.nameTe && /[\u0C00-\u0C7F]/.test(staticEnriched.nameTe)) {
    return staticEnriched;
  }
  if ((process.env.GEMINI_API_KEY || "").trim()) {
    try {
      const aiRes = await runCatalogIndexAgent({
        products: [
          {
            id: -1,
            name,
            nameTe: providedTe,
            aliases: staticEnriched.aliases,
            unit,
            category: catIdx !== undefined ? cats[catIdx] : undefined,
            productType,
          },
        ],
        storeName: "Merchant Store",
      });
      const hit = aiRes.items?.[0];
      if (hit) {
        return {
          nameTe: hit.nameTe || staticEnriched.nameTe,
          aliases: hit.aliases || staticEnriched.aliases,
        };
      }
    } catch {
      // Fallback cleanly to deterministic enrichment
    }
  }
  return staticEnriched;
}

async function executeStoreTool(
  ctx: ExecutionContext,
  toolName: string,
  rawArgs: any,
): Promise<any> {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const store = await findStore(ctx.db, ctx.storeId);
  check(store, "Merchant store not found");

  if (toolName === "find_inventory") {
    const q = String(args.query || "").trim();
    const filter = String(args.filter || "all");
    let rows = store.doc.products;
    if (filter === "out_of_stock") rows = rows.filter((p) => p.active && p.stock === 0);
    else if (filter === "low_stock")
      rows = rows.filter(
        (p) => p.active && p.stock > 0 && p.stock <= (p.lowStockThreshold ?? (loose(p) ? 1000 : 3)),
      );
    else if (filter === "inactive_old_mrp") rows = rows.filter((p) => !p.active);
    else if (filter === "promo") rows = rows.filter((p) => p.active && Boolean(p.promo));
    else if (filter === "zero_cost") rows = rows.filter((p) => p.active && (!p.costPrice || p.costPrice <= 0));
    else if (filter === "thin_margin")
      rows = rows.filter((p) => {
        if (!p.active || !p.costPrice || p.costPrice <= 0) return false;
        const m = grossMarginPercent(p.costPrice, p.price) ?? 0;
        return m < (p.pricingRule?.minMarginPct ?? 3);
      });
    if (q) {
      rows = rows
        .map((p) => ({ p, s: scoreProductSearch(q, p) }))
        .filter((x) => x.s >= 32)
        .sort((a, b) => b.s - a.s)
        .map((x) => x.p);
    }
    const items = rows.slice(0, 15).map((p) => {
      const mPct = p.costPrice ? grossMarginPercent(p.costPrice, p.price) : undefined;
      const free = Math.max(0, p.stock - held(store.doc, p.id));
      return {
        id: p.id,
        name: p.name,
        nameTe: productTeluguLabel(p),
        unit: p.unit,
        category: cats[p.cat] || "Other",
        stock: loose(p) ? amount(p, p.stock) : `${p.stock} ${p.unit}`,
        freeStock: loose(p) ? amount(p, free) : `${free} ${p.unit}`,
        rawStock: p.stock,
        sell: money(p.price),
        mrp: p.mrpPrice ? money(p.mrpPrice) : undefined,
        cost: p.costPrice ? money(p.costPrice) : undefined,
        marginPct: mPct !== undefined ? Number(mPct.toFixed(1)) : undefined,
        active: p.active,
        promo: formatPromoBadge(p.promo) || undefined,
        packSpec: formatPackSpecLabel(p.packSpec) || undefined,
      };
    });
    ctx.suggestedTab = "Inventory";
    ctx.executedActions.push({
      tool: toolName,
      summary: `Found ${items.length} product(s)`,
      ok: true,
      tabHint: "Inventory",
    });
    return { count: rows.length, items };
  }

  if (toolName === "ask_merchant_clarification") {
    const partial = args.partialData && typeof args.partialData === "object" ? args.partialData : {};
    const missing = Array.isArray(args.missingFields) ? args.missingFields.map(String) : [];
    ctx.pendingDraft = {
      kind: args.kind === "update_product" ? "update_product" : args.kind === "launch_mrp" ? "launch_mrp" : "create_product",
      data: partial,
      missingFields: missing,
    };
    ctx.quickReplies = missing.includes("cases_or_stock")
      ? ["20 pcs in stock", "1 case (20 pcs)", "5 kg"]
      : undefined;
    return {
      awaitingUserAnswer: true,
      missingFields: missing,
      question: String(args.questionToAsk || ""),
    };
  }

  if (toolName === "create_product") {
    if (!canStaffPerform(ctx.role, "product")) {
      return { ok: false, error: `${ctx.role} role cannot create products.` };
    }
    const name = str(String(args.name || ""), 80);
    const pricePaise = Math.round(Number(args.priceRs || 0) * 100);
    if (!pricePaise || pricePaise <= 0) {
      return { ok: false, error: "Selling price must be greater than ₹0." };
    }
    const unit = String(args.unit || "1 pack").trim().slice(0, 24) || "1 pack";
    const cat =
      typeof args.categoryIndex === "number" && args.categoryIndex >= 0 && args.categoryIndex < cats.length
        ? Math.round(args.categoryIndex)
        : inferCategoryIdx(name);
    const mrpPaise = args.mrpRs ? Math.round(Number(args.mrpRs) * 100) : undefined;
    const costPaise =
      args.costPriceRs !== undefined && Number(args.costPriceRs) >= 0
        ? Math.round(Number(args.costPriceRs) * 100)
        : undefined;
    if (mrpPaise && pricePaise > mrpPaise) {
      return {
        ok: false,
        error: `Selling price (${money(pricePaise)}) cannot exceed printed MRP (${money(mrpPaise)}).`,
      };
    }

    const packsPerCase = args.packsPerCase ? Math.max(1, Math.round(Number(args.packsPerCase))) : 0;
    const itemsPerPack = args.itemsPerPack ? Math.max(1, Math.round(Number(args.itemsPerPack))) : 1;
    const packSpec: ProductPackSpec | undefined =
      packsPerCase > 0
        ? {
            packName: String(args.packName || "Case").trim().slice(0, 24) || "Case",
            packsPerCase,
            ...(itemsPerPack > 1 ? { itemsPerPack } : {}),
          }
        : undefined;
    const perCaseTotal = packsPerCase > 0 ? packsPerCase * itemsPerPack : 0;
    const casesAdded = args.casesToAdd ? Math.max(0, Math.round(Number(args.casesToAdd))) : 0;
    const rawStock =
      casesAdded > 0 && perCaseTotal > 0
        ? casesAdded * perCaseTotal
        : Math.max(0, Math.round(Number(args.stock || 0)));

    let promo: ProductPromo | undefined;
    if (args.promoKind === "bogo") {
      promo = {
        kind: "bogo",
        buyQty: Math.max(1, Math.round(Number(args.promoBuyQty || 1))),
        getQty: Math.max(1, Math.round(Number(args.promoGetQty || 1))),
      };
    } else if (args.promoKind === "free_gift" && args.promoGiftText) {
      promo = {
        kind: "free_gift",
        buyQty: Math.max(1, Math.round(Number(args.promoBuyQty || 1))),
        giftText: String(args.promoGiftText).trim().slice(0, 60),
      };
    } else if (args.promoKind === "bundle_price" && args.promoBundlePriceRs) {
      promo = {
        kind: "bundle_price",
        buyQty: Math.max(2, Math.round(Number(args.promoBuyQty || 2))),
        bundlePrice: Math.round(Number(args.promoBundlePriceRs) * 100),
      };
    }

    const telugu = await resolveTeluguEnrichment(
      name,
      unit,
      cat,
      args.productType ? String(args.productType) : undefined,
      args.nameTe ? String(args.nameTe) : undefined,
    );

    let createdId = -1;
    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      const res = command(
        locked.doc,
        {
          op: "product",
          previous: 0,
          product: {
            id: -1,
            name,
            ...(telugu.nameTe ? { nameTe: telugu.nameTe } : {}),
            ...(args.productType ? { productType: String(args.productType).slice(0, 48) } : {}),
            unit,
            price: pricePaise,
            ...(costPaise !== undefined ? { costPrice: costPaise } : {}),
            ...(mrpPaise !== undefined ? { mrpPrice: mrpPaise } : {}),
            ...(promo ? { promo } : {}),
            ...(packSpec ? { packSpec } : {}),
            stock: rawStock,
            cat,
            aliases: telugu.aliases,
            active: true,
          },
        },
        true,
        undefined,
        { role: ctx.role },
      );
      createdId = Number(res.id ?? -1);
      await saveStoreDoc(tx, locked);
    });

    await writeAudit(ctx.db, {
      actorRole: "Merchant",
      actorId: ctx.memberId,
      storeId: ctx.storeId,
      action: "voice_create_product",
      target: name,
      reason: `Voice Copilot created SKU #${createdId} (${unit}, ${money(pricePaise)}, stock ${rawStock})`,
    });
    ctx.mutatedStore = true;
    ctx.pendingDraft = undefined;
    ctx.suggestedTab = "Inventory";
    const margin = costPaise !== undefined ? grossMarginPercent(costPaise, pricePaise) : undefined;
    ctx.executedActions.push({
      tool: toolName,
      summary: `Created ${name}${telugu.nameTe ? ` (${telugu.nameTe})` : ""} · ${money(pricePaise)}/${unit} · ${rawStock} in stock`,
      ok: true,
      tabHint: "Inventory",
    });
    return {
      ok: true,
      id: createdId,
      name,
      nameTe: telugu.nameTe,
      unit,
      stock: rawStock,
      sell: money(pricePaise),
      mrp: mrpPaise ? money(mrpPaise) : undefined,
      cost: costPaise !== undefined ? money(costPaise) : undefined,
      marginPct: margin !== undefined ? Number(margin.toFixed(1)) : undefined,
      packSpec: formatPackSpecLabel(packSpec),
    };
  }

  if (toolName === "update_product_and_stock") {
    if (!canStaffPerform(ctx.role, "product") && !canStaffPerform(ctx.role, "deduct")) {
      return { ok: false, error: `${ctx.role} role cannot modify inventory.` };
    }
    const target = matchProductByNameOrQuery(store.doc.products, String(args.productQuery || ""));
    if (!target) {
      return { ok: false, error: `No product found matching "${args.productQuery}".` };
    }
    const canEditCatalog = canStaffPerform(ctx.role, "product");
    if (
      !canEditCatalog &&
      (args.priceRs !== undefined || args.costPriceRs !== undefined || args.active !== undefined)
    ) {
      return { ok: false, error: `${ctx.role} can only deduct stock, not change prices or catalog status.` };
    }

    const packsPerCase = args.packsPerCase
      ? Math.max(1, Math.round(Number(args.packsPerCase)))
      : target.packSpec?.packsPerCase || 0;
    const itemsPerPack = args.itemsPerPack
      ? Math.max(1, Math.round(Number(args.itemsPerPack)))
      : target.packSpec?.itemsPerPack || 1;
    const packSpec: ProductPackSpec | undefined =
      args.packsPerCase || args.packName
        ? {
            packName: String(args.packName || target.packSpec?.packName || "Case").slice(0, 24),
            packsPerCase: Math.max(1, packsPerCase || 1),
            ...(itemsPerPack > 1 ? { itemsPerPack } : {}),
          }
        : target.packSpec;

    const perCase = packsPerCase > 0 ? packsPerCase * itemsPerPack : 0;
    const caseQty =
      args.casesToAdd && perCase > 0
        ? Math.round(Number(args.casesToAdd)) * perCase
        : 0;
    const nextStock =
      args.setStock !== undefined
        ? Math.max(0, Math.round(Number(args.setStock)))
        : Math.max(
            0,
            target.stock +
              Math.round(Number(args.stockDelta || 0)) +
              caseQty,
          );
    const nextPrice =
      args.priceRs !== undefined ? Math.round(Number(args.priceRs) * 100) : target.price;
    const nextCost =
      args.costPriceRs !== undefined ? Math.round(Number(args.costPriceRs) * 100) : target.costPrice;
    const nextMrp =
      args.mrpRs !== undefined ? Math.round(Number(args.mrpRs) * 100) : target.mrpPrice;
    const nextActive = args.active !== undefined ? Boolean(args.active) : target.active;
    if (nextMrp && nextPrice > nextMrp) {
      return { ok: false, error: `Selling price ${money(nextPrice)} cannot exceed MRP ${money(nextMrp)}.` };
    }

    let nextPromo: ProductPromo | undefined = target.promo;
    let clearPromo = false;
    if (args.promoKind === "clear") {
      nextPromo = undefined;
      clearPromo = true;
    } else if (args.promoKind === "bogo") {
      nextPromo = {
        kind: "bogo",
        buyQty: Math.max(1, Math.round(Number(args.promoBuyQty || 1))),
        getQty: Math.max(1, Math.round(Number(args.promoGetQty || 1))),
      };
    } else if (args.promoKind === "free_gift" && args.promoGiftText) {
      nextPromo = {
        kind: "free_gift",
        buyQty: Math.max(1, Math.round(Number(args.promoBuyQty || 1))),
        giftText: String(args.promoGiftText).trim().slice(0, 60),
      };
    } else if (args.promoKind === "bundle_price" && args.promoBundlePriceRs) {
      nextPromo = {
        kind: "bundle_price",
        buyQty: Math.max(2, Math.round(Number(args.promoBuyQty || 2))),
        bundlePrice: Math.round(Number(args.promoBundlePriceRs) * 100),
      };
    }

    let nextRule: PricingRule | undefined = target.pricingRule;
    if (args.pricingMode && ["manual", "markup_pct", "margin_pct", "min_profit"].includes(String(args.pricingMode))) {
      nextRule = {
        mode: String(args.pricingMode) as PricingMode,
        targetValue: Number(args.pricingTargetValue ?? target.pricingRule?.targetValue ?? 5),
        holdOnDrop: args.holdOnDrop !== undefined ? Boolean(args.holdOnDrop) : Boolean(target.pricingRule?.holdOnDrop),
        rounding: target.pricingRule?.rounding || "nearest_1",
      };
    }

    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      const fresh = locked.doc.products.find((p) => p.id === target.id)!;
      const updatedProduct: Product = {
        ...fresh,
        stock: nextStock,
        price: nextPrice,
        active: nextActive,
        ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
        ...(nextMrp !== undefined ? { mrpPrice: nextMrp } : {}),
        ...(args.nameTe ? { nameTe: String(args.nameTe).trim().slice(0, 60) } : {}),
        ...(packSpec ? { packSpec } : {}),
        ...(nextRule ? { pricingRule: nextRule } : {}),
      };
      if (clearPromo) delete updatedProduct.promo;
      else if (nextPromo) updatedProduct.promo = nextPromo;
      command(
        locked.doc,
        {
          op: "product",
          previous: fresh.stock,
          product: updatedProduct,
        },
        true,
        undefined,
        { role: ctx.role },
      );
      await saveStoreDoc(tx, locked);
    });

    ctx.mutatedStore = true;
    ctx.pendingDraft = undefined;
    ctx.suggestedTab = "Inventory";
    ctx.executedActions.push({
      tool: toolName,
      summary: `Updated ${target.name} → stock ${nextStock}, ${money(nextPrice)}${!nextActive ? " (Inactive)" : ""}`,
      ok: true,
      tabHint: "Inventory",
    });
    return {
      ok: true,
      name: target.name,
      previousStock: target.stock,
      newStock: nextStock,
      sell: money(nextPrice),
      cost: nextCost !== undefined ? money(nextCost) : undefined,
      active: nextActive,
    };
  }

  if (toolName === "launch_new_mrp") {
    if (!canStaffPerform(ctx.role, "launch_mrp_variant")) {
      return { ok: false, error: `${ctx.role} role cannot launch new MRP SKUs.` };
    }
    const target = matchProductByNameOrQuery(store.doc.products, String(args.productQuery || ""));
    if (!target) {
      return { ok: false, error: `No product found matching "${args.productQuery}".` };
    }
    const newMrp = Math.round(Number(args.newMrpRs) * 100);
    const newSell = args.newSellRs ? Math.round(Number(args.newSellRs) * 100) : newMrp;
    const newCost = args.newCostRs !== undefined ? Math.round(Number(args.newCostRs) * 100) : target.costPrice;
    const batchQty = Math.max(0, Math.round(Number(args.batchQty || 0)));

    let launchedId = -1;
    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      const out = command(
        locked.doc,
        {
          op: "launch_mrp_variant",
          oldProductId: target.id,
          mrpPrice: newMrp,
          price: newSell,
          ...(newCost !== undefined ? { costPrice: newCost } : {}),
          batchQty,
          stock: 0,
          deactivateOld: true,
        },
        true,
        undefined,
        { role: ctx.role },
      );
      launchedId = Number(out.id);
      await saveStoreDoc(tx, locked);
    });
    if (batchQty > 0 && launchedId >= 0) {
      const freshStore = await findStore(ctx.db, ctx.storeId);
      if (freshStore) {
        const defaultExp = new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10);
        await addInventoryBatch(ctx.db, freshStore, {
          productId: launchedId,
          batchCode: `VMRP-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}`,
          supplier: "Voice Daily Update",
          costPrice: newCost ?? Math.round(newSell * 0.85),
          qty: batchQty,
          expiryDate: defaultExp,
        });
      }
    }
    ctx.mutatedStore = true;
    ctx.pendingDraft = undefined;
    ctx.suggestedTab = "Inventory";
    ctx.executedActions.push({
      tool: toolName,
      summary: `Retired ${target.name} (${money(target.mrpPrice || target.price)}) → Launched new MRP ${money(newMrp)} (#${launchedId})`,
      ok: true,
      tabHint: "Inventory",
    });
    return { ok: true, retiredId: target.id, newId: launchedId, mrp: money(newMrp), sell: money(newSell), stock: batchQty };
  }

  if (toolName === "update_daily_rates") {
    if (!canStaffPerform(ctx.role, "bulk_reprice")) {
      return { ok: false, error: `${ctx.role} role cannot update bulk rates.` };
    }
    const items = Array.isArray(args.updates) ? args.updates : [];
    const payload: any[] = [];
    for (const u of items) {
      const target = matchProductByNameOrQuery(store.doc.products, String(u.productQuery || ""));
      if (!target) continue;
      const nextCost = u.costPriceRs !== undefined ? Math.round(Number(u.costPriceRs) * 100) : target.costPrice;
      let nextPrice = u.priceRs !== undefined ? Math.round(Number(u.priceRs) * 100) : target.price;
      if (u.priceRs === undefined && u.markupPct !== undefined && nextCost) {
        nextPrice = Math.round((nextCost * (1 + Number(u.markupPct) / 100)) / 100) * 100;
      }
      if (target.mrpPrice && nextPrice > target.mrpPrice) nextPrice = target.mrpPrice;
      payload.push({
        id: target.id,
        price: nextPrice,
        ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
        reason: "Voice Daily Rate update",
      });
    }
    if (!payload.length) {
      return { ok: false, error: "Could not match any products to update rates." };
    }
    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      command(locked.doc, { op: "bulk_reprice", updates: payload }, true, undefined, { role: ctx.role });
      await saveStoreDoc(tx, locked);
    });
    ctx.mutatedStore = true;
    ctx.suggestedTab = "Inventory";
    ctx.executedActions.push({
      tool: toolName,
      summary: `Updated daily rates on ${payload.length} product(s)`,
      ok: true,
      tabHint: "Inventory",
    });
    return { ok: true, updatedCount: payload.length };
  }

  if (toolName === "manage_orders") {
    const action = String(args.action || "list");
    ctx.suggestedTab = "Queue";
    if (action === "list") {
      const statusFilter = String(args.statusFilter || "").trim().toLowerCase();
      const base = statusFilter
        ? store.doc.orders.filter((o) => o.status.toLowerCase() === statusFilter)
        : store.doc.orders.filter((o) => !["Collected", "Cancelled", "No-show"].includes(o.status));
      const list = base.slice(0, 12).map((o) => ({
        id: o.id,
        status: o.status,
        customer: o.user.name || o.user.phone,
        total: money(o.total),
        paid: money(o.paid),
        method: o.method,
        pin: o.pin,
        items: o.lines.map((l) => `${l.name} × ${amount(l, l.qty)}`),
      }));
      return { openOrders: list.length, orders: list };
    }

    if (action === "accept_all_submitted") {
      if (!canStaffPerform(ctx.role, "accept")) {
        return { ok: false, error: `${ctx.role} cannot accept orders.` };
      }
      const submitted = store.doc.orders.filter((o) => o.status === "Submitted");
      if (!submitted.length) return { ok: true, acceptedCount: 0, message: "No new submitted orders waiting." };
      let acceptedIds: string[] = [];
      await ctx.db.transaction(async (tx: DbClient) => {
        const locked = await findStore(tx, ctx.storeId);
        check(locked, "Store not found");
        const freshSubmitted = locked.doc.orders.filter((o) => o.status === "Submitted");
        for (const ord of freshSubmitted) {
          command(locked.doc, { op: "accept", id: ord.id, version: ord.version }, true, undefined, { role: ctx.role });
          acceptedIds.push(ord.id);
        }
        await saveStoreDoc(tx, locked);
      });
      if (!acceptedIds.length) return { ok: true, acceptedCount: 0, message: "No new submitted orders waiting." };
      ctx.mutatedStore = true;
      ctx.executedActions.push({
        tool: toolName,
        summary: `Accepted ${acceptedIds.length} submitted order(s): ${acceptedIds.join(", ")}`,
        ok: true,
        tabHint: "Queue",
      });
      return { ok: true, acceptedCount: acceptedIds.length, orderIds: acceptedIds };
    }

    const opMap: Record<string, string> = {
      accept: "accept",
      pack: "pack",
      ready: "ready",
      verify: "verify",
      collect: "collect",
      confirm_upi: "confirm_upi",
      mark_unavailable: "mark_unavailable",
      propose_replacement: "propose",
      mark_missed: "missed",
      mark_upi_refund: "mark_upi_refund",
      cancel: "cancel",
    };
    const op = opMap[action];
    check(op, "Unsupported order action");
    if (!canStaffPerform(ctx.role, op)) {
      return { ok: false, error: `${ctx.role} role cannot perform ${action}.` };
    }
    const orderQuery = String(args.orderId || "").trim().toUpperCase();
    const openOrders = store.doc.orders.filter((o) => !["Collected", "Cancelled", "No-show"].includes(o.status));
    const targetOrder =
      store.doc.orders.find((o) => o.id.toUpperCase() === orderQuery) ||
      (openOrders.length === 1 ? openOrders[0] : undefined);
    if (!targetOrder) {
      return {
        ok: false,
        error: `Specify an order ID (e.g. PK1001). Found ${store.doc.orders.filter((o) => o.status === "Submitted").length} submitted, ${openOrders.length} active order(s).`,
      };
    }

    const ledgerEvents: LedgerDraft[] = [];
    let verifiedReadOnly = false;
    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      const freshOrder = locked.doc.orders.find((o) => o.id === targetOrder.id)!;
      const hooks = { role: ctx.role, onLedger: (entry: LedgerDraft) => ledgerEvents.push(entry) };

      if (op === "pack") {
        if (freshOrder.status === "Submitted") {
          check(canStaffPerform(ctx.role, "accept"), `${ctx.role} cannot accept submitted order before packing.`);
          command(locked.doc, { op: "accept", id: freshOrder.id, version: freshOrder.version }, true, undefined, hooks);
        }
        for (const l of [...freshOrder.lines]) {
          if (!l.packed) {
            command(
              locked.doc,
              { op: "pack", id: freshOrder.id, version: freshOrder.version, product: l.id },
              true,
              undefined,
              hooks,
            );
          }
        }
      } else if (op === "ready") {
        if (freshOrder.status === "Submitted") {
          check(canStaffPerform(ctx.role, "accept"), `${ctx.role} cannot accept submitted order.`);
          command(locked.doc, { op: "accept", id: freshOrder.id, version: freshOrder.version }, true, undefined, hooks);
        }
        if (freshOrder.status === "Accepted" || freshOrder.lines.some((l) => !l.packed)) {
          check(canStaffPerform(ctx.role, "pack"), `${ctx.role} cannot pack items before marking ready.`);
          for (const l of [...freshOrder.lines]) {
            if (!l.packed) {
              command(
                locked.doc,
                { op: "pack", id: freshOrder.id, version: freshOrder.version, product: l.id },
                true,
                undefined,
                hooks,
              );
            }
          }
        }
        command(locked.doc, { op: "ready", id: freshOrder.id, version: freshOrder.version }, true, undefined, hooks);
      } else if (op === "mark_unavailable") {
        const line =
          freshOrder.lines.find((l) =>
            scoreProductSearch(String(args.productQuery || ""), l) >= 32 ||
            l.name.toLowerCase().includes(String(args.productQuery || "").toLowerCase()),
          ) || (freshOrder.lines.length > 1 ? freshOrder.lines[0] : undefined);
        check(line, `No matching line found in order ${freshOrder.id} for "${args.productQuery}"`);
        command(
          locked.doc,
          { op: "mark_unavailable", id: freshOrder.id, version: freshOrder.version, product: line.id },
          true,
          undefined,
          hooks,
        );
      } else if (op === "propose") {
        const missing = freshOrder.lines.find((l) =>
          scoreProductSearch(String(args.productQuery || ""), l) >= 32 ||
          l.name.toLowerCase().includes(String(args.productQuery || "").toLowerCase()),
        );
        check(missing, `Missing item "${args.productQuery}" not found inside order ${freshOrder.id}`);
        const repProd = args.replacementQuery
          ? matchProductByNameOrQuery(
              locked.doc.products.filter((p) => p.active && p.stock > 0 && p.id !== missing.id),
              String(args.replacementQuery),
            )
          : undefined;
        command(
          locked.doc,
          {
            op: "propose",
            id: freshOrder.id,
            version: freshOrder.version,
            stockIssues: [
              {
                missingId: missing.id,
                ...(repProd
                  ? {
                      replacement: {
                        id: repProd.id,
                        qty: loose(repProd) ? Math.min(repProd.stock, 1000) : 1,
                        price: repProd.price,
                      },
                    }
                  : {}),
                note: str(String(args.reason || "Out of stock — suggested via Voice"), 120),
              },
            ],
          },
          true,
          undefined,
          hooks,
        );
      } else if (op === "verify" || op === "collect") {
        const proof = String(args.pin || "").trim();
        check(proof, "Provide customer 6-digit PIN or pickup pass code to verify/collect");
        command(
          locked.doc,
          {
            op,
            id: freshOrder.id,
            version: freshOrder.version,
            proof,
            ...(op === "collect" ? { receipt: args.receiptMethod === "UPI" ? "UPI" : "Cash" } : {}),
          },
          true,
          undefined,
          hooks,
        );
        if (op === "verify") verifiedReadOnly = true;
      } else {
        command(
          locked.doc,
          {
            op,
            id: freshOrder.id,
            version: freshOrder.version,
            ...(op === "cancel" ? { reason: str(String(args.reason || "Cancelled by merchant via Voice"), 120) } : {}),
          },
          true,
          undefined,
          hooks,
        );
      }
      if (!verifiedReadOnly) {
        await saveStoreDoc(tx, locked);
      }
    });
    for (const le of ledgerEvents) {
      await recordLedger(ctx.db, { storeId: ctx.storeId, ...le });
    }
    if (!verifiedReadOnly) ctx.mutatedStore = true;
    ctx.executedActions.push({
      tool: toolName,
      summary: `Order ${targetOrder.id}: executed ${action}`,
      ok: true,
      tabHint: "Queue",
    });
    return {
      ok: true,
      orderId: targetOrder.id,
      action,
      verified: verifiedReadOnly || undefined,
      total: money(targetOrder.total),
    };
  }

  if (toolName === "manage_shopping_lists") {
    const action = String(args.action || "list");
    ctx.suggestedTab = "Lists";
    const open = store.doc.requests.filter((r) => !r.closed);
    if (action === "list") {
      return {
        openLists: open.length,
        lists: open.slice(0, 10).map((r) => ({
          id: r.id,
          customer: r.user.name || r.user.phone,
          note: r.note,
          quoted: Boolean(r.quote?.length),
        })),
      };
    }
    const targetReq =
      open.find((r) => r.id.toUpperCase() === String(args.requestId || "").toUpperCase()) ||
      open[0];
    if (!targetReq) return { ok: false, error: "No open shopping list requests right now." };

    if (action === "dismiss") {
      if (!canStaffPerform(ctx.role, "dismiss")) {
        return { ok: false, error: `${ctx.role} cannot dismiss shopping lists.` };
      }
      await ctx.db.transaction(async (tx: DbClient) => {
        const locked = await findStore(tx, ctx.storeId);
        check(locked, "Store not found");
        const freshReq = locked.doc.requests.find((r) => r.id === targetReq.id);
        command(
          locked.doc,
          { op: "dismiss", request: targetReq.id, rev: freshReq?.version ?? targetReq.version },
          true,
          undefined,
          { role: ctx.role },
        );
        await saveStoreDoc(tx, locked);
      });
      ctx.mutatedStore = true;
      ctx.executedActions.push({
        tool: toolName,
        summary: `Dismissed list #${targetReq.id}`,
        ok: true,
        tabHint: "Lists",
      });
      return { ok: true, requestId: targetReq.id, action: "dismiss" };
    }

    if (!canStaffPerform(ctx.role, "quote")) {
      return { ok: false, error: `${ctx.role} cannot send list quotes.` };
    }
    const tokens = targetReq.note
      .split(/[\n,;]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const quoteLines: { id: number; qty: number; price: number }[] = [];
    for (const line of tokens) {
      const hit = matchProductByNameOrQuery(
        store.doc.products.filter((p) => p.active && p.stock > 0),
        line,
      );
      if (!hit || quoteLines.some((q) => q.id === hit.id)) continue;
      quoteLines.push({
        id: hit.id,
        qty: loose(hit) ? Math.min(hit.stock, 1000) : 1,
        price: hit.price,
      });
    }
    if (!quoteLines.length) {
      return { ok: false, error: `Could not auto-match stocked items from "${targetReq.note}". Review it in Lists tab.` };
    }
    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      const freshReq = locked.doc.requests.find((r) => r.id === targetReq.id);
      command(
        locked.doc,
        {
          op: "quote",
          request: targetReq.id,
          rev: freshReq?.version ?? targetReq.version,
          lines: quoteLines,
        },
        true,
        undefined,
        { role: ctx.role },
      );
      await saveStoreDoc(tx, locked);
    });
    ctx.mutatedStore = true;
    ctx.executedActions.push({
      tool: toolName,
      summary: `Quoted list #${targetReq.id} with ${quoteLines.length} matched item(s)`,
      ok: true,
      tabHint: "Lists",
    });
    return { ok: true, requestId: targetReq.id, matchedCount: quoteLines.length };
  }

  if (toolName === "manage_tickets") {
    const action = String(args.action || "list");
    ctx.suggestedTab = "Tickets";
    const tickets = await listSupportTickets(ctx.db, { storeId: ctx.storeId, forMerchant: true });
    if (action === "list") {
      return {
        openCount: tickets.filter((t) => t.status !== "Resolved").length,
        tickets: tickets.slice(0, 10).map((t) => ({
          id: t.id,
          status: t.status,
          subject: t.subject,
          message: t.message,
          from: t.createdByRole || "Customer",
        })),
      };
    }
    if (!canStaffPerform(ctx.role, "product")) {
      return { ok: false, error: `${ctx.role} cannot manage support tickets.` };
    }
    if (action === "create_admin_ticket") {
      const created = await createSupportTicket(
        ctx.db,
        ctx.storeId,
        ctx.memberId,
        {
          subject: str(String(args.subject || "Merchant Voice Escalation"), 80),
          message: str(String(args.message || ""), 350),
          target: "Admin",
        },
        "Merchant",
      );
      ctx.mutatedStore = true;
      ctx.executedActions.push({
        tool: toolName,
        summary: `Sent Admin ticket #${created.id}`,
        ok: true,
        tabHint: "Tickets",
      });
      return { ok: true, id: created.id };
    }
    const targetTicket =
      tickets.find((t) => t.id.toUpperCase() === String(args.ticketId || "").toUpperCase()) ||
      tickets.find((t) => t.status !== "Resolved");
    if (!targetTicket) return { ok: false, error: "No open support tickets found for this store." };
    if (action === "reply") {
      const msg = str(String(args.message || ""), 280);
      await replySupportTicket(ctx.db, targetTicket.id, msg, ctx.memberId, "Merchant", ctx.storeId);
      ctx.mutatedStore = true;
      ctx.executedActions.push({
        tool: toolName,
        summary: `Replied to ticket #${targetTicket.id}`,
        ok: true,
        tabHint: "Tickets",
      });
      return { ok: true, ticketId: targetTicket.id };
    }
    if (action === "resolve" || action === "escalate") {
      await updateSupportTicket(
        ctx.db,
        targetTicket.id,
        {
          status: action === "resolve" ? "Resolved" : "In review",
          ...(action === "escalate" ? { target: "Admin" } : {}),
          ...(args.message ? { reply: str(String(args.message), 250) } : {}),
        },
        ctx.memberId,
        "Merchant",
        ctx.storeId,
      );
      ctx.mutatedStore = true;
      ctx.executedActions.push({
        tool: toolName,
        summary: `${action === "resolve" ? "Resolved" : "Escalated"} ticket #${targetTicket.id}`,
        ok: true,
        tabHint: "Tickets",
      });
      return { ok: true, ticketId: targetTicket.id, action };
    }
    return { ok: false, error: "Unsupported ticket action" };
  }

  if (toolName === "record_supplier_batch") {
    if (!canStaffPerform(ctx.role, "product")) {
      return { ok: false, error: `${ctx.role} cannot record supplier batches.` };
    }
    const target = matchProductByNameOrQuery(store.doc.products, String(args.productQuery || ""));
    if (!target) return { ok: false, error: `No product found matching "${args.productQuery}".` };
    const qty = Math.max(1, Math.round(Number(args.qty || 1)));
    const costPaise = Math.max(0, Math.round(Number(args.costPriceRs || 0) * 100));
    const defaultExp = new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10);
    const res = await addInventoryBatch(ctx.db, store, {
      productId: target.id,
      batchCode: `VB-${Date.now().toString(36).slice(-5).toUpperCase()}`,
      supplier: String(args.supplier || "Voice Supplier Entry").slice(0, 60),
      costPrice: costPaise,
      qty,
      expiryDate: (String(args.expiryDate || "").trim() || defaultExp).slice(0, 20),
    });
    ctx.mutatedStore = true;
    ctx.suggestedTab = "Inventory";
    ctx.executedActions.push({
      tool: toolName,
      summary: `Recorded batch +${qty} for ${target.name} @ ${money(costPaise)}`,
      ok: true,
      tabHint: "Inventory",
    });
    return { ok: true, ...res };
  }

  if (toolName === "get_store_reports") {
    ctx.suggestedTab = "Reports";
    const [batches, tickets, ledger, members, sub] = await Promise.all([
      listBatches(ctx.db, ctx.storeId),
      listSupportTickets(ctx.db, { storeId: ctx.storeId, forMerchant: true }),
      listLedger(ctx.db, ctx.storeId),
      listMembers(ctx.db, ctx.storeId),
      getSubscription(ctx.db, ctx.storeId),
    ]);
    const rag = buildStoreRagContext({ store, batches, tickets, ledger, query: "" });
    const stageCounts = {
      Submitted: store.doc.orders.filter((o) => o.status === "Submitted").length,
      Accepted: store.doc.orders.filter((o) => o.status === "Accepted").length,
      Packing: store.doc.orders.filter((o) => o.status === "Packing").length,
      Ready: store.doc.orders.filter((o) => o.status === "Ready").length,
      Collected: store.doc.orders.filter((o) => o.status === "Collected").length,
      Cancelled: store.doc.orders.filter((o) => o.status === "Cancelled").length,
    };
    const collected = store.doc.orders.filter((o) => o.status === "Collected");
    const upiPaise = collected.filter((o) => o.method === "UPI").reduce((a, o) => a + o.total, 0);
    const cashPaise = collected.filter((o) => o.method !== "UPI").reduce((a, o) => a + o.total, 0);
    const costedProds = store.doc.products.filter((p) => p.active && p.costPrice && p.costPrice > 0);
    const avgMargin = costedProds.length
      ? Number(
          (
            costedProds.reduce((a, p) => a + (grossMarginPercent(p.costPrice!, p.price) || 0), 0) /
            costedProds.length
          ).toFixed(1),
        )
      : undefined;
    const estProfitPaise = costedProds.reduce(
      (a, p) => a + Math.round(((p.price - p.costPrice!) * p.stock) / (loose(p) ? 1000 : 1)),
      0,
    );
    ctx.executedActions.push({
      tool: toolName,
      summary: `Loaded sales, margin & stock valuation report for ${store.name}`,
      ok: true,
      tabHint: "Reports",
    });
    return {
      ...rag.stats,
      orderStageBreakdown: stageCounts,
      upiSalesFormatted: formatInrWithLakhs(upiPaise),
      counterSalesFormatted: formatInrWithLakhs(cashPaise),
      avgGrossMarginPct: avgMargin,
      estimatedStockProfitFormatted: formatInrWithLakhs(estProfitPaise),
      expiringSoonCount: rag.expiringSoon.length,
      staffCount: members.filter((m) => m.active).length,
      subscriptionPlan: sub ? `${sub.planName} (${sub.status})` : "Trial",
    };
  }

  if (toolName === "manage_store_settings") {
    const action = String(args.action || "get");
    ctx.suggestedTab = "Settings";
    if (action === "get") {
      return {
        storeName: store.name,
        code: store.code,
        paused: store.doc.settings.paused,
        openHour: store.doc.settings.open,
        closeHour: store.doc.settings.close,
        capacity: store.doc.settings.capacity,
        address: store.doc.settings.address,
        settlementUpi: store.doc.settings.settlementUpi,
      };
    }
    if (!canStaffPerform(ctx.role, "settings")) {
      return { ok: false, error: `${ctx.role} role cannot update store settings.` };
    }
    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      const cur = locked.doc.settings;
      const next = {
        ...cur,
        open: args.openHour !== undefined ? Number(args.openHour) : cur.open,
        close: args.closeHour !== undefined ? Number(args.closeHour) : cur.close,
        capacity: args.capacity !== undefined ? Number(args.capacity) : cur.capacity,
        address: args.address !== undefined ? String(args.address).slice(0, 120) : cur.address,
        paused: args.paused !== undefined ? Boolean(args.paused) : cur.paused,
        settlementUpi: args.settlementUpi !== undefined ? String(args.settlementUpi).slice(0, 60) : cur.settlementUpi,
      };
      command(locked.doc, { op: "settings", settings: next }, true, undefined, { role: ctx.role });
      await saveStoreDoc(tx, locked);
    });
    ctx.mutatedStore = true;
    ctx.executedActions.push({
      tool: toolName,
      summary:
        args.paused !== undefined
          ? args.paused
            ? "Paused incoming store orders"
            : "Resumed store orders (Live)"
          : `Updated ${store.name} settings`,
      ok: true,
      tabHint: "Settings",
    });
    return { ok: true, paused: args.paused, openHour: args.openHour, closeHour: args.closeHour, capacity: args.capacity };
  }

  if (toolName === "manage_staff") {
    const action = String(args.action || "list");
    ctx.suggestedTab = "Team";
    const members = await listMembers(ctx.db, ctx.storeId);
    if (action === "list") {
      return {
        staffCount: members.length,
        members: members.map((m) => ({
          id: m.id,
          name: m.name,
          phone: m.phone,
          role: m.role,
          active: m.active,
        })),
      };
    }
    if (ctx.role !== "Owner") {
      return { ok: false, error: `Only the Store Owner can modify staff (${ctx.role} cannot).` };
    }
    const phone = String(args.phone || "").replace(/\D/g, "").slice(-10);
    const matched =
      members.find((m) => (phone && m.phone === phone) || (args.name && m.name.toLowerCase().includes(String(args.name).toLowerCase())));
    if (action === "deactivate" || action === "activate") {
      if (!matched) return { ok: false, error: `Staff member not found matching "${args.phone || args.name}".` };
      await upsertMember(ctx.db, ctx.storeId, {
        phone: matched.phone,
        name: matched.name,
        role: matched.role,
        active: action === "activate",
      });
      ctx.mutatedStore = true;
      ctx.executedActions.push({
        tool: toolName,
        summary: `${action === "activate" ? "Activated" : "Deactivated"} ${matched.name} (${matched.role})`,
        ok: true,
        tabHint: "Team",
      });
      return { ok: true, name: matched.name, phone: matched.phone, role: matched.role, active: action === "activate" };
    }
    const targetPhone = phone || matched?.phone || "";
    const targetName = String(args.name || matched?.name || "").trim();
    const targetRole = (args.role || matched?.role || "Packer") as StaffRole;
    if (!/^[6-9]\d{9}$/.test(targetPhone) || !targetName) {
      return { ok: false, error: "Provide valid 10-digit mobile number (starting 6-9) and staff name." };
    }
    const res = await upsertMember(ctx.db, ctx.storeId, {
      phone: targetPhone,
      name: targetName,
      role: targetRole,
      active: true,
    });
    ctx.mutatedStore = true;
    ctx.executedActions.push({
      tool: toolName,
      summary: `Saved ${targetName} as ${targetRole} (${targetPhone})`,
      ok: true,
      tabHint: "Team",
    });
    return { ok: true, id: res.id, name: targetName, phone: targetPhone, role: targetRole };
  }

  if (toolName === "run_store_ai_insights") {
    const mode = String(args.mode || "restock_plan");
    if (mode === "suggest_substitutes") {
      if (!canStaffPerform(ctx.role, "propose")) {
        return { ok: false, error: `${ctx.role} cannot run substitution search.` };
      }
      ctx.suggestedTab = "Queue";
      const missingQ = String(args.missingProductQuery || "").trim();
      const missingProd = matchProductByNameOrQuery(store.doc.products, missingQ);
      const availableCatalog = store.doc.products.map((p) => ({
        ...p,
        stock: Math.max(0, p.stock - held(store.doc, p.id)),
      }));
      const subRes = await runSubstitutionAgent({
        missingProductId: missingProd?.id ?? -1,
        missingName: missingProd?.name || missingQ || "requested item",
        missingUnit: missingProd?.unit,
        missingCat: missingProd?.cat,
        desiredQty: 1,
        products: availableCatalog,
        storeName: store.name,
      });
      ctx.executedActions.push({
        tool: toolName,
        summary: `Found ${(subRes as any).substitutes?.length ?? 0} in-stock substitute(s) for ${missingProd?.name || missingQ}`,
        ok: true,
        tabHint: "Queue",
      });
      return subRes;
    }

    if (!canStaffPerform(ctx.role, "product")) {
      return { ok: false, error: `${ctx.role} role cannot run store owner AI analytics.` };
    }
    ctx.suggestedTab = "Inventory";
    if (mode === "index_telugu_catalog") {
      const idxRes = await runCatalogIndexAgent({
        products: store.doc.products.slice(0, 40).map((p) => ({
          id: p.id,
          name: p.name,
          nameTe: p.nameTe,
          aliases: p.aliases,
          unit: p.unit,
          category: cats[p.cat] || "Other",
          productType: p.productType,
        })),
        storeName: store.name,
      });
      const updates = (idxRes.items || []).map((it: any) => ({
        id: Number(it.id),
        nameTe: it.nameTe,
        aliases: it.aliases,
      }));
      if (updates.length) {
        await ctx.db.transaction(async (tx: DbClient) => {
          const locked = await findStore(tx, ctx.storeId);
          check(locked, "Store not found");
          command(locked.doc, { op: "index_catalog", items: updates }, true, undefined, { role: ctx.role });
          await saveStoreDoc(tx, locked);
        });
        ctx.mutatedStore = true;
      }
      ctx.executedActions.push({
        tool: toolName,
        summary: `Indexed Telugu & Roman-Telugu search tags for ${updates.length} SKU(s)`,
        ok: true,
        tabHint: "Inventory",
      });
      return { ok: true, indexedCount: updates.length, sample: updates.slice(0, 4) };
    }

    if (mode === "expiry_clearance") {
      const batches = await listBatches(ctx.db, ctx.storeId);
      const expRes = await runExpiryClearanceAgent({
        products: store.doc.products,
        batches,
        orders: store.doc.orders,
        storeName: store.name,
      });
      ctx.executedActions.push({
        tool: toolName,
        summary: `Analysed batch expiries across ${batches.length} batch(es)`,
        ok: true,
        tabHint: "Inventory",
      });
      return expRes;
    }

    if (mode === "pricing_margin_advice") {
      const batches = await listBatches(ctx.db, ctx.storeId);
      const priceRes = await runPricingCopilotAgent({
        dealerMessage: String(args.dealerMessage || ""),
        products: store.doc.products,
        batches,
        orders: store.doc.orders,
        storeName: store.name,
      });
      ctx.executedActions.push({
        tool: toolName,
        summary: `Generated daily margin & MRP squeeze brief`,
        ok: true,
        tabHint: "Inventory",
      });
      return priceRes;
    }

    const restockRes = await runMerchantRestockAgent({
      products: store.doc.products,
      orders: store.doc.orders,
      storeName: store.name,
    });
    ctx.executedActions.push({
      tool: toolName,
      summary: `Generated AI restock priority plan`,
      ok: true,
      tabHint: "Inventory",
    });
    return restockRes;
  }

  return { ok: false, error: `Unknown tool: ${toolName}` };
}

function extractProductCreateFields(text: string, seed: Record<string, any> = {}): Record<string, any> {
  const merged: Record<string, any> = { ...seed };
  const halfKg = /\b(?:half|0\.5)\s*kg\b/i.test(text);
  const unitM = text.match(/(\d+(?:\.\d+)?\s*(?:ml|l|g|kg|pcs|pack|packs|pieces|pc)|kg)\b/i);
  if (unitM && (!merged.unit || merged.unit === "1 pack")) {
    merged.unit = halfKg ? "500 g" : unitM[1].replace(/\bpieces?\b/i, "pcs");
  }

  const caseM = text.match(/(\d+)\s*(?:cases?|box(?:es)?|sheets?)\s*(?:of|×|x|with)?\s*(\d+)?\s*(?:pcs|pieces|packets|packs)?/i);
  if (caseM) {
    merged.casesToAdd = Number(caseM[1]);
    if (caseM[2]) merged.packsPerCase = Number(caseM[2]);
    merged.packName = /sheet/i.test(caseM[0]) ? "Sheet" : /box/i.test(caseM[0]) ? "Box" : "Case";
  }
  const dozenM = text.match(/(\d+)\s*dozens?\b/i);
  if (dozenM && merged.stock === undefined && !merged.casesToAdd) {
    merged.stock = Number(dozenM[1]) * 12;
  }
  const stockM = text.match(/(?:stock|qty|quantity|units?|have|available|opening)\s*(?:is|of|:)?\s*(\d+)|(\d+)\s*(?:pcs|pieces|units|packs|bottles|packets)\s*(?:stock|available|in)?/i);
  if (stockM) merged.stock = Number(stockM[1] || stockM[2]);

  const mrpM = text.match(/(?:mrp|printed)\s*(?:is|at|of|:|rs\.?|₹)?\s*(\d+(?:\.\d+)?(?:\s*(?:lakhs?|crores?|k))?)/i);
  if (mrpM) merged.mrpRs = parseIndianSpokenNumber(mrpM[1]);

  const buyM = text.match(/(?:buy(?:ing)?|cost|dealer|purchase|bought(?:\s+at)?)\s*(?:price|rate)?\s*(?:is|at|of|:|rs\.?|₹)?\s*(\d+(?:\.\d+)?(?:\s*(?:lakhs?|crores?|k))?)/i);
  if (buyM) merged.costPriceRs = parseIndianSpokenNumber(buyM[1]);

  const sellM = text.match(/(?:sell(?:ing)?|sale|price)\s*(?:price|rate)?\s*(?:is|at|of|:|rs\.?|₹)?\s*(\d+(?:\.\d+)?(?:\s*(?:lakhs?|crores?|k))?)/i);
  if (sellM) merged.priceRs = parseIndianSpokenNumber(sellM[1]);

  const bogoM = text.match(/buy\s*(\d+)\s*get\s*(\d+)/i);
  if (bogoM) {
    merged.promoKind = "bogo";
    merged.promoBuyQty = Number(bogoM[1]);
    merged.promoGetQty = Number(bogoM[2]);
  }
  const bundleM = text.match(/buy\s*(\d+)\s*(?:at|for)\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)/i);
  if (bundleM && !bogoM) {
    merged.promoKind = "bundle_price";
    merged.promoBuyQty = Number(bundleM[1]);
    merged.promoBundlePriceRs = Number(bundleM[2]);
  }
  return merged;
}

/**
 * Deterministic multi-intent voice NLU + slot-filling fallback so offline tests & zero-key environments
 * run the exact same 14 store tools reliably with Indian Lakhs, Telugu/English queries, RBAC, and multi-turn memory.
 */
async function runDeterministicVoiceFallback(
  ctx: ExecutionContext,
  store: StoreRecord,
  message: string,
  prevDraft?: VoicePendingDraft,
): Promise<{ reply: string; pendingDraft?: VoicePendingDraft; quickReplies?: string[] }> {
  const clean = message.trim();
  const low = clean.toLowerCase();

  // 1. Continue pending interactive slot-filling draft across multiple turns
  if (prevDraft) {
    if (/^(cancel|stop|nevermind|forget|abort)/i.test(low)) {
      return { reply: "No problem, cancelled that draft.", pendingDraft: undefined };
    }
    if (prevDraft.kind === "create_product") {
      const merged = extractProductCreateFields(clean, prevDraft.data);
      if (!merged.priceRs && merged.mrpRs && !/\b(?:wait|only|no sell)\b/i.test(low)) {
        // Ask for selling price unless user provided MRP and cost already or explicitly only gave MRP
        if (merged.costPriceRs !== undefined && (merged.stock !== undefined || merged.casesToAdd !== undefined)) {
          merged.priceRs = merged.mrpRs;
        }
      }
      const missing: string[] = [];
      if (merged.stock === undefined && merged.casesToAdd === undefined) missing.push("stock / cases");
      if (!merged.priceRs) missing.push("selling price");

      if (missing.length === 0) {
        if (merged.mrpRs && merged.priceRs > merged.mrpRs) {
          return {
            reply: `Selling price ₹${merged.priceRs} cannot exceed printed MRP ₹${merged.mrpRs}. Should I set selling price to ₹${merged.mrpRs}, or what is the right MRP & selling price?`,
            pendingDraft: { kind: "create_product", data: merged, missingFields: ["priceRs", "mrpRs"] },
            quickReplies: [`Set MRP ${merged.priceRs}, sell ${merged.priceRs}`, `MRP ${merged.mrpRs}, sell ${merged.mrpRs}`],
          };
        }
        const res = await executeStoreTool(ctx, "create_product", merged);
        if (res.ok) {
          return {
            reply: `Created ${res.name}${res.nameTe ? ` (${res.nameTe})` : ""} — ${res.unit}, ${res.stock} in stock, selling at ${res.sell}${res.mrp ? ` (MRP ${res.mrp})` : ""}${res.marginPct !== undefined ? `, ${res.marginPct}% margin` : ""}${res.packSpec ? ` · ${res.packSpec}` : ""}.`,
            pendingDraft: undefined,
          };
        }
        return { reply: String(res.error || "Could not create product."), pendingDraft: prevDraft };
      }

      const tePrev = autoEnrichProductAliases(String(merged.name || ""));
      return {
        reply: `Got it for ${merged.name}${tePrev.nameTe ? ` (${tePrev.nameTe})` : ""}${merged.unit && merged.unit !== "1 pack" ? ` (${merged.unit})` : ""}. Please share the ${missing.join(" and ")} (and optional MRP & buying price)?`,
        pendingDraft: { kind: "create_product", data: merged, missingFields: missing },
        quickReplies: [
          "100 g, 20 pcs stock, buying 30, MRP 38, sell 36",
          "2 cases of 15 pcs, buying 32, MRP 45, sell 42",
        ],
      };
    }

    if (prevDraft.kind === "launch_mrp") {
      const merged: Record<string, any> = { ...prevDraft.data };
      const mrpM = clean.match(/(?:new\s+)?mrp\s*(?:is|to|₹|rs\.?)?\s*(\d+(?:\.\d+)?)/i) || clean.match(/^(\d+(?:\.\d+)?)$/);
      if (mrpM) merged.newMrpRs = Number(mrpM[1]);
      const sellM = clean.match(/sell(?:ing)?\s*(?:at|for|₹|rs\.?)?\s*(\d+(?:\.\d+)?)/i);
      if (sellM) merged.newSellRs = Number(sellM[1]);
      const buyM = clean.match(/(?:buy(?:ing)?|cost)\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)/i);
      if (buyM) merged.newCostRs = Number(buyM[1]);
      const batchM = clean.match(/(\d+)\s*(?:pcs|units|packs|stock|qty)/i);
      if (batchM) merged.batchQty = Number(batchM[1]);

      if (merged.newMrpRs) {
        const out = await executeStoreTool(ctx, "launch_new_mrp", merged);
        return {
          reply: out.ok
            ? `Done! Retired old MRP ${merged.productQuery} (#${out.retiredId}) to Inactive and launched active #${out.newId} at MRP ${out.mrp} (sell ${out.sell}, batch stock ${out.stock}).`
            : String(out.error || "Could not launch new MRP."),
          pendingDraft: undefined,
        };
      }
      return {
        reply: `What is the new printed MRP (and optional batch qty & buying rate) for ${merged.productQuery}?`,
        pendingDraft: prevDraft,
      };
    }
  }

  // 2. Store Settings (Pause / Open / Hours / Capacity)
  if (/(pause|hold|stop|close|resume|reopen|open)\s+(the\s+)?(store|shop|orders)|store\s+settings|open\s+hours?|hourly\s+capacity/i.test(low)) {
    if (/(store\s+settings|current\s+settings|check\s+settings)/i.test(low)) {
      const st = await executeStoreTool(ctx, "manage_store_settings", { action: "get" });
      return {
        reply: `${st.storeName} (${st.code}) is currently ${st.paused ? "PAUSED" : "LIVE"}, hours ${st.openHour}:00–${st.closeHour}:00, slot capacity ${st.capacity}/hr.`,
      };
    }
    const updateArgs: Record<string, any> = { action: "update" };
    if (/(pause|hold|stop|close)/i.test(low)) updateArgs.paused = true;
    if (/(resume|reopen|open\s+orders|open\s+shop|open\s+store)/i.test(low)) updateArgs.paused = false;
    const hrsM = clean.match(/(?:hours?|from)\s+(\d{1,2})\s*(?:to|-)\s*(\d{1,2})/i);
    if (hrsM) {
      updateArgs.openHour = Number(hrsM[1]);
      updateArgs.closeHour = Number(hrsM[2]);
    }
    const capM = clean.match(/capacity\s*(?:to|at|of|:)?\s*(\d+)/i);
    if (capM) updateArgs.capacity = Number(capM[1]);
    const out = await executeStoreTool(ctx, "manage_store_settings", updateArgs);
    return {
      reply: out.ok
        ? `Updated ${store.name} settings${out.paused === true ? " (Store PAUSED)" : out.paused === false ? " (Store LIVE & accepting orders)" : ""}${out.openHour !== undefined ? `, hours ${out.openHour}:00–${out.closeHour}:00` : ""}${out.capacity ? `, capacity ${out.capacity}` : ""}.`
        : String(out.error),
    };
  }

  // 3. Staff & Team Management ("list staff", "add packer Name 9876543210", "deactivate 9876543210")
  if (
    (/\b(staff|team|member|employees?|packer|cashier|manager)\b/i.test(low) || /\b[6-9]\d{9}\b/.test(clean)) &&
    /(list|show|who|add|hire|create|make|promote|deactivate|remove|activate|disable)/i.test(low)
  ) {
    if (/(list|show|who)/i.test(low)) {
      const out = await executeStoreTool(ctx, "manage_staff", { action: "list" });
      return {
        reply: `${store.name} has ${out.staffCount} team member(s): ` +
          out.members.map((m: any) => `${m.name} (${m.role}${m.active ? "" : ", Inactive"}, ${m.phone})`).join("; "),
      };
    }
    const phoneM = clean.match(/\b([6-9]\d{9})\b/);
    if (/(deactivate|remove|disable)/i.test(low)) {
      const nameOnly = clean.replace(/.*(?:deactivate|remove|disable)\s+(?:staff|member|packer|cashier|manager)?\s*/i, "").replace(/\b[6-9]\d{9}\b/, "").trim();
      const out = await executeStoreTool(ctx, "manage_staff", {
        action: "deactivate",
        ...(phoneM ? { phone: phoneM[1] } : {}),
        ...(nameOnly ? { name: nameOnly } : {}),
      });
      return {
        reply: out.ok ? `Deactivated ${out.name} (${out.role}).` : String(out.error),
      };
    }
    const roleM = clean.match(/\b(Owner|Manager|Packer|Cashier)\b/i);
    const nameMatch = clean.match(/(?:add|hire|create|upsert|member|staff|packer|cashier|manager)\s+([A-Za-z][A-Za-z .]{1,35}?)(?=\s+[6-9]\d{9}|\s+(?:Owner|Manager|Packer|Cashier)|$)/i);
    const out = await executeStoreTool(ctx, "manage_staff", {
      action: "upsert",
      ...(phoneM ? { phone: phoneM[1] } : {}),
      ...(roleM ? { role: roleM[1][0].toUpperCase() + roleM[1].slice(1).toLowerCase() } : { role: "Packer" }),
      ...(nameMatch ? { name: nameMatch[1].trim() } : {}),
    });
    return {
      reply: out.ok
        ? `Saved ${out.name} as ${out.role} (${out.phone}) in ${store.name}.`
        : String(out.error),
    };
  }

  // 4. Store AI Insights ("restock plan", "expiry clearance", "index telugu", "pricing advice", "substitute for ...")
  if (/(ai\s+restock|restock\s+plan|what\s+should\s+i\s+(order|restock)|need\s+to\s+restock)/i.test(low)) {
    const out = await executeStoreTool(ctx, "run_store_ai_insights", { mode: "restock_plan" });
    if (!out.ok && out.error) return { reply: String(out.error) };
    const top = (out.suggestions || out.items || []).slice(0, 4);
    return {
      reply: top.length
        ? `AI Restock Plan for ${store.name}: ` + top.map((s: any) => `${s.name || s.product} (+${s.recommendedAdd ?? s.qty ?? "?"})`).join("; ")
        : `All stocked products in ${store.name} look healthy right now!`,
    };
  }
  if (/(expir(?:y|ing)\s*(?:clearance|alert|batches|soon)|near\s+expiry)/i.test(low)) {
    const out = await executeStoreTool(ctx, "run_store_ai_insights", { mode: "expiry_clearance" });
    if (!out.ok && out.error) return { reply: String(out.error) };
    return {
      reply: out.summary || `Checked expiring batches in ${store.name}: ${(out.actions || out.items || []).length} clearance suggestion(s).`,
    };
  }
  if (/(index\s+(all\s+)?telugu|telugu\s+index|refresh\s+telugu)/i.test(low)) {
    const out = await executeStoreTool(ctx, "run_store_ai_insights", { mode: "index_telugu_catalog" });
    return {
      reply: out.ok
        ? `Indexed Telugu & Roman-Telugu names for ${out.indexedCount} SKU(s) in ${store.name}!`
        : String(out.error),
    };
  }
  if (/(pricing\s+advice|margin\s+copilot|daily\s+rate\s+advice)/i.test(low)) {
    const out = await executeStoreTool(ctx, "run_store_ai_insights", {
      mode: "pricing_margin_advice",
      dealerMessage: clean,
    });
    if (!out.ok && out.error) return { reply: String(out.error) };
    return {
      reply: out.headline || out.summary || `Reviewed margins across ${store.name}.`,
    };
  }
  const subM = clean.match(/(?:substitutes?|replacement|alternative)\s+(?:for|of)\s+(.+)/i);
  if (subM && !/\bPK\d+\b/i.test(clean)) {
    const out = await executeStoreTool(ctx, "run_store_ai_insights", {
      mode: "suggest_substitutes",
      missingProductQuery: subM[1].trim(),
    });
    if (!out.ok && out.error) return { reply: String(out.error) };
    const list = (out.substitutes || []).slice(0, 3);
    return {
      reply: list.length
        ? `Best in-stock substitutes: ` + list.map((s: any) => `${s.name} (${money(s.price || 0)})`).join(", ")
        : `No close in-stock substitute found for "${subM[1].trim()}".`,
    };
  }

  // 5. Complete Order Pipeline Actions
  if (/(accept|confirm)\s+(all|pending|submitted)/i.test(low)) {
    const out = await executeStoreTool(ctx, "manage_orders", { action: "accept_all_submitted" });
    if (!out.ok && out.error) return { reply: String(out.error) };
    if (out.acceptedCount > 0) {
      return { reply: `Done! Accepted ${out.acceptedCount} order(s): ${out.orderIds.join(", ")}.` };
    }
    return { reply: out.message || "There are no submitted orders waiting right now." };
  }
  const orderReplaceM = clean.match(/(?:propose\s+replacement|replace)\s+(.+?)\s+with\s+(.+?)\s+(?:on|in|for)\s+(?:order\s+)?(PK\d+)/i);
  if (orderReplaceM) {
    const out = await executeStoreTool(ctx, "manage_orders", {
      action: "propose_replacement",
      orderId: orderReplaceM[3].toUpperCase(),
      productQuery: orderReplaceM[1].trim(),
      replacementQuery: orderReplaceM[2].trim(),
    });
    return {
      reply: out.ok
        ? `Sent replacement proposal (${orderReplaceM[2].trim()} for ${orderReplaceM[1].trim()}) on ${out.orderId} for customer approval.`
        : String(out.error),
    };
  }
  const orderUnavailM = clean.match(/(?:mark|drop)\s+(.+?)\s+(?:out\s+of\s+stock|unavailable)\s+(?:on|in|from)\s+(?:order\s+)?(PK\d+)/i);
  if (orderUnavailM) {
    const out = await executeStoreTool(ctx, "manage_orders", {
      action: "mark_unavailable",
      orderId: orderUnavailM[2].toUpperCase(),
      productQuery: orderUnavailM[1].trim(),
    });
    return {
      reply: out.ok
        ? `Marked ${orderUnavailM[1].trim()} out of stock on order ${out.orderId} and synced inventory.`
        : String(out.error),
    };
  }
  const orderUpiConfirmM = clean.match(/(?:confirm|verify)\s+upi\s+(?:on|for)?\s*(PK\d+)/i);
  if (orderUpiConfirmM) {
    const out = await executeStoreTool(ctx, "manage_orders", {
      action: "confirm_upi",
      orderId: orderUpiConfirmM[1].toUpperCase(),
    });
    return {
      reply: out.ok
        ? `Verified UPI payment on order ${out.orderId} (${out.total}).`
        : String(out.error),
    };
  }
  const orderRefundM = clean.match(/(?:mark|confirm)\s+refund\s+(?:sent\s+)?(?:on|for)?\s*(PK\d+)/i);
  if (orderRefundM) {
    const out = await executeStoreTool(ctx, "manage_orders", {
      action: "mark_upi_refund",
      orderId: orderRefundM[1].toUpperCase(),
    });
    return {
      reply: out.ok ? `Marked UPI refund sent on ${out.orderId}.` : String(out.error),
    };
  }
  const orderMissedM = clean.match(/(?:mark|flag)\s+(PK\d+)\s+(?:as\s+)?(?:missed|no[\s-]?show)/i);
  if (orderMissedM) {
    const out = await executeStoreTool(ctx, "manage_orders", {
      action: "mark_missed",
      orderId: orderMissedM[1].toUpperCase(),
    });
    return {
      reply: out.ok ? `Marked order ${out.orderId} as No-show and released held stock.` : String(out.error),
    };
  }
  const pkIdM = clean.match(/\b(PK\d+)\b/i);
  const actWordM = clean.match(/\b(accept|pack|ready|verify|collect|cancel)\b/i);
  if (pkIdM && actWordM) {
    const act = actWordM[1].toLowerCase();
    const pinM = clean.match(/(?:pin|code)\s*(?:is|:)?\s*(\d{6})/i) || clean.match(/\b(\d{6})\b/);
    const reasonM = clean.match(/(?:because|reason|:)\s*(.+)$/i);
    const receiptMethod = /\bupi\b/i.test(low) ? "UPI" : "Cash";
    const out = await executeStoreTool(ctx, "manage_orders", {
      action: act,
      orderId: pkIdM[1].toUpperCase(),
      ...(pinM ? { pin: pinM[1] } : {}),
      ...(act === "collect" ? { receiptMethod } : {}),
      ...(act === "cancel" ? { reason: reasonM?.[1]?.trim() || "Cancelled by merchant voice request" } : {}),
    });
    return {
      reply: out.ok
        ? act === "verify"
          ? `Pickup PIN verified for ${out.orderId} (${out.total}). Ready to hand over!`
          : act === "collect"
            ? `Collected order ${out.orderId} (${out.total} via ${receiptMethod})!`
            : `Order ${out.orderId} is now updated (${out.action}).`
        : String(out.error || "Could not update that order."),
    };
  }

  // 6. Reports / Sales / Indian Lakhs & Crores Valuation
  if (/\b(report|sales|summary|revenue|turnover|valuation|profit|today'?s?\s+stats|lakhs?)\b/i.test(low) && !/(sell|buy|cost|mrp|rate|batch|add|create)/i.test(low)) {
    const stats = await executeStoreTool(ctx, "get_store_reports", {});
    return {
      reply:
        `Here is ${store.name}'s live report (${stats.subscriptionPlan}): ` +
        `Collected sales are ${stats.collectedSalesFormatted} (UPI ${stats.upiSalesFormatted}, Counter ${stats.counterSalesFormatted}), ` +
        `pending pickup due is ${stats.pendingDueFormatted}, ` +
        `total stock sell value is ${stats.inventorySellValueFormatted}` +
        `${stats.avgGrossMarginPct !== undefined ? ` (avg margin ${stats.avgGrossMarginPct}%, est. profit ${stats.estimatedStockProfitFormatted})` : ""}. ` +
        `Pipeline: ${stats.orderStageBreakdown.Submitted} Submitted, ${stats.orderStageBreakdown.Accepted} Accepted, ${stats.orderStageBreakdown.Packing} Packing, ${stats.orderStageBreakdown.Ready} Ready. ` +
        `${stats.outOfStockCount} out-of-stock item(s), ${stats.expiringSoonCount} expiring batch(es), ${stats.openTicketsCount} open ticket(s).`,
    };
  }

  // 7. Support Tickets (list, reply, resolve, escalate, create admin ticket)
  if (/\bticket/i.test(low)) {
    const raiseM = clean.match(/(?:raise|create|send|open)\s+(?:an?\s+)?(?:admin\s+)?ticket\s+(?:about|for|saying|:)?\s*(.+)/i);
    if (raiseM) {
      const out = await executeStoreTool(ctx, "manage_tickets", {
        action: "create_admin_ticket",
        subject: raiseM[1].trim().slice(0, 75),
        message: raiseM[1].trim(),
      });
      return { reply: out.ok ? `Created Admin support ticket #${out.id}.` : String(out.error) };
    }
    const resolveM = clean.match(/(?:resolve|close)\s+(?:ticket\s+)?(TKT[A-Z0-9]+)?/i);
    if (resolveM && /\b(resolve|close)\b/i.test(low)) {
      const out = await executeStoreTool(ctx, "manage_tickets", {
        action: "resolve",
        ...(resolveM[1] ? { ticketId: resolveM[1].toUpperCase() } : {}),
        message: "Resolved by merchant via Voice Copilot",
      });
      return { reply: out.ok ? `Marked ticket #${out.ticketId} as Resolved.` : String(out.error) };
    }
    const escM = clean.match(/escalate\s+(?:ticket\s+)?(TKT[A-Z0-9]+)?(?:\s+to\s+admin)?/i);
    if (escM && /\bescalate\b/i.test(low)) {
      const out = await executeStoreTool(ctx, "manage_tickets", {
        action: "escalate",
        ...(escM[1] ? { ticketId: escM[1].toUpperCase() } : {}),
      });
      return { reply: out.ok ? `Escalated ticket #${out.ticketId} to Platform Admin.` : String(out.error) };
    }
    const replyM = clean.match(/reply\s+(?:to\s+)?(?:ticket\s+)?(TKT[A-Z0-9]+)?\s*(?:with|saying|:)?\s*(.+)/i);
    if (replyM && /\breply\b/i.test(low)) {
      const out = await executeStoreTool(ctx, "manage_tickets", {
        action: "reply",
        ...(replyM[1] ? { ticketId: replyM[1].toUpperCase() } : {}),
        message: replyM[2].trim(),
      });
      return {
        reply: out.ok ? `Sent your reply to ticket ${out.ticketId}.` : String(out.error),
      };
    }
    const list = await executeStoreTool(ctx, "manage_tickets", { action: "list" });
    if (!list.tickets?.length) return { reply: `You have zero support tickets for ${store.name} right now.` };
    return {
      reply: `${store.name} has ${list.openCount} open ticket(s): ` +
        list.tickets.slice(0, 3).map((t: any) => `#${t.id} "${t.subject}" (${t.status})`).join("; "),
    };
  }

  // 8. Shopping Lists (list, auto-quote, dismiss)
  if (
    /\bshopping\s+list/i.test(low) ||
    (/\blists?\b/i.test(low) && !/(promo|offers?|stock|mrp|margin|items?|products?|staff|team|orders?|tickets?)/i.test(low))
  ) {
    const dismissM = clean.match(/dismiss\s+(?:shopping\s+)?list\s*#?([A-Za-z0-9]+)?/i);
    if (dismissM && /\bdismiss\b/i.test(low)) {
      const out = await executeStoreTool(ctx, "manage_shopping_lists", {
        action: "dismiss",
        ...(dismissM[1] ? { requestId: dismissM[1] } : {}),
      });
      return { reply: out.ok ? `Dismissed shopping list #${out.requestId}.` : String(out.error) };
    }
    if (/\bquote\b/i.test(low)) {
      const out = await executeStoreTool(ctx, "manage_shopping_lists", { action: "auto_quote" });
      return {
        reply: out.ok
          ? `Built and sent quote for list #${out.requestId} with ${out.matchedCount} stocked item(s).`
          : String(out.error),
      };
    }
    const out = await executeStoreTool(ctx, "manage_shopping_lists", { action: "list" });
    return {
      reply: out.openLists
        ? `${out.openLists} customer list(s) waiting: ` + out.lists.slice(0, 3).map((l: any) => `${l.customer} (${l.note.slice(0, 40)})`).join("; ")
        : "No open shopping lists right now.",
    };
  }

  // 9. Supplier Batch Recording ("record batch 50 pcs Toor dal cost 130 supplier Sri Sai expiry 2027-06-30")
  const batchM = clean.match(/(?:record|add)\s+(?:supplier\s+)?batch\s+(\d+)\s*(?:pcs|units|kg|packs)?\s+(?:of\s+)?(.+?)\s+(?:cost|buying|at)\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)/i);
  if (batchM) {
    const supM = clean.match(/supplier\s+([A-Za-z0-9 .-]+?)(?=\s+expiry|\s*$)/i);
    const expM = clean.match(/expiry\s*(\d{4}-\d{2}-\d{2})/i);
    const out = await executeStoreTool(ctx, "record_supplier_batch", {
      productQuery: batchM[2].trim(),
      qty: Number(batchM[1]),
      costPriceRs: Number(batchM[3]),
      ...(supM ? { supplier: supM[1].trim() } : {}),
      ...(expM ? { expiryDate: expM[1] } : {}),
    });
    return {
      reply: out.ok
        ? `Recorded supplier batch (+${batchM[1]} units @ ₹${batchM[3]}) for ${batchM[2].trim()}.`
        : String(out.error),
    };
  }

  // 10. Fixed MRP Upgrade / Decrease ("MRP change 60 to 65" or interactive "MRP changed for ...")
  const mrpUpgradeM = clean.match(/(?:mrp|price)\s*(?:change|increased?|decreased?|launch|from)\s*(?:.*?\b(\d+)\b.*?)?(?:to|->)\s*(\d+)/i);
  if (mrpUpgradeM && /\bmrp\b/i.test(low)) {
    const target = store.doc.products.find((p) => low.includes(p.name.toLowerCase()));
    if (target) {
      const out = await executeStoreTool(ctx, "launch_new_mrp", {
        productQuery: target.name,
        newMrpRs: Number(mrpUpgradeM[2]),
        newSellRs: Number(mrpUpgradeM[2]),
      });
      return {
        reply: out.ok
          ? `Done! Retired old MRP ${target.name} (#${out.retiredId}) to Inactive and launched active #${out.newId} at MRP ${out.mrp}.`
          : String(out.error),
      };
    }
  }
  if (/\bmrp\b.*\bchang/i.test(low)) {
    const target = store.doc.products.find((p) => low.includes(p.name.toLowerCase()));
    if (target) {
      return {
        reply: `Got it — MRP changed for ${target.name} (current MRP ${money(target.mrpPrice || target.price)}). What is the new printed MRP, and how many new batch units arrived?`,
        pendingDraft: { kind: "launch_mrp", data: { productQuery: target.name }, missingFields: ["newMrpRs"] },
      };
    }
  }

  // 11. Daily Rates & Pricing Rules ("Freedom oil buying 160 sell 175", "set 6% markup sticky rule on Sunflower oil")
  const dailyRateM = clean.match(/^(.+?)\s+(?:buy(?:ing)?|cost|dealer)\s*(?:price|rate)?\s*(?:is|at|₹|rs\.?)?\s*(\d+(?:\.\d+)?)\s*(?:,|\band\b|\s)\s*(?:sell(?:ing)?|sale)\s*(?:price|rate)?\s*(?:is|at|₹|rs\.?)?\s*(\d+(?:\.\d+)?)/i);
  if (dailyRateM && !/^(create|add|new)\b/i.test(low)) {
    const prodQ = dailyRateM[1].replace(/^(?:update|set)\s+(?:daily\s+)?rate\s+(?:for|of)\s+/i, "").trim();
    const out = await executeStoreTool(ctx, "update_daily_rates", {
      updates: [{ productQuery: prodQ, costPriceRs: Number(dailyRateM[2]), priceRs: Number(dailyRateM[3]) }],
    });
    if (out.ok) {
      const margin = ((Number(dailyRateM[3]) - Number(dailyRateM[2])) / Number(dailyRateM[3])) * 100;
      return {
        reply: `Updated ${prodQ}: buying ₹${dailyRateM[2]}, selling ₹${dailyRateM[3]} (${margin.toFixed(1)}% gross margin, capped at MRP if set).`,
      };
    }
    return { reply: String(out.error) };
  }
  const ruleM = clean.match(/set\s+(\d+(?:\.\d+)?)%?\s*(markup|margin|profit)\s*(sticky\s*)?(?:rule\s*)?(?:on|for)\s+(.+)/i);
  if (ruleM) {
    const mode = ruleM[2].toLowerCase() === "margin" ? "margin_pct" : ruleM[2].toLowerCase() === "profit" ? "min_profit" : "markup_pct";
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: ruleM[4].trim(),
      pricingMode: mode,
      pricingTargetValue: mode === "min_profit" ? Number(ruleM[1]) * 100 : Number(ruleM[1]),
      holdOnDrop: Boolean(ruleM[3] || /sticky/i.test(low)),
    });
    return {
      reply: out.ok
        ? `Saved ${ruleM[1]}% ${mode.replace("_pct", "")}${/sticky/i.test(low) ? " (Sticky floor)" : ""} pricing rule on ${out.name}.`
        : String(out.error),
    };
  }

  // 12. Promotions on existing SKUs ("Buy 2 at 150 on Butter biscuits", "Buy 1 Get 1 on Rose handwash")
  const bogoProdM = clean.match(/buy\s*(\d+)\s*get\s*(\d+)(?:\s*free)?\s+(?:offer\s+)?(?:on|for)\s+(.+)/i);
  if (bogoProdM) {
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: bogoProdM[3].trim(),
      promoKind: "bogo",
      promoBuyQty: Number(bogoProdM[1]),
      promoGetQty: Number(bogoProdM[2]),
    });
    return {
      reply: out.ok
        ? `Added "Buy ${bogoProdM[1]} Get ${bogoProdM[2]} Free" offer to ${out.name}.`
        : String(out.error),
    };
  }
  const bundleProdM = clean.match(/buy\s*(\d+)\s*(?:at|for)\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)\s+(?:offer\s+)?(?:on|for)\s+(.+)/i);
  if (bundleProdM) {
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: bundleProdM[3].trim(),
      promoKind: "bundle_price",
      promoBuyQty: Number(bundleProdM[1]),
      promoBundlePriceRs: Number(bundleProdM[2]),
    });
    return {
      reply: out.ok
        ? `Added "Buy ${bundleProdM[1]} for ₹${bundleProdM[2]}" bundle offer to ${out.name}.`
        : String(out.error),
    };
  }

  // 13. Create / Add New Product (single-turn or multi-turn slot-filling)
  const createM = clean.match(/(?:create|add|new)\s+(?:a\s+)?(?:new\s+)?(?:product|item|sku)\s+(.+)/i);
  if (createM) {
    const rest = createM[1].trim();
    const namePart = rest
      .replace(/\b(?:\d+(?:\.\d+)?\s*(?:ml|g|kg|l|pcs|pack|rs|₹|mrp|buy|buying|cost|sell|selling|stock|cases?|sheets?|dozens?)|buy\s+\d+)\b.*/i, "")
      .trim() || rest.split(",")[0].trim();
    const draftData = extractProductCreateFields(rest, { name: namePart.slice(0, 60), unit: "1 pack" });
    const tePreview = autoEnrichProductAliases(draftData.name);
    if (draftData.priceRs && (draftData.stock !== undefined || draftData.casesToAdd !== undefined)) {
      const created = await executeStoreTool(ctx, "create_product", draftData);
      if (created.ok) {
        return {
          reply: `Created ${created.name}${created.nameTe ? ` (${created.nameTe})` : ""} at ${created.sell}/${created.unit} with ${created.stock} in stock${created.marginPct !== undefined ? ` (${created.marginPct}% margin)` : ""}.`,
        };
      }
      return { reply: String(created.error) };
    }
    return {
      reply: `Sure! Let's add ${draftData.name}${tePreview.nameTe ? ` (${tePreview.nameTe})` : ""}. Please tell me the pack unit, how many units or wholesale cases/sheets in stock, its MRP, buying price, and selling price?`,
      pendingDraft: {
        kind: "create_product",
        data: draftData,
        missingFields: ["unit", "stock", "mrpRs", "costPriceRs", "priceRs"],
      },
      quickReplies: [
        "100 g, 20 pcs stock, buying 30, MRP 38, sell 36",
        "2 cases of 15 pcs, buying 32, MRP 45, sell 42",
      ],
    };
  }

  // 14. Filter Inventory (out of stock, low stock, inactive old MRP, thin margin, active promos, zero cost)
  if (/(out\s*of\s*stock|empty|zero\s*stock|old\s*mrp|inactive|thin\s*margin|low\s*margin|low\s*stock|promo|offers?\s+list|missing\s+cost|zero\s+cost)/i.test(low)) {
    const filter = /old\s*mrp|inactive/i.test(low)
      ? "inactive_old_mrp"
      : /thin\s*margin|low\s*margin/i.test(low)
        ? "thin_margin"
        : /low\s*stock/i.test(low)
          ? "low_stock"
          : /promo|offers?/i.test(low)
            ? "promo"
            : /missing\s+cost|zero\s+cost/i.test(low)
              ? "zero_cost"
              : "out_of_stock";
    const found = await executeStoreTool(ctx, "find_inventory", { filter });
    if (!found.items.length) {
      return {
        reply: filter === "inactive_old_mrp"
          ? `No old-MRP or inactive items right now in ${store.name}.`
          : `No ${filter.replace(/_/g, " ")} items found in ${store.name}.`,
      };
    }
    return {
      reply: `${found.count} item(s): ` + found.items.slice(0, 6).map((x: any) => `${x.name} (${x.sell}${x.marginPct !== undefined ? `, ${x.marginPct}%` : ""})`).join(", "),
    };
  }

  // 15. Stock & Status Updates (add, deduct, mark out of stock, deactivate)
  const markOosM = clean.match(/(?:mark|set)\s+(.+?)\s+(?:as\s+)?(?:out\s+of\s+stock|zero\s+stock|unavailable)/i);
  if (markOosM) {
    const out = await executeStoreTool(ctx, "update_product_and_stock", { productQuery: markOosM[1].trim(), setStock: 0 });
    return { reply: out.ok ? `Marked ${out.name} out of stock (0 remaining).` : String(out.error) };
  }
  const deactM = clean.match(/(?:deactivate|retire|hide)\s+(.+)/i);
  if (deactM) {
    const out = await executeStoreTool(ctx, "update_product_and_stock", { productQuery: deactM[1].trim(), active: false });
    return { reply: out.ok ? `Deactivated ${out.name} (hidden from customers, preserved in merchant history).` : String(out.error) };
  }
  const deductM = clean.match(/(?:deduct|remove|subtract|sold)\s+(\d+)\s*(?:pcs|units?|kg|g|packs?)?\s+(?:of|from)?\s*(.+)/i);
  if (deductM) {
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: deductM[2].trim(),
      stockDelta: -Number(deductM[1]),
    });
    return {
      reply: out.ok
        ? `Deducted ${deductM[1]} from ${out.name}: stock is now ${out.newStock} (was ${out.previousStock}).`
        : String(out.error),
    };
  }
  const addStockM = clean.match(/(?:add|increase|restock)\s+(\d+)\s*(cases?|sheets?|kg|g|pcs|units?)?\s+(?:to|of|for)?\s*(.+)/i);
  if (addStockM) {
    const num = Number(addStockM[1]);
    const unitHint = (addStockM[2] || "").toLowerCase();
    const qName = addStockM[3].trim();
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: qName,
      ...(unitHint.startsWith("case") || unitHint.startsWith("sheet") ? { casesToAdd: num } : { stockDelta: num }),
    });
    return {
      reply: out.ok
        ? `Updated ${out.name}: stock is now ${out.newStock} (was ${out.previousStock}).`
        : String(out.error),
    };
  }

  // 16. Open orders query
  if (/\borders?\b/i.test(low)) {
    const out = await executeStoreTool(ctx, "manage_orders", { action: "list" });
    return {
      reply: out.openOrders
        ? `${out.openOrders} open order(s) in ${store.name}: ` +
          out.orders.slice(0, 4).map((o: any) => `${o.id} (${o.status}, ${o.customer}, ${o.total})`).join("; ")
        : `No active orders pending in ${store.name} right now.`,
    };
  }

  // 17. Natural Bilingual Inventory Query (strip Telugu / Roman-Telugu question words first so product search hits cleanly!)
  const strippedQuery = clean
    .replace(/\b(?:how much|what is|leftover|left|stock|available|rate|price|margin|undy|undi|entha|unnaya|kavali|cheppu|చెప్పు|స్టాక్|ఎంత|ఉంది|ఉన్నాయా|రేటు)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const search = await executeStoreTool(ctx, "find_inventory", { query: strippedQuery || clean });
  if (search.items.length) {
    const top = search.items[0];
    return {
      reply: `${top.name}${top.nameTe ? ` (${top.nameTe})` : ""}: ${top.stock} left (${top.freeStock} free) · Selling ${top.sell}${top.mrp ? `, MRP ${top.mrp}` : ""}${top.cost ? `, Buying ${top.cost} (${top.marginPct}% margin)` : ""}${top.promo ? ` · Offer: ${top.promo}` : ""}.`,
    };
  }

  return {
    reply: `I'm Vinsa, your ${store.name} assistant. Ask me in English or Telugu to check leftover stock, create products (with cases/sheets, BOGO/bundles, MRP), update daily rates, accept/pack/ready/collect orders, quote lists, handle tickets, manage staff/settings, or get today's report (with ₹ & lakhs)!`,
  };
}

/**
 * Main entry point for Merchant Voice & Chat Copilot.
 * Strictly isolated to a single store (storeId) + staff RBAC role.
 */
export async function runMerchantVoiceCopilot(params: {
  db: DbClient;
  storeId: string;
  role: StaffRole;
  memberId: string;
  staffName: string;
  message?: string;
  audioBase64?: string;
  audioMime?: string;
  previousInteractionId?: string;
  pendingDraft?: VoicePendingDraft;
}): Promise<VoiceCopilotResult> {
  const store = await findStore(params.db, params.storeId);
  check(store, "Merchant store not found");

  const queryText = String(params.message || "").trim();
  check(
    queryText.length > 0 || (params.audioBase64 && params.audioBase64.length > 40),
    "Speak or type a message for your store assistant",
  );

  const [batches, tickets, ledger] = await Promise.all([
    listBatches(params.db, store.id),
    listSupportTickets(params.db, { storeId: store.id, forMerchant: true }),
    listLedger(params.db, store.id),
  ]);

  const ragContext = buildStoreRagContext({
    store,
    batches,
    tickets,
    ledger,
    query: queryText,
  });

  const ctx: ExecutionContext = {
    db: params.db,
    storeId: store.id,
    role: params.role,
    memberId: params.memberId,
    staffName: params.staffName,
    executedActions: [],
    pendingDraft: params.pendingDraft,
    mutatedStore: false,
  };

  const ai = getAiClient();
  if (ai) {
    const sysInstruction = [
      `You are Vinsa, a warm, smart, natural day-to-day store assistant talking like a real human partner ONLY for "${store.name}" (Store Code ${store.code}).`,
      `STRICT ISOLATION & SECURITY:`,
      `- You ONLY see and manage data for "${store.name}" (ID: ${store.id}). You know nothing about any other shop and cannot access other stores.`,
      `- Staff member talking to you: "${params.staffName}" with role "${params.role}". Respect role limits cleanly.`,
      `CAPABILITIES & RULES:`,
      `- Understand English, Telugu, and Roman Telugu ("pindi", "aavulu", "bellam", "nune", "entha stock undi") plus Indian currency ("1 lakh" = ₹1,00,000, "2.5 lakhs" = ₹2,50,000).`,
      `- You have 14 real-time store tools to execute EVERYTHING on "${store.name}": find inventory, create products (auto Telugu name + wholesale cases/sheets + BOGO/bundles), update stock/rates/pricing rules, upgrade fixed MRPs (retire old MRP -> launch new MRP), manage full order pipeline (accept/pack/ready/verify/collect/UPI/out-of-stock/propose replacement/missed/cancel), quote/dismiss customer lists, reply/resolve/escalate tickets, record supplier batches, pause/update store settings, manage staff roles, run AI Restock/Pricing/Expiry/Telugu-Indexing/Substitutes, and compute financial reports.`,
      `- INTERACTIVE PRODUCT CREATION: When the merchant asks to create/add a new product without giving key numbers (unit size, opening stock qty or wholesale cases/sheets, printed MRP, buying cost, selling price), call ask_merchant_clarification and naturally ask the missing questions conversationally! Never invent fake prices.`,
      `- Whenever the user asks to perform an action, execute the appropriate tool(s) first, then reply concisely (1-3 warm spoken sentences) confirming the exact outcome (including profit/margin %, Indian Lakh figures if large, or Telugu name added).`,
      params.pendingDraft
        ? `PENDING DRAFT IN PROGRESS: ${JSON.stringify(params.pendingDraft)}`
        : "",
      `LIVE RAG CONTEXT FOR "${store.name}": ${JSON.stringify(ragContext)}`,
    ]
      .filter(Boolean)
      .join("\n");

    for (const model of VOICE_AGENT_MODELS) {
      try {
        const firstInput: any =
          params.audioBase64 && !queryText
            ? [
                {
                  type: "audio",
                  data: params.audioBase64,
                  mime_type: params.audioMime || "audio/webm",
                },
                {
                  type: "text",
                  text: "Listen to this store merchant's voice request (English/Telugu) and handle it using the store tools.",
                },
              ]
            : params.audioBase64 && queryText
              ? [
                  {
                    type: "audio",
                    data: params.audioBase64,
                    mime_type: params.audioMime || "audio/webm",
                  },
                  { type: "text", text: queryText },
                ]
              : queryText;

        let interaction: any = await Promise.race([
          ai.interactions.create({
            model,
            system_instruction: sysInstruction,
            input: firstInput,
            tools: VOICE_TOOLS as any,
            generation_config: {
              temperature: 0.2,
              max_output_tokens: 700,
            },
            store: true,
            ...(params.previousInteractionId
              ? { previous_interaction_id: params.previousInteractionId }
              : {}),
          }),
          new Promise<never>((_, rej) =>
            setTimeout(() => rej(new Error("timeout")), 12000),
          ),
        ]);

        // Multi-step autonomous ReAct tool-calling loop (up to 5 hops)
        for (let hop = 0; hop < 5; hop++) {
          const fnSteps = (interaction?.steps || []).filter(
            (st: any) => st?.type === "function_call",
          );
          if (!fnSteps.length) break;
          const toolResults = [];
          for (const step of fnSteps) {
            let out: any;
            try {
              out = await executeStoreTool(ctx, step.name, step.arguments);
            } catch (err: any) {
              out = { ok: false, error: err?.message || "Action failed" };
            }
            toolResults.push({
              type: "function_result" as const,
              name: step.name,
              call_id: step.id,
              result: JSON.stringify(out),
            });
          }
          interaction = await Promise.race([
            ai.interactions.create({
              model,
              system_instruction: sysInstruction,
              previous_interaction_id: interaction.id,
              input: toolResults,
              tools: VOICE_TOOLS as any,
              generation_config: {
                temperature: 0.2,
                max_output_tokens: 650,
              },
              store: true,
            }),
            new Promise<never>((_, rej) =>
              setTimeout(() => rej(new Error("timeout")), 12000),
            ),
          ]);
        }

        const replyText = String(interaction?.output_text || "").trim();
        if (replyText) {
          return {
            storeId: store.id,
            storeName: store.name,
            storeCode: store.code,
            engine: `Vinsa Autonomous Voice (${model})`,
            transcript: queryText || undefined,
            reply: replyText,
            spokenReply: replyText.replace(/[*_`#]/g, "").slice(0, 420),
            interactionId: interaction?.id,
            pendingDraft: ctx.pendingDraft,
            executedActions: ctx.executedActions,
            suggestedTab: ctx.suggestedTab,
            quickReplies: ctx.quickReplies,
            mutatedStore: ctx.mutatedStore,
          };
        }
      } catch {
        // Fail over to next model or deterministic store agent pipeline
      }
    }
  }

  // Offline / Test / Quota Fallback: Deterministic StateGraph NLU executing identical transactional tools
  const fb = await runDeterministicVoiceFallback(
    ctx,
    store,
    queryText || "give store report",
    params.pendingDraft,
  );
  return {
    storeId: store.id,
    storeName: store.name,
    storeCode: store.code,
    engine: "Vinsa Autonomous Store Engine (Deterministic)",
    transcript: queryText || undefined,
    reply: fb.reply,
    spokenReply: fb.reply.replace(/[*_`#]/g, "").slice(0, 420),
    pendingDraft: fb.pendingDraft,
    executedActions: ctx.executedActions,
    suggestedTab: ctx.suggestedTab,
    quickReplies: fb.quickReplies,
    mutatedStore: ctx.mutatedStore,
  };
}
