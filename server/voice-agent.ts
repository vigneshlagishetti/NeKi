import { randomUUID } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import sharp from "sharp";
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
import {
  enhanceAmazonStudioPhoto,
  scanListPhoto,
  scanProductInput,
} from "./scanner";
import { getMedia, putMedia } from "./storage";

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
  kind: "create_product" | "update_product" | "launch_mrp" | "apply_dealer_bill";
  data: Record<string, any>;
  missingFields: string[];
};

export type VoiceSessionFocus = {
  lastProductName?: string;
  lastOrderId?: string;
  lastTicketId?: string;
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
  sessionFocus?: VoiceSessionFocus;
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

function minQueryScore(q: string): number {
  const clean = q.trim().toLowerCase();
  const maxWordLen = clean
    .split(/\s+/)
    .reduce((m, w) => Math.max(m, w.length), 0);
  // Longer specific queries (e.g. "golddrop", "gollapalli") require strong >= 40 score so weak 1-consonant coincidence never misfires
  return maxWordLen >= 5 ? 40 : 32;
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
  const exactLow = q.toLowerCase();
  const exactName = products.find((p) => p.active && p.name.toLowerCase() === exactLow) ||
    products.find((p) => p.name.toLowerCase() === exactLow);
  if (exactName) return exactName;
  const threshold = minQueryScore(q);
  const scored = products
    .map((p) => {
      const base = scoreProductSearch(q, p);
      const nameBonus = p.name.toLowerCase().includes(exactLow) ? 40 : 0;
      return { p, s: base >= threshold ? base + nameBonus : 0 };
    })
    .filter((x) => x.s >= threshold)
    .sort((a, b) => {
      if (b.s !== a.s) return b.s - a.s;
      return Number(b.p.active) - Number(a.p.active);
    });
  return scored[0]?.p;
}

/**
 * Selects the highest-confidence transcript across primary speech output and alternate ASR hypotheses
 * by scoring against live store SKUs & command keywords so Indian English / Telugu brand names (e.g. "gold drop" vs "gollapalli") resolve accurately.
 */
function pickBestTranscriptCandidate(
  products: Product[],
  primaryText: string,
  alternatives?: string[],
): string {
  const cands = Array.from(
    new Set([primaryText, ...(alternatives || [])].map((s) => String(s || "").trim()).filter(Boolean)),
  );
  if (cands.length <= 1) return primaryText;

  const scoreCandidate = (cand: string, idx: number): number => {
    const clean = cand
      .replace(/\b(?:how much|what is|leftover|left|stock|available|rate|price|margin|check|show|analyse|analyze|details|undy|undi|entha|unnaya|kavali|cheppu|స్టాక్|ఎంత|ఉంది)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    let bestProd = 0;
    for (const p of products) {
      const s = scoreProductSearch(clean || cand, p);
      if (s > bestProd) bestProd = s;
    }
    const intentBonus = /(?:accept|pack|ready|collect|report|brief|ticket|pause|open|create|add|mrp|restock|batch|staff|setting)/i.test(cand) ? 25 : 0;
    const rankBias = idx === 0 ? 12 : 0;
    return bestProd + intentBonus + rankBias;
  };

  let best = cands[0];
  let bestScore = scoreCandidate(cands[0], 0);
  for (let i = 1; i < cands.length; i++) {
    const sc = scoreCandidate(cands[i], i);
    if (sc >= bestScore + 25) {
      best = cands[i];
      bestScore = sc;
    }
  }
  return best;
}

/** Formats concise reply text cleanly for smooth speech synthesis voice modulation. */
function toNaturalSpokenReply(reply: string): string {
  return reply
    .replace(/[*_`#]/g, "")
    .replace(/₹\s*([\d,]+(?:\.\d+)?)/g, "$1 rupees")
    .replace(/\s*·\s*/g, ", ")
    .replace(/\s*→\s*/g, " to ")
    .replace(/\bpcs\b/gi, "pieces")
    .replace(/%/g, " percent")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 440);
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
            "morning_brief",
            "batch_studio_photos",
          ],
        },
        missingProductQuery: { type: "string", description: "For suggest_substitutes mode" },
        dealerMessage: { type: "string", description: "Optional dealer rate note for pricing_margin_advice" },
      },
      required: ["mode"],
    },
  },
  {
    type: "function",
    name: "bulk_import_products",
    description:
      "Import or upsert multiple products in a single batch from spoken list / CSV dictation with auto-generated Telugu labels.",
    parameters: {
      type: "object",
      properties: {
        rows: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              unit: { type: "string" },
              priceRs: { type: "number" },
              stock: { type: "number" },
              costPriceRs: { type: "number" },
              mrpRs: { type: "number" },
            },
            required: ["name", "priceRs"],
          },
        },
      },
      required: ["rows"],
    },
  },
  {
    type: "function",
    name: "analyze_product",
    description:
      "Perform a complete deep analysis on any product (new or old/inactive MRP): English & Telugu names, stock/reserved/free qty, wholesale case/sheet specs, cost/sell/MRP/profit/margin/markup %, pricing rule, promos, FIFO batch count + earliest expiry, and historical units sold + revenue in THIS store.",
    parameters: {
      type: "object",
      properties: {
        productQuery: { type: "string", description: "Product name, ID, or Telugu name" },
      },
      required: ["productQuery"],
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
  sessionFocus: VoiceSessionFocus;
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
      const threshold = minQueryScore(q);
      const exactLow = q.toLowerCase();
      rows = rows
        .map((p) => {
          const base = scoreProductSearch(q, p);
          const nameBonus = p.name.toLowerCase().includes(exactLow) ? 40 : 0;
          return { p, s: base >= threshold ? base + nameBonus : 0 };
        })
        .filter((x) => x.s >= threshold)
        .sort((a, b) => {
          if (b.s !== a.s) return b.s - a.s;
          return Number(b.p.active) - Number(a.p.active);
        })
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
    if (items[0]?.name) {
      ctx.sessionFocus.lastProductName = items[0].name;
    }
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
    ctx.sessionFocus.lastProductName = name;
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
      if (clearPromo) (updatedProduct as any).promo = null;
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

    ctx.sessionFocus.lastProductName = target.name;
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
    ctx.sessionFocus.lastProductName = target.name;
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
    ctx.sessionFocus.lastOrderId = targetOrder.id;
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
    ctx.sessionFocus.lastTicketId = targetTicket.id;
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

    if (mode === "morning_brief") {
      const [batches, tickets, ledger] = await Promise.all([
        listBatches(ctx.db, ctx.storeId),
        listSupportTickets(ctx.db, { storeId: ctx.storeId, forMerchant: true }),
        listLedger(ctx.db, ctx.storeId),
      ]);
      const rag = buildStoreRagContext({ store, batches, tickets, ledger, query: "" });
      const submittedCount = store.doc.orders.filter((o) => o.status === "Submitted").length;
      ctx.suggestedTab = submittedCount > 0 ? "Queue" : rag.stats.outOfStockCount > 0 ? "Inventory" : "Reports";
      ctx.executedActions.push({
        tool: toolName,
        summary: `Prepared morning brief for ${store.name}`,
        ok: true,
        tabHint: ctx.suggestedTab,
      });
      return {
        ok: true,
        submittedCount,
        openOrdersCount: rag.stats.openOrdersCount,
        outOfStockCount: rag.stats.outOfStockCount,
        outOfStockItems: rag.stats.outOfStockItems,
        lowStockCount: rag.stats.lowStockCount,
        lowStockItems: rag.stats.lowStockItems,
        expiringSoonCount: rag.expiringSoon.length,
        openListsCount: rag.stats.openListsCount,
        openTicketsCount: rag.stats.openTicketsCount,
        inventorySellValueFormatted: rag.stats.inventorySellValueFormatted,
      };
    }

    if (mode === "batch_studio_photos") {
      const candidates = store.doc.products.filter((p) => Boolean(p.photo));
      let updatedCount = 0;
      for (const prod of candidates.slice(0, 12)) {
        try {
          const media = await getMedia(ctx.db, "product", ctx.storeId, String(prod.id));
          if (!media?.length) continue;
          const jpg = await sharp(media).rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
          const studio = await enhanceAmazonStudioPhoto(`data:image/jpeg;base64,${jpg.toString("base64")}`, "standard");
          const rawB64 = studio.image.split(",")[1];
          if (!rawB64) continue;
          const webp = await sharp(Buffer.from(rawB64, "base64"))
            .resize({ width: 600, height: 600, fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 1 } })
            .flatten({ background: "#ffffff" })
            .webp({ quality: 90 })
            .toBuffer();
          await putMedia(ctx.db, "product", ctx.storeId, String(prod.id), webp);
          updatedCount++;
        } catch {
          // continue cleanly
        }
      }
      if (updatedCount > 0) {
        await ctx.db.transaction(async (tx: DbClient) => {
          const locked = await findStore(tx, ctx.storeId);
          if (!locked) return;
          const ts = Date.now();
          for (const prod of candidates.slice(0, 12)) {
            const it = locked.doc.products.find((p) => p.id === prod.id);
            if (it) it.photo = Math.max((it.photo || 1) + 1, ts);
          }
          await saveStoreDoc(tx, locked);
        });
        ctx.mutatedStore = true;
      }
      ctx.executedActions.push({
        tool: toolName,
        summary: `Enhanced ${updatedCount} product photo(s) to Amazon white studio background`,
        ok: true,
        tabHint: "Inventory",
      });
      return { ok: true, updatedCount, totalCustomPhotos: candidates.length };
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

  if (toolName === "bulk_import_products") {
    if (!canStaffPerform(ctx.role, "import_products")) {
      return { ok: false, error: `${ctx.role} role cannot bulk import products.` };
    }
    const rawRows = Array.isArray(args.rows) ? args.rows : [];
    if (!rawRows.length) {
      return { ok: false, error: "Provide at least one product row to import." };
    }
    const cleanRows = rawRows
      .filter((r: any) => r?.name && Number(r?.priceRs) > 0)
      .slice(0, 100)
      .map((r: any) => {
        const name = str(String(r.name), 80);
        const te = autoEnrichProductAliases(name);
        return {
          name,
          unit: String(r.unit || "1 pack").trim().slice(0, 24) || "1 pack",
          price: Math.round(Number(r.priceRs) * 100),
          stock: Math.max(0, Math.round(Number(r.stock || 0))),
          ...(r.costPriceRs !== undefined ? { costPrice: Math.round(Number(r.costPriceRs) * 100) } : {}),
          ...(r.mrpRs !== undefined ? { mrpPrice: Math.round(Number(r.mrpRs) * 100) } : {}),
          cat: inferCategoryIdx(name),
          aliases: te.aliases,
          ...(te.nameTe ? { nameTe: te.nameTe } : {}),
        };
      });
    if (!cleanRows.length) {
      return { ok: false, error: "No valid rows with name and positive priceRs found." };
    }
    let summary = { created: 0, updated: 0 };
    await ctx.db.transaction(async (tx: DbClient) => {
      const locked = await findStore(tx, ctx.storeId);
      check(locked, "Store not found");
      const res = command(
        locked.doc,
        { op: "import_products", rows: cleanRows },
        true,
        undefined,
        { role: ctx.role },
      );
      summary = { created: Number(res.created || 0), updated: Number(res.updated || 0) };
      await saveStoreDoc(tx, locked);
    });
    ctx.sessionFocus.lastProductName = cleanRows[0].name;
    ctx.mutatedStore = true;
    ctx.suggestedTab = "Inventory";
    ctx.executedActions.push({
      tool: toolName,
      summary: `Imported ${cleanRows.length} SKU(s) (${summary.created} new, ${summary.updated} updated)`,
      ok: true,
      tabHint: "Inventory",
    });
    return { ok: true, count: cleanRows.length, ...summary, names: cleanRows.map((r: any) => r.name) };
  }

  if (toolName === "analyze_product") {
    const q = String(args.productQuery || "").trim();
    const target = matchProductByNameOrQuery(store.doc.products, q);
    if (!target) {
      return { ok: false, error: `No product found matching "${q}" in ${store.name}.` };
    }
    const batches = (await listBatches(ctx.db, ctx.storeId))
      .filter((b) => b.productId === target.id && b.remainingQty > 0)
      .sort((a, b) => (a.expiryDate || "9999").localeCompare(b.expiryDate || "9999"));
    const reserved = held(store.doc, target.id);
    const free = Math.max(0, target.stock - reserved);
    const ordersWithProd = store.doc.orders.filter(
      (o) => !["Cancelled", "No-show"].includes(o.status) && o.lines.some((l) => l.id === target.id),
    );
    const totalOrderedQty = ordersWithProd.reduce(
      (sum, o) => sum + o.lines.filter((l) => l.id === target.id).reduce((s, l) => s + l.qty, 0),
      0,
    );
    const totalRevenuePaise = ordersWithProd.reduce(
      (sum, o) => sum + o.lines.filter((l) => l.id === target.id).reduce((s, l) => s + cost(l, l.qty), 0),
      0,
    );
    const marginPct = target.costPrice ? grossMarginPercent(target.costPrice, target.price) : undefined;
    const markupPct = target.costPrice ? priceMarkupPercent(target.costPrice, target.price) : undefined;
    const profitPaise = target.costPrice !== undefined ? target.price - target.costPrice : undefined;
    const supersededNote = target.supersededById
      ? `Superseded by active #${target.supersededById}`
      : target.supersedesProductId !== undefined
        ? `Replaced old SKU #${target.supersedesProductId}`
        : undefined;

    ctx.sessionFocus.lastProductName = target.name;
    ctx.suggestedTab = "Inventory";
    ctx.executedActions.push({
      tool: toolName,
      summary: `Deep analysis of ${target.name} (#${target.id})`,
      ok: true,
      tabHint: "Inventory",
    });
    return {
      ok: true,
      id: target.id,
      name: target.name,
      nameTe: productTeluguLabel(target),
      category: cats[target.cat] || "Other",
      active: target.active,
      unit: target.unit,
      stock: loose(target) ? amount(target, target.stock) : `${target.stock} ${target.unit}`,
      reserved: loose(target) ? amount(target, reserved) : `${reserved}`,
      freeStock: loose(target) ? amount(target, free) : `${free}`,
      sell: money(target.price),
      mrp: target.mrpPrice ? money(target.mrpPrice) : undefined,
      cost: target.costPrice !== undefined ? money(target.costPrice) : undefined,
      profitPerUnit: profitPaise !== undefined ? money(profitPaise) : undefined,
      marginPct: marginPct !== undefined ? Number(marginPct.toFixed(1)) : undefined,
      markupPct: markupPct !== undefined ? Number(markupPct.toFixed(1)) : undefined,
      pricingMode: target.pricingRule?.mode || "manual",
      packSpec: formatPackSpecLabel(target.packSpec) || undefined,
      promo: formatPromoBadge(target.promo) || undefined,
      batchCount: batches.length,
      earliestExpiry: batches[0]?.expiryDate,
      orderedUnits: loose(target) ? amount(target, totalOrderedQty) : `${totalOrderedQty}`,
      totalRevenueFormatted: formatInrWithLakhs(totalRevenuePaise),
      supersededNote,
    };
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
 * Splits a multi-intent merchant sentence into ordered clauses while protecting
 * intra-command pairs ("Buy 1 Get 1", "buying 160 and selling 175", "pack and ready", "bulk import a, b").
 */
function splitCompoundVoiceCommands(raw: string): string[] {
  const clean = raw.trim();
  if (/^(?:bulk\s+import|import\s+products?)\b/i.test(clean)) return [clean];
  // Split first on explicit sentence/pipeline separators `;` or `, then ` or ` and then `
  const primaryParts = clean
    .split(/\s*(?:;|,\s*then\s+|\s+and\s+then\s+)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const out: string[] = [];
  const intentStartRe =
    /^(?:add|deduct|remove|create|new|update|set|pause|resume|open|close|accept|pack|ready|verify|collect|cancel|give|show|list|mark|deactivate|record|replace|reply|resolve|escalate|index|run|check|what|morning|ai)\b/i;

  for (const part of primaryParts) {
    // Only split on " and " when the right side begins with a distinct imperative/query verb
    // AND the left side isn't an order combo like "pack and ready PK1001" or "buy X and sell Y"
    const andParts = part.split(/\s+and\s+/i);
    if (andParts.length > 1 && !/\b(?:pack|accept)\s*$/i.test(andParts[0]) && !/\bbuy(?:ing)?\b[^,]*$/i.test(andParts[0])) {
      let buffer = andParts[0];
      for (let i = 1; i < andParts.length; i++) {
        const nextSeg = andParts[i].trim();
        if (intentStartRe.test(nextSeg) && !/^(?:sell(?:ing)?|get\s+\d+)\b/i.test(nextSeg)) {
          out.push(buffer.trim());
          buffer = nextSeg;
        } else {
          buffer = `${buffer} and ${nextSeg}`;
        }
      }
      if (buffer.trim()) out.push(buffer.trim());
    } else {
      out.push(part);
    }
  }
  return out.filter(Boolean);
}

/** Resolves conversational follow-up pronouns ("it", "this product", "that order", "దానికి") from sessionFocus. */
function resolveSessionPronouns(clause: string, focus: VoiceSessionFocus): string {
  let out = clause;
  if (focus.lastProductName) {
    out = out
      .replace(/\b(?:this item|that item|this product|that product|same item|same product)\b/gi, focus.lastProductName)
      .replace(/\b(?:to|for|from|on|of)\s+(?:this|it|that)\b/gi, (m) => m.replace(/\b(?:this|it|that)\b/i, focus.lastProductName!))
      .replace(/దానికి|దీనికి|దీని/g, focus.lastProductName);
  }
  if (focus.lastOrderId && !/\bPK\d+\b/i.test(out)) {
    out = out.replace(/\b(?:this order|that order|the order)\b/gi, focus.lastOrderId);
  }
  if (focus.lastTicketId && !/\bTKT[A-Z0-9]+\b/i.test(out)) {
    out = out.replace(/\b(?:this ticket|that ticket|the ticket)\b/gi, focus.lastTicketId);
  }
  return out;
}

/** Commits structured dealer bill proposals atomically (extra stock, buying/selling rates, and Old->New MRP switches). */
async function executeDealerBillProposals(
  ctx: ExecutionContext,
  store: StoreRecord,
  proposals: {
    productId: number;
    productName: string;
    proposedCost: number;
    proposedPrice: number;
    mrpPrice?: number;
    mrpChanged?: boolean;
    parsedQty?: number;
  }[],
): Promise<{ applied: string[]; mrpSwitched: number; errors: string[] }> {
  const applied: string[] = [];
  const errors: string[] = [];
  let mrpSwitched = 0;
  for (const item of proposals) {
    if (item.mrpChanged && item.mrpPrice) {
      const mrpRes = await executeStoreTool(ctx, "launch_new_mrp", {
        productQuery: `#${item.productId}`,
        newMrpRs: item.mrpPrice / 100,
        newSellRs: item.proposedPrice / 100,
        newCostRs: item.proposedCost / 100,
        batchQty: item.parsedQty || 0,
      });
      if (mrpRes.ok) {
        mrpSwitched++;
        applied.push(
          `${item.productName}: retired Old MRP → Active MRP ${mrpRes.mrp}${item.parsedQty ? ` (+${item.parsedQty} stock)` : ""}`,
        );
      } else if (mrpRes.error) {
        errors.push(`${item.productName}: ${mrpRes.error}`);
      }
      continue;
    }

    const rateRes = await executeStoreTool(ctx, "update_daily_rates", {
      updates: [
        {
          productQuery: `#${item.productId}`,
          costPriceRs: item.proposedCost / 100,
          priceRs: item.proposedPrice / 100,
        },
      ],
    });
    let stockNote = "";
    if (item.parsedQty && item.parsedQty > 0) {
      const stRes = await executeStoreTool(ctx, "update_product_and_stock", {
        productQuery: `#${item.productId}`,
        stockDelta: item.parsedQty,
      });
      if (stRes.ok) {
        stockNote = ` (+${item.parsedQty} -> ${stRes.newStock})`;
      } else if (stRes.error) {
        errors.push(`${item.productName}: ${stRes.error}`);
      }
    }
    if (rateRes.ok || stockNote) {
      applied.push(
        `${item.productName}: buy ${money(item.proposedCost)}, sell ${money(item.proposedPrice)}${stockNote}`,
      );
    } else if (rateRes.error) {
      errors.push(`${item.productName}: ${rateRes.error}`);
    }
  }
  if (applied.length > 0) {
    ctx.sessionFocus.lastProductName = proposals[0].productName;
  }
  return { applied, mrpSwitched, errors };
}

/**
 * Deterministic multi-intent voice NLU + slot-filling + compound pipeline + anaphora fallback
 * so offline tests & zero-key environments execute all 15 tools seamlessly.
 */
async function runDeterministicVoiceFallback(
  ctx: ExecutionContext,
  store: StoreRecord,
  message: string,
  prevDraft?: VoicePendingDraft,
): Promise<{ reply: string; pendingDraft?: VoicePendingDraft; quickReplies?: string[]; handled?: boolean }> {
  const clean = message.trim();
  if (!prevDraft) {
    const clauses = splitCompoundVoiceCommands(clean);
    if (clauses.length > 1) {
      const stepReplies: string[] = [];
      let lastDraft: VoicePendingDraft | undefined;
      let lastQuick: string[] | undefined;
      let anyHandled = false;
      for (let i = 0; i < clauses.length; i++) {
        const res = await runSingleDeterministicClause(ctx, store, clauses[i], undefined);
        stepReplies.push(`${i + 1}. ${res.reply}`);
        lastDraft = res.pendingDraft;
        if (res.quickReplies) lastQuick = res.quickReplies;
        if (res.handled !== false) anyHandled = true;
      }
      return {
        reply: stepReplies.join(" "),
        pendingDraft: lastDraft,
        quickReplies: lastQuick,
        handled: anyHandled,
      };
    }
  }
  return runSingleDeterministicClause(ctx, store, clean, prevDraft);
}

async function runSingleDeterministicClause(
  ctx: ExecutionContext,
  store: StoreRecord,
  rawClause: string,
  prevDraft?: VoicePendingDraft,
): Promise<{ reply: string; pendingDraft?: VoicePendingDraft; quickReplies?: string[]; handled?: boolean }> {
  const clean = resolveSessionPronouns(rawClause.trim(), ctx.sessionFocus);
  const low = clean.toLowerCase();

  // 1. Continue pending interactive slot-filling draft across multiple turns
  if (prevDraft) {
    if (/^(cancel|stop|nevermind|forget|abort)/i.test(low)) {
      return { reply: "No problem, cancelled that draft.", pendingDraft: undefined };
    }
    if (prevDraft.kind === "update_product") {
      const merged: Record<string, any> = { ...prevDraft.data };
      const prodHit =
        merged.productQuery ||
        store.doc.products.find((p) => low.includes(p.name.toLowerCase()))?.name ||
        clean.replace(/\b(?:add|deduct|set|stock|price|sell|to|of|for|\d+)\b/gi, " ").replace(/\s+/g, " ").trim();
      if (prodHit) merged.productQuery = prodHit;
      const numM = clean.match(/(-?\d+)\s*(?:cases?|pcs|units|kg|g|packs?)?/i);
      if (/deduct|remove|minus/i.test(low) && numM) merged.stockDelta = -Math.abs(Number(numM[1]));
      else if (/add|plus|\+/i.test(low) && numM) merged.stockDelta = Math.abs(Number(numM[1]));
      else if (numM && !merged.stockDelta) merged.stockDelta = Number(numM[1]);
      if (merged.productQuery && merged.stockDelta !== undefined) {
        const out = await executeStoreTool(ctx, "update_product_and_stock", {
          productQuery: merged.productQuery,
          stockDelta: merged.stockDelta,
        });
        return {
          reply: out.ok
            ? `Updated ${out.name}: stock is now ${out.newStock} (was ${out.previousStock}).`
            : String(out.error),
          pendingDraft: undefined,
        };
      }
      return {
        reply: "Tell me the product name and quantity change (for example: add 10 to Toor dal).",
        pendingDraft: { kind: "update_product", data: merged, missingFields: ["productQuery", "stockDelta"] },
      };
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

    if (prevDraft.kind === "apply_dealer_bill") {
      const props = Array.isArray(prevDraft.data?.proposals) ? prevDraft.data.proposals : [];
      if (!props.length) {
        return { reply: "No pending dealer bill items left to apply.", pendingDraft: undefined };
      }
      if (/\b(?:apply|confirm|yes|ok|save|done|update|proceed)\b/i.test(low)) {
        const res = await executeDealerBillProposals(ctx, store, props);
        if (!res.applied.length && res.errors.length) {
          return { reply: res.errors[0], pendingDraft: undefined, handled: true };
        }
        return {
          reply: `Applied ${res.applied.length} item(s) from dealer bill into ${store.name}${res.mrpSwitched ? ` (switched ${res.mrpSwitched} MRP SKU)` : ""}: ${res.applied.join("; ")}.`,
          pendingDraft: undefined,
          quickReplies: ["Give today's sales & stock report", "Morning brief"],
          handled: true,
        };
      }
      return {
        reply: `Waiting to apply ${props.length} item(s) from your dealer bill (${props.map((p: any) => p.productName).join(", ")}). Say "Confirm apply bill" to update stock/rates or "Cancel".`,
        pendingDraft: prevDraft,
        quickReplies: [`Apply all ${props.length} items from bill`, "Cancel"],
        handled: true,
      };
    }
  }

  // 1B. Telugu Unicode Imperative Commands (natural spoken Telugu support)
  if (/ఈరోజు\s*రిపోర్ట్|సేల్స్\s*రిపోర్ట్|రిపోర్ట్\s*చెప్పు/i.test(clean)) {
    const stats = await executeStoreTool(ctx, "get_store_reports", {});
    return {
      reply: `${store.name} రిపోర్ట్: వసూలు చేసిన సేల్స్ ${stats.collectedSalesFormatted}, పెండింగ్ ${stats.pendingDueFormatted}, మొత్తం స్టాక్ విలువ ${stats.inventorySellValueFormatted}, యాక్టివ్ ఆర్డర్లు ${stats.openOrdersCount}, అయిపోయిన ఐటమ్స్ ${stats.outOfStockCount}.`,
    };
  }
  if (/అయిపోయినవి|స్టాక్\s*లేనివి/i.test(clean)) {
    const found = await executeStoreTool(ctx, "find_inventory", { filter: "out_of_stock" });
    return {
      reply: found.items.length
        ? `అయిపోయిన ఐటమ్స్ (${found.count}): ` + found.items.slice(0, 6).map((x: any) => `${x.name} (${x.sell})`).join(", ")
        : `${store.name} లో ఏ ఐటమ్ అయిపోలేదు — అన్నీ స్టాక్ లో ఉన్నాయి!`,
    };
  }
  if (/షాప్\s*(?:ఆపు|బంద్|క్లోజ్)|ఆర్డర్లు\s*ఆపు/i.test(clean)) {
    const out = await executeStoreTool(ctx, "manage_store_settings", { action: "update", paused: true });
    return { reply: out.ok ? `${store.name} కొత్త ఆర్డర్లు తాత్కాలికంగా ఆపబడ్డాయి (Paused).` : String(out.error) };
  }
  if (/షాప్\s*(?:ఓపెన్|తెరువు|స్టార్ట్)|ఆర్డర్లు\s*(?:మొదలు|ఓపెన్)/i.test(clean)) {
    const out = await executeStoreTool(ctx, "manage_store_settings", { action: "update", paused: false });
    return { reply: out.ok ? `${store.name} ఇప్పుడు లైవ్ లో ఉంది — కొత్త ఆర్డర్లు వస్తాయి!` : String(out.error) };
  }
  if (/అన్ని\s*ఆర్డర్లు\s*(?:యాక్సెప్ట్|ఒప్పుకో)|కొత్త\s*ఆర్డర్లు\s*యాక్సెప్ట్/i.test(clean)) {
    const out = await executeStoreTool(ctx, "manage_orders", { action: "accept_all_submitted" });
    return {
      reply: out.acceptedCount > 0
        ? `అయింది! ${out.acceptedCount} ఆర్డర్లు (${out.orderIds.join(", ")}) యాక్సెప్ట్ చేశాను.`
        : String(out.message || "కొత్త ఆర్డర్లు ఏమీ లేవు."),
    };
  }

  // 1B-2. Hindi / Telugu Kirana Colloquial Idioms ("khatam ho gaya", "అయిపోయింది")
  if (/(?:^|\s)(?:what|which|any|kya|kaun\s*sa|yevi|emi|ఏవి|ఏమి|ఏ)(?=\s|$).*(?:khatam|khali|అయిపోయాయి|అయిపోయింది)|^(?:khatam\s+ho\s+gaya(?:\s+items?|\s+list)?|stock\s+khatam|అయిపోయాయి|అయిపోయినవి)$/i.test(clean)) {
    const found = await executeStoreTool(ctx, "find_inventory", { filter: "out_of_stock" });
    return {
      reply: found.items.length
        ? `Out of stock / finished right now (${found.count}): ` + found.items.slice(0, 6).map((x: any) => `${x.name}${x.nameTe ? ` (${x.nameTe})` : ""} · ${x.sell}`).join(", ")
        : `Nothing is finished or out of stock in ${store.name} right now!`,
      quickReplies: found.items.length ? ["AI restock plan", "Morning brief"] : undefined,
      handled: true,
    };
  }
  const khatamProdM = clean.match(/^(.+?)\s+(?:khatam\s*(?:ho\s*gaya|gaya|hai)|khali\s+ho\s+gaya|అయిపోయింది|అయిపోయాయి)$/i);
  if (khatamProdM && !/^(?:what|which|any|kya|yevi|stock|items?|all|list|ఏవి|ఏమి|ఏ)$/i.test(khatamProdM[1].trim())) {
    const targetName = khatamProdM[1].replace(/^(?:mark|set)\s+/i, "").trim();
    const out = await executeStoreTool(ctx, "update_product_and_stock", { productQuery: targetName, setStock: 0 });
    return {
      reply: out.ok
        ? `Marked ${out.name} out of stock (0 left, was ${out.previousStock}). Customers cannot order it until you restock.`
        : String(out.error || `Could not find "${targetName}".`),
      quickReplies: out.ok ? [`Add 10 to ${out.name}`, "AI restock plan"] : [`Add new product ${targetName}`],
      handled: true,
    };
  }

  // 1C. Proactive Executive Morning Brief ("morning brief", "what needs my attention")
  if (/(?:morning\s+brief|daily\s+brief|what\s+needs\s+(?:my\s+)?attention|priority\s+check|business\s+check)/i.test(low)) {
    const b = await executeStoreTool(ctx, "run_store_ai_insights", { mode: "morning_brief" });
    if (!b.ok && b.error) return { reply: String(b.error) };
    const alerts: string[] = [];
    if (b.submittedCount > 0) alerts.push(`${b.submittedCount} submitted order(s) waiting for acceptance`);
    if (b.outOfStockCount > 0) alerts.push(`${b.outOfStockCount} out-of-stock SKU(s): ${b.outOfStockItems.slice(0, 3).join(", ")}`);
    if (b.expiringSoonCount > 0) alerts.push(`${b.expiringSoonCount} batch(es) expiring within 14 days`);
    if (b.openListsCount > 0) alerts.push(`${b.openListsCount} unclosed shopping list(s)`);
    if (b.openTicketsCount > 0) alerts.push(`${b.openTicketsCount} open support ticket(s)`);
    const quickReplies: string[] = [];
    if (b.submittedCount > 0) quickReplies.push("Accept all submitted orders");
    if (b.outOfStockCount > 0) quickReplies.push("AI restock plan");
    if (b.expiringSoonCount > 0) quickReplies.push("Expiry clearance");
    return {
      reply: alerts.length
        ? `Good news & priorities for ${store.name} (Stock worth ${b.inventorySellValueFormatted}): Attention needed on ${alerts.join("; ")}.`
        : `${store.name} is running smoothly (Stock worth ${b.inventorySellValueFormatted}) — no urgent pending orders, stockouts, or expiring alerts right now!`,
      ...(quickReplies.length ? { quickReplies } : {}),
    };
  }

  // 1D. Bulk Import via Voice ("bulk import Elaichi 100g sell 140 stock 15, Hing 50g sell 85 stock 10")
  const bulkImpM = clean.match(/(?:bulk\s+import|import\s+products?)\s+(.+)/i);
  if (bulkImpM) {
    const segs = bulkImpM[1].split(/\s*[;,]\s*/).filter(Boolean);
    const parsedRows = segs
      .map((seg) => {
        const f = extractProductCreateFields(seg, {});
        const namePart = seg
          .replace(/\b(?:\d+(?:\.\d+)?\s*(?:ml|g|kg|l|pcs|pack|rs|₹|mrp|buy|buying|cost|sell|selling|stock|cases?|sheets?)|half\s*kg)\b.*/i, "")
          .trim();
        return namePart && f.priceRs
          ? {
              name: namePart,
              unit: f.unit || "1 pack",
              priceRs: f.priceRs,
              stock: f.stock ?? 0,
              ...(f.costPriceRs !== undefined ? { costPriceRs: f.costPriceRs } : {}),
              ...(f.mrpRs !== undefined ? { mrpRs: f.mrpRs } : {}),
            }
          : null;
      })
      .filter(Boolean);
    const out = await executeStoreTool(ctx, "bulk_import_products", { rows: parsedRows });
    return {
      reply: out.ok
        ? `Bulk imported ${out.count} item(s) into ${store.name} (${out.created} new, ${out.updated} updated): ${out.names.join(", ")}.`
        : String(out.error),
    };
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
  // 4A. Expiry Clearance Discount Execution ("apply 10% clearance discount on expiring", "discount expiring items by 10%")
  const expDiscM =
    clean.match(/\b(?:apply|set|give)\s+(?:a\s+)?(?:(\d+(?:\.\d+)?)%?\s*)?(?:clearance|expiry)\s+(?:discount|markdown|price)\b/i) ||
    clean.match(/\bdiscount\s+(?:near[\s-]+expir(?:y|ing)|expiring)\s*(?:items?|batches?|products?)?(?:\s+by\s+(\d+(?:\.\d+)?)%?)?/i);
  if (expDiscM) {
    if (!canStaffPerform(ctx.role, "bulk_reprice")) {
      return { reply: `${ctx.role} role cannot apply clearance price discounts.`, handled: true };
    }
    const pct = Math.min(40, Math.max(2, Number(expDiscM[1] || expDiscM[2] || 10)));
    const allBatches = await listBatches(ctx.db, ctx.storeId);
    const todayMs = Date.now();
    const expiringProductIds = new Set<number>();
    for (const b of allBatches) {
      if (b.remainingQty <= 0 || !b.expiryDate) continue;
      const expMs = Date.parse(`${b.expiryDate}T23:59:59Z`);
      if (Number.isFinite(expMs) && (expMs - todayMs) / 86400000 <= 21) {
        expiringProductIds.add(b.productId);
      }
    }
    const updates: { productQuery: string; priceRs: number; costPriceRs?: number; desc: string }[] = [];
    for (const pid of expiringProductIds) {
      const prod = store.doc.products.find((p) => p.id === pid && p.active);
      if (!prod || prod.price <= 200) continue;
      const rawDiscounted = Math.round((prod.price * (1 - pct / 100)) / 100) * 100;
      const safeFloor = prod.costPrice ? prod.costPrice + 100 : loose(prod) ? 500 : 100;
      const nextPaise = Math.max(safeFloor, rawDiscounted);
      if (nextPaise < prod.price) {
        updates.push({
          productQuery: `#${prod.id}`,
          priceRs: nextPaise / 100,
          ...(prod.costPrice !== undefined ? { costPriceRs: prod.costPrice / 100 } : {}),
          desc: `${prod.name}: ${money(prod.price)} → ${money(nextPaise)}`,
        });
      }
    }
    if (!updates.length) {
      return {
        reply: expiringProductIds.size
          ? `Found ${expiringProductIds.size} expiring SKU(s) in ${store.name}, already near buying-cost floor — no safer automatic discount possible.`
          : `No batches expiring within 21 days in ${store.name} need a clearance discount right now.`,
        handled: true,
      };
    }
    await executeStoreTool(ctx, "update_daily_rates", { updates });
    return {
      reply: `Applied up to ${pct}% expiry clearance markdown (protecting buying cost) on ${updates.length} item(s): ${updates.map((u) => u.desc).join("; ")}.`,
      handled: true,
    };
  }

  if (/(?:which\s+batches?\s+expir|expir(?:y|ing)\s*(?:clearance|alert|batches?|soon|in\s+\d+\s*days?|within\s+\d+\s*days?)|near\s+expiry|batches?\s+expir)/i.test(low)) {
    const daysM = clean.match(/(?:within|in|next)\s+(\d+)\s*days?/i);
    const horizonDays = daysM ? Math.min(365, Math.max(1, Number(daysM[1]))) : 30;
    const [out, allBatches] = await Promise.all([
      executeStoreTool(ctx, "run_store_ai_insights", { mode: "expiry_clearance" }),
      listBatches(ctx.db, ctx.storeId),
    ]);
    const todayMs = Date.now();
    const soonBatches = allBatches
      .filter((b) => b.remainingQty > 0 && b.expiryDate)
      .map((b) => {
        const expMs = Date.parse(`${b.expiryDate}T23:59:59Z`);
        const daysLeft = Number.isFinite(expMs) ? Math.ceil((expMs - todayMs) / 86400000) : 9999;
        const prod = store.doc.products.find((p) => p.id === b.productId);
        return { b, daysLeft, prodName: prod?.name || `Item #${b.productId}` };
      })
      .filter((x) => x.daysLeft <= horizonDays)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    if (soonBatches.length) {
      const batchSummary = soonBatches
        .slice(0, 5)
        .map((x) => `${x.prodName} (Batch ${x.b.batchCode}, ${x.b.remainingQty} left, exp ${x.b.expiryDate} · ${x.daysLeft <= 0 ? "EXPIRED" : `${x.daysLeft}d`})`)
        .join("; ");
      const aiNote = out?.summary ? ` · ${out.summary}` : "";
      return {
        reply: `${soonBatches.length} batch(es) expiring within ${horizonDays} days in ${store.name}: ${batchSummary}${aiNote}`,
        handled: true,
      };
    }
    if (!out.ok && out.error) return { reply: String(out.error) };
    return {
      reply: out.summary || `No batches expiring within the next ${horizonDays} days in ${store.name}.`,
      handled: true,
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
  if (/(?:enhance|amazon|erase\s+background|studio)\s+(?:all\s+)?(?:product\s+)?photos?|clean\s+all\s+product\s+backgrounds?/i.test(low)) {
    const out = await executeStoreTool(ctx, "run_store_ai_insights", { mode: "batch_studio_photos" });
    if (!out.ok && out.error) return { reply: String(out.error) };
    return {
      reply: out.updatedCount > 0
        ? `Done! Removed backgrounds and enhanced ${out.updatedCount} custom product photo(s) in ${store.name} to crisp Amazon studio style.`
        : `${store.name} currently has ${out.totalCustomPhotos || 0} custom uploaded photos to enhance — upload or capture a product photo first!`,
      handled: true,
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
  const actWordM =
    clean.match(/\b(ready|collect|verify|cancel|pack|accept)\b/i);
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

  // 12. Promotions & Direct Price Edits on existing SKUs ("Buy 2 at 150 on Butter biscuits", "Buy 1 Get 1 on Rose handwash", "free gift ... on ...", "clear offer on ...")
  const clearPromoM = clean.match(/(?:clear|remove|delete|stop)\s+(?:the\s+)?(?:promo|offer|discount)\s+(?:on|for)\s+(.+)/i);
  if (clearPromoM) {
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: clearPromoM[1].trim(),
      promoKind: "clear",
    });
    return { reply: out.ok ? `Removed offer from ${out.name}.` : String(out.error) };
  }
  const freeGiftM = clean.match(/free\s+gift\s+(.+?)\s+(?:promo\s+|offer\s+)?(?:on|for|with)\s+(.+)/i);
  if (freeGiftM) {
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: freeGiftM[2].trim(),
      promoKind: "free_gift",
      promoGiftText: freeGiftM[1].trim(),
    });
    return {
      reply: out.ok ? `Added free gift offer ("${freeGiftM[1].trim()}") to ${out.name}.` : String(out.error),
    };
  }
  const sellChangeM = clean.match(/(?:change|update|set)\s+(?:the\s+)?(?:sell(?:ing)?\s+)?price\s+(?:of\s+(.+?)\s+)?to\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d+)?)(?:\s+(?:on|for)\s+(.+))?/i);
  if (sellChangeM && (sellChangeM[1] || sellChangeM[3])) {
    const targetQ = (sellChangeM[1] || sellChangeM[3] || "").trim();
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: targetQ,
      priceRs: Number(sellChangeM[2]),
    });
    return {
      reply: out.ok ? `Updated selling price for ${out.name} to ${out.sell}.` : String(out.error),
    };
  }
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
  const addImplicitM =
    ctx.sessionFocus.lastProductName &&
    clean.match(/^(?:add|increase|restock)\s+(\d+)\s*(cases?|sheets?|kg|g|pcs|units?)?(?:\s+(?:of|to|for)?\s*(?:this|it|that|this product|this item))?$/i);
  if (addImplicitM) {
    const num = Number(addImplicitM[1]);
    const unitHint = (addImplicitM[2] || "").toLowerCase();
    const out = await executeStoreTool(ctx, "update_product_and_stock", {
      productQuery: ctx.sessionFocus.lastProductName!,
      ...(unitHint.startsWith("case") || unitHint.startsWith("sheet") ? { casesToAdd: num } : { stockDelta: num }),
    });
    return {
      reply: out.ok
        ? `Updated ${out.name}: stock is now ${out.newStock} (was ${out.previousStock}).`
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
  if (/^(?:update|edit|change)\s+(?:stock|inventory)$/i.test(low)) {
    return {
      reply: "Sure — which product should I update, and how many units or cases should I add or deduct?",
      pendingDraft: { kind: "update_product", data: {}, missingFields: ["productQuery", "stockDelta"] },
      quickReplies: ["Add 10 to Whole wheat atta", "Deduct 2 from Toor dal"],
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

  // 16B. Deep Product Analysis ("analyze Gold Drop", "full details of Parachute", "Sunflower oil analysis")
  const analyzeM =
    clean.match(/(?:analy[sz]e|analysis\s+(?:of|for)|full\s+details?\s+(?:of|for|about)|deep\s+(?:check|view)\s+(?:of|for))\s+(.+)/i) ||
    clean.match(/(.+?)\s+(?:analy[sz]e|analysis|full\s+details?|గురించి\s+పూర్తి\s+వివరాలు)$/i);
  if (analyzeM) {
    const pq = (analyzeM[1] || "").trim();
    const a = await executeStoreTool(ctx, "analyze_product", { productQuery: pq });
    if (!a.ok) {
      return {
        reply: `${a.error} Say "Add new product ${pq}" if you want to create it.`,
        quickReplies: [`Add new product ${pq}`],
        handled: true,
      };
    }
    return {
      reply:
        `${a.name}${a.nameTe ? ` (${a.nameTe})` : ""} [${a.category}, ${a.active ? "Active" : "Inactive Old MRP"}]: ` +
        `Stock ${a.stock} (${a.freeStock} free, ${a.reserved} reserved)` +
        `${a.packSpec ? `, pack ${a.packSpec}` : ""}. ` +
        `Sell ${a.sell}${a.mrp ? `, MRP ${a.mrp}` : ""}${a.cost ? `, Buying ${a.cost} (profit ${a.profitPerUnit}, ${a.marginPct}% margin, ${a.markupPct}% markup)` : ""}. ` +
        `Rule: ${a.pricingMode}${a.promo ? `, Offer: ${a.promo}` : ""}. ` +
        `Batches: ${a.batchCount}${a.earliestExpiry ? ` (next expiry ${a.earliestExpiry})` : ""}, Orders placed: ${a.orderedUnits} (${a.totalRevenueFormatted}).` +
        `${a.supersededNote ? ` Note: ${a.supersededNote}.` : ""}`,
      handled: true,
    };
  }

  // 17. Natural Bilingual Inventory Query (precise multi-variant summary + zero-hallucination guard!)
  const strippedQuery = clean
    .replace(/(?:\s|^)(?:చెప్పు|చూపించు|స్టాక్|ఎంత|ఉంది|ఉన్నాయా|రేటు|ధర|బాకీ)(?=\s|$)/gi, " ")
    .replace(/\b(?:how much|what is|check|show|tell me|leftover|left|stock|available|rate|price|margin|undy|undi|entha|unnaya|kavali|cheppu|kitna|kithna|kitni|kitne|hai|hain|baki|baaki|kya|bhav|ka|ki|ke)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const lookupTerm = strippedQuery || ctx.sessionFocus.lastProductName || clean;
  const search = await executeStoreTool(ctx, "find_inventory", { query: lookupTerm });
  if (search.items.length) {
    if (search.items.length === 1) {
      const top = search.items[0];
      return {
        reply: `${top.name}${top.nameTe ? ` (${top.nameTe})` : ""}: ${top.stock} left (${top.freeStock} free) · Selling ${top.sell}${top.mrp ? `, MRP ${top.mrp}` : ""}${top.cost ? `, Buying ${top.cost} (${top.marginPct}% margin)` : ""}${top.promo ? ` · Offer: ${top.promo}` : ""}.`,
        handled: true,
      };
    }
    const topLines = search.items
      .slice(0, 3)
      .map(
        (it: any, idx: number) =>
          `${idx + 1}. ${it.name}${it.nameTe ? ` (${it.nameTe})` : ""}: ${it.stock} left · ${it.sell}${it.mrp ? ` (MRP ${it.mrp})` : ""}`,
      )
      .join(" | ");
    return {
      reply: `Found ${search.count} matching items for "${lookupTerm}": ${topLines}.`,
      handled: true,
    };
  }

  const wordCount = lookupTerm.split(/\s+/).filter(Boolean).length;
  if (wordCount <= 3 && lookupTerm.length >= 2) {
    return {
      reply: `I couldn't find "${lookupTerm}" in ${store.name}'s inventory yet. Want me to add it as a new product?`,
      quickReplies: [`Add new product ${lookupTerm}`, "Show out of stock", "Morning brief"],
      handled: true,
    };
  }

  return {
    handled: false,
    reply: `I'm Vinsa, your ${store.name} assistant. Ask me in English or Telugu to check leftover stock, analyze any product, create products (with cases/sheets, BOGO/bundles, MRP), update daily rates, accept/pack/ready/collect orders, quote lists, handle tickets, manage staff/settings, or get today's report (with ₹ & lakhs)!`,
  };
}

/**
 * Main entry point for Merchant Voice & Chat Copilot.
 * Uses Catalog-Aware Speech Alternative Disambiguation + Fast-First Precision Execution (<15ms deterministic + Gemini fallback).
 * Strictly isolated to a single store (storeId) + staff RBAC role.
 */
export async function runMerchantVoiceCopilot(params: {
  db: DbClient;
  storeId: string;
  role: StaffRole;
  memberId: string;
  staffName: string;
  message?: string;
  alternatives?: string[];
  audioBase64?: string;
  audioMime?: string;
  imageDataUrl?: string;
  previousInteractionId?: string;
  pendingDraft?: VoicePendingDraft;
  sessionFocus?: VoiceSessionFocus;
}): Promise<VoiceCopilotResult> {
  const store = await findStore(params.db, params.storeId);
  check(store, "Merchant store not found");

  const rawQueryText = String(params.message || "").trim();
  const queryText = rawQueryText
    ? pickBestTranscriptCandidate(store.doc.products, rawQueryText, params.alternatives)
    : "";
  const imgData =
    typeof params.imageDataUrl === "string" &&
    /^data:image\/[a-z0-9.+-]+;base64,/i.test(params.imageDataUrl) &&
    params.imageDataUrl.length > 40
      ? params.imageDataUrl
      : undefined;
  check(
    queryText.length > 0 ||
      (params.audioBase64 && params.audioBase64.length > 40) ||
      Boolean(imgData),
    "Speak, type a message, or attach a product/bill photo for your store assistant",
  );

  const ctx: ExecutionContext = {
    db: params.db,
    storeId: store.id,
    role: params.role,
    memberId: params.memberId,
    staffName: params.staffName,
    executedActions: [],
    pendingDraft: params.pendingDraft,
    sessionFocus: { ...(params.sessionFocus || {}) },
    mutatedStore: false,
  };

  let imgB64 = "";
  let imgMime = "image/jpeg";
  let scannedVisionNote = "";
  if (imgData && !params.audioBase64) {
    const imgM = imgData.match(/^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
    if (imgM) {
      imgMime = imgM[1].toLowerCase();
      imgB64 = imgM[2].trim();
    }

    if (queryText && /\b(?:dealer\s+bill|purchase\s+bill|invoice|receipt|bill)\b/i.test(queryText)) {
      const ocr = await scanListPhoto(imgData, "dealer_bill");
      ctx.suggestedTab = "Inventory";
      ctx.executedActions.push({
        tool: "scan_dealer_bill",
        summary: ocr.text ? `Scanned dealer bill (${ocr.engine})` : "Dealer bill image checked",
        ok: Boolean(ocr.text),
        tabHint: "Inventory",
      });
      if (!ocr.text?.trim()) {
        const reply = "I couldn't read line items clearly from that receipt image. Please upload a brighter flat photo of the bill.";
        return {
          storeId: store.id,
          storeName: store.name,
          storeCode: store.code,
          engine: `Vinsa Voice + Vision (${ocr.engine})`,
          transcript: queryText,
          reply,
          spokenReply: toNaturalSpokenReply(reply),
          pendingDraft: params.pendingDraft,
          sessionFocus: ctx.sessionFocus,
          executedActions: ctx.executedActions,
          suggestedTab: ctx.suggestedTab,
          quickReplies: ["Open Daily Rate & Margin Desk", "Morning brief"],
          mutatedStore: ctx.mutatedStore,
        };
      }
      const batchesForBill = await listBatches(params.db, store.id);
      const copilot = await runPricingCopilotAgent({
        dealerMessage: ocr.text,
        products: store.doc.products,
        batches: batchesForBill,
        orders: store.doc.orders,
        storeName: store.name,
      });
      if (copilot.proposals.length > 0) {
        const compactProposals = copilot.proposals.map((p) => ({
          productId: p.productId,
          productName: p.productName,
          proposedCost: p.proposedCost,
          proposedPrice: p.proposedPrice,
          ...(p.mrpPrice ? { mrpPrice: p.mrpPrice } : {}),
          ...(p.mrpChanged ? { mrpChanged: true } : {}),
          ...(p.parsedQty ? { parsedQty: p.parsedQty } : {}),
        }));
        const shouldAutoApply = /\b(?:apply|save|confirm|auto[\s-]?update|update\s+stock)\b/i.test(queryText);
        if (shouldAutoApply) {
          const appliedRes = await executeDealerBillProposals(ctx, store, compactProposals);
          const reply = appliedRes.applied.length
            ? `📷 Scanned & applied ${appliedRes.applied.length} item(s) from dealer bill: ${appliedRes.applied.join("; ")}.`
            : appliedRes.errors[0] || "Could not apply dealer bill items.";
          return {
            storeId: store.id,
            storeName: store.name,
            storeCode: store.code,
            engine: `Vinsa Voice + Vision (${ocr.engine})`,
            transcript: queryText,
            reply,
            spokenReply: toNaturalSpokenReply(reply),
            pendingDraft: undefined,
            sessionFocus: ctx.sessionFocus,
            executedActions: ctx.executedActions,
            suggestedTab: ctx.suggestedTab,
            mutatedStore: ctx.mutatedStore,
          };
        }
        const previewLines = compactProposals
          .slice(0, 6)
          .map(
            (p) =>
              `${p.productName}${p.parsedQty ? ` (+${p.parsedQty} stock)` : ""}, buy ${money(p.proposedCost)}, sell ${money(p.proposedPrice)}${p.mrpChanged && p.mrpPrice ? ` [MRP changed -> ${money(p.mrpPrice)}]` : ""}`,
          )
          .join("; ");
        const reply = `📷 Parsed ${compactProposals.length} SKU update(s) from dealer bill: ${previewLines}. Say "Apply bill" to commit all stock & rates!`;
        return {
          storeId: store.id,
          storeName: store.name,
          storeCode: store.code,
          engine: `Vinsa Voice + Vision (${ocr.engine})`,
          transcript: queryText,
          reply,
          spokenReply: toNaturalSpokenReply(reply),
          pendingDraft: {
            kind: "apply_dealer_bill",
            data: { proposals: compactProposals },
            missingFields: ["confirmation"],
          },
          sessionFocus: ctx.sessionFocus,
          executedActions: ctx.executedActions,
          suggestedTab: ctx.suggestedTab,
          quickReplies: [`Apply all ${compactProposals.length} items from bill`, "Cancel"],
          mutatedStore: ctx.mutatedStore,
        };
      }
      const reply = `📷 Read dealer bill (${ocr.engine}):\n${ocr.text.slice(0, 600)}\nNo exact SKU match found yet — say "update rates..." or open Daily Rate & Margin Desk.`;
      return {
        storeId: store.id,
        storeName: store.name,
        storeCode: store.code,
        engine: `Vinsa Voice + Vision (${ocr.engine})`,
        transcript: queryText,
        reply,
        spokenReply: toNaturalSpokenReply(reply),
        pendingDraft: params.pendingDraft,
        sessionFocus: ctx.sessionFocus,
        executedActions: ctx.executedActions,
        suggestedTab: ctx.suggestedTab,
        quickReplies: ["Open Daily Rate & Margin Desk", "Morning brief"],
        mutatedStore: ctx.mutatedStore,
      };
    }

    const scanned = await scanProductInput(
      { image: imgData, fast: true },
      store.doc.products,
    );
    if (scanned.name && scanned.name !== "Scanned Item") {
      const matchedProd =
        scanned.matchedProductId !== undefined
          ? store.doc.products.find((p) => p.id === scanned.matchedProductId)
          : undefined;
      const focusName = matchedProd ? matchedProd.name : scanned.name;
      ctx.sessionFocus.lastProductName = focusName;
      ctx.executedActions.push({
        tool: "vision_scan_packet",
        summary: `Identified ${focusName} (${scanned.unit}${scanned.expiryDate ? ` · Exp ${scanned.expiryDate}` : ""})`,
        ok: true,
        tabHint: "Inventory",
      });
      const visMrpRs = scanned.mrpPrice
        ? Math.round(Math.max(scanned.mrpPrice, scanned.price || 0)) / 100
        : scanned.price
          ? scanned.price / 100
          : undefined;
      const visSellRs = scanned.price ? scanned.price / 100 : visMrpRs;
      scannedVisionNote = `Saw ${focusName}${scanned.nameTe ? ` (${scanned.nameTe})` : ""} [${scanned.unit}${visMrpRs ? `, MRP ₹${visMrpRs}` : ""}${scanned.expiryDate ? `, Exp ${scanned.expiryDate}` : ""}]`;

      const isPureIdentify =
        !queryText ||
        /^(?:what\s+is\s+(?:this|that|it)|scan(?:\s+this)?|identify(?:\s+this)?|check\s+(?:this|it)|analy[sz]e\s+(?:this|it)|kya\s+hai(?:\s+yeh)?|ఇది\s+ఏంటి|దీన్ని\s+స్కాన్\s+చెయ్యి)$/i.test(
          queryText,
        );
      if (isPureIdentify) {
        if (matchedProd) {
          const analysis = await executeStoreTool(ctx, "analyze_product", {
            productQuery: matchedProd.name,
          });
          const expNote = scanned.expiryDate ? ` · Packet Expiry: ${scanned.expiryDate}` : "";
          const reply = analysis.ok
            ? `📷 ${analysis.name}${analysis.nameTe ? ` (${analysis.nameTe})` : ""}: Stock ${analysis.stock} (${analysis.freeStock} free), Sell ${analysis.sell}${analysis.mrp ? `, MRP ${analysis.mrp}` : ""}${analysis.cost ? `, Buying ${analysis.cost} (${analysis.marginPct}% margin)` : ""}${expNote}.`
            : `📷 ${scannedVisionNote}`;
          return {
            storeId: store.id,
            storeName: store.name,
            storeCode: store.code,
            engine: `Vinsa Voice + Vision (${scanned.engine})`,
            transcript: queryText || "📷 Photo scanned",
            reply,
            spokenReply: toNaturalSpokenReply(reply),
            sessionFocus: ctx.sessionFocus,
            executedActions: ctx.executedActions,
            suggestedTab: "Inventory",
            quickReplies: [
              `Add 10 to ${matchedProd.name}`,
              `Mark ${matchedProd.name} out of stock`,
            ],
            mutatedStore: ctx.mutatedStore,
          };
        }
        const draftInit: VoicePendingDraft = {
          kind: "create_product",
          data: {
            name: scanned.name,
            unit: scanned.unit || "1 pack",
            ...(visMrpRs ? { mrpRs: visMrpRs } : {}),
            ...(visSellRs ? { priceRs: visSellRs } : {}),
            ...(scanned.barcode ? { barcode: scanned.barcode } : {}),
          },
          missingFields: ["stock / cases", ...(visSellRs ? [] : ["selling price"])],
        };
        const reply = `📷 Scanned new item: ${scanned.name}${scanned.nameTe ? ` (${scanned.nameTe})` : ""}, ${scanned.unit}${visMrpRs ? `, MRP ₹${visMrpRs}` : ""}${scanned.expiryDate ? `, Expiry ${scanned.expiryDate}` : ""}. How many pieces or cases arrived, and what are your buying & selling rates?`;
        return {
          storeId: store.id,
          storeName: store.name,
          storeCode: store.code,
          engine: `Vinsa Voice + Vision (${scanned.engine})`,
          transcript: queryText || "📷 Photo scanned",
          reply,
          spokenReply: toNaturalSpokenReply(reply),
          pendingDraft: draftInit,
          sessionFocus: ctx.sessionFocus,
          executedActions: ctx.executedActions,
          suggestedTab: "Inventory",
          quickReplies: [
            `20 pcs stock, buying ${visSellRs ? Math.max(1, Math.round(visSellRs * 0.85)) : 45}, sell ${visSellRs || 55}`,
            "1 case of 12 pcs, buy 50, sell 60",
          ],
          mutatedStore: ctx.mutatedStore,
        };
      }

      if (!matchedProd && /(?:create|add|new|stock)\b/i.test(queryText)) {
        const merged = extractProductCreateFields(queryText, {
          name: scanned.name,
          unit: scanned.unit || "1 pack",
          ...(visMrpRs ? { mrpRs: visMrpRs } : {}),
          ...(visSellRs ? { priceRs: visSellRs } : {}),
          ...(scanned.barcode ? { barcode: scanned.barcode } : {}),
        });
        if (merged.priceRs && (merged.stock !== undefined || merged.casesToAdd !== undefined)) {
          const created = await executeStoreTool(ctx, "create_product", merged);
          const reply = created.ok
            ? `📷 Scanned & created ${created.name}${created.nameTe ? ` (${created.nameTe})` : ""}: ${created.unit}, ${created.stock} in stock, selling ${created.sell}${created.mrp ? ` (MRP ${created.mrp})` : ""}${scanned.expiryDate ? ` · Packet Expiry ${scanned.expiryDate}` : ""}.`
            : String(created.error);
          return {
            storeId: store.id,
            storeName: store.name,
            storeCode: store.code,
            engine: `Vinsa Voice + Vision (${scanned.engine})`,
            transcript: queryText,
            reply,
            spokenReply: toNaturalSpokenReply(reply),
            sessionFocus: ctx.sessionFocus,
            executedActions: ctx.executedActions,
            suggestedTab: "Inventory",
            mutatedStore: ctx.mutatedStore,
          };
        }
        const reply = `📷 Identified ${scanned.name}${scanned.nameTe ? ` (${scanned.nameTe})` : ""}. Please also share ${merged.stock === undefined && merged.casesToAdd === undefined ? "opening stock / cases" : "selling price"}.`;
        return {
          storeId: store.id,
          storeName: store.name,
          storeCode: store.code,
          engine: `Vinsa Voice + Vision (${scanned.engine})`,
          transcript: queryText,
          reply,
          spokenReply: toNaturalSpokenReply(reply),
          pendingDraft: {
            kind: "create_product",
            data: merged,
            missingFields: ["stock / cases", ...(merged.priceRs ? [] : ["selling price"])],
          },
          sessionFocus: ctx.sessionFocus,
          executedActions: ctx.executedActions,
          suggestedTab: "Inventory",
          mutatedStore: ctx.mutatedStore,
        };
      }
    } else if (!queryText) {
      const reply = scanned.sceneSummary
        ? `📷 ${scanned.sceneSummary}. Hold the packet label closer or say the product name to add or check stock.`
        : "📷 Could not read a clear packet label from that image. Tell me the item name or upload a closer photo.";
      return {
        storeId: store.id,
        storeName: store.name,
        storeCode: store.code,
        engine: `Vinsa Voice + Vision (${scanned.engine})`,
        transcript: "📷 Photo scanned",
        reply,
        spokenReply: toNaturalSpokenReply(reply),
        sessionFocus: ctx.sessionFocus,
        executedActions: ctx.executedActions,
        suggestedTab: "Inventory",
        mutatedStore: ctx.mutatedStore,
      };
    }
  }

  // Fast-First Path: execute clear deterministic commands / SKU lookups in < 15ms with 100% precision
  if (queryText && !params.audioBase64) {
    const fast = await runDeterministicVoiceFallback(
      ctx,
      store,
      queryText,
      params.pendingDraft,
    );
    if (fast.handled !== false || !getAiClient()) {
      const fullReply =
        scannedVisionNote && !fast.reply.includes(ctx.sessionFocus.lastProductName || "\0")
          ? `📷 ${scannedVisionNote} — ${fast.reply}`
          : fast.reply;
      return {
        storeId: store.id,
        storeName: store.name,
        storeCode: store.code,
        engine: imgData ? "Vinsa Voice + Vision Engine" : "Vinsa Instant Store Engine",
        transcript: queryText,
        reply: fullReply,
        spokenReply: toNaturalSpokenReply(fullReply),
        pendingDraft: fast.pendingDraft,
        sessionFocus: ctx.sessionFocus,
        executedActions: ctx.executedActions,
        suggestedTab: ctx.suggestedTab,
        quickReplies: fast.quickReplies,
        mutatedStore: ctx.mutatedStore,
      };
    }
    // Reset actions/focus cleanly if unhandled complex open query falls through to Gemini
    ctx.executedActions = [];
    ctx.mutatedStore = false;
  }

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

  const ai = getAiClient();
  if (ai) {
    const sysInstruction = [
      `You are Vinsa, a warm, smart, natural day-to-day store assistant talking like a real human partner ONLY for "${store.name}" (Store Code ${store.code}).`,
      `STRICT ISOLATION & SECURITY:`,
      `- You ONLY see and manage data for "${store.name}" (ID: ${store.id}). You know nothing about any other shop and cannot access other stores.`,
      `- Staff member talking to you: "${params.staffName}" with role "${params.role}". Respect role limits cleanly.`,
      `CAPABILITIES & RULES:`,
      `- Understand English, Telugu, and Roman Telugu ("pindi", "aavulu", "bellam", "nune", "entha stock undi") plus Indian currency ("1 lakh" = ₹1,00,000, "2.5 lakhs" = ₹2,50,000).`,
      `- You have 15 real-time store tools to execute EVERYTHING on "${store.name}": find inventory, create products (auto Telugu name + wholesale cases/sheets + BOGO/free-gift/bundles), bulk import products, update stock/rates/pricing rules, upgrade fixed MRPs (retire old MRP -> launch new MRP), manage full order pipeline (accept/pack/ready/verify/collect/UPI/out-of-stock/propose replacement/missed/cancel), quote/dismiss customer lists, reply/resolve/escalate tickets, record supplier batches, pause/update store settings, manage staff roles, run AI Restock/Pricing/Expiry/Telugu-Indexing/Substitutes/Morning Brief, and compute financial reports.`,
      `- MULTI-STEP PIPELINES: If the merchant asks multiple things in one sentence (e.g. "add stock and accept orders and pause shop"), execute all needed tools cleanly before summarizing.`,
      `- INTERACTIVE PRODUCT CREATION: When the merchant asks to create/add a new product without giving key numbers (unit size, opening stock qty or wholesale cases/sheets, printed MRP, buying cost, selling price), call ask_merchant_clarification and naturally ask the missing questions conversationally! Never invent fake prices.`,
      `- Whenever the user asks to perform an action, execute the appropriate tool(s) first, then reply concisely (1-3 warm spoken sentences) confirming the exact outcome (including profit/margin %, Indian Lakh figures if large, or Telugu name added).`,
      params.pendingDraft
        ? `PENDING DRAFT IN PROGRESS: ${JSON.stringify(params.pendingDraft)}`
        : "",
      Object.keys(ctx.sessionFocus).length
        ? `CONVERSATION FOCUS (ANAPHORA): ${JSON.stringify(ctx.sessionFocus)}`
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
                ...(imgB64 ? [{ type: "image", data: imgB64, mime_type: imgMime }] : []),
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
                  ...(imgB64 ? [{ type: "image", data: imgB64, mime_type: imgMime }] : []),
                  { type: "text", text: queryText },
                ]
              : imgB64
                ? [
                    { type: "image", data: imgB64, mime_type: imgMime },
                    { type: "text", text: queryText || "Identify this product or bill for the store inventory." },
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
            setTimeout(() => rej(new Error("timeout")), 5500),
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
              setTimeout(() => rej(new Error("timeout")), 5500),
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
            spokenReply: toNaturalSpokenReply(replyText),
            interactionId: interaction?.id,
            pendingDraft: ctx.pendingDraft,
            sessionFocus: ctx.sessionFocus,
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
    spokenReply: toNaturalSpokenReply(fb.reply),
    pendingDraft: fb.pendingDraft,
    sessionFocus: ctx.sessionFocus,
    executedActions: ctx.executedActions,
    suggestedTab: ctx.suggestedTab,
    quickReplies: fb.quickReplies,
    mutatedStore: ctx.mutatedStore,
  };
}
