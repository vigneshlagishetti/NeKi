import { GoogleGenAI } from "@google/genai";
import {
  ActiveLockout,
  amount,
  applyPriceRounding,
  AuditEntry,
  autoEnrichProductAliases,
  ComplianceAlert,
  computeBatchWac,
  computeDynamicPrice,
  cost,
  formatPricingRule,
  grossMarginPercent,
  InventoryBatch,
  LedgerEntry,
  loose,
  money,
  Order,
  PartnerApplication,
  priceMarkupPercent,
  PricingRule,
  Product,
  productTeluguLabel,
  scoreProductSearch,
  StoreSummary,
  SupportTicket,
} from "../src/model";
import { str } from "./shop";

export const AGENT_MODEL = process.env.GEMINI_AGENT_MODEL || "gemini-helium";

function getClient(): GoogleGenAI | undefined {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return undefined;
  return new GoogleGenAI({ apiKey });
}

export type ShopAssistantResult = {
  engine: string;
  reply: string;
  items: {
    id: number;
    name: string;
    unit: string;
    qty: number;
    price: number;
  }[];
  unavailable: { query: string; suggestion?: string }[];
};

export async function runShopAssistantAgent(params: {
  message: string;
  products: Product[];
  storeName: string;
}): Promise<ShopAssistantResult> {
  const queryText = str(params.message, 1500);
  const inStockCatalog = params.products.map((p) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    priceRs: Number((p.price / 100).toFixed(2)),
    stock: p.stock,
    looseKg: loose(p),
    aliases: p.aliases,
  }));

  const ai = getClient();
  if (ai) {
    try {
      const prompt = [
        `You are NeKi Shopping Assistant for "${params.storeName}".`,
        `Match the shopper's request to the store catalog below.`,
        `Rules:`,
        `- Only pick items from Catalog with stock > 0.`,
        `- If looseKg=true, qty MUST be in grams (e.g. 1 kg = 1000, 500 g = 500) and <= stock.`,
        `- If looseKg=false, qty MUST be whole packs >= 1 and <= stock.`,
        `- If something is out of stock or missing, list it in "unavailable" and suggest a closest stocked item name if available.`,
        `Catalog: ${JSON.stringify(inStockCatalog)}`,
        `Shopper request: ${JSON.stringify(queryText)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              reply: { type: "string" },
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "integer" },
                    qty: { type: "integer" },
                  },
                  required: ["id", "qty"],
                },
              },
              unavailable: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    query: { type: "string" },
                    suggestion: { type: "string" },
                  },
                  required: ["query"],
                },
              },
            },
            required: ["reply", "items", "unavailable"],
          },
        },
      });

      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        const byId = new Map<number, number>();
        for (const row of parsed.items || []) {
          const p = params.products.find((x) => x.id === Number(row.id));
          if (!p || p.stock <= 0) continue;
          const q = Math.min(
            p.stock,
            Math.max(loose(p) ? 250 : 1, Math.round(Number(row.qty) || 0)),
          );
          if (q > 0) byId.set(p.id, Math.min(p.stock, (byId.get(p.id) || 0) + q));
        }
        const items = [...byId.entries()].map(([id, qty]) => {
          const p = params.products.find((x) => x.id === id)!;
          return { id: p.id, name: p.name, unit: p.unit, qty, price: p.price };
        });
        return {
          engine: "Gemini Helium Agent",
          reply: String(parsed.reply || "Matched available items from shop stock."),
          items,
          unavailable: Array.isArray(parsed.unavailable)
            ? parsed.unavailable.slice(0, 12)
            : [],
        };
      }
    } catch {
      // Fall back to deterministic matcher cleanly
    }
  }

  // Deterministic matcher fallback when offline / GEMINI_API_KEY unset
  const lines = queryText
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const items: ShopAssistantResult["items"] = [];
  const unavailable: ShopAssistantResult["unavailable"] = [];
  for (const rawLine of lines) {
    const low = rawLine.toLowerCase();
    const cleaned = low
      .replace(/^\d+(?:\.\d+)?\s*(kg|kgs|g|gm|gms|ml|l|ltr|pack|packs|pcs|x)?\s+/i, "")
      .trim();
    const matched = params.products
      .map((p) => ({ p, score: scoreProductSearch(cleaned, p) }))
      .filter((x) => x.score >= 32)
      .sort((a, b) => b.score - a.score)[0]?.p;
    if (matched && matched.stock > 0) {
      const kgMatch = low.match(/(\d+(?:\.\d+)?)\s*kg/i);
      const gMatch = low.match(/(\d+)\s*g\b/i);
      const numMatch = low.match(/^(\d+)/);
      const qty = loose(matched)
        ? Math.min(
            matched.stock,
            kgMatch
              ? Math.round(Number(kgMatch[1]) * 1000)
              : gMatch
                ? Number(gMatch[1])
                : 500,
          )
        : Math.min(matched.stock, Math.max(1, Number(numMatch?.[1] || 1)));
      items.push({
        id: matched.id,
        name: matched.name,
        unit: matched.unit,
        qty,
        price: matched.price,
      });
    } else {
      const alt = matched
        ? params.products.find((x) => x.cat === matched.cat && x.stock > 0)
        : undefined;
      unavailable.push({
        query: rawLine,
        ...(alt ? { suggestion: `Try ${alt.name}` } : {}),
      });
    }
  }
  return {
    engine: "Smart Catalog Matcher",
    reply: items.length
      ? `Found ${items.length} in-stock item(s) ready to add to your basket.`
      : "No exact stocked matches found yet. Try product names or send the list to the shop.",
    items,
    unavailable,
  };
}

export type RestockPlanResult = {
  engine: string;
  summary: string;
  restock: {
    productId: number;
    productName: string;
    nameTe?: string;
    unit: string;
    currentStock: string;
    rawStock: number;
    recommendedAdd: string;
    suggestedQtyNum: number;
    costPrice?: number;
    priority: "High" | "Medium" | "Low";
    reason: string;
  }[];
};

export async function runMerchantRestockAgent(params: {
  products: Product[];
  orders: Order[];
  storeName: string;
}): Promise<RestockPlanResult> {
  const demandById = new Map<number, number>();
  for (const o of params.orders.slice(0, 60)) {
    if (o.status === "Cancelled" || o.status === "No-show") continue;
    for (const l of o.lines) {
      demandById.set(l.id, (demandById.get(l.id) || 0) + l.qty);
    }
  }

  const snapshot = params.products.map((p) => ({
    id: p.id,
    name: p.name,
    unit: p.unit,
    currentStock: amount(p, p.stock),
    rawStock: p.stock,
    looseKg: loose(p),
    recentSold: amount(p, demandById.get(p.id) || 0),
  }));

  const ai = getClient();
  if (ai) {
    try {
      const prompt = [
        `You are an inventory restock planner AI for Indian kirana store "${params.storeName}".`,
        `Recommend supplier restock quantities ONLY for items that are out of stock, low stock (<= 5 packs or <= 2 kg), or fast-moving.`,
        `Inventory & recent sales: ${JSON.stringify(snapshot)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              summary: { type: "string" },
              restock: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    productId: { type: "integer" },
                    productName: { type: "string" },
                    currentStock: { type: "string" },
                    recommendedAdd: { type: "string" },
                    priority: { type: "string", enum: ["High", "Medium", "Low"] },
                    reason: { type: "string" },
                  },
                  required: [
                    "productId",
                    "productName",
                    "currentStock",
                    "recommendedAdd",
                    "priority",
                    "reason",
                  ],
                },
              },
            },
            required: ["summary", "restock"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        const enriched = (Array.isArray(parsed.restock) ? parsed.restock.slice(0, 12) : []).map(
          (item: any) => {
            const p = params.products.find((x) => x.id === Number(item.productId));
            const recent = demandById.get(Number(item.productId)) || 0;
            const suggestedQtyNum = p
              ? loose(p)
                ? Math.max(5000, recent * 2)
                : Math.max(12, recent * 2)
              : 10;
            return {
              ...item,
              ...(p?.nameTe ? { nameTe: p.nameTe } : {}),
              unit: p?.unit || "1 pack",
              rawStock: p?.stock ?? 0,
              suggestedQtyNum,
              ...(p?.costPrice !== undefined ? { costPrice: p.costPrice } : {}),
            };
          },
        );
        return {
          engine: "Gemini Helium Restock Agent",
          summary: String(parsed.summary || "Restock recommendations ready."),
          restock: enriched,
        };
      }
    } catch {
      // Fallback below
    }
  }

  const restock: RestockPlanResult["restock"] = [];
  for (const p of params.products) {
    const lowThreshold = loose(p) ? 2000 : 5;
    const recent = demandById.get(p.id) || 0;
    if (p.stock === 0 || p.stock <= lowThreshold || recent > p.stock) {
      const priority: "High" | "Medium" | "Low" =
        p.stock === 0 ? "High" : p.stock <= lowThreshold / 2 ? "Medium" : "Low";
      const targetAdd = loose(p) ? Math.max(5000, recent * 2) : Math.max(12, recent * 2);
      restock.push({
        productId: p.id,
        productName: p.name,
        ...(p.nameTe ? { nameTe: p.nameTe } : {}),
        unit: p.unit,
        currentStock: amount(p, p.stock),
        rawStock: p.stock,
        recommendedAdd: amount(p, targetAdd),
        suggestedQtyNum: targetAdd,
        ...(p.costPrice !== undefined ? { costPrice: p.costPrice } : {}),
        priority,
        reason:
          p.stock === 0
            ? "Out of stock"
            : recent > 0
              ? `Sold ${amount(p, recent)} recently with ${amount(p, p.stock)} left`
              : "Below safe shelf level",
      });
    }
  }
  return {
    engine: "Inventory Heuristic Planner",
    summary: restock.length
      ? `${restock.length} product(s) need supplier restock soon.`
      : "All items are well stocked right now.",
    restock,
  };
}

export type TicketTriageResult = {
  engine: string;
  draftReply: string;
  suggestedAction: "reply" | "review" | "resolve" | "message_merchant";
};

export async function runSupportTriageAgent(params: {
  ticket: SupportTicket;
  linkedOrder?: Order;
  actorRole: "Merchant" | "Admin";
  storeName: string;
}): Promise<TicketTriageResult> {
  const context = {
    actorRole: params.actorRole,
    storeName: params.storeName,
    ticketId: params.ticket.id,
    status: params.ticket.status,
    subject: params.ticket.subject,
    message: params.ticket.message,
    disputeReason: params.ticket.disputeReason,
    messages: params.ticket.messages || [],
    linkedOrder: params.linkedOrder
      ? {
          id: params.linkedOrder.id,
          status: params.linkedOrder.status,
          total: money(params.linkedOrder.total),
          paid: money(params.linkedOrder.paid),
          method: params.linkedOrder.method,
          upiRef: params.linkedOrder.upiRef,
          reason: params.linkedOrder.reason,
        }
      : null,
  };

  const ai = getClient();
  if (ai) {
    try {
      const prompt = [
        `You are a concise, polite support copilot for ${params.actorRole} at "${params.storeName}".`,
        `Draft a clear 1–2 sentence reply based ONLY on the facts provided (never invent refunds or order IDs). Keep it <= 220 characters.`,
        `Context: ${JSON.stringify(context)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              draftReply: { type: "string" },
              suggestedAction: {
                type: "string",
                enum: ["reply", "review", "resolve", "message_merchant"],
              },
            },
            required: ["draftReply", "suggestedAction"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          engine: "Gemini Helium Support Agent",
          draftReply: String(parsed.draftReply || "").slice(0, 240),
          suggestedAction: parsed.suggestedAction || "reply",
        };
      }
    } catch {
      // Fall back to factual template
    }
  }

  const ordText = params.linkedOrder
    ? ` Order #${params.linkedOrder.id} is ${params.linkedOrder.status} (${params.linkedOrder.method}, ${params.linkedOrder.paid ? "Paid " + money(params.linkedOrder.paid) : "Unpaid"}).`
    : "";
  const draftReply =
    params.actorRole === "Admin"
      ? `Hi, Admin is reviewing your dispute on #${params.ticket.id}.${ordText} Please share any UPI ref or extra detail if needed.`
      : `Hi, ${params.storeName} received #${params.ticket.id}.${ordText} We are checking this now and will update you shortly.`;

  return {
    engine: "Factual Triage Draft",
    draftReply: draftReply.slice(0, 240),
    suggestedAction:
      params.actorRole === "Admin" && params.ticket.status === "Disputed"
        ? "message_merchant"
        : "review",
  };
}

export type PricingCopilotProposal = {
  productId: number;
  productName: string;
  unit: string;
  currentStock: number;
  currentCost?: number;
  proposedCost: number;
  wacCost?: number;
  currentPrice: number;
  proposedPrice: number;
  competitivePrice: number;
  currentMrp?: number;
  mrpPrice?: number;
  mrpChanged: boolean;
  mrpChangeDirection?: "increase" | "decrease";
  parsedQty?: number;
  profitPaise: number;
  markupPct?: number;
  marginPct?: number;
  heldByFloor: boolean;
  mrpSqueezed: boolean;
  belowCost: boolean;
  strategyLabel: string;
  reason: string;
};

export type PricingCopilotResult = {
  engine: string;
  summary: string;
  proposals: PricingCopilotProposal[];
  alerts: {
    productId: number;
    productName: string;
    severity: "High" | "Medium" | "Info";
    message: string;
  }[];
  unmatched: string[];
};

function inferRuleForProduct(p: Product): PricingRule {
  if (p.pricingRule && p.pricingRule.mode !== "manual") return p.pricingRule;
  const currentMarkup =
    p.costPrice && p.costPrice > 0
      ? priceMarkupPercent(p.costPrice, p.price)
      : undefined;
  return {
    mode: "markup_pct",
    targetValue:
      currentMarkup !== undefined && currentMarkup > 0
        ? Math.round(currentMarkup * 100) / 100
        : 5,
    holdOnDrop: p.pricingRule?.holdOnDrop ?? true,
    rounding: p.pricingRule?.rounding ?? (loose(p) ? "exact" : "nearest_1"),
    costBasis: p.pricingRule?.costBasis ?? "latest",
    minMarginPct: p.pricingRule?.minMarginPct ?? 3,
  };
}

function matchProductByLine(
  line: string,
  products: Product[],
): Product | undefined {
  const cleaned = line
    .replace(/\b(?:mrp|rate|cost|price|rs|inr|new|old|qty|pcs|packs?|pkts?|units?|box(?:es)?|bottles?|btls?|bags?|kg|kgs|gms?|grams?|ltr|ml)\b/gi, " ")
    .replace(/₹\s*\d+(?:\.\d+)?/g, " ")
    .replace(/\d+(?:\.\d+)?/g, " ")
    .replace(/[^a-zA-Z\u0C00-\u0C7F\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!cleaned) return undefined;

  let best: { p: Product; score: number } | undefined;
  const tokens = cleaned.split(/\s+/).filter((w) => w.length >= 2);
  for (const p of products) {
    if (!p.active) continue;
    const hay = (p.name + " " + p.aliases).toLowerCase();
    if (p.name.toLowerCase() === cleaned) return p;
    let score = 0;
    if (hay.includes(cleaned) && cleaned.length >= 3) score += 50;
    for (const tok of tokens) {
      if (tok.length >= 3 && hay.includes(tok)) score += 15;
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { p, score };
    }
  }
  return best && best.score >= 15 ? best.p : undefined;
}

function buildProposalForRate(params: {
  product: Product;
  newCostPaise: number;
  newMrpPaise?: number;
  parsedQty?: number;
  batches: InventoryBatch[];
  overrideHoldOnDrop?: boolean;
  noteSuffix?: string;
}): PricingCopilotProposal {
  const { product: p, newCostPaise, newMrpPaise, batches } = params;
  const wac = computeBatchWac(p.id, batches);
  const baseRule = inferRuleForProduct(p);
  const rule: PricingRule =
    params.overrideHoldOnDrop !== undefined
      ? { ...baseRule, holdOnDrop: params.overrideHoldOnDrop }
      : baseRule;

  const mrp = newMrpPaise ?? p.mrpPrice;
  const mrpChanged =
    p.mrpPrice !== undefined &&
    newMrpPaise !== undefined &&
    newMrpPaise !== p.mrpPrice;
  const mrpChangeDirection: PricingCopilotProposal["mrpChangeDirection"] =
    mrpChanged
      ? newMrpPaise! > p.mrpPrice!
        ? "increase"
        : "decrease"
      : undefined;
  const effectiveCost =
    rule.costBasis === "wac" && wac.wacCost !== undefined
      ? Math.round((wac.wacCost + newCostPaise) / 2)
      : newCostPaise;

  const calc = computeDynamicPrice({
    costPrice: effectiveCost,
    currentPrice: p.price,
    mrpPrice: mrp,
    looseKg: loose(p),
    rule,
  });

  const prevCost = p.costPrice;
  let reason = "";
  if (mrpChanged) {
    reason += `Printed MRP ${mrpChangeDirection === "increase" ? "increased" : "decreased"} ${money(p.mrpPrice!)} → ${money(newMrpPaise!)}. Launch new ${money(newMrpPaise!)} SKU & mark old ${money(p.mrpPrice!)} SKU inactive. `;
  }
  if (prevCost !== undefined && newCostPaise < prevCost && calc.heldByFloor) {
    reason += `Cost dropped ${money(prevCost)} → ${money(newCostPaise)}. Sticky rule holds ${money(calc.finalPrice)} (+${money(calc.profitPaise)} profit); competitive price would be ${money(calc.competitivePrice)}.`;
  } else if (prevCost !== undefined && newCostPaise > prevCost) {
    reason += `Cost rose ${money(prevCost)} → ${money(newCostPaise)}. Target ${formatPricingRule(rule)} adjusts price ${money(p.price)} → ${money(calc.finalPrice)}.`;
  } else {
    reason += `Cost ${money(newCostPaise)} · ${formatPricingRule(rule)} → ${money(calc.finalPrice)} (${money(calc.profitPaise)} profit).`;
  }
  if (calc.clampedByMrp && mrp) {
    reason += ` Capped at MRP ${money(mrp)} (margin ${calc.marginPct?.toFixed(1) ?? "0"}%).`;
  }
  if (params.noteSuffix) {
    reason += ` ${params.noteSuffix}`;
  }

  return {
    productId: p.id,
    productName: p.name,
    unit: p.unit,
    currentStock: p.stock,
    currentCost: prevCost,
    proposedCost: newCostPaise,
    wacCost: wac.wacCost,
    currentPrice: p.price,
    proposedPrice: calc.finalPrice,
    competitivePrice: calc.competitivePrice,
    currentMrp: p.mrpPrice,
    mrpPrice: mrp,
    mrpChanged,
    ...(mrpChangeDirection ? { mrpChangeDirection } : {}),
    ...(params.parsedQty && params.parsedQty > 0 ? { parsedQty: params.parsedQty } : {}),
    profitPaise: calc.profitPaise,
    markupPct: calc.markupPct,
    marginPct: calc.marginPct,
    heldByFloor: calc.heldByFloor,
    mrpSqueezed: calc.mrpSqueezed,
    belowCost: calc.belowCost,
    strategyLabel: formatPricingRule(rule),
    reason: reason.trim(),
  };
}

export async function runPricingCopilotAgent(params: {
  dealerMessage?: string;
  products: Product[];
  batches: InventoryBatch[];
  orders: Order[];
  storeName: string;
}): Promise<PricingCopilotResult> {
  const dealerText = String(params.dealerMessage || "").trim().slice(0, 3000);
  const proposals: PricingCopilotProposal[] = [];
  const unmatched: string[] = [];
  const alerts: PricingCopilotResult["alerts"] = [];
  let engine = "Dynamic Margin Engine";
  let summary = "";

  // Portfolio-wide margin, squeeze, and expiry diagnostics
  const now = Date.now();
  const nearExpiryByProduct = new Map<number, InventoryBatch>();
  for (const b of params.batches) {
    if (b.remainingQty <= 0) continue;
    const expMs = Date.parse(b.expiryDate);
    if (Number.isFinite(expMs) && expMs - now <= 14 * 86400000) {
      const prev = nearExpiryByProduct.get(b.productId);
      if (!prev || Date.parse(b.expiryDate) < Date.parse(prev.expiryDate)) {
        nearExpiryByProduct.set(b.productId, b);
      }
    }
  }

  for (const p of params.products) {
    if (!p.active) continue;
    if (p.costPrice !== undefined && p.costPrice > 0) {
      const margin = grossMarginPercent(p.costPrice, p.price) ?? 0;
      const minAcceptable = p.pricingRule?.minMarginPct ?? 3;
      if (p.price < p.costPrice) {
        alerts.push({
          productId: p.id,
          productName: p.name,
          severity: "High",
          message: `Selling below cost (${money(p.price)} < cost ${money(p.costPrice)}). Loss of ${money(p.costPrice - p.price)} per ${p.unit}.`,
        });
      } else if (margin < minAcceptable) {
        alerts.push({
          productId: p.id,
          productName: p.name,
          severity: "Medium",
          message: `Thin margin (${margin.toFixed(1)}%, profit ${money(p.price - p.costPrice)}) — ${p.mrpPrice && p.price >= p.mrpPrice ? "squeezed by MRP " + money(p.mrpPrice) : "consider adjusting price"}.`,
        });
      }
    }
    const expBatch = nearExpiryByProduct.get(p.id);
    if (expBatch) {
      alerts.push({
        productId: p.id,
        productName: p.name,
        severity: "Medium",
        message: `Batch ${expBatch.batchCode} expires ${expBatch.expiryDate} (${expBatch.remainingQty} left @ cost ${money(expBatch.costPrice)}). Consider a quick clearance price.`,
      });
    }
  }

  if (dealerText) {
    let parsedEntries: {
      productId: number;
      costInr: number;
      mrpInr?: number;
      qty?: number;
      note?: string;
    }[] = [];

    const ai = getClient();
    if (ai) {
      try {
        const catalogSnap = params.products
          .filter((p) => p.active)
          .map((p) => ({
            id: p.id,
            name: p.name,
            unit: p.unit,
            aliases: p.aliases,
            currentStock: p.stock,
            packSpec: p.packSpec,
            currentCostRs: p.costPrice ? Number((p.costPrice / 100).toFixed(2)) : null,
            currentSellRs: Number((p.price / 100).toFixed(2)),
            mrpRs: p.mrpPrice ? Number((p.mrpPrice / 100).toFixed(2)) : null,
          }));
        const prompt = [
          `You are a kirana merchant inventory & pricing assistant for "${params.storeName}".`,
          `Extract EVERY dealer receipt / rate-bill line matching an active Catalog SKU below.`,
          `For each matched product return: productId, costInr (if receipt only lists stock quantity without a new cost rate, reuse currentCostRs or 0), mrpInr (if printed MRP appears), and qty = TOTAL retail pieces (or grams for looseKg=true) received as EXTRA stock to ADD on top of currentStock (e.g. if receipt says "1 case 12 pcs" return qty=12; if "2 cases" and SKU packSpec has 12 pcs/case return qty=24; if "4 + 12 extra" return qty=12; note the case breakdown in note).`,
          `Do NOT invent prices or products not present in the message.`,
          `Catalog: ${JSON.stringify(catalogSnap)}`,
          `Dealer rate/receipt text: ${JSON.stringify(dealerText)}`,
        ].join("\n");

        const interaction = await ai.interactions.create({
          model: AGENT_MODEL,
          input: prompt,
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                summary: { type: "string" },
                updates: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      productId: { type: "integer" },
                      costInr: { type: "number" },
                      mrpInr: { type: "number" },
                      qty: { type: "number" },
                      note: { type: "string" },
                    },
                    required: ["productId", "costInr"],
                  },
                },
                unmatched: {
                  type: "array",
                  items: { type: "string" },
                },
              },
              required: ["summary", "updates", "unmatched"],
            },
          },
        });
        const raw = interaction.output_text;
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed.updates)) {
            parsedEntries = parsed.updates;
            if (Array.isArray(parsed.unmatched)) {
              unmatched.push(...parsed.unmatched.map(String).slice(0, 15));
            }
            summary = String(parsed.summary || "");
            engine = "Gemini Helium Pricing Copilot";
          }
        }
      } catch {
        // Fall through cleanly to deterministic rate parser
      }
    }

    if (!parsedEntries.length) {
      const lines = dealerText
        .split(/[\n,;]+/)
        .map((x) => x.trim())
        .filter(Boolean);
      for (const line of lines) {
        const mrpMatch = line.match(
          /\bm\.?\s*r\.?\s*p\.?\s*[:.\-]?\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d{1,2})?)/i,
        );
        let workingLine = mrpMatch ? line.replace(mrpMatch[0], " ") : line;

        let rawQty: number | undefined;
        let qtyUnit = "";
        let explicitCaseNote = "";
        const caseMultiMatch = workingLine.match(
          /\b(\d+(?:\.\d+)?)\s*(cases?|cartons?|boxes?|sheets?)\s*(?:of|x|\(|@|:|-)?\s*(\d+)\s*(?:pcs?|packs?|pkts?|btls?|bottles?|pouches?|units?)?\)?/i,
        );
        if (caseMultiMatch) {
          const casesN = Number(caseMultiMatch[1]);
          const perCase = Number(caseMultiMatch[3]);
          rawQty = casesN * perCase;
          qtyUnit = "pcs";
          explicitCaseNote = `(${casesN} ${caseMultiMatch[2]} × ${perCase} = ${rawQty} pcs)`;
          workingLine = workingLine.replace(caseMultiMatch[0], " ");
        } else {
          const qtyUnitMatch = workingLine.match(
            /\b(?:x\s*)?(\d+(?:\.\d+)?)\s*(pcs?|packs?|pkts?|units?|cases?|cartons?|box(?:es)?|bottles?|btls?|bags?|kgs?|gms?|grams?|g|kg)\b/i,
          ) || workingLine.match(/\bqty\s*[:.\-]?\s*(\d+(?:\.\d+)?)\b/i);
          if (qtyUnitMatch) {
            rawQty = Number(qtyUnitMatch[1]);
            qtyUnit = (qtyUnitMatch[2] || "").toLowerCase();
            workingLine = workingLine.replace(qtyUnitMatch[0], " ");
          }
        }

        const strippedForCost = workingLine;
        const costMatch =
          strippedForCost.match(
            /(?:₹|rs\.?|rate|cost|@)\s*[:.\-]?\s*(\d+(?:\.\d{1,2})?)/i,
          ) ||
          strippedForCost.match(
            /(?:^|\s)(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*$/i,
          );

        const prod = matchProductByLine(strippedForCost, params.products);
        const costVal = costMatch ? Number(costMatch[1]) : 0;
        const mrpVal = mrpMatch ? Number(mrpMatch[1]) : undefined;
        let parsedQty: number | undefined;
        if (prod && rawQty && Number.isFinite(rawQty) && rawQty > 0) {
          if (/^(case|cases|carton|cartons|box|boxes)$/.test(qtyUnit) && prod.packSpec) {
            const perCase = prod.packSpec.packsPerCase * (prod.packSpec.itemsPerPack || 1);
            parsedQty = Math.round(rawQty * perCase);
            explicitCaseNote = `(${rawQty} ${qtyUnit} × ${perCase} = ${parsedQty} pcs)`;
          } else {
            parsedQty = loose(prod)
              ? /^g/i.test(qtyUnit)
                ? Math.round(rawQty)
                : Math.round(rawQty * 1000)
              : Math.round(rawQty);
          }
        }
        const effectiveCostInr =
          Number.isFinite(costVal) && costVal > 0
            ? costVal
            : prod?.costPrice
              ? prod.costPrice / 100
              : 0;
        if (prod && (effectiveCostInr > 0 || (parsedQty && parsedQty > 0))) {
          parsedEntries.push({
            productId: prod.id,
            costInr:
              effectiveCostInr > 0
                ? effectiveCostInr
                : Number((prod.price / 100).toFixed(2)),
            ...(mrpVal && mrpVal > 0 ? { mrpInr: mrpVal } : {}),
            ...(parsedQty ? { qty: parsedQty } : {}),
            ...(explicitCaseNote ? { note: `Receipt extra stock ${explicitCaseNote}` } : {}),
          });
        } else {
          unmatched.push(line);
        }
      }
      engine = "Deterministic Rate & Margin Engine";
    }

    const seenIds = new Set<number>();
    for (const entry of parsedEntries) {
      const p = params.products.find((x) => x.id === Number(entry.productId));
      if (!p || !p.active || seenIds.has(p.id)) continue;
      seenIds.add(p.id);
      const rawCostNum = Number(entry.costInr);
      const costPaise =
        Number.isFinite(rawCostNum) && rawCostNum > 0
          ? Math.round(rawCostNum * 100)
          : p.costPrice && p.costPrice > 0
            ? p.costPrice
            : p.price;
      if (!Number.isFinite(costPaise) || costPaise <= 0) continue;
      const mrpPaise =
        entry.mrpInr && Number(entry.mrpInr) > 0
          ? Math.round(Number(entry.mrpInr) * 100)
          : undefined;
      const qtyVal =
        entry.qty && Number(entry.qty) > 0 ? Math.round(Number(entry.qty)) : undefined;
      proposals.push(
        buildProposalForRate({
          product: p,
          newCostPaise: costPaise,
          newMrpPaise: mrpPaise,
          parsedQty: qtyVal,
          batches: params.batches,
          noteSuffix: entry.note,
        }),
      );
    }

    if (!summary) {
      const rises = proposals.filter((x) => x.proposedPrice > x.currentPrice).length;
      const held = proposals.filter((x) => x.heldByFloor).length;
      const mrpShifts = proposals.filter((x) => x.mrpChanged).length;
      summary = proposals.length
        ? `Analyzed ${proposals.length} dealer rate update(s): ${rises} price hike(s), ${held} held steady${mrpShifts ? `, ${mrpShifts} printed MRP change(s) flagged for new SKU launch` : ""}.`
        : "No matching products found in that rate text. Check product names or amounts.";
    }
  } else {
    // Store-wide margin & expiry optimization pass when no dealer text is supplied
    for (const p of params.products) {
      if (!p.active) continue;
      const expBatch = nearExpiryByProduct.get(p.id);
      if (expBatch && p.price > expBatch.costPrice) {
        const clearancePrice = Math.max(
          loose(p) ? 500 : 100,
          Math.min(
            p.price,
            Math.round((expBatch.costPrice * 1.02) / 100) * 100,
          ),
        );
        if (clearancePrice < p.price) {
          proposals.push({
            productId: p.id,
            productName: p.name,
            unit: p.unit,
            currentStock: p.stock,
            currentCost: p.costPrice ?? expBatch.costPrice,
            proposedCost: p.costPrice ?? expBatch.costPrice,
            currentPrice: p.price,
            proposedPrice: clearancePrice,
            competitivePrice: clearancePrice,
            mrpPrice: p.mrpPrice,
            mrpChanged: false,
            profitPaise: clearancePrice - expBatch.costPrice,
            markupPct: priceMarkupPercent(expBatch.costPrice, clearancePrice),
            marginPct: grossMarginPercent(expBatch.costPrice, clearancePrice),
            heldByFloor: false,
            mrpSqueezed: false,
            belowCost: false,
            strategyLabel: "Expiry Clearance",
            reason: `Batch ${expBatch.batchCode} expires ${expBatch.expiryDate}. Markdown ${money(p.price)} → ${money(clearancePrice)} keeps +2% above cost to avoid wastage.`,
          });
          continue;
        }
      }

      if (p.costPrice && p.costPrice > 0) {
        if (p.pricingRule && p.pricingRule.mode !== "manual") {
          const prop = buildProposalForRate({
            product: p,
            newCostPaise: p.costPrice,
            batches: params.batches,
          });
          if (prop.proposedPrice !== prop.currentPrice || prop.mrpSqueezed) {
            proposals.push(prop);
          }
        } else if (p.price < p.costPrice) {
          const prop = buildProposalForRate({
            product: p,
            newCostPaise: p.costPrice,
            batches: params.batches,
            overrideHoldOnDrop: false,
            noteSuffix: "Fixes below-cost loss.",
          });
          proposals.push(prop);
        }
      }
    }
    summary = proposals.length
      ? `Found ${proposals.length} actionable pricing optimization(s) and ${alerts.length} margin/expiry alert(s).`
      : alerts.length
        ? `All active rule prices are aligned; ${alerts.length} margin or expiry item(s) flagged for review.`
        : "Your catalog margins and prices look healthy!";
  }

  return { engine, summary, proposals, alerts, unmatched };
}

export type SmartSearchResult = {
  engine: string;
  query: string;
  productIds: number[];
  explanation: string;
};

export async function runSmartSearchAgent(params: {
  query: string;
  products: Product[];
  storeName: string;
}): Promise<SmartSearchResult> {
  const q = String(params.query || "").trim().slice(0, 160);
  if (!q) {
    return {
      engine: "Bilingual Kirana Search",
      query: q,
      productIds: params.products.map((p) => p.id),
      explanation: "",
    };
  }

  const localRanked = params.products
    .map((p) => ({ p, score: scoreProductSearch(q, p) }))
    .filter((x) => x.score >= 32)
    .sort((a, b) => b.score - a.score);
  const localIds = localRanked.map((x) => x.p.id);

  const ai = getClient();
  if (ai) {
    try {
      const catalog = params.products.map((p) => ({
        id: p.id,
        name: p.name,
        nameTe: p.nameTe || "",
        aliases: p.aliases,
      }));
      const prompt = [
        `You are a bilingual Telugu & English kirana search agent for "${params.storeName}".`,
        `A user searched: ${JSON.stringify(q)} (may be Telugu script, Roman-Telugu with typos like "mentlulu", "jelakara", "beeyam pindi", "aavulu", "godhuma", or English).`,
        `Return ALL matching product IDs ranked best-first (e.g. "pindi" matches all flours: atta, maida, rice flour, ragi flour, besan; "godhuma" matches wheat/atta; "beeyam pindi" matches rice flour).`,
        `Catalog: ${JSON.stringify(catalog)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              productIds: { type: "array", items: { type: "integer" } },
              explanation: { type: "string" },
            },
            required: ["productIds", "explanation"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        const validSet = new Set(params.products.map((p) => p.id));
        const aiIds = Array.isArray(parsed.productIds)
          ? parsed.productIds.map(Number).filter((id: number) => validSet.has(id))
          : [];
        const merged = Array.from(new Set([...aiIds, ...localIds]));
        return {
          engine: "Gemini Bilingual Telugu/English Search",
          query: q,
          productIds: merged,
          explanation: String(
            parsed.explanation ||
              `Found ${merged.length} Telugu/English match(es) for "${q}".`,
          ).slice(0, 180),
        };
      }
    } catch {
      // Fall back cleanly to phonetic + lexicon matching
    }
  }

  return {
    engine: "Bilingual Phonetic & Telugu Index",
    query: q,
    productIds: localIds,
    explanation: localIds.length
      ? `Matched ${localIds.length} item(s) across English, Telugu, & phonetic aliases for "${q}".`
      : `No catalog matches for "${q}". You can request this item or add it to inventory.`,
  };
}

export type CatalogIndexInputItem = {
  id: number;
  name: string;
  nameTe?: string;
  aliases: string;
  unit?: string;
  category?: string;
  productType?: string;
  imageDataUrl?: string;
};

export type CatalogIndexItem = {
  id: number;
  nameTe?: string;
  aliases: string;
};

function sanitizeTeluguName(raw: string): string {
  const s = String(raw || "").trim();
  if (!/[\u0C00-\u0C7F]/.test(s)) return "";
  // Strip any stray Kannada characters (\u0C80-\u0CFF) or non-Telugu glyphs
  const cleaned = s
    .replace(/[\u0C80-\u0CFF]+/g, "")
    .replace(/[^\u0C00-\u0C7Fa-zA-Z0-9\s/()\-·]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return /[\u0C00-\u0C7F]/.test(cleaned) ? cleaned.slice(0, 60) : "";
}

async function runCatalogIndexBatch(
  aiBeta: GoogleGenAI,
  batch: CatalogIndexInputItem[],
  storeName: string,
): Promise<{ engine: string; items: CatalogIndexItem[] } | undefined> {
  const payloadItems = batch.map((p, idx) => ({
    id: p.id,
    name: p.name,
    ...(p.unit ? { unit: p.unit } : {}),
    ...(p.category ? { category: p.category } : {}),
    ...(p.productType ? { productType: p.productType } : {}),
    ...(p.nameTe ? { currentNameTe: p.nameTe } : {}),
    ...(p.aliases ? { currentAliases: p.aliases.slice(0, 120) } : {}),
    ...(p.imageDataUrl ? { imageRef: `image_${idx}` } : {}),
  }));

  const parts: any[] = [
    {
      text: [
        `You are an expert Andhra/Telangana Telugu + English kirana catalog indexer for "${storeName}".`,
        `Compare BOTH each product's English name/unit/category/currentNameTe AND its attached product picture (if imageRef is present).`,
        `Rules for EVERY item:`,
        `- Produce an authentic, product-specific Telugu kirana name in PURE Telugu script ONLY (no Kannada/Hindi characters, no plain English-only nameTe).`,
        `- Fix ANY wrong currentNameTe after inspecting the product photo + English name (for example: if image & name show Almond Hair Oil -> "బాదం తల నూనె"; Parachute Coconut Hair Oil -> "పారాచూట్ కొబ్బరి నూనె"; Heartiva Rice Bran Oil -> "హార్టివా రైస్ బ్రాన్ వంట నూనె"; Yoga Bar Millet Muesli -> "యోగా బార్ మిల్లెట్ ముఎస్లీ"; Sensodyne Fresh Gel/Mint -> "సెన్సోడైన్ టూత్ పేస్ట్").`,
        `- NEVER label hair oil, coconut oil, toothpaste, soaps, snacks, or muesli as "వంట నూనె" (cooking oil).`,
        `- aliases: space-separated English synonyms, Roman-Telugu phonetic spellings (e.g. kobbari nune, badam thala nune, mentlulu/mentulu, jelakara/jeelakarra, beeyam/biyyam, aavalu/aavulu), and Telugu script.`,
        `Items: ${JSON.stringify(payloadItems)}`,
        `Return strict JSON ONLY matching {"items":[{"id":number,"nameTe":string,"aliases":string}]}.`,
      ].join("\n"),
    },
  ];

  batch.forEach((p, idx) => {
    if (!p.imageDataUrl) return;
    const m = p.imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!m) return;
    parts.push({ text: `Image for imageRef=image_${idx} (id=${p.id}, "${p.name}"):` });
    parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
  });

  const models = process.env.GEMINI_INDEX_MODEL
    ? [process.env.GEMINI_INDEX_MODEL, "gemini-3.1-flash-lite-preview", "gemini-3-flash-preview"]
    : ["gemini-3.1-flash-lite-preview", "gemini-3-flash-preview", "gemini-3.5-flash-lite"];

  for (const model of [...new Set(models)]) {
    try {
      const res = await Promise.race([
        aiBeta.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: {
            responseMimeType: "application/json",
            temperature: 0.1,
            thinkingConfig: { thinkingLevel: "minimal" as any },
          },
        }),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error("timeout")), 6500),
        ),
      ]);
      const rawText = String(res?.text || "");
      if (!rawText) continue;
      const cleaned = rawText
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/```\s*$/, "")
        .trim();
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      const parsed = JSON.parse(
        start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned,
      );
      if (!Array.isArray(parsed.items)) continue;
      const items: CatalogIndexItem[] = batch.map((orig) => {
        const row =
          parsed.items.find((r: any) => Number(r?.id) === orig.id) ||
          (batch.length === 1 ? parsed.items[0] : undefined);
        const aiTe = row ? sanitizeTeluguName(row.nameTe) : "";
        const mergedAliases = [
          orig.aliases.replace(/వంట నూనె/g, "").trim(),
          String(row?.aliases || ""),
          aiTe,
        ]
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 220);
        // Preserve AI's nuanced product-specific Telugu name cleanly!
        if (aiTe) {
          return {
            id: orig.id,
            nameTe: aiTe,
            aliases: mergedAliases,
          };
        }
        const fallback = autoEnrichProductAliases(orig.name, orig.aliases, orig.nameTe);
        return {
          id: orig.id,
          ...(fallback.nameTe ? { nameTe: fallback.nameTe } : {}),
          aliases: fallback.aliases,
        };
      });
      return { engine: `Gemini Multimodal Telugu AI (${model})`, items };
    } catch {
      // try next active Gemini model
    }
  }
  return undefined;
}

export async function runCatalogIndexAgent(params: {
  products: CatalogIndexInputItem[];
  storeName: string;
}): Promise<{ engine: string; items: CatalogIndexItem[] }> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (apiKey && params.products.length > 0) {
    const aiBeta = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: "v1beta" },
    });
    const hasImages = params.products.some((p) => Boolean(p.imageDataUrl));
    const chunkSize = hasImages ? 8 : 30;
    const allItems: CatalogIndexItem[] = [];
    let chosenEngine = "";
    let allSucceeded = true;

    for (let i = 0; i < params.products.length; i += chunkSize) {
      const slice = params.products.slice(i, i + chunkSize);
      const res = await runCatalogIndexBatch(aiBeta, slice, params.storeName);
      if (!res) {
        allSucceeded = false;
        break;
      }
      chosenEngine = res.engine;
      allItems.push(...res.items);
    }

    if (allSucceeded && allItems.length > 0) {
      return { engine: chosenEngine, items: allItems };
    }
  }

  const items: CatalogIndexItem[] = params.products.map((p) => {
    const enriched = autoEnrichProductAliases(p.name, p.aliases, p.nameTe);
    return {
      id: p.id,
      ...(enriched.nameTe ? { nameTe: enriched.nameTe } : {}),
      aliases: enriched.aliases,
    };
  });
  return { engine: "Kirana Telugu-English Lexicon Indexer", items };
}

export type SubstituteCandidate = {
  productId: number;
  productName: string;
  nameTe?: string;
  unit: string;
  price: number;
  availableStock: number;
  suggestedQty: number;
  lineTotal: number;
  deltaPaise: number;
  reason: string;
};

export type SubstitutionAgentResult = {
  engine: string;
  summary: string;
  substitutes: SubstituteCandidate[];
};

/**
 * Ranks best in-stock substitute products when an ordered item is unavailable during packing.
 */
export async function runSubstitutionAgent(params: {
  missingProductId: number;
  missingName?: string;
  missingUnit?: string;
  missingCat?: number;
  desiredQty: number;
  products: Product[];
  excludeIds?: number[];
  storeName: string;
}): Promise<SubstitutionAgentResult> {
  const missingProd = params.products.find(
    (p) => p.id === Number(params.missingProductId),
  );
  const missingName = str(
    params.missingName || missingProd?.name || "Item",
    90,
  );
  const missingUnit = String(
    params.missingUnit || missingProd?.unit || "",
  ).trim();
  const missingCat = params.missingCat ?? missingProd?.cat;
  const missingLoose = missingProd
    ? loose(missingProd)
    : /\bkg\b/i.test(missingUnit);
  const desiredQty = Math.max(
    missingLoose ? 250 : 1,
    Math.round(Number(params.desiredQty) || (missingLoose ? 500 : 1)),
  );
  const origLineTotal = missingProd
    ? cost(missingProd, desiredQty)
    : 0;
  const exclude = new Set<number>([
    Number(params.missingProductId),
    ...(params.excludeIds || []).map(Number),
  ]);

  const candidates = params.products
    .filter((p) => p.active && p.stock > 0 && !exclude.has(p.id))
    .map((p) => {
      const sameCat = missingCat !== undefined && p.cat === missingCat;
      const sameMeasure = loose(p) === missingLoose;
      const textSim = scoreProductSearch(missingName, p);
      const suggestedQty = Math.min(
        p.stock,
        loose(p)
          ? Math.max(250, missingLoose ? desiredQty : 500)
          : Math.max(1, missingLoose ? 1 : desiredQty),
      );
      const lineTotal = cost(p, suggestedQty);
      let priceProximity = 0;
      if (origLineTotal > 0 && lineTotal > 0) {
        const ratio = Math.min(lineTotal, origLineTotal) / Math.max(lineTotal, origLineTotal);
        priceProximity = Math.round(ratio * 24);
      }
      const score =
        (sameCat ? 48 : 0) +
        (sameMeasure ? 20 : 0) +
        Math.round(textSim * 0.4) +
        priceProximity;
      return {
        p,
        sameCat,
        sameMeasure,
        textSim,
        suggestedQty,
        lineTotal,
        deltaPaise: origLineTotal > 0 ? lineTotal - origLineTotal : 0,
        score,
      };
    })
    .sort((a, b) => b.score - a.score);

  const deterministicTop = candidates.slice(0, 4).map((c) => {
    const te = productTeluguLabel(c.p);
    const deltaLabel =
      c.deltaPaise === 0
        ? "same price"
        : c.deltaPaise > 0
          ? `+${money(c.deltaPaise)} more`
          : `${money(Math.abs(c.deltaPaise))} cheaper`;
    const reasonParts: string[] = [];
    if (c.sameCat) reasonParts.push("Same category");
    if (c.textSim >= 40) reasonParts.push("Closest match");
    reasonParts.push(deltaLabel);
    return {
      productId: c.p.id,
      productName: c.p.name,
      ...(te ? { nameTe: te } : {}),
      unit: c.p.unit,
      price: c.p.price,
      availableStock: c.p.stock,
      suggestedQty: c.suggestedQty,
      lineTotal: c.lineTotal,
      deltaPaise: c.deltaPaise,
      reason: reasonParts.join(" · "),
    };
  });

  const ai = getClient();
  if (ai && candidates.length > 0) {
    try {
      const shortlist = candidates.slice(0, 12).map((c) => ({
        productId: c.p.id,
        name: c.p.name,
        nameTe: productTeluguLabel(c.p) || "",
        unit: c.p.unit,
        priceRs: Number((c.p.price / 100).toFixed(2)),
        availableStock: c.p.stock,
        suggestedQty: c.suggestedQty,
        deltaRs: Number((c.deltaPaise / 100).toFixed(2)),
      }));
      const prompt = [
        `You are a kirana shop packing substitute assistant for "${params.storeName}".`,
        `Out of stock item: "${missingName}" (${missingUnit || "pack"}, qty ${desiredQty}).`,
        `Pick up to 3 best replacement options from Shortlist ONLY, explaining why in <= 55 chars.`,
        `Shortlist: ${JSON.stringify(shortlist)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              summary: { type: "string" },
              picks: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    productId: { type: "integer" },
                    reason: { type: "string" },
                  },
                  required: ["productId", "reason"],
                },
              },
            },
            required: ["summary", "picks"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        const byId = new Map(candidates.map((c) => [c.p.id, c]));
        const ranked: SubstituteCandidate[] = [];
        for (const pick of parsed.picks || []) {
          const hit = byId.get(Number(pick.productId));
          if (!hit || ranked.some((x) => x.productId === hit.p.id)) continue;
          const te = productTeluguLabel(hit.p);
          ranked.push({
            productId: hit.p.id,
            productName: hit.p.name,
            ...(te ? { nameTe: te } : {}),
            unit: hit.p.unit,
            price: hit.p.price,
            availableStock: hit.p.stock,
            suggestedQty: hit.suggestedQty,
            lineTotal: hit.lineTotal,
            deltaPaise: hit.deltaPaise,
            reason: String(pick.reason || "Recommended substitute").slice(0, 70),
          });
        }
        if (ranked.length > 0) {
          return {
            engine: "Gemini Smart Substitute Agent",
            summary: String(
              parsed.summary ||
                `Top ${ranked.length} in-stock substitute(s) for ${missingName}.`,
            ).slice(0, 160),
            substitutes: ranked.slice(0, 4),
          };
        }
      }
    } catch {
      // Fall back to deterministic ranking
    }
  }

  return {
    engine: "Smart Category & Price Substitute Engine",
    summary: deterministicTop.length
      ? `Found ${deterministicTop.length} closest stocked replacement(s) for ${missingName}.`
      : `No alternate in-stock items available to replace ${missingName}.`,
    substitutes: deterministicTop,
  };
}

export type QuoteBuilderMatchedLine = {
  id: number;
  name: string;
  nameTe?: string;
  unit: string;
  price: number;
  qty: number;
  lineTotal: number;
  sourceLine: string;
};

export type QuoteBuilderUnmatchedLine = {
  raw: string;
  substituteId?: number;
  substituteName?: string;
  substitutePrice?: number;
  reason: string;
};

export type QuoteBuilderResult = {
  engine: string;
  summary: string;
  lines: QuoteBuilderMatchedLine[];
  unmatched: QuoteBuilderUnmatchedLine[];
};

/**
 * Converts messy Telugu/English shopping list text into a ready-to-send quote basket.
 */
export async function runQuoteBuilderAgent(params: {
  note: string;
  products: Product[];
  storeName: string;
}): Promise<QuoteBuilderResult> {
  const noteText = String(params.note || "").trim().slice(0, 5000);
  if (!noteText) {
    return {
      engine: "AI List-to-Quote Copilot",
      summary: "List text is empty.",
      lines: [],
      unmatched: [],
    };
  }

  const activeProducts = params.products.filter((p) => p.active);
  const catalog = activeProducts.map((p) => ({
    id: p.id,
    name: p.name,
    nameTe: productTeluguLabel(p) || "",
    unit: p.unit,
    looseKg: loose(p),
    availableStock: p.stock,
    priceRs: Number((p.price / 100).toFixed(2)),
    aliases: p.aliases,
  }));

  const ai = getClient();
  if (ai) {
    try {
      const prompt = [
        `You are an expert Indian kirana quote builder for "${params.storeName}".`,
        `Convert this customer shopping list (English, Telugu script, or Roman-Telugu like "pindi", "godhuma", "beeyam pindi", "aavulu", "mentlulu", "jelakara", "bellam", "half kg") into exact available store items.`,
        `Rules:`,
        `- Only pick items with availableStock > 0.`,
        `- If looseKg=true, qty MUST be integer grams (e.g. half kg = 500, 1 kg = 1000, 250g = 250) and <= availableStock.`,
        `- If looseKg=false, qty MUST be integer packs >= 1 and <= availableStock.`,
        `- For out-of-stock or ambiguous lines, put them in unmatched and optionally suggest a stocked substituteId.`,
        `Catalog: ${JSON.stringify(catalog)}`,
        `Customer list: ${JSON.stringify(noteText)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              summary: { type: "string" },
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "integer" },
                    qty: { type: "integer" },
                    sourceLine: { type: "string" },
                  },
                  required: ["id", "qty", "sourceLine"],
                },
              },
              unmatched: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    raw: { type: "string" },
                    substituteId: { type: "integer" },
                    reason: { type: "string" },
                  },
                  required: ["raw", "reason"],
                },
              },
            },
            required: ["summary", "items", "unmatched"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        const merged = new Map<number, { qty: number; sourceLine: string }>();
        for (const row of parsed.items || []) {
          const p = activeProducts.find((x) => x.id === Number(row.id));
          if (!p || p.stock <= 0) continue;
          const prev = merged.get(p.id)?.qty || 0;
          const q = Math.min(
            p.stock,
            Math.max(loose(p) ? 250 : 1, Math.round(Number(row.qty) || 0)),
          );
          if (q > 0) {
            merged.set(p.id, {
              qty: Math.min(p.stock, prev + q),
              sourceLine: String(row.sourceLine || p.name).slice(0, 80),
            });
          }
        }
        const lines: QuoteBuilderMatchedLine[] = [...merged.entries()].map(
          ([id, info]) => {
            const p = activeProducts.find((x) => x.id === id)!;
            const te = productTeluguLabel(p);
            return {
              id: p.id,
              name: p.name,
              ...(te ? { nameTe: te } : {}),
              unit: p.unit,
              price: p.price,
              qty: info.qty,
              lineTotal: cost(p, info.qty),
              sourceLine: info.sourceLine,
            };
          },
        );
        const unmatched: QuoteBuilderUnmatchedLine[] = [];
        for (const u of (parsed.unmatched || []).slice(0, 15)) {
          const sub = u.substituteId
            ? activeProducts.find((x) => x.id === Number(u.substituteId) && x.stock > 0)
            : undefined;
          unmatched.push({
            raw: String(u.raw || "").slice(0, 80),
            ...(sub
              ? {
                  substituteId: sub.id,
                  substituteName: sub.name,
                  substitutePrice: sub.price,
                }
              : {}),
            reason: String(u.reason || "Check manually").slice(0, 90),
          });
        }
        return {
          engine: "Gemini List-to-Quote Copilot",
          summary: String(
            parsed.summary || `Matched ${lines.length} in-stock item(s) for quote.`,
          ).slice(0, 180),
          lines,
          unmatched,
        };
      }
    } catch {
      // Fall through cleanly to deterministic bilingual quote builder
    }
  }

  // Deterministic bilingual quote builder fallback
  const rawSegments = noteText
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const byId = new Map<number, { qty: number; sourceLine: string }>();
  const unmatched: QuoteBuilderUnmatchedLine[] = [];

  for (const seg of rawSegments) {
    const low = seg.toLowerCase();
    const cleaned = low
      .replace(/\b(?:half|1\/2|ara)\s*(?:kg|kilo|ltr|liter|l)?\b/gi, " ")
      .replace(/\b\d+(?:\.\d+)?\s*(?:kg|kgs|kilo|g|gm|gms|gram|grams|ml|l|ltr|liter|pkts?|packs?|pcs?|nos?|x)?\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    const scored = activeProducts
      .map((p) => ({ p, score: scoreProductSearch(cleaned || low, p) }))
      .filter((x) => x.score >= 34)
      .sort((a, b) => b.score - a.score);

    const topScored = scored[0];
    const bestInStock =
      topScored && topScored.p.stock > 0
        ? topScored.p
        : topScored && topScored.score < 70
          ? scored.find((x) => x.p.stock > 0)?.p
          : undefined;
    const bestOut = !bestInStock ? topScored?.p : undefined;

    if (bestInStock) {
      let reqQty = loose(bestInStock) ? 500 : 1;
      const kgMatch = low.match(/(\d+(?:\.\d+)?)\s*(?:kg|kilo)/i);
      const gmMatch = low.match(/(\d+)\s*(?:g|gm|gms|gram)/i);
      const countMatch = low.match(/(?:^|\s)(\d+)\s*(?:pkts?|packs?|pcs?|nos?|bottles?|x)?\b/);
      if (loose(bestInStock)) {
        if (/\b(?:half|1\/2|ara)\b/i.test(low)) reqQty = 500;
        else if (/\b(?:quarter|1\/4|paavu)\b/i.test(low)) reqQty = 250;
        else if (kgMatch) reqQty = Math.round(Number(kgMatch[1]) * 1000);
        else if (gmMatch) reqQty = Math.round(Number(gmMatch[1]));
      } else if (countMatch) {
        reqQty = Math.max(1, Math.min(50, Math.round(Number(countMatch[1]))));
      }
      const capped = Math.min(bestInStock.stock, reqQty);
      if (capped > 0) {
        const prev = byId.get(bestInStock.id)?.qty || 0;
        byId.set(bestInStock.id, {
          qty: Math.min(bestInStock.stock, prev + capped),
          sourceLine: seg.slice(0, 80),
        });
        continue;
      }
    }

    const sub = bestOut
      ? activeProducts.find((x) => x.cat === bestOut.cat && x.stock > 0)
      : undefined;
    unmatched.push({
      raw: seg.slice(0, 80),
      ...(sub
        ? {
            substituteId: sub.id,
            substituteName: sub.name,
            substitutePrice: sub.price,
          }
        : {}),
      reason: bestOut
        ? `${bestOut.name} is out of stock`
        : "Not matched automatically — search or add item",
    });
  }

  const lines: QuoteBuilderMatchedLine[] = [...byId.entries()].map(
    ([id, info]) => {
      const p = activeProducts.find((x) => x.id === id)!;
      const te = productTeluguLabel(p);
      return {
        id: p.id,
        name: p.name,
        ...(te ? { nameTe: te } : {}),
        unit: p.unit,
        price: p.price,
        qty: info.qty,
        lineTotal: cost(p, info.qty),
        sourceLine: info.sourceLine,
      };
    },
  );

  return {
    engine: "Deterministic Bilingual Quote Builder",
    summary: lines.length
      ? `Matched ${lines.length} in-stock item(s)${unmatched.length ? ` (${unmatched.length} to review)` : ""}.`
      : "No automatic in-stock matches found — review items manually.",
    lines,
    unmatched,
  };
}

export type ExpiryClearanceDeal = {
  productId: number;
  productName: string;
  nameTe?: string;
  unit: string;
  batchCode?: string;
  expiryDate?: string;
  daysLeft?: number;
  remainingQty?: number;
  currentPrice: number;
  costPrice?: number;
  mrpPrice?: number;
  proposedPrice: number;
  discountPct: number;
  projectedProfitPaise?: number;
  urgency: "Critical" | "Soon" | "Slow";
  reason: string;
};

export type ExpiryClearanceResult = {
  engine: string;
  summary: string;
  deals: ExpiryClearanceDeal[];
};

/**
 * Finds batches expiring within 30 days and slow-moving excess stock, recommending
 * cost-aware clearance markdowns to recover capital before spoilage.
 */
export async function runExpiryClearanceAgent(params: {
  products: Product[];
  batches: InventoryBatch[];
  orders: Order[];
  storeName: string;
  now?: number;
}): Promise<ExpiryClearanceResult> {
  const now = params.now ?? Date.now();
  const cutoff30d = now - 30 * 86400000;
  const recentUnitsSold = new Map<number, number>();
  for (const o of params.orders) {
    if (o.status === "Cancelled" || o.created < cutoff30d) continue;
    for (const l of o.lines) {
      recentUnitsSold.set(l.id, (recentUnitsSold.get(l.id) || 0) + l.qty);
    }
  }

  const bestBatchByProduct = new Map<
    number,
    { batch: InventoryBatch; daysLeft: number }
  >();
  for (const b of params.batches) {
    if (b.remainingQty <= 0) continue;
    const ms = Date.parse(b.expiryDate);
    if (!Number.isFinite(ms)) continue;
    const daysLeft = Math.ceil((ms - now) / 86400000);
    if (daysLeft <= 30) {
      const prev = bestBatchByProduct.get(b.productId);
      if (!prev || daysLeft < prev.daysLeft) {
        bestBatchByProduct.set(b.productId, { batch: b, daysLeft });
      }
    }
  }

  const candidates: ExpiryClearanceDeal[] = [];
  for (const p of params.products) {
    if (!p.active || p.stock <= 0 || p.price <= 0) continue;
    const expInfo = bestBatchByProduct.get(p.id);
    const sold = recentUnitsSold.get(p.id) || 0;
    const isHighStockSlow =
      !expInfo &&
      (loose(p) ? p.stock >= 10000 && sold <= 1000 : p.stock >= 25 && sold <= 1);

    if (!expInfo && !isHighStockSlow) continue;

    const unitCost = expInfo?.batch.costPrice ?? p.costPrice;
    let urgency: "Critical" | "Soon" | "Slow" = "Slow";
    let targetCut = 0.1; // 10% default for slow movers
    if (expInfo) {
      if (expInfo.daysLeft <= 7) {
        urgency = "Critical";
        targetCut = 0.25;
      } else if (expInfo.daysLeft <= 15) {
        urgency = "Soon";
        targetCut = 0.15;
      } else {
        urgency = "Soon";
        targetCut = 0.1;
      }
    }

    let rawProposed = Math.round(p.price * (1 - targetCut));
    // Protect store cash recovery: stay >= costPrice (unless Critical <= 3 days to expire)
    const allowBelowCost = expInfo && expInfo.daysLeft <= 3;
    if (unitCost && unitCost > 0 && !allowBelowCost && rawProposed < unitCost) {
      rawProposed = Math.min(p.price, unitCost);
    }
    let proposedPrice = applyPriceRounding(
      Math.max(100, rawProposed),
      loose(p) ? "nearest_1" : "nearest_1",
    );
    if (p.mrpPrice && proposedPrice > p.mrpPrice) {
      proposedPrice = p.mrpPrice;
    }
    if (proposedPrice >= p.price) {
      // Cannot meaningfully discount without dipping below cost or rounding equal; step down ₹1 if room
      if (p.price - 100 >= (unitCost || 0)) proposedPrice = p.price - 100;
      else continue;
    }
    const discountPct = Math.round(((p.price - proposedPrice) / p.price) * 100);
    if (discountPct < 2) continue;

    const te = productTeluguLabel(p);
    candidates.push({
      productId: p.id,
      productName: p.name,
      ...(te ? { nameTe: te } : {}),
      unit: p.unit,
      ...(expInfo
        ? {
            batchCode: expInfo.batch.batchCode,
            expiryDate: expInfo.batch.expiryDate,
            daysLeft: expInfo.daysLeft,
            remainingQty: expInfo.batch.remainingQty,
          }
        : {}),
      currentPrice: p.price,
      ...(unitCost ? { costPrice: unitCost } : {}),
      ...(p.mrpPrice ? { mrpPrice: p.mrpPrice } : {}),
      proposedPrice,
      discountPct,
      ...(unitCost ? { projectedProfitPaise: proposedPrice - unitCost } : {}),
      urgency,
      reason: expInfo
        ? expInfo.daysLeft <= 0
          ? `Batch ${expInfo.batch.batchCode} expires today — urgent ${discountPct}% clearance`
          : `Batch ${expInfo.batch.batchCode} expires in ${expInfo.daysLeft}d (${discountPct}% off)`
        : `High stock (${amount(p, p.stock)}) with low 30d demand — ${discountPct}% promo`,
    });
  }

  const orderRank = { Critical: 0, Soon: 1, Slow: 2 };
  candidates.sort(
    (a, b) =>
      orderRank[a.urgency] - orderRank[b.urgency] ||
      (a.daysLeft ?? 999) - (b.daysLeft ?? 999),
  );
  const topDeals = candidates.slice(0, 12);

  const ai = getClient();
  if (ai && topDeals.length > 0) {
    try {
      const prompt = [
        `You are an expiry & inventory clearance advisor for "${params.storeName}".`,
        `Summarize these ${topDeals.length} clearance opportunities cleanly in 1–2 practical merchant sentences.`,
        `Deals: ${JSON.stringify(topDeals.map((d) => ({ name: d.productName, urgency: d.urgency, daysLeft: d.daysLeft, discountPct: d.discountPct })))}`,
      ].join("\n");
      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: { summary: { type: "string" } },
            required: ["summary"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.summary) {
          return {
            engine: "Gemini Expiry & Clearance Agent",
            summary: String(parsed.summary).slice(0, 220),
            deals: topDeals,
          };
        }
      }
    } catch {
      // Deterministic summary fallback
    }
  }

  const expCount = topDeals.filter((d) => d.urgency !== "Slow").length;
  const slowCount = topDeals.filter((d) => d.urgency === "Slow").length;
  return {
    engine: "Deterministic Expiry & Velocity Clearance Engine",
    summary: topDeals.length
      ? `Found ${expCount} expiring batch deal(s) & ${slowCount} slow-moving stock promo(s).`
      : "No batches expiring within 30 days or slow excess stock detected.",
    deals: topDeals,
  };
}

export type CustomerMealItem = {
  id: number;
  name: string;
  nameTe?: string;
  unit: string;
  qty: number;
  price: number;
  lineTotal: number;
  mrpSavings: number;
};

export type CustomerMealResult = {
  engine: string;
  title: string;
  summary: string;
  totalPaise: number;
  totalSavingsPaise: number;
  items: CustomerMealItem[];
};

const RECIPE_PRESETS: {
  match: RegExp;
  title: string;
  keywords: { q: string; qtyKg?: number; qtyPack?: number }[];
}[] = [
  {
    match: /\b(biryani|pulao|pulav|rice meal)\b/i,
    title: "Biryani & Pulao Spice Combo",
    keywords: [
      { q: "basmati", qtyKg: 1000 },
      { q: "sunflower oil", qtyPack: 1 },
      { q: "garam masala", qtyPack: 1 },
      { q: "cumin", qtyKg: 250 },
      { q: "turmeric", qtyPack: 1 },
    ],
  },
  {
    match: /\b(sambar|dal|pappu|rasam|curry|lunch)\b/i,
    title: "South Indian Dal & Tadka Pack",
    keywords: [
      { q: "toor dal", qtyKg: 1000 },
      { q: "mustard", qtyKg: 250 },
      { q: "cumin", qtyKg: 250 },
      { q: "fenugreek", qtyKg: 250 },
      { q: "turmeric", qtyPack: 1 },
      { q: "sunflower oil", qtyPack: 1 },
    ],
  },
  {
    match: /\b(roti|chapati|atta|pindi|breakfast|dosa|idli|ragi)\b/i,
    title: "Healthy Breakfast & Flour Pack",
    keywords: [
      { q: "whole wheat atta", qtyPack: 1 },
      { q: "rice flour", qtyPack: 1 },
      { q: "ragi flour", qtyPack: 1 },
      { q: "milk", qtyPack: 2 },
      { q: "jaggery", qtyKg: 500 },
    ],
  },
  {
    match: /\b(sweet|payasam|ugadi|pooja|festival|pongal)\b|పాయసం|పండుగ|బెల్లం/i,
    title: "Festival & Sweet Essentials",
    keywords: [
      { q: "jaggery", qtyKg: 500 },
      { q: "basmati", qtyKg: 1000 },
      { q: "milk", qtyPack: 2 },
      { q: "milk", qtyPack: 1 },
      { q: "sugar", qtyKg: 1000 },
    ],
  },
  {
    match: /\b(tea|chai|snacks|evening|tiffin|coffee)\b/i,
    title: "Evening Chai & Snacks Box",
    keywords: [
      { q: "milk", qtyPack: 2 },
      { q: "sugar", qtyKg: 1000 },
      { q: "potato chips", qtyPack: 2 },
      { q: "biscuits", qtyPack: 2 },
    ],
  },
];

/**
 * Matches a customer's dish, festival, or budget request to real in-stock items.
 */
export async function runCustomerMealAgent(params: {
  promptText: string;
  budgetInr?: number;
  products: Product[];
  storeName: string;
}): Promise<CustomerMealResult> {
  const promptText = String(params.promptText || "").trim().slice(0, 400);
  const inStock = params.products.filter((p) => p.active && p.stock > 0);
  const budgetPaise =
    params.budgetInr && Number.isFinite(params.budgetInr) && params.budgetInr >= 50
      ? Math.round(params.budgetInr * 100)
      : undefined;

  const finalizeItems = (
    rawList: { id: number; qty: number }[],
    title: string,
    summary: string,
    engine: string,
  ): CustomerMealResult => {
    const dedup = new Map<number, number>();
    for (const r of rawList) {
      const p = inStock.find((x) => x.id === Number(r.id));
      if (!p) continue;
      const q = Math.min(
        p.stock,
        Math.max(loose(p) ? 250 : 1, Math.round(Number(r.qty) || 0)),
      );
      if (q > 0 && !dedup.has(p.id)) dedup.set(p.id, q);
    }
    const items: CustomerMealItem[] = [];
    let totalPaise = 0;
    let totalSavingsPaise = 0;
    for (const [id, qty] of dedup.entries()) {
      const p = inStock.find((x) => x.id === id)!;
      const lt = cost(p, qty);
      if (budgetPaise && totalPaise + lt > budgetPaise && items.length > 0) {
        continue;
      }
      const mrpTotal = p.mrpPrice ? cost({ ...p, price: p.mrpPrice }, qty) : lt;
      const sav = Math.max(0, mrpTotal - lt);
      const te = productTeluguLabel(p);
      items.push({
        id: p.id,
        name: p.name,
        ...(te ? { nameTe: te } : {}),
        unit: p.unit,
        qty,
        price: p.price,
        lineTotal: lt,
        mrpSavings: sav,
      });
      totalPaise += lt;
      totalSavingsPaise += sav;
    }
    return {
      engine,
      title,
      summary,
      totalPaise,
      totalSavingsPaise,
      items,
    };
  };

  const ai = getClient();
  if (ai && inStock.length > 0 && promptText) {
    try {
      const catalog = inStock.map((p) => ({
        id: p.id,
        name: p.name,
        nameTe: productTeluguLabel(p) || "",
        unit: p.unit,
        looseKg: loose(p),
        stock: p.stock,
        priceRs: Number((p.price / 100).toFixed(2)),
        aliases: p.aliases,
      }));
      const prompt = [
        `You are an AI Kitchen & Kirana Meal Planner for "${params.storeName}".`,
        `Shopper asked: ${JSON.stringify(promptText)}${budgetPaise ? ` (Target budget <= ₹${(budgetPaise / 100).toFixed(0)})` : ""}.`,
        `Pick the essential in-stock ingredients from Catalog.`,
        `- If looseKg=true, qty MUST be integer grams (250, 500, 1000) <= stock.`,
        `- If looseKg=false, qty MUST be whole packs >= 1 <= stock.`,
        `Catalog: ${JSON.stringify(catalog)}`,
      ].join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              title: { type: "string" },
              summary: { type: "string" },
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "integer" },
                    qty: { type: "integer" },
                  },
                  required: ["id", "qty"],
                },
              },
            },
            required: ["title", "summary", "items"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.items) && parsed.items.length > 0) {
          return finalizeItems(
            parsed.items,
            String(parsed.title || "AI Curated Combo").slice(0, 70),
            String(parsed.summary || "Ready-to-pack ingredients in stock.").slice(0, 180),
            "Gemini Dish & Budget Planner",
          );
        }
      }
    } catch {
      // Deterministic meal planner fallback
    }
  }

  const preset = RECIPE_PRESETS.find((r) => r.match.test(promptText));
  const picked: { id: number; qty: number }[] = [];
  if (preset) {
    for (const kw of preset.keywords) {
      const match = inStock
        .map((p) => ({ p, score: scoreProductSearch(kw.q, p) }))
        .filter((x) => x.score >= 34)
        .sort((a, b) => b.score - a.score)[0]?.p;
      if (match) {
        picked.push({
          id: match.id,
          qty: loose(match) ? kw.qtyKg || 500 : kw.qtyPack || 1,
        });
      }
    }
  } else if (promptText) {
    const tokens = promptText.split(/[\s,;+]+/).filter((t) => t.length >= 2);
    for (const tok of tokens) {
      const match = inStock
        .map((p) => ({ p, score: scoreProductSearch(tok, p) }))
        .filter((x) => x.score >= 34)
        .sort((a, b) => b.score - a.score)[0]?.p;
      if (match) {
        picked.push({ id: match.id, qty: loose(match) ? 500 : 1 });
      }
    }
  }
  if (!picked.length) {
    // Monthly essentials starter basket fallback
    for (const p of inStock.slice(0, 6)) {
      picked.push({ id: p.id, qty: loose(p) ? 500 : 1 });
    }
  }
  const title = preset?.title || (promptText ? `Smart Pick: ${promptText.slice(0, 40)}` : "Monthly Kiranam Essentials");
  return finalizeItems(
    picked,
    title,
    `Built from ${params.storeName} in-stock essentials${budgetPaise ? ` under ₹${Math.round(budgetPaise / 100)}` : ""}.`,
    "Smart Dish & Budget Combo Planner",
  );
}

export type CustomerReorderResult = {
  engine: string;
  summary: string;
  usualItems: CustomerMealItem[];
  dealsBelowMrp: CustomerMealItem[];
};

/**
 * Recommends usual reorders from customer's order history/favourites plus live below-MRP deals.
 */
export async function runCustomerReorderAgent(params: {
  customerPhone?: string;
  favouriteIds?: number[];
  orders: Order[];
  products: Product[];
  storeName: string;
}): Promise<CustomerReorderResult> {
  const inStock = params.products.filter((p) => p.active && p.stock > 0);
  const byId = new Map(inStock.map((p) => [p.id, p]));

  const freq = new Map<number, { count: number; lastQty: number }>();
  if (params.customerPhone) {
    for (const o of params.orders) {
      if (o.user?.phone !== params.customerPhone || o.status === "Cancelled") continue;
      for (const l of o.lines) {
        const cur = freq.get(l.id) || { count: 0, lastQty: l.qty };
        freq.set(l.id, { count: cur.count + 1, lastQty: l.qty });
      }
    }
  }
  for (const favId of params.favouriteIds || []) {
    const p = byId.get(favId);
    if (p && !freq.has(favId)) {
      freq.set(favId, { count: 1, lastQty: loose(p) ? 500 : 1 });
    }
  }

  const toItem = (p: Product, rawQty: number): CustomerMealItem => {
    const qty = Math.min(p.stock, Math.max(loose(p) ? 250 : 1, rawQty));
    const lt = cost(p, qty);
    const mrpTotal = p.mrpPrice ? cost({ ...p, price: p.mrpPrice }, qty) : lt;
    const te = productTeluguLabel(p);
    return {
      id: p.id,
      name: p.name,
      ...(te ? { nameTe: te } : {}),
      unit: p.unit,
      qty,
      price: p.price,
      lineTotal: lt,
      mrpSavings: Math.max(0, mrpTotal - lt),
    };
  };

  const usualItems = [...freq.entries()]
    .filter(([id]) => byId.has(id))
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 6)
    .map(([id, info]) => toItem(byId.get(id)!, info.lastQty));

  const dealsBelowMrp = inStock
    .filter((p) => p.mrpPrice && p.mrpPrice > p.price)
    .sort(
      (a, b) =>
        ((b.mrpPrice! - b.price) / b.mrpPrice!) -
        ((a.mrpPrice! - a.price) / a.mrpPrice!),
    )
    .slice(0, 6)
    .map((p) => toItem(p, loose(p) ? 1000 : 1));

  const summary = usualItems.length
    ? `Found ${usualItems.length} favourite/repeat item(s) + ${dealsBelowMrp.length} live deal(s) below MRP.`
    : dealsBelowMrp.length
      ? `${dealsBelowMrp.length} everyday item(s) currently below packet MRP at ${params.storeName}.`
      : `Browse fresh daily staples at ${params.storeName}.`;

  return {
    engine: "Smart Reorder & Savings Advisor",
    summary,
    usualItems,
    dealsBelowMrp,
  };
}

export type AdminPriorityAction = {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  targetTab:
    | "Applications"
    | "Stores"
    | "Support"
    | "Compliance"
    | "Admins"
    | "Settlements"
    | "Audit log";
  filterHint?: string;
  actionLabel: string;
};

export type AdminAnomalyItem = {
  id: string;
  kind: string;
  storeCode?: string;
  detail: string;
  recommendation: string;
};

export type AdminApplicationVet = {
  appId: string;
  shopName: string;
  score: number;
  recommendation: "Approve" | "Verify Details" | "Caution";
  checks: { label: string; ok: boolean; note: string }[];
};

export type AdminOpsAgentResult = {
  engine: string;
  healthScore: number;
  riskLevel: "Healthy" | "Attention" | "Critical";
  executiveSummary: string;
  answer?: string;
  priorities: AdminPriorityAction[];
  anomalies: AdminAnomalyItem[];
  pendingVetting: AdminApplicationVet[];
};

/**
 * Analyzes multi-store platform operations: disputes, compliance, lockouts, ledger exceptions, and partner vetting.
 */
export async function runAdminOpsAgent(params: {
  question?: string;
  stores: StoreSummary[];
  applications: PartnerApplication[];
  tickets: SupportTicket[];
  compliance: ComplianceAlert[];
  lockouts: ActiveLockout[];
  ledger: LedgerEntry[];
  audits: AuditEntry[];
  admins: { username: string; name: string; role: string; active: boolean; hasTotp?: boolean }[];
}): Promise<AdminOpsAgentResult> {
  const openCompliance = params.compliance.filter((c) => c.status !== "Resolved");
  const criticalCompliance = openCompliance.filter((c) => c.severity === "critical");
  const disputedTickets = params.tickets.filter((t) => t.status === "Disputed");
  const openTickets = params.tickets.filter(
    (t) => t.createdByRole !== "Admin" && t.status !== "Resolved",
  );
  const pendingApps = params.applications.filter((a) => a.status === "Pending");
  const ledgerExceptions = params.ledger.filter(
    (l) => l.status === "Failed" || l.status === "Pending",
  );
  const suspendedStores = params.stores.filter((st) => st.status === "Suspended");
  const adminsWithout2fa = params.admins.filter((a) => a.active && !a.hasTotp);

  const penalty =
    criticalCompliance.length * 14 +
    params.lockouts.length * 10 +
    disputedTickets.length * 12 +
    ledgerExceptions.length * 8 +
    suspendedStores.length * 5 +
    adminsWithout2fa.length * 4;
  const healthScore = Math.max(20, Math.min(100, 100 - penalty));
  const riskLevel: AdminOpsAgentResult["riskLevel"] =
    criticalCompliance.length > 0 || disputedTickets.length > 0 || healthScore < 65
      ? "Critical"
      : openCompliance.length > 0 ||
          ledgerExceptions.length > 0 ||
          params.lockouts.length > 0 ||
          pendingApps.length > 0 ||
          healthScore < 90
        ? "Attention"
        : "Healthy";

  // Application vetting (KYC + operational sanity + duplicate check)
  const pendingVetting: AdminApplicationVet[] = pendingApps.slice(0, 10).map((app) => {
    const validPhone = /^[6-9]\d{9}$/.test(app.phone);
    const validPin = /^\d{6}$/.test(app.postalCode.trim());
    const validUpi = /^[a-z0-9._-]{2,}@[a-z]{2,}$/i.test((app.settlementUpi || "").trim());
    const validHours =
      app.openHour >= 0 &&
      app.openHour < app.closeHour &&
      app.closeHour <= 24 &&
      app.closeHour - app.openHour >= 6;
    const validCapacity = app.capacity >= 2 && app.capacity <= 60;
    const duplicateStore = params.stores.find(
      (st) =>
        st.name.trim().toLowerCase() === app.shopName.trim().toLowerCase() &&
        st.postalCode.trim() === app.postalCode.trim(),
    );
    const checks = [
      {
        label: "Mobile number",
        ok: validPhone,
        note: validPhone ? `${app.phone} (valid 10-digit IN mobile)` : "Invalid mobile format",
      },
      {
        label: "Postal PIN & locality",
        ok: validPin && app.locality.trim().length >= 3,
        note: validPin ? `${app.locality} · ${app.postalCode}` : `Check PIN "${app.postalCode}"`,
      },
      {
        label: "Settlement UPI",
        ok: validUpi,
        note: validUpi ? app.settlementUpi : "Missing or invalid VPA (name@bank)",
      },
      {
        label: "Store hours & capacity",
        ok: validHours && validCapacity,
        note: `${app.openHour}:00–${app.closeHour}:00 · ${app.capacity}/15m slot`,
      },
      {
        label: "Duplicate store check",
        ok: !duplicateStore,
        note: duplicateStore
          ? `Matches existing ${duplicateStore.name} (${duplicateStore.code})`
          : "No duplicate name/PIN found",
      },
    ];
    const passCount = checks.filter((c) => c.ok).length;
    const score = Math.round((passCount / checks.length) * 100);
    const recommendation: AdminApplicationVet["recommendation"] = !duplicateStore && passCount >= 4
      ? "Approve"
      : duplicateStore || passCount <= 2
        ? "Caution"
        : "Verify Details";
    return {
      appId: app.id,
      shopName: app.shopName,
      score,
      recommendation,
      checks,
    };
  });

  // Priorities
  const priorities: AdminPriorityAction[] = [];
  if (disputedTickets.length > 0) {
    priorities.push({
      id: "pri-disputes",
      severity: "critical",
      title: `Arbitrate ${disputedTickets.length} Customer Dispute${disputedTickets.length > 1 ? "s" : ""}`,
      detail: `Latest: #${disputedTickets[0].id} — ${disputedTickets[0].disputeReason || disputedTickets[0].subject}`,
      targetTab: "Support",
      filterHint: "Disputed",
      actionLabel: "Open Disputes",
    });
  }
  if (criticalCompliance.length > 0) {
    priorities.push({
      id: "pri-critical-comp",
      severity: "critical",
      title: `${criticalCompliance.length} Critical Compliance Alert${criticalCompliance.length > 1 ? "s" : ""}`,
      detail: criticalCompliance[0].title,
      targetTab: "Compliance",
      filterHint: "critical",
      actionLabel: "Review Alerts",
    });
  }
  if (params.lockouts.length > 0) {
    priorities.push({
      id: "pri-lockouts",
      severity: "warning",
      title: `${params.lockouts.length} Account Lockout${params.lockouts.length > 1 ? "s" : ""} Active`,
      detail: `${params.lockouts[0].key} (${params.lockouts[0].fails} failed login attempts)`,
      targetTab: "Compliance",
      filterHint: "Open",
      actionLabel: "Inspect Lockouts",
    });
  }
  if (ledgerExceptions.length > 0) {
    const sumEx = ledgerExceptions.reduce((acc, x) => acc + x.amount, 0);
    priorities.push({
      id: "pri-ledger",
      severity: "warning",
      title: `${ledgerExceptions.length} Payment Exception${ledgerExceptions.length > 1 ? "s" : ""} (${money(sumEx)})`,
      detail: `Order #${ledgerExceptions[0].orderId} (${ledgerExceptions[0].status})`,
      targetTab: "Settlements",
      filterHint: "Exceptions",
      actionLabel: "Reconcile Ledger",
    });
  }
  if (pendingApps.length > 0) {
    priorities.push({
      id: "pri-apps",
      severity: "info",
      title: `${pendingApps.length} Pending Partner Store Application${pendingApps.length > 1 ? "s" : ""}`,
      detail: `${pendingApps[0].shopName} (${pendingApps[0].locality})`,
      targetTab: "Applications",
      filterHint: "Pending",
      actionLabel: "Vet Applications",
    });
  }
  if (openTickets.length > 0 && disputedTickets.length === 0) {
    priorities.push({
      id: "pri-support",
      severity: "info",
      title: `${openTickets.length} Open Support Escalation${openTickets.length > 1 ? "s" : ""}`,
      detail: openTickets[0].subject,
      targetTab: "Support",
      filterHint: "Open",
      actionLabel: "View Queue",
    });
  }
  if (!priorities.length) {
    priorities.push({
      id: "pri-clean",
      severity: "info",
      title: "Platform Operations Healthy",
      detail: `${params.stores.length} store(s) running with 0 open disputes or payment exceptions.`,
      targetTab: "Stores",
      actionLabel: "View Stores",
    });
  }

  // Anomalies
  const anomalies: AdminAnomalyItem[] = [];
  for (const l of params.lockouts.slice(0, 3)) {
    anomalies.push({
      id: `anom-lock-${l.key}`,
      kind: "Brute-Force Lockout",
      detail: `${l.key} locked after ${l.fails} failed attempts`,
      recommendation: "Verify caller identity before unlocking account.",
    });
  }
  for (const ex of ledgerExceptions.slice(0, 3)) {
    const st = params.stores.find((s) => s.id === ex.storeId);
    anomalies.push({
      id: `anom-led-${ex.id}`,
      kind: `Ledger ${ex.status}`,
      storeCode: st?.code,
      detail: `#${ex.orderId} · ${money(ex.amount)} (${ex.method})`,
      recommendation: "Confirm gateway UTR/settlement and click Reconcile.",
    });
  }
  if (adminsWithout2fa.length > 0) {
    anomalies.push({
      id: "anom-admin-2fa",
      kind: "Admin 2FA Off",
      detail: `${adminsWithout2fa.length} active admin account(s) without TOTP authenticator`,
      recommendation: "Enable Corporate 2FA in the Admins tab.",
    });
  }
  if (suspendedStores.length > 0) {
    anomalies.push({
      id: "anom-susp-stores",
      kind: "Suspended Store",
      storeCode: suspendedStores[0].code,
      detail: `${suspendedStores.length} store(s) currently paused (${suspendedStores[0].name})`,
      recommendation: "Review suspension audit reason or reactivate when cleared.",
    });
  }

  const question = String(params.question || "").trim().slice(0, 300);
  const detSummary = `${params.stores.length} store(s), ${openTickets.length} open ticket(s) (${disputedTickets.length} disputed), ${openCompliance.length} compliance alert(s), ${ledgerExceptions.length} payment exception(s), ${pendingApps.length} pending application(s). Health ${healthScore}/100 (${riskLevel}).`;

  const ai = getClient();
  if (ai) {
    try {
      const compactContext = {
        healthScore,
        riskLevel,
        stores: params.stores.map((st) => ({
          code: st.code,
          name: st.name,
          locality: st.locality,
          status: st.status,
          paused: st.paused,
        })),
        openCompliance: openCompliance.slice(0, 12).map((c) => ({
          id: c.id,
          severity: c.severity,
          category: c.category,
          title: c.title,
          storeId: c.storeId,
        })),
        lockouts: params.lockouts.slice(0, 8),
        tickets: openTickets.slice(0, 12).map((t) => ({
          id: t.id,
          status: t.status,
          store: t.storeName || t.storeId,
          subject: t.subject,
          disputeReason: t.disputeReason,
        })),
        ledgerExceptions: ledgerExceptions.slice(0, 10).map((l) => ({
          orderId: l.orderId,
          storeId: l.storeId,
          amountRs: l.amount / 100,
          status: l.status,
        })),
        pendingVetting,
      };
      const prompt = [
        `You are the Platform Operations AI Copilot for NearbyKiranam Admin Control Tower.`,
        `Summarize platform health strictly using these verified facts in <= 220 chars.`,
        question ? `Also answer the admin's question concisely in <= 360 chars: "${question}"` : "",
        `Snapshot: ${JSON.stringify(compactContext)}`,
      ]
        .filter(Boolean)
        .join("\n");

      const interaction = await ai.interactions.create({
        model: AGENT_MODEL,
        input: prompt,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              executiveSummary: { type: "string" },
              answer: { type: "string" },
            },
            required: ["executiveSummary"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          engine: "Gemini Helium Control Tower AI",
          healthScore,
          riskLevel,
          executiveSummary: String(parsed.executiveSummary || detSummary).slice(0, 260),
          ...(question
            ? { answer: String(parsed.answer || detSummary).slice(0, 420) }
            : {}),
          priorities,
          anomalies,
          pendingVetting,
        };
      }
    } catch {
      // Deterministic fallback below
    }
  }

  // Deterministic grounded Q&A fallback
  let answer: string | undefined;
  if (question) {
    const q = question.toLowerCase();
    if (/(dispute|ticket|support|complaint)/i.test(q)) {
      answer = disputedTickets.length
        ? `${disputedTickets.length} active customer dispute(s) requiring Admin arbitration: ${disputedTickets
            .slice(0, 3)
            .map((t) => `#${t.id} (${t.storeName || t.storeId}: ${t.disputeReason || t.subject})`)
            .join("; ")}. Total open escalated tickets: ${openTickets.length}.`
        : `${openTickets.length} open escalated support ticket(s), 0 disputed cases.`;
    } else if (/(lock|security|2fa|mfa|compliance|hack|brute|risk)/i.test(q)) {
      answer = `Compliance: ${criticalCompliance.length} critical, ${openCompliance.length} open alert(s), ${params.lockouts.length} active brute-force lockout(s). Admins without 2FA: ${adminsWithout2fa.length}.`;
    } else if (/(pay|ledger|settle|refund|fail|exception)/i.test(q)) {
      const exSum = ledgerExceptions.reduce((a, b) => a + b.amount, 0);
      answer = ledgerExceptions.length
        ? `${ledgerExceptions.length} payment exception(s) totaling ${money(exSum)}: ${ledgerExceptions
            .slice(0, 3)
            .map((l) => `#${l.orderId} (${l.status} ${money(l.amount)})`)
            .join(", ")}.`
        : "Zero Failed or Pending settlement ledger exceptions right now.";
    } else if (/(app|onboard|vet|pending|new store)/i.test(q)) {
      answer = pendingVetting.length
        ? `${pendingVetting.length} pending application(s): ${pendingVetting
            .map((v) => `${v.shopName} (${v.score}% KYC score -> ${v.recommendation})`)
            .join("; ")}.`
        : "No pending partner applications right now.";
    } else {
      const matchedStore = params.stores.find(
        (st) =>
          q.includes(st.name.toLowerCase()) || q.includes(st.code.toLowerCase()),
      );
      if (matchedStore) {
        const stEx = ledgerExceptions.filter((l) => l.storeId === matchedStore.id).length;
        const stTkt = openTickets.filter((t) => t.storeId === matchedStore.id).length;
        answer = `${matchedStore.name} (${matchedStore.code}) is ${matchedStore.status}${matchedStore.paused ? " (paused)" : ""} in ${matchedStore.locality}. Open tickets: ${stTkt} · Ledger exceptions: ${stEx}.`;
      } else {
        answer = detSummary;
      }
    }
  }

  return {
    engine: "Control Tower AI Analyzer",
    healthScore,
    riskLevel,
    executiveSummary: detSummary,
    ...(answer ? { answer } : {}),
    priorities,
    anomalies,
    pendingVetting,
  };
}
