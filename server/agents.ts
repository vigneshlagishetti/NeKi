import { GoogleGenAI } from "@google/genai";
import { amount, loose, money, Order, Product, SupportTicket } from "../src/model";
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
    const matched = params.products.find((p) => {
      const hay = (p.name + " " + p.aliases).toLowerCase();
      return (
        hay.includes(cleaned) ||
        cleaned
          .split(/\s+/)
          .filter((w) => w.length >= 3)
          .some((w) => p.name.toLowerCase().includes(w))
      );
    });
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
    currentStock: string;
    recommendedAdd: string;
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
        return {
          engine: "Gemini Helium Restock Agent",
          summary: String(parsed.summary || "Restock recommendations ready."),
          restock: Array.isArray(parsed.restock) ? parsed.restock.slice(0, 12) : [],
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
        currentStock: amount(p, p.stock),
        recommendedAdd: amount(p, targetAdd),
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
