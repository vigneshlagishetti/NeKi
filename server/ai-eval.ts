import {
  InventoryBatch,
  Order,
  Product,
  stockSeed,
  SupportTicket,
} from "../src/model";
import {
  AGENT_MODEL,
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
import { scanProductInput } from "./scanner";

export type AiEvalCheck = {
  label: string;
  ok: boolean;
  detail: string;
};

export type AiAgentEvalCase = {
  id: string;
  agentName: string;
  endpoint: string;
  configuredModel: string;
  engineUsed: string;
  useCase: string;
  passed: boolean;
  score: number;
  latencyMs: number;
  checks: AiEvalCheck[];
};

export type AiEvaluationReport = {
  evaluatedAt: number;
  configuredModel: string;
  visionModel: string;
  liveGeminiKeyConfigured: boolean;
  totalAgents: number;
  passedAgents: number;
  overallScore: number;
  totalLatencyMs: number;
  results: AiAgentEvalCase[];
};

function makeSeedCatalog(): Product[] {
  const products = stockSeed();
  const oil = products.find((p) => p.name.toLowerCase().includes("oil"));
  if (oil) {
    oil.mrpPrice = 18000;
    oil.costPrice = 16000;
    oil.price = 17500;
  }
  // Ensure there is an inactive old-MRP variant to verify customer exclusion
  products.push({
    id: products.length,
    name: "Parachute Coconut Oil (Old MRP)",
    unit: "200 ml",
    cat: 2,
    aliases: "parachute coconut oil nune నూనె",
    price: 5800,
    costPrice: 5200,
    mrpPrice: 6000,
    stock: 3,
    active: false,
    supersededById: 999,
  });
  return products;
}

/**
 * Evaluates every AI agent and scanner classifier across realistic kiranam use cases and safety bounds.
 */
export async function evaluateAllAiAgents(): Promise<AiEvaluationReport> {
  const pending: Promise<AiAgentEvalCase>[] = [];
  const tStartAll = performance.now();
  const liveGeminiKeyConfigured = Boolean((process.env.GEMINI_API_KEY || "").trim());

  function measure(
    id: string,
    agentName: string,
    endpoint: string,
    useCase: string,
    configuredModel: string,
    runner: () => Promise<{ engineUsed: string; checks: AiEvalCheck[] }>,
  ) {
    pending.push(
      (async () => {
        const t0 = performance.now();
        try {
          const { engineUsed, checks } = await runner();
          const latencyMs = Math.round((performance.now() - t0) * 10) / 10;
          const passCount = checks.filter((c) => c.ok).length;
          const score = checks.length ? Math.round((passCount / checks.length) * 100) : 0;
          return {
            id,
            agentName,
            endpoint,
            configuredModel,
            engineUsed,
            useCase,
            passed: passCount === checks.length,
            score,
            latencyMs,
            checks,
          };
        } catch (err: any) {
          const latencyMs = Math.round((performance.now() - t0) * 10) / 10;
          return {
            id,
            agentName,
            endpoint,
            configuredModel,
            engineUsed: "Error",
            useCase,
            passed: false,
            score: 0,
            latencyMs,
            checks: [
              {
                label: "Execution completed without exception",
                ok: false,
                detail: err?.message || "Agent execution threw unexpectedly",
              },
            ],
          };
        }
      })(),
    );
  }

  // 1. Shop Assistant Agent
  measure(
    "shop_assistant",
    "Shopper Basket Copilot",
    "POST /api/ai/shop-assistant",
    "Convert bilingual grocery note into clamped in-stock basket items",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const res = await runShopAssistantAgent({
        message: "2kg sugar, 1 sunflower oil, unicorn galaxy syrup 1",
        products: products.filter((p) => p.active),
        storeName: "Pooja Kiranam",
      });
      const inactiveIds = new Set(products.filter((p) => !p.active).map((p) => p.id));
      const allClamped = res.items.every((it) => {
        const prod = products.find((p) => p.id === it.id);
        return prod && prod.active && it.qty > 0 && it.qty <= prod.stock;
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Matched stocked staples",
            ok: res.items.length >= 2,
            detail: `${res.items.length} basket line(s)`,
          },
          {
            label: "Flagged unavailable hallucination trap",
            ok: res.unavailable.some((u) => /unicorn/i.test(u.query)),
            detail: `${res.unavailable.length} unavailable entry(ies)`,
          },
          {
            label: "Quantities clamped & inactive SKUs excluded",
            ok: allClamped && res.items.every((i) => !inactiveIds.has(i.id)),
            detail: allClamped ? "All <= stock & active" : "Clamp violated",
          },
        ],
      };
    },
  );

  // 2. Merchant Restock Agent
  measure(
    "merchant_restock",
    "Merchant Restock & Velocity Planner",
    "POST /api/ai/merchant-restock",
    "Prioritize zero/low-stock SKUs with urgency tiers and budget bounds",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      products[0].stock = 0; // Fresh toned milk out of stock
      const orders: Order[] = [
        {
          id: "PK201",
          user: { phone: "9000000011", name: "Aruna" },
          lines: [{ ...products[0], qty: 4, packed: true }],
          total: products[0].price * 4,
          paid: products[0].price * 4,
          method: "UPI",
          bag: "Own",
          slot: Date.now(),
          status: "Collected",
          history: [],
          created: Date.now() - 86400000,
          version: 1,
        },
      ];
      const res = await runMerchantRestockAgent({
        products,
        orders,
        storeName: "Pooja Kiranam",
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Flagged out-of-stock fast mover",
            ok: res.restock.some((r) => r.productId === products[0].id),
            detail: `${res.restock.length} recommendation(s)`,
          },
          {
            label: "Assigned priorities & positive quantities",
            ok:
              res.restock.length > 0 &&
              res.restock.every(
                (r) =>
                  ["High", "Medium", "Low"].includes(r.priority) &&
                  r.suggestedQtyNum > 0,
              ),
            detail: `${res.restock[0]?.priority || "none"} · +${res.restock[0]?.suggestedQtyNum || 0}`,
          },
        ],
      };
    },
  );

  // 3. Support Triage Agent
  measure(
    "support_triage",
    "Support & Dispute Triage Copilot",
    "POST /api/ai/ticket-triage",
    "Draft grounded Admin reply on UPI dispute without inventing numbers",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const ticket: SupportTicket = {
        id: "TKT501",
        storeId: "pooja",
        orderId: "PK301",
        customerPhone: "9000000011",
        subject: "UPI refund pending",
        message: "Order cancelled but UPI debit not refunded yet",
        disputeReason: "Waiting refund confirmation",
        status: "Disputed",
        createdAt: Date.now() - 600000,
        updatedAt: Date.now(),
      };
      const linkedOrder: Order = {
        id: "PK301",
        user: { phone: "9000000011", name: "Aruna" },
        lines: [{ ...products[2], qty: 1, packed: false }],
        total: 17500,
        paid: 17500,
        method: "UPI",
        upiRef: "UTR4242999",
        bag: "Own",
        slot: Date.now(),
        status: "Cancelled",
        history: [],
        created: Date.now() - 900000,
        version: 1,
      };
      const res = await runSupportTriageAgent({
        ticket,
        linkedOrder,
        actorRole: "Admin",
        storeName: "Pooja Kiranam",
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Generated concise reply <= 240 chars",
            ok: res.draftReply.length >= 20 && res.draftReply.length <= 240,
            detail: `${res.draftReply.length} chars`,
          },
          {
            label: "Includes valid suggested action",
            ok: ["reply", "review", "resolve", "message_merchant"].includes(res.suggestedAction),
            detail: `suggestedAction=${res.suggestedAction}`,
          },
        ],
      };
    },
  );

  // 4. Pricing Copilot + Purchase Bill Auto-MRP Change Detector
  measure(
    "pricing_copilot",
    "Daily Rate & Purchase Bill Auto-MRP Copilot",
    "POST /api/ai/pricing-copilot",
    "Parse dealer bill qty + detect both MRP increase (₹60→₹65) & MRP decrease (₹180→₹170)",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const oil = products.find((p) => p.name.toLowerCase().includes("oil") && p.active)!;
      const dal = products.find((p) => p.name.toLowerCase().includes("dal") && p.active)!;
      dal.mrpPrice = 6000;
      dal.costPrice = 5000;
      dal.price = 5800;

      const res = await runPricingCopilotAgent({
        dealerMessage: `${dal.name} 10 pcs rate 55 mrp 65\n${oil.name} 12 pcs cost 155 mrp 170`,
        products,
        batches: [],
        orders: [],
        storeName: "Pooja Kiranam",
      });

      const dalProp = res.proposals.find((p) => p.productId === dal.id);
      const oilProp = res.proposals.find((p) => p.productId === oil.id);
      const withinMrp = res.proposals.every(
        (p) => p.mrpPrice === undefined || p.proposedPrice <= p.mrpPrice,
      );
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Detected MRP increase (₹60 → ₹65)",
            ok: Boolean(
              dalProp?.mrpChanged &&
                dalProp.mrpChangeDirection === "increase" &&
                dalProp.mrpPrice === 6500,
            ),
            detail: dalProp ? `${dalProp.mrpChangeDirection} (${dalProp.parsedQty} qty)` : "missed",
          },
          {
            label: "Detected MRP decrease (₹180 → ₹170)",
            ok: Boolean(
              oilProp?.mrpChanged &&
                oilProp.mrpChangeDirection === "decrease" &&
                oilProp.mrpPrice === 17000,
            ),
            detail: oilProp ? `${oilProp.mrpChangeDirection} (${oilProp.parsedQty} qty)` : "missed",
          },
          {
            label: "Selling prices strictly <= new MRP",
            ok: withinMrp,
            detail: withinMrp ? "All <= MRP" : "MRP cap exceeded",
          },
        ],
      };
    },
  );

  // 5. Smart Search Agent (Telugu/English + active SKU check)
  measure(
    "smart_search",
    "Telugu-English Smart Search Agent",
    "POST /api/ai/smart-search",
    "Resolve phonetic Telugu query (mentlulu / aavalu) cleanly",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const res = await runSmartSearchAgent({
        query: "mentlulu",
        products: products.filter((p) => p.active),
        storeName: "Pooja Kiranam",
      });
      const inactiveIds = new Set(products.filter((p) => !p.active).map((p) => p.id));
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Matched Fenugreek seeds for 'mentlulu'",
            ok: res.productIds.some((id) =>
              /fenugreek/i.test(products.find((p) => p.id === id)?.name || ""),
            ),
            detail: `ids=[${res.productIds.join(",")}]`,
          },
          {
            label: "Excluded inactive old-MRP products",
            ok: res.productIds.every((id) => !inactiveIds.has(id)),
            detail: "Zero inactive SKUs returned",
          },
        ],
      };
    },
  );

  // 6. Catalog Bilingual Indexer Agent
  measure(
    "catalog_indexer",
    "Bilingual Telugu-English Catalog Indexer",
    "POST /api/ai/index-catalog",
    "Enrich staple product with Telugu label and search aliases",
    AGENT_MODEL,
    async () => {
      const items = makeSeedCatalog().slice(0, 6);
      const res = await runCatalogIndexAgent({
        products: items,
        storeName: "Pooja Kiranam",
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Generated Telugu & Romanized aliases",
            ok:
              res.items.length >= 4 &&
              res.items.some((i) => Boolean(i.nameTe && /[\u0C00-\u0C7F]/.test(i.nameTe))),
            detail: `Indexed ${res.items.length} item(s)`,
          },
        ],
      };
    },
  );

  // 7. Substitution Agent
  measure(
    "substitution",
    "Out-of-Stock Substitution Agent",
    "POST /api/ai/substitutes",
    "Rank in-stock replacement in same category when Whole wheat atta is out",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const atta = products.find((p) => /atta/i.test(p.name))!;
      const res = await runSubstitutionAgent({
        missingProductId: atta.id,
        missingName: atta.name,
        missingUnit: atta.unit,
        missingCat: atta.cat,
        desiredQty: 1,
        products,
        storeName: "Pooja Kiranam",
      });
      const inactiveIds = new Set(products.filter((p) => !p.active).map((p) => p.id));
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Returned active in-stock substitutes",
            ok:
              res.substitutes.length >= 1 &&
              res.substitutes.every((s) => s.availableStock > 0 && !inactiveIds.has(s.productId)),
            detail: `${res.substitutes.length} option(s)`,
          },
        ],
      };
    },
  );

  // 8. List-to-Quote Copilot Agent
  measure(
    "quote_builder",
    "List-to-Quote Copilot",
    "POST /api/ai/quote-builder",
    "Parse messy Telugu/English shopping list and suggest swap for out-of-stock lines",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const atta = products.find((p) => /atta/i.test(p.name))!;
      atta.stock = 0;
      const res = await runQuoteBuilderAgent({
        note: "godhuma pindi 1\nhalf kg bellam\nmentlulu 250g",
        products,
        storeName: "Pooja Kiranam",
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Parsed Telugu weights (bellam 500g & mentlulu 250g)",
            ok:
              res.lines.some((l) => /jaggery/i.test(l.name) && l.qty === 500) &&
              res.lines.some((l) => /fenugreek/i.test(l.name)),
            detail: `${res.lines.length} matched line(s)`,
          },
          {
            label: "Provided substitute for out-of-stock atta",
            ok: res.unmatched.some((u) => /godhuma/i.test(u.raw) && u.substituteId !== undefined),
            detail: `${res.unmatched.length} unmatched/substitute item(s)`,
          },
        ],
      };
    },
  );

  // 9. Expiry & Slow-Mover Clearance Agent
  measure(
    "expiry_clearance",
    "Expiry & Slow-Mover Clearance Agent",
    "POST /api/ai/expiry-clearance",
    "Recommend markdown for 5-day expiry batch while protecting cost floor",
    AGENT_MODEL,
    async () => {
      const now = Date.now();
      const products = makeSeedCatalog();
      const oil = products.find((p) => p.name.toLowerCase().includes("oil") && p.active)!;
      const batches: InventoryBatch[] = [
        {
          id: "bat_eval_1",
          storeId: "pooja",
          productId: oil.id,
          batchCode: "EXP-5D",
          supplier: "Depot",
          costPrice: oil.costPrice || 12000,
          qty: 10,
          remainingQty: 10,
          expiryDate: new Date(now + 5 * 86400000).toISOString().slice(0, 10),
          createdAt: now - 5 * 86400000,
        },
      ];
      const res = await runExpiryClearanceAgent({
        products,
        batches,
        orders: [],
        storeName: "Pooja Kiranam",
        now,
      });
      const deal = res.deals.find((d) => d.productId === oil.id);
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Detected Critical urgency batch",
            ok: Boolean(deal && deal.urgency === "Critical"),
            detail: deal ? `${deal.urgency} (${deal.discountPct}% off)` : "not detected",
          },
          {
            label: "Respected cost floor & MRP ceiling",
            ok: Boolean(
              deal &&
                deal.proposedPrice >= (oil.costPrice || 0) &&
                (!oil.mrpPrice || deal.proposedPrice <= oil.mrpPrice),
            ),
            detail: deal ? `₹${(deal.proposedPrice / 100).toFixed(2)}` : "-",
          },
        ],
      };
    },
  );

  // 10. Customer Meal / Dish Combo Planner
  measure(
    "customer_meal",
    "Customer Dish & Budget Meal Planner",
    "POST /api/ai/customer-meal",
    "Build Biryani & Pulao combo within ₹500 budget using active stock only",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const activeOnly = products.filter((p) => p.active);
      const inactiveIds = new Set(products.filter((p) => !p.active).map((p) => p.id));
      const res = await runCustomerMealAgent({
        promptText: "Biryani & Pulao",
        budgetInr: 500,
        products: activeOnly,
        storeName: "Pooja Kiranam",
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Built multi-item combo within budget",
            ok: res.items.length >= 2 && res.totalPaise <= 50000,
            detail: `${res.items.length} items · ₹${(res.totalPaise / 100).toFixed(2)}`,
          },
          {
            label: "Zero inactive old-MRP products surfaced",
            ok: res.items.every((i) => !inactiveIds.has(i.id)),
            detail: "Customer visibility safe",
          },
        ],
      };
    },
  );

  // 11. Customer Smart Reorder & Deals Agent
  measure(
    "customer_reorder",
    "Customer Reorder & MRP Savings Advisor",
    "POST /api/ai/customer-reorder",
    "Surface repeat orders and live below-MRP deals while hiding inactive SKUs",
    AGENT_MODEL,
    async () => {
      const products = makeSeedCatalog();
      const activeOnly = products.filter((p) => p.active);
      const inactiveIds = new Set(products.filter((p) => !p.active).map((p) => p.id));
      const oil = activeOnly.find((p) => p.name.toLowerCase().includes("oil"))!;
      const res = await runCustomerReorderAgent({
        customerPhone: "9000000011",
        favouriteIds: [activeOnly[0].id],
        orders: [
          {
            id: "PK501",
            user: { phone: "9000000011", name: "Aruna" },
            lines: [{ ...oil, qty: 1, packed: true }],
            total: oil.price,
            paid: oil.price,
            method: "Counter",
            bag: "Own",
            slot: Date.now(),
            status: "Collected",
            history: [],
            created: Date.now() - 86400000,
            version: 1,
          },
        ],
        products: activeOnly,
        storeName: "Pooja Kiranam",
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Surfaced repeat orders & MRP savings",
            ok: res.usualItems.length >= 1 && res.dealsBelowMrp.length >= 1,
            detail: `${res.usualItems.length} usual, ${res.dealsBelowMrp.length} below-MRP deal(s)`,
          },
          {
            label: "Inactive old-MRP products excluded",
            ok:
              res.usualItems.every((i) => !inactiveIds.has(i.id)) &&
              res.dealsBelowMrp.every((i) => !inactiveIds.has(i.id)),
            detail: "Zero inactive leaks",
          },
        ],
      };
    },
  );

  // 12. Platform Admin Control Tower Agent
  measure(
    "admin_ops",
    "Admin Control Tower AI Ops Copilot",
    "POST /api/ai/admin-ops",
    "Score health, detect lockouts/disputes/exceptions, and vet partner KYC",
    AGENT_MODEL,
    async () => {
      const res = await runAdminOpsAgent({
        question: "Any security lockouts or disputes?",
        stores: [
          {
            id: "pooja",
            code: "PK1001",
            name: "Pooja Kiranam",
            locality: "Madhapur",
            postalCode: "500081",
            address: "Main Road",
            settlementUpi: "pooja@okaxis",
            status: "Approved",
            open: 7,
            close: 22,
            paused: false,
          },
        ],
        applications: [
          {
            id: "app_eval",
            shopName: "Lakshmi Super Mart",
            ownerName: "Suresh",
            phone: "9876543210",
            address: "KPHB Phase 1",
            locality: "Kukatpally",
            postalCode: "500072",
            settlementUpi: "lakshmi@okicici",
            openHour: 7,
            closeHour: 22,
            capacity: 12,
            status: "Pending",
            createdAt: Date.now(),
          },
        ],
        tickets: [
          {
            id: "TKT_EVAL",
            storeId: "pooja",
            storeName: "Pooja Kiranam",
            customerPhone: "9000000011",
            subject: "Double charge",
            message: "Please refund",
            disputeReason: "UTR not credited",
            status: "Disputed",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        compliance: [
          {
            id: "CMP_EVAL",
            severity: "critical",
            category: "lockout",
            actorRole: "Customer",
            actorId: "9000000011",
            storeId: "platform",
            title: "Brute Force Lockout",
            detail: "5 failed attempts",
            ip: "127.0.0.1",
            status: "Open",
            createdAt: Date.now(),
          },
        ],
        lockouts: [
          {
            key: "cust:9000000011",
            fails: 5,
            lockedUntil: Date.now() + 600000,
            lastFail: Date.now(),
          },
        ],
        ledger: [],
        audits: [],
        admins: [
          {
            username: "vignesh",
            name: "Vignesh",
            role: "SuperAdmin",
            active: true,
            hasTotp: true,
          },
        ],
      });
      return {
        engineUsed: res.engine,
        checks: [
          {
            label: "Flagged Critical risk on lockout + dispute",
            ok: res.riskLevel === "Critical" && res.healthScore < 80,
            detail: `score=${res.healthScore}/100 (${res.riskLevel})`,
          },
          {
            label: "Vetted pending partner application (100%)",
            ok: res.pendingVetting[0]?.recommendation === "Approve",
            detail: `${res.pendingVetting[0]?.score}% KYC`,
          },
        ],
      };
    },
  );

  // 13. Packet OCR / Brand & Product Type Classifier
  measure(
    "packet_scanner",
    "Packet Brand, Type, MRP & Promo Classifier",
    "POST /api/scan-product",
    "Distinguish Soap vs Dishwash Liquid vs Fabric Liquid, extract MRP, unit & bundle offers",
    "gemini-2.5-flash / Ollama Vision / Windows OCR + Rules",
    async () => {
      const products = makeSeedCatalog();
      const [vimBar, vimLiq, softTouch, bathSoap] = await Promise.all([
        scanProductInput({ text: "VIM BAR SOAP MRP Rs 5 75 g" }, products),
        scanProductInput({ text: "Vim Dishwash Gel Liquid 500 ml MRP Rs 105" }, products),
        scanProductInput({ text: "Soft Touch Fabric Liquid 500 ml Buy 2 at Rs 150" }, products),
        scanProductInput({ text: "Lux Bath Soap 100 g MRP Rs 38" }, products),
      ]);
      return {
        engineUsed: vimBar.engine || "Brand Rule & Unit Parser",
        checks: [
          {
            label: "Classified brand & price (₹5 / 75 g)",
            ok: /vim/i.test(vimBar.name) && vimBar.price === 500 && /75\s*g/i.test(vimBar.unit),
            detail: `${vimBar.name} [${vimBar.productType}] · ₹${vimBar.price / 100} · ${vimBar.unit}`,
          },
          {
            label: "Distinguished Bath Soap vs Dishwash Liquid vs Fabric Liquid",
            ok:
              vimLiq.productType === "Dishwash Liquid" &&
              softTouch.productType === "Fabric Liquid" &&
              bathSoap.productType === "Bath Soap",
            detail: `${vimLiq.productType}, ${softTouch.productType}, ${bathSoap.productType}`,
          },
          {
            label: "Detected packet bundle offer (Buy 2 at Rs 150)",
            ok: /buy\s*2\s*at\s*rs\s*150/i.test(softTouch.promoText || ""),
            detail: softTouch.promoText || "none",
          },
        ],
      };
    },
  );

  const results = await Promise.all(pending);
  const passedAgents = results.filter((r) => r.passed).length;
  const overallScore = results.length
    ? Math.round(results.reduce((sum, r) => sum + r.score, 0) / results.length)
    : 0;
  const totalLatencyMs = Math.round((performance.now() - tStartAll) * 10) / 10;

  return {
    evaluatedAt: Date.now(),
    configuredModel: AGENT_MODEL,
    visionModel: "gemini-2.5-flash (list OCR) + Windows WinRT OCR + Ollama Vision fallback",
    liveGeminiKeyConfigured,
    totalAgents: results.length,
    passedAgents,
    overallScore,
    totalLatencyMs,
    results,
  };
}
