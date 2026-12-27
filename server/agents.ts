import { GoogleGenAI } from "@google/genai";
import {
  amount,
  autoEnrichProductAliases,
  computeBatchWac,
  computeDynamicPrice,
  formatPricingRule,
  grossMarginPercent,
  InventoryBatch,
  loose,
  money,
  Order,
  priceMarkupPercent,
  PricingRule,
  Product,
  scoreProductSearch,
  SupportTicket,
} from "../src/model";
import { str } from "./shop";

const AGENT_MODEL = process.env.GEMINI_AGENT_MODEL || "gemini-helium";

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
  currentCost?: number;
  proposedCost: number;
  wacCost?: number;
  currentPrice: number;
  proposedPrice: number;
  competitivePrice: number;
  mrpPrice?: number;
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
    .replace(/\b(?:mrp|rate|cost|price|rs|inr|new|old)\b/gi, " ")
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
  if (prevCost !== undefined && newCostPaise < prevCost && calc.heldByFloor) {
    reason = `Cost dropped ${money(prevCost)} → ${money(newCostPaise)}. Sticky rule holds ${money(calc.finalPrice)} (+${money(calc.profitPaise)} profit); competitive price would be ${money(calc.competitivePrice)}.`;
  } else if (prevCost !== undefined && newCostPaise > prevCost) {
    reason = `Cost rose ${money(prevCost)} → ${money(newCostPaise)}. Target ${formatPricingRule(rule)} adjusts price ${money(p.price)} → ${money(calc.finalPrice)}.`;
  } else {
    reason = `Cost ${money(newCostPaise)} · ${formatPricingRule(rule)} → ${money(calc.finalPrice)} (${money(calc.profitPaise)} profit).`;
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
    currentCost: prevCost,
    proposedCost: newCostPaise,
    wacCost: wac.wacCost,
    currentPrice: p.price,
    proposedPrice: calc.finalPrice,
    competitivePrice: calc.competitivePrice,
    mrpPrice: mrp,
    profitPaise: calc.profitPaise,
    markupPct: calc.markupPct,
    marginPct: calc.marginPct,
    heldByFloor: calc.heldByFloor,
    mrpSqueezed: calc.mrpSqueezed,
    belowCost: calc.belowCost,
    strategyLabel: formatPricingRule(rule),
    reason,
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
      note?: string;
    }[] = [];

    const ai = getClient();
    if (ai) {
      try {
        const catalogSnap = params.products.map((p) => ({
          id: p.id,
          name: p.name,
          unit: p.unit,
          aliases: p.aliases,
          currentCostRs: p.costPrice ? Number((p.costPrice / 100).toFixed(2)) : null,
          currentSellRs: Number((p.price / 100).toFixed(2)),
          mrpRs: p.mrpPrice ? Number((p.mrpPrice / 100).toFixed(2)) : null,
        }));
        const prompt = [
          `You are a kirana merchant pricing assistant for "${params.storeName}".`,
          `Extract every dealer cost-rate update from the wholesaler message/bill below and match it to Catalog.`,
          `Do NOT invent prices or products not present in the message.`,
          `Catalog: ${JSON.stringify(catalogSnap)}`,
          `Dealer rate message: ${JSON.stringify(dealerText)}`,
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
          /\bmrp\s*[:.\-]?\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d{1,2})?)/i,
        );
        const strippedForCost = mrpMatch
          ? line.replace(mrpMatch[0], " ")
          : line;
        const costMatch = strippedForCost.match(
          /(?:₹|rs\.?|rate|cost|@)?\s*(\d+(?:\.\d{1,2})?)\s*(?:\/-)?\s*$/i,
        ) ||
          strippedForCost.match(
            /(?:₹|rs\.?|rate|cost|@)\s*(\d+(?:\.\d{1,2})?)/i,
          ) ||
          strippedForCost.match(/\b(\d+(?:\.\d{1,2})?)\b/);

        const prod = matchProductByLine(strippedForCost, params.products);
        const costVal = costMatch ? Number(costMatch[1]) : 0;
        const mrpVal = mrpMatch ? Number(mrpMatch[1]) : undefined;
        if (prod && Number.isFinite(costVal) && costVal > 0) {
          parsedEntries.push({
            productId: prod.id,
            costInr: costVal,
            ...(mrpVal && mrpVal > 0 ? { mrpInr: mrpVal } : {}),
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
      if (!p || seenIds.has(p.id)) continue;
      seenIds.add(p.id);
      const costPaise = Math.round(Number(entry.costInr) * 100);
      if (!Number.isFinite(costPaise) || costPaise <= 0) continue;
      const mrpPaise =
        entry.mrpInr && Number(entry.mrpInr) > 0
          ? Math.round(Number(entry.mrpInr) * 100)
          : undefined;
      proposals.push(
        buildProposalForRate({
          product: p,
          newCostPaise: costPaise,
          newMrpPaise: mrpPaise,
          batches: params.batches,
          noteSuffix: entry.note,
        }),
      );
    }

    if (!summary) {
      const rises = proposals.filter((x) => x.proposedPrice > x.currentPrice).length;
      const held = proposals.filter((x) => x.heldByFloor).length;
      summary = proposals.length
        ? `Analyzed ${proposals.length} dealer rate update(s): ${rises} price hike(s), ${held} held steady on cost drop.`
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
            currentCost: p.costPrice ?? expBatch.costPrice,
            proposedCost: p.costPrice ?? expBatch.costPrice,
            currentPrice: p.price,
            proposedPrice: clearancePrice,
            competitivePrice: clearancePrice,
            mrpPrice: p.mrpPrice,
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

export type CatalogIndexItem = {
  id: number;
  nameTe?: string;
  aliases: string;
};

export async function runCatalogIndexAgent(params: {
  products: { id: number; name: string; nameTe?: string; aliases: string }[];
  storeName: string;
}): Promise<{ engine: string; items: CatalogIndexItem[] }> {
  const ai = getClient();
  if (ai && params.products.length > 0) {
    try {
      const prompt = [
        `You are a Telugu + English kirana catalog indexer for "${params.storeName}".`,
        `For each product below, generate:`,
        `- nameTe: concise natural Telugu name (e.g. "రాగి పిండి", "ఆవాలు", "మెంతులు", "జీలకర్ర", "బెల్లం", "బియ్యం పిండి")`,
        `- aliases: space-separated English synonyms, Roman-Telugu spellings (including common typos like mentlulu/mentulu, jelakara/jeelakarra, beeyam/biyyam, aavalu/aavulu), and Telugu script.`,
        `Keep existing aliases too. Products: ${JSON.stringify(params.products.slice(0, 60))}`,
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
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "integer" },
                    nameTe: { type: "string" },
                    aliases: { type: "string" },
                  },
                  required: ["id", "nameTe", "aliases"],
                },
              },
            },
            required: ["items"],
          },
        },
      });
      const raw = interaction.output_text;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.items)) {
          const items = parsed.items.map((row: any) => {
            const orig = params.products.find((x) => x.id === Number(row.id));
            const enriched = autoEnrichProductAliases(
              orig?.name || "",
              `${orig?.aliases || ""} ${String(row.aliases || "")}`.trim(),
              String(row.nameTe || orig?.nameTe || ""),
            );
            return {
              id: Number(row.id),
              ...(enriched.nameTe ? { nameTe: enriched.nameTe } : {}),
              aliases: enriched.aliases,
            };
          });
          return { engine: "Gemini Telugu-English Indexer", items };
        }
      }
    } catch {
      // Fall back to deterministic lexicon indexer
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
