export const cats = [
  "Dairy & eggs",
  "Atta & rice",
  "Oil & masala",
  "Snacks",
  "Drinks",
  "Home care",
  "Fruits & veg",
  "Bakery",
  "Dal & sugar",
];
export type PricingMode = "manual" | "markup_pct" | "margin_pct" | "min_profit";
export type PricingRounding = "nearest_1" | "ceil_1" | "nearest_5" | "exact";
export type CostBasis = "latest" | "wac";
export type PricingRule = {
  mode: PricingMode;
  /** Markup % (e.g. 4.17), Margin % (e.g. 4.0), or fixed min profit in paise (e.g. 700 for ₹7) */
  targetValue: number;
  /** When true, keep selling price steady if dealer cost drops (capture bonus margin) */
  holdOnDrop: boolean;
  rounding: PricingRounding;
  costBasis?: CostBasis;
  /** Optional minimum acceptable gross margin % before flagging an MRP squeeze warning */
  minMarginPct?: number;
};
export type PriceHistoryEntry = {
  price: number;
  costPrice?: number;
  mrpPrice?: number;
  reason: string;
  at: number;
};
export type ProductPromo =
  | { kind: "bogo"; buyQty: number; getQty: number; label?: string }
  | { kind: "free_gift"; buyQty: number; giftText: string; label?: string }
  | { kind: "bundle_price"; buyQty: number; bundlePrice: number; label?: string };
export type ProductPackSpec = {
  packName: string;
  packsPerCase: number;
  itemsPerPack?: number;
};
export type Product = {
  id: number;
  name: string;
  nameTe?: string;
  productType?: string;
  unit: string;
  price: number;
  stock: number;
  cat: number;
  aliases: string;
  active: boolean;
  barcode?: string;
  costPrice?: number;
  mrpPrice?: number;
  mrpHistory?: { price: number; active: false; changedAt: number }[];
  pricingRule?: PricingRule;
  priceHistory?: PriceHistoryEntry[];
  promo?: ProductPromo;
  packSpec?: ProductPackSpec;
  lowStockThreshold?: number;
  photo?: number;
  mediaId?: number;
  supersedesProductId?: number;
  supersededById?: number;
};
export type Basket = Record<number, number>;
export type Line = Product & { qty: number; packed: boolean };
export type User = { name: string; phone: string };
export type OrderUpdate = { message: string; at: number };
export type StockProposal = {
  id: string;
  missingId: number;
  missingName: string;
  replacement?: Line;
  note?: string;
};
export type Order = {
  id: string;
  user: User;
  lines: Line[];
  proposal?: Line[];
  stockProposals?: StockProposal[];
  proposalNote?: string;
  unavailable?: number;
  unavailables?: number[];
  by?: string;
  slot: number;
  status: string;
  version: number;
  total: number;
  paid: number;
  method: string;
  upiRef?: string;
  paymentId?: string;
  refundDue?: number;
  refundStatus?: "Pending" | "Refunded";
  refundId?: string;
  refundError?: string;
  customerUpi?: string;
  outOfStock?: Line[];
  bag: string;
  created: number;
  arrival?: boolean;
  atStore?: boolean;
  pin?: string;
  pass?: string;
  family?: string;
  reason?: string;
  preDeducted?: { id: number; qty: number }[];
  history: (string | OrderUpdate)[];
};
export type ListRequest = {
  id: string;
  user: User;
  note: string;
  customerNote?: string;
  photo: boolean;
  photoScanned?: boolean;
  quote?: Line[];
  allocated?: { id: number; qty: number }[];
  version: number;
  closed: boolean;
};
export type Settings = {
  address: string;
  open: number;
  close: number;
  capacity: number;
  paused: boolean;
  locality?: string;
  postalCode?: string;
  settlementUpi?: string;
  paymentQrVersion?: number;
  simpleInventory?: boolean;
  lat?: number;
  lng?: number;
};
export type StaffRole = "Owner" | "Manager" | "Packer" | "Cashier";
export type StoreStatus = "Pending" | "Approved" | "Suspended";
export type StoreSummary = {
  id: string;
  code: string;
  name: string;
  locality: string;
  postalCode: string;
  address: string;
  settlementUpi?: string;
  status: StoreStatus;
  open: number;
  close: number;
  paused: boolean;
  earliestSlot?: number;
  lat?: number;
  lng?: number;
  distanceKm?: number;
};
export type StaffMember = {
  id: string;
  storeId: string;
  phone: string;
  name: string;
  role: StaffRole;
  hasTotp?: boolean;
  active: boolean;
  createdAt: number;
};
export type PartnerApplication = {
  id: string;
  shopName: string;
  ownerName: string;
  phone: string;
  address: string;
  locality: string;
  postalCode: string;
  settlementUpi: string;
  openHour: number;
  closeHour: number;
  capacity: number;
  status: "Pending" | "Approved" | "Rejected";
  storeId?: string;
  storeCode?: string;
  createdAt: number;
  reviewedAt?: number;
};
export type CustomerProfile = {
  phone: string;
  homeStoreId?: string;
  language: "en" | "te";
  favouritesByStore: Record<string, number[]>;
  defaultUpi?: string;
};
export type TicketRoute = "Store" | "Admin" | "Developers";
export type TicketMessage = {
  id: string;
  senderRole: "Customer" | "Merchant" | "Admin";
  senderName?: string;
  text: string;
  at: number;
};
export type SupportTicket = {
  id: string;
  storeId: string;
  storeName?: string;
  orderId?: string;
  parentTicketId?: string;
  customerPhone: string;
  createdByRole?: "Customer" | "Merchant" | "Admin";
  target?: TicketRoute;
  merchantHidden?: boolean;
  subject: string;
  message: string;
  reply?: string;
  disputeReason?: string;
  messages?: TicketMessage[];
  status: "Open" | "In review" | "Disputed" | "Resolved";
  assignedTo?: string;
  createdAt: number;
  updatedAt: number;
};
export type AuditEntry = {
  id: string;
  actorRole: string;
  actorId: string;
  storeId: string;
  action: string;
  target: string;
  reason: string;
  createdAt: number;
};
export type ComplianceAlert = {
  id: string;
  severity: "critical" | "warning" | "info";
  category: string;
  actorRole: string;
  actorId: string;
  storeId: string;
  title: string;
  detail: string;
  ip: string;
  status: "Open" | "Acknowledged" | "Resolved";
  resolvedBy?: string;
  resolutionNote?: string;
  createdAt: number;
  resolvedAt?: number;
};
export type ActiveLockout = {
  key: string;
  fails: number;
  lockedUntil: number;
  lastFail: number;
};
export type LedgerEntry = {
  id: string;
  storeId: string;
  orderId: string;
  kind: "Capture" | "Refund" | "Counter";
  method: string;
  amount: number;
  status: "Captured" | "Pending" | "Failed" | "Refunded";
  providerRef: string;
  createdAt: number;
};
export type Subscription = {
  storeId: string;
  planName: string;
  monthlyFee: number;
  status: "Trial" | "Active" | "Grace" | "Cancelled";
  trialEndsAt: number;
  renewsAt: number;
  failedAttempts: number;
  updatedAt: number;
};
export type InventoryBatch = {
  id: string;
  storeId: string;
  productId: number;
  batchCode: string;
  supplier: string;
  costPrice: number;
  qty: number;
  remainingQty: number;
  expiryDate: string;
  createdAt: number;
};
export type RestockAlert = {
  storeId: string;
  productId: number;
  customerPhone: string;
  productName?: string;
  inStock?: boolean;
  notifiedAt?: number;
};
export const loose = (p: Product) => p.unit === "kg";
export const cost = (p: Product, q: number) => {
  if (
    !loose(p) &&
    p.promo?.kind === "bundle_price" &&
    p.promo.buyQty >= 2 &&
    p.promo.bundlePrice > 0
  ) {
    const qty = Math.max(0, Math.round(q));
    const sets = Math.floor(qty / p.promo.buyQty);
    const rem = qty % p.promo.buyQty;
    return sets * p.promo.bundlePrice + rem * p.price;
  }
  return Math.round((p.price * q) / (loose(p) ? 1000 : 1));
};
export const bill = (ls: Line[]) => ls.reduce((a, l) => a + cost(l, l.qty), 0);
export const money = (p: number) =>
  "₹" +
  (p / 100).toLocaleString("en-IN", { minimumFractionDigits: p % 100 ? 2 : 0 });

export function formatPromoBadge(promo?: ProductPromo): string {
  if (!promo) return "";
  if (promo.label?.trim()) return promo.label.trim();
  if (promo.kind === "bogo") {
    return promo.buyQty === 1 && promo.getQty === 1
      ? "Buy 1 Get 1 Free"
      : `Buy ${promo.buyQty} Get ${promo.getQty} Free`;
  }
  if (promo.kind === "free_gift") {
    return promo.buyQty > 1
      ? `Buy ${promo.buyQty} · ${promo.giftText}`
      : promo.giftText;
  }
  return `Buy ${promo.buyQty} for ${money(promo.bundlePrice)}`;
}

export function formatPackSpecLabel(spec?: ProductPackSpec): string {
  if (!spec || spec.packsPerCase <= 0) return "";
  if (spec.itemsPerPack && spec.itemsPerPack > 1) {
    const total = spec.packsPerCase * spec.itemsPerPack;
    return `${spec.packsPerCase} ${spec.packName} × ${spec.itemsPerPack} = ${total} pcs`;
  }
  return `1 ${spec.packName} = ${spec.packsPerCase} pcs`;
}
export const priceMarkupPercent = (costPrice: number, sellingPrice: number) =>
  costPrice > 0 ? ((sellingPrice - costPrice) / costPrice) * 100 : undefined;
export const grossMarginPercent = (costPrice: number, sellingPrice: number) =>
  sellingPrice > 0 ? ((sellingPrice - costPrice) / sellingPrice) * 100 : undefined;
export const suggestedSellingPrice = (
  currentCost: number,
  currentSelling: number,
  nextCost: number,
) =>
  currentCost > 0 && nextCost >= 0
    ? Math.round(nextCost * (currentSelling / currentCost))
    : undefined;

export function applyPriceRounding(
  paise: number,
  rounding: PricingRounding,
  minPaise = 100,
): number {
  if (!Number.isFinite(paise) || paise <= 0) return minPaise;
  let rounded: number;
  switch (rounding) {
    case "exact":
      rounded = Math.round(paise);
      break;
    case "ceil_1":
      rounded = Math.ceil(paise / 100) * 100;
      break;
    case "nearest_5":
      rounded =
        paise < 250
          ? Math.ceil(paise / 100) * 100
          : Math.round(paise / 500) * 500;
      break;
    case "nearest_1":
    default:
      rounded = Math.round(paise / 100) * 100;
      break;
  }
  return Math.max(minPaise, rounded);
}

export type DynamicPriceResult = {
  finalPrice: number;
  competitivePrice: number;
  rawTargetPrice: number;
  heldByFloor: boolean;
  clampedByMrp: boolean;
  mrpSqueezed: boolean;
  belowCost: boolean;
  profitPaise: number;
  markupPct?: number;
  marginPct?: number;
};

export function computeDynamicPrice(input: {
  costPrice: number;
  currentPrice: number;
  mrpPrice?: number;
  looseKg?: boolean;
  rule: PricingRule;
}): DynamicPriceResult {
  const minPaise = input.looseKg ? 500 : 100;
  const costPrice = Math.max(0, Math.round(input.costPrice || 0));
  const currentPrice = Math.max(0, Math.round(input.currentPrice || 0));
  const mrp =
    input.mrpPrice !== undefined && input.mrpPrice > 0
      ? Math.round(input.mrpPrice)
      : undefined;
  const { rule } = input;

  let rawTarget = currentPrice || minPaise;
  if (costPrice > 0 && rule.mode !== "manual") {
    if (rule.mode === "markup_pct") {
      rawTarget = costPrice * (1 + Math.max(0, rule.targetValue) / 100);
    } else if (rule.mode === "margin_pct") {
      const pct = Math.min(90, Math.max(0, rule.targetValue));
      rawTarget = costPrice / (1 - pct / 100);
    } else if (rule.mode === "min_profit") {
      rawTarget = costPrice + Math.max(0, rule.targetValue);
    }
  }

  const uncappedComputed =
    rule.mode === "manual" || costPrice <= 0
      ? currentPrice || minPaise
      : applyPriceRounding(rawTarget, rule.rounding, minPaise);
  const competitivePrice =
    mrp !== undefined && uncappedComputed > mrp ? mrp : uncappedComputed;

  let finalPrice = competitivePrice;
  let heldByFloor = false;
  if (
    rule.mode !== "manual" &&
    costPrice > 0 &&
    rule.holdOnDrop &&
    currentPrice > 0 &&
    competitivePrice < currentPrice
  ) {
    finalPrice = currentPrice;
    heldByFloor = true;
  }

  let clampedByMrp = false;
  if (mrp !== undefined && finalPrice > mrp) {
    finalPrice = mrp;
    clampedByMrp = true;
  } else if (!heldByFloor && mrp !== undefined && uncappedComputed > mrp) {
    clampedByMrp = true;
  }

  const profitPaise = costPrice > 0 ? finalPrice - costPrice : 0;
  const markupPct = priceMarkupPercent(costPrice, finalPrice);
  const marginPct = grossMarginPercent(costPrice, finalPrice);
  const belowCost = costPrice > 0 && finalPrice < costPrice;
  const mrpSqueezed = Boolean(
    belowCost ||
      clampedByMrp ||
      (rule.minMarginPct !== undefined &&
        marginPct !== undefined &&
        marginPct < rule.minMarginPct),
  );

  return {
    finalPrice,
    competitivePrice,
    rawTargetPrice: Math.round(rawTarget),
    heldByFloor,
    clampedByMrp,
    mrpSqueezed,
    belowCost,
    profitPaise,
    markupPct,
    marginPct,
  };
}

export function computeBatchWac(
  productId: number,
  batches: InventoryBatch[],
): { wacCost?: number; batchQty: number; oldestCost?: number } {
  const active = batches.filter(
    (b) => b.productId === productId && b.remainingQty > 0,
  );
  if (!active.length) return { batchQty: 0 };
  let totalQty = 0;
  let totalCost = 0;
  for (const b of active) {
    totalQty += b.remainingQty;
    totalCost += b.remainingQty * b.costPrice;
  }
  if (totalQty <= 0) return { batchQty: 0 };
  const oldest = [...active].sort((a, b) => a.createdAt - b.createdAt)[0];
  return {
    wacCost: Math.round(totalCost / totalQty),
    batchQty: totalQty,
    oldestCost: oldest?.costPrice,
  };
}

export function formatPricingRule(rule?: PricingRule): string {
  if (!rule || rule.mode === "manual") return "Manual";
  const base =
    rule.mode === "markup_pct"
      ? `+${Number(rule.targetValue.toFixed(1))}% markup`
      : rule.mode === "margin_pct"
        ? `${Number(rule.targetValue.toFixed(1))}% margin`
        : `+${money(rule.targetValue)} profit`;
  return rule.holdOnDrop ? `${base} · Sticky` : base;
}
export const amount = (p: Product, q: number) => {
  if (!loose(p)) return q + " × " + p.unit;
  const kg = Math.floor(q / 1000);
  const g = q % 1000;
  if (kg && g) return `${kg} kg ${g} g`;
  if (kg) return `${kg} kg`;
  return `${g} g`;
};
export const terminal = (o: Order) =>
  ["Collected", "Cancelled", "No-show"].includes(o.status);
export const unchangedLine = (o: Order, line: Line) =>
  (!o.proposal || o.proposal.some((p) => p.id === line.id && p.qty === line.qty)) &&
  !o.stockProposals?.some((sp) => sp.missingId === line.id);
export const unavailableIds = (o: Order) =>
  Array.from(
    new Set([
      ...(o.stockProposals?.map((sp) => sp.missingId) || []),
      ...(o.unavailables?.length
        ? o.unavailables
        : o.unavailable !== undefined
          ? [o.unavailable]
          : []),
    ]),
  );
export const time = (t: number) =>
  new Date(t).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
export const groupImages = [0, 3, 2, 4, 5, 6, 10, 12, 9];

export const KIRANA_LEXICON: {
  triggers: string[];
  te: string;
  aliases: string[];
  groups?: string[];
  matchNameOnly?: boolean;
}[] = [
  // Dairy & Poultry
  {
    triggers: ["buttermilk", "majjiga", "chaas"],
    te: "మజ్జిగ",
    aliases: ["majjiga", "buttermilk", "chaas", "మజ్జిగ"],
    groups: ["dairy"],
  },
  {
    triggers: ["ghee", "neyyi"],
    te: "నెయ్యి",
    aliases: ["neyyi", "ghee", "cow ghee", "నెయ్యి"],
    groups: ["dairy"],
  },
  {
    triggers: ["butter", "venna", "amul butter"],
    te: "వెన్న",
    aliases: ["venna", "butter", "వెన్న"],
    groups: ["dairy"],
  },
  {
    triggers: ["paneer", "cottage cheese"],
    te: "పన్నీర్",
    aliases: ["paneer", "పన్నీర్"],
    groups: ["dairy"],
  },
  {
    triggers: ["cheese"],
    te: "చీజ్",
    aliases: ["cheese", "చీజ్"],
    groups: ["dairy"],
  },
  {
    triggers: ["curd", "perugu", "dahi", "yogurt"],
    te: "పెరుగు",
    aliases: ["perugu", "curd", "dahi", "పెరుగు"],
    groups: ["dairy"],
  },
  {
    triggers: ["milk", "paalu", "palu"],
    te: "పాలు",
    aliases: ["paalu", "palu", "milk", "పాలు"],
    groups: ["dairy"],
  },
  {
    triggers: ["egg", "eggs", "gudlu", "guddlu"],
    te: "కోడి గుడ్లు",
    aliases: ["gudlu", "guddlu", "eggs", "kodi gudlu", "గుడ్లు", "కోడి గుడ్లు"],
  },

  // Oils (specific non-cooking & seed oils MUST precede nuts/seeds & generic cooking oil)
  {
    triggers: ["coconut oil", "coconut hair oil", "parachute", "kobbari nune", "kobbari noone", "kopra oil"],
    te: "కొబ్బరి నూనె",
    aliases: ["kobbari nune", "kobbari noone", "coconut oil", "hair oil", "కొబ్బరి నూనె", "తల నూనె"],
    groups: ["oil", "coconut"],
  },
  {
    triggers: ["hair oil", "almond oil", "almond drops", "bajaj almond", "navratna", "indulekha", "kesh king", "amla oil", "jasmine hair oil", "thala nune", "tala nune"],
    te: "తల నూనె",
    aliases: ["thala nune", "tala nune", "hair oil", "almond oil", "badam nune", "తల నూనె"],
    groups: ["oil", "almond"],
  },
  {
    triggers: ["olive oil"],
    te: "ఆలివ్ నూనె",
    aliases: ["olive oil", "ఆలివ్ నూనె"],
    groups: ["oil"],
  },
  {
    triggers: ["mustard oil", "aava nune", "sarson oil"],
    te: "ఆవ నూనె",
    aliases: ["mustard oil", "aava nune", "sarson", "ఆవ నూనె"],
    groups: ["oil", "mustard"],
  },
  {
    triggers: ["sesame oil", "gingelly oil", "til oil", "nuvvula nune"],
    te: "నువ్వుల నూనె",
    aliases: ["nuvvula nune", "sesame oil", "gingelly oil", "నువ్వుల నూనె"],
    groups: ["oil"],
  },
  {
    triggers: ["groundnut oil", "peanut oil", "palli nune", "verusanaga nune"],
    te: "వేరుశనగ నూనె",
    aliases: ["palli nune", "verusanaga nune", "groundnut oil", "peanut oil", "వేరుశనగ నూనె"],
    groups: ["oil", "peanut"],
  },
  {
    triggers: ["castor oil", "amudam"],
    te: "ఆముదం నూనె",
    aliases: ["amudam", "castor oil", "ఆముదం నూనె"],
    groups: ["oil"],
  },
  {
    triggers: ["rice bran oil"],
    te: "వంట నూనె",
    aliases: ["rice bran oil", "vanta nune", "cooking oil", "nune", "వంట నూనె", "రైస్ బ్రాన్ నూనె"],
    groups: ["oil", "rice"],
  },
  {
    triggers: ["sunflower oil", "freedom oil", "cooking oil", "palm oil", "palmolein", "soyabean oil", "gold drop", "golddrop", "saffola", "fortune", "vanta nune", "nune", "noone", "oil"],
    te: "వంట నూనె",
    aliases: ["nune", "noone", "vanta nune", "cooking oil", "నూనె", "వంట నూనె"],
    groups: ["oil"],
    matchNameOnly: true,
  },

  // Flours, Rava, Millets & Grains
  {
    triggers: ["atta", "whole wheat", "aashirvaad", "ashirvad", "godhuma", "goduma", "wheat flour"],
    te: "గోధుమ పిండి",
    aliases: ["godhuma pindi", "goduma", "atta", "aashirvaad", "wheat flour", "pindi", "గోధుమ పిండి"],
    groups: ["flour"],
  },
  {
    triggers: ["maida", "all-purpose flour", "all purpose flour", "refined flour"],
    te: "మైదా పిండి",
    aliases: ["maida", "maida pindi", "flour", "pindi", "మైదా పిండి"],
    groups: ["flour"],
  },
  {
    triggers: ["rice flour", "beeyam pindi", "biyyam pindi", "biyam pindi"],
    te: "బియ్యం పిండి",
    aliases: ["beeyam pindi", "biyyam pindi", "biyam pindi", "rice flour", "rice powder", "pindi", "బియ్యం పిండి"],
    groups: ["flour", "rice"],
  },
  {
    triggers: ["ragi", "raagi", "finger millet"],
    te: "రాగి పిండి",
    aliases: ["ragi pindi", "raagi pindi", "ragi powder", "ragi flour", "pindi", "రాగి పిండి"],
    groups: ["flour"],
  },
  {
    triggers: ["corn flour", "cornflour", "corn starch", "maize flour", "mokka jonna pindi"],
    te: "మొక్కజొన్న పిండి",
    aliases: ["corn flour", "cornflour", "mokka jonna pindi", "pindi", "మొక్కజొన్న పిండి"],
    groups: ["flour"],
  },
  {
    triggers: ["jowar flour", "jonna pindi"],
    te: "జొన్న పిండి",
    aliases: ["jonna pindi", "jowar flour", "pindi", "జొన్న పిండి"],
    groups: ["flour", "millet"],
  },
  {
    triggers: ["jonnalu", "jonna", "jowar", "sorghum"],
    te: "జొన్నలు",
    aliases: ["jonnalu", "jonna", "jowar", "sorghum", "jonna pindi", "జొన్నలు", "జొన్న పిండి"],
    groups: ["millet"],
  },
  {
    triggers: ["sajjalu", "sajja", "bajra", "pearl millet"],
    te: "సజ్జలు",
    aliases: ["sajjalu", "sajja", "bajra", "pearl millet", "సజ్జలు"],
  },
  {
    triggers: ["korralu", "korra", "foxtail millet"],
    te: "కొర్రలు",
    aliases: ["korralu", "korra", "foxtail millet", "కొర్రలు"],
  },
  {
    triggers: ["besan", "gram flour", "senaga pindi", "senagapindi"],
    te: "శనగపిండి",
    aliases: ["senaga pindi", "senagapindi", "chana pindi", "besan", "gram flour", "pindi", "శనగపిండి"],
    groups: ["flour"],
  },
  {
    triggers: ["wheat rava", "daliya", "dalia", "broken wheat", "godhuma rava"],
    te: "గోధుమ రవ్వ",
    aliases: ["wheat rava", "godhuma rava", "daliya", "broken wheat", "గోధుమ రవ్వ"],
    groups: ["rava"],
  },
  {
    triggers: ["idli rava", "rava", "suji", "sooji", "semolina", "bombay rava"],
    te: "రవ్వ",
    aliases: ["rava", "ravva", "suji", "idli rava", "రవ్వ"],
    groups: ["rava"],
  },
  {
    triggers: ["poha", "flattened rice", "beaten rice", "atukulu", "avalakki"],
    te: "అటుకులు",
    aliases: ["atukulu", "poha", "flattened rice", "అటుకులు"],
    groups: ["rice"],
  },
  {
    triggers: ["puffed rice", "murmura", "maramaralu", "borugulu"],
    te: "మరమరాలు",
    aliases: ["maramaralu", "borugulu", "murmura", "puffed rice", "మరమరాలు"],
    groups: ["rice"],
  },
  {
    triggers: ["sago", "sabudana", "saggubiyyam"],
    te: "సగ్గుబియ్యం",
    aliases: ["saggubiyyam", "sabudana", "sago", "సగ్గుబియ్యం"],
  },
  {
    triggers: ["vermicelli", "semiya", "sevai"],
    te: "సేమియా",
    aliases: ["semiya", "vermicelli", "సేమియా"],
  },
  {
    triggers: ["oats", "quaker oats", "saffola oats"],
    te: "ఓట్స్",
    aliases: ["oats", "ఓట్స్"],
  },
  {
    triggers: ["muesli", "granola", "cornflakes", "corn flakes", "chocos"],
    te: "ముఎస్లీ / కార్న్‌ఫ్లేక్స్",
    aliases: ["muesli", "granola", "cornflakes", "breakfast cereal", "cereal", "ముఎస్లీ"],
    groups: ["cereal"],
  },
  {
    triggers: ["basmati rice", "basmati"],
    te: "బాస్మతి బియ్యం",
    aliases: ["basmati", "basmati biyyam", "biyyam", "rice", "బాస్మతి బియ్యం", "బియ్యం"],
    groups: ["rice"],
  },
  {
    triggers: ["sona masoori", "raw rice", "boiled rice", "steam rice", "brown rice", "rice", "biyyam", "beeyam"],
    te: "బియ్యం",
    aliases: ["biyyam", "beeyam", "biyam", "rice", "sona masoori", "బియ్యం"],
    groups: ["rice"],
  },

  // Sweeteners & Honey
  {
    triggers: ["sugar", "panchadara", "chakkera"],
    te: "పంచదార",
    aliases: ["panchadara", "panchadhara", "chakkera", "chekkera", "sugar", "చక్కెర", "పంచదార"],
  },
  {
    triggers: ["jaggery", "bellam", "gud"],
    te: "బెల్లం",
    aliases: ["bellam", "jaggery", "gud", "బెల్లం"],
  },
  {
    triggers: ["honey", "tene", "dabur honey"],
    te: "తేనె",
    aliases: ["tene", "theney", "honey", "తేనె"],
  },

  // Pulses, Lentils & Beans
  {
    triggers: ["toor dal", "tur dal", "arhar dal", "kandi pappu", "tuar"],
    te: "కంది పప్పు",
    aliases: ["pappu", "kandi pappu", "kandipappu", "toor dal", "dal", "పప్పు", "కంది పప్పు"],
    groups: ["dal"],
  },
  {
    triggers: ["moong dal", "pesara pappu"],
    te: "పెసర పప్పు",
    aliases: ["pesara pappu", "pesarapappu", "moong dal", "pappu", "పెసర పప్పు"],
    groups: ["dal"],
  },
  {
    triggers: ["green gram", "whole moong", "pesarlu", "pesalu"],
    te: "పెసర్లు",
    aliases: ["pesarlu", "pesalu", "green gram", "whole moong", "పెసర్లు"],
    groups: ["dal"],
  },
  {
    triggers: ["urad dal", "urad gota", "minapa pappu", "uddipappu"],
    te: "మినప పప్పు",
    aliases: ["minapa pappu", "minapappu", "uddipappu", "urad dal", "pappu", "మినప పప్పు"],
    groups: ["dal"],
  },
  {
    triggers: ["black gram", "whole urad", "minumulu"],
    te: "మినుములు",
    aliases: ["minumulu", "black gram", "whole urad", "మినుములు"],
    groups: ["dal"],
  },
  {
    triggers: ["chana dal", "bengal gram", "senaga pappu"],
    te: "శనగ పప్పు",
    aliases: ["senaga pappu", "senagapappu", "chana dal", "pappu", "శనగ పప్పు"],
    groups: ["dal"],
  },
  {
    triggers: ["masoor dal", "red lentil"],
    te: "ఎర్ర కంది పప్పు",
    aliases: ["masoor dal", "red lentil", "pappu", "ఎర్ర కంది పప్పు"],
    groups: ["dal"],
  },
  {
    triggers: ["kabuli chana", "white chickpeas", "chole", "tella senagalu"],
    te: "తెల్ల శెనగలు",
    aliases: ["kabuli chana", "chole", "white chickpeas", "tella senagalu", "తెల్ల శెనగలు"],
    groups: ["dal"],
  },
  {
    triggers: ["kala chana", "black chickpeas", "nalla senagalu", "chickpeas", "senagalu"],
    te: "నల్ల శెనగలు",
    aliases: ["kala chana", "nalla senagalu", "senagalu", "chickpeas", "నల్ల శెనగలు"],
    groups: ["dal"],
  },
  {
    triggers: ["rajma", "kidney beans"],
    te: "రాజ్మా",
    aliases: ["rajma", "kidney beans", "రాజ్మా"],
    groups: ["dal"],
  },
  {
    triggers: ["horse gram", "ulavalu"],
    te: "ఉలవలు",
    aliases: ["ulavalu", "horse gram", "ఉలవలు"],
    groups: ["dal"],
  },
  {
    triggers: ["cowpeas", "lobia", "alasandalu", "black eyed peas"],
    te: "అలసందలు",
    aliases: ["alasandalu", "lobia", "cowpeas", "అలసందలు"],
    groups: ["dal"],
  },
  {
    triggers: ["peanuts", "peanut", "groundnuts", "groundnut", "pallilu", "verusenaga"],
    te: "వేరుశనగ పప్పు / పల్లీలు",
    aliases: ["pallilu", "verusenaga", "verusenaga pappu", "peanuts", "groundnuts", "పల్లీలు", "వేరుశనగ పప్పు"],
    groups: ["peanut"],
  },

  // Dry Fruits & Coconut
  {
    triggers: ["dry coconut", "kopra", "copra", "endu kobbari"],
    te: "ఎండు కొబ్బరి",
    aliases: ["endu kobbari", "kopra", "dry coconut", "ఎండు కొబ్బరి"],
    groups: ["coconut"],
  },
  {
    triggers: ["coconut", "kobbarikaya", "nariyal"],
    te: "కొబ్బరికాయ",
    aliases: ["kobbarikaya", "kobbari", "coconut", "కొబ్బరికాయ"],
    groups: ["coconut"],
  },
  {
    triggers: ["cashew", "cashews", "kaju", "jeedipappu"],
    te: "జీడిపప్పు",
    aliases: ["jeedipappu", "kaju", "cashews", "జీడిపప్పు"],
  },
  {
    triggers: ["almonds", "almond", "badam"],
    te: "బాదం పప్పు",
    aliases: ["badam", "badam pappu", "almonds", "బాదం పప్పు"],
    groups: ["almond"],
  },
  {
    triggers: ["raisins", "kismis", "kishmish", "endu draksha"],
    te: "కిస్‌మిస్ / ఎండుద్రాక్ష",
    aliases: ["kismis", "kishmish", "endu draksha", "raisins", "కిస్‌మిస్", "ఎండుద్రాక్ష"],
  },
  {
    triggers: ["dates", "kharjuram", "khajoor"],
    te: "ఖర్జూరం",
    aliases: ["kharjuram", "khajoor", "dates", "ఖర్జూరం"],
  },
  {
    triggers: ["pista", "pistachio"],
    te: "పిస్తా",
    aliases: ["pista", "pistachio", "పిస్తా"],
  },

  // Spices, Herbs & Condiments
  {
    triggers: ["green chilli", "green chili", "pachi mirchi", "pachimirchi"],
    te: "పచ్చిమిర్చి",
    aliases: ["pachi mirchi", "pachimirchi", "green chilli", "పచ్చిమిర్చి"],
    groups: ["chilli"],
  },
  {
    triggers: ["chilli", "chili", "mirchi", "karam", "kaaram"],
    te: "మిరప కారం",
    aliases: ["karam", "kaaram", "mirchi", "chilli", "కారం", "మిరప కారం"],
    groups: ["chilli"],
  },
  {
    triggers: ["mustard seeds", "mustard", "aavalu", "aavulu", "avalu", "rai"],
    te: "ఆవాలు",
    aliases: ["aavalu", "aavulu", "avalu", "avulu", "mustard", "rai", "ఆవాలు"],
    groups: ["mustard"],
  },
  {
    triggers: ["fenugreek", "menthulu", "mentulu", "mentlulu", "menthi", "methi"],
    te: "మెంతులు",
    aliases: ["menthulu", "mentulu", "mentlulu", "menthi", "methi", "fenugreek", "మెంతులు"],
  },
  {
    triggers: ["cumin", "jeera", "jeelakarra", "jelakara"],
    te: "జీలకర్ర",
    aliases: ["jeelakarra", "jelakara", "jelakarra", "jeelakara", "jeera", "cumin", "జీలకర్ర"],
  },
  {
    triggers: ["turmeric", "pasupu", "haldi"],
    te: "పసుపు",
    aliases: ["pasupu", "turmeric", "haldi", "పసుపు"],
  },
  {
    triggers: ["coriander leaves", "cilantro", "kothimeera", "kothimira"],
    te: "కొత్తిమీర",
    aliases: ["kothimeera", "coriander leaves", "cilantro", "కొత్తిమీర"],
    groups: ["coriander"],
  },
  {
    triggers: ["coriander", "dhaniyalu", "dhaniya"],
    te: "ధనియాలు",
    aliases: ["dhaniyalu", "dhaniya", "coriander", "ధనియాలు"],
    groups: ["coriander"],
  },
  {
    triggers: ["curry leaves", "karivepaku", "kadi patta"],
    te: "కరివేపాకు",
    aliases: ["karivepaku", "curry leaves", "కరివేపాకు"],
  },
  {
    triggers: ["black pepper", "pepper", "miriyalu", "kali mirch"],
    te: "మిరియాలు",
    aliases: ["miriyalu", "miriyam", "black pepper", "pepper", "మిరియాలు"],
  },
  {
    triggers: ["cardamom", "elaichi", "yelakulu", "elakulu"],
    te: "ఏలకులు",
    aliases: ["yelakulu", "elakulu", "elaichi", "cardamom", "ఏలకులు"],
  },
  {
    triggers: ["cloves", "clove", "lavangam", "lavangalu", "laung"],
    te: "లవంగాలు",
    aliases: ["lavangalu", "lavangam", "cloves", "లవంగాలు"],
  },
  {
    triggers: ["cinnamon", "dalchini", "dalchina chekka"],
    te: "దాల్చిన చెక్క",
    aliases: ["dalchina chekka", "dalchini", "cinnamon", "దాల్చిన చెక్క"],
  },
  {
    triggers: ["fennel", "saunf", "sompu", "sopu"],
    te: "సోంపు",
    aliases: ["sompu", "sopu", "saunf", "fennel", "సోంపు"],
  },
  {
    triggers: ["carom", "ajwain", "vamu", "omam"],
    te: "వాము",
    aliases: ["vamu", "ajwain", "carom seeds", "వాము"],
  },
  {
    triggers: ["poppy seeds", "khus khus", "gasagasalu"],
    te: "గసగసాలు",
    aliases: ["gasagasalu", "gasagasaalu", "khus khus", "poppy seeds", "గసగసాలు"],
  },
  {
    triggers: ["asafoetida", "hing", "inguva"],
    te: "ఇంగువ",
    aliases: ["inguva", "hing", "asafoetida", "ఇంగువ"],
  },
  {
    triggers: ["tamarind", "chintapandu", "imli"],
    te: "చింతపండు",
    aliases: ["chintapandu", "chinthapandu", "tamarind", "చింతపండు"],
  },
  {
    triggers: ["salt", "uppu", "namak", "tata salt"],
    te: "ఉప్పు",
    aliases: ["uppu", "salt", "ఉప్పు"],
  },
  {
    triggers: ["garam masala", "sambar masala", "biryani masala", "rasam powder", "masala", "spices"],
    te: "గరం మసాలా",
    aliases: ["garam masala", "masala", "spices", "గరం మసాలా"],
  },
  {
    triggers: ["pickle", "pickles", "achar", "pachadi", "avakaya"],
    te: "పచ్చడి / ఊరగాయ",
    aliases: ["pachadi", "avakaya", "pickle", "achar", "పచ్చడి", "ఊరగాయ"],
  },
  {
    triggers: ["papad", "appadam", "lijjat"],
    te: "అప్పడం",
    aliases: ["appadam", "papad", "అప్పడం"],
  },

  // Vegetables & Fruits
  {
    triggers: ["tomato", "tomatoes", "tamata"],
    te: "టమాటా",
    aliases: ["tamata", "tomato", "టమాటా"],
  },
  {
    triggers: ["onion", "onions", "ullipaya", "ullipayalu", "eragadda"],
    te: "ఉల్లిపాయలు",
    aliases: ["ullipaya", "ullipayalu", "eragadda", "onion", "ఉల్లిపాయలు"],
  },
  {
    triggers: ["potato", "potatoes", "bangaladumpa", "aloo"],
    te: "బంగాళాదుంప",
    aliases: ["bangaladumpa", "aloo", "potato", "బంగాళాదుంప"],
  },
  {
    triggers: ["garlic", "vellulli", "tellapaya", "lehsun"],
    te: "వెల్లుల్లి",
    aliases: ["vellulli", "tellapaya", "garlic", "వెల్లుల్లి"],
  },
  {
    triggers: ["ginger", "allam", "adrak"],
    te: "అల్లం",
    aliases: ["allam", "ginger", "అల్లం"],
  },
  {
    triggers: ["lemon", "lime", "nimmakaya"],
    te: "నిమ్మకాయ",
    aliases: ["nimmakaya", "lemon", "lime", "నిమ్మకాయ"],
  },
  {
    triggers: ["banana", "bananas", "arati", "aratipandu"],
    te: "అరటిపండ్లు",
    aliases: ["arati", "aratipandu", "banana", "అరటి", "అరటిపండ్లు"],
  },
  {
    triggers: ["apple", "apples"],
    te: "ఆపిల్",
    aliases: ["apple", "ఆపిల్"],
  },
  {
    triggers: ["mango", "mangoes", "mamidi", "mamidikaya"],
    te: "మామిడిపండు",
    aliases: ["mamidi", "mamidipandu", "mango", "మామిడిపండు"],
    groups: ["juice"],
  },

  // Beverages, Breakfast & Snacks
  {
    triggers: ["tea", "tea powder", "chai", "red label", "taj mahal", "3 roses", "chakra gold"],
    te: "టీ పొడి",
    aliases: ["tea", "tea powder", "chai", "tea podi", "టీ పొడి"],
  },
  {
    triggers: ["coffee", "bru", "nescafe", "sunrise"],
    te: "కాఫీ పొడి",
    aliases: ["coffee", "coffee podi", "కాఫీ పొడి"],
  },
  {
    triggers: ["horlicks", "boost", "bournvita", "complan", "health drink"],
    te: "హెల్త్ డ్రింక్",
    aliases: ["health drink", "హెల్త్ డ్రింక్"],
  },
  {
    triggers: ["orange juice"],
    te: "ఆరెంజ్ జ్యూస్",
    aliases: ["orange juice", "juice", "ఆరెంజ్ జ్యూస్", "జ్యూస్"],
    groups: ["juice"],
  },
  {
    triggers: ["juice", "maaza", "frooti", "tropicana", "real juice"],
    te: "జ్యూస్",
    aliases: ["juice", "drink", "జ్యూస్"],
    groups: ["juice"],
  },
  {
    triggers: ["noodles", "maggi", "yippee"],
    te: "నూడుల్స్",
    aliases: ["noodles", "నూడుల్స్"],
  },
  {
    triggers: ["pasta", "macaroni"],
    te: "పాస్తా",
    aliases: ["pasta", "macaroni", "పాస్తా"],
  },
  {
    triggers: ["bread", "loaf", "pav", "bun"],
    te: "బ్రెడ్",
    aliases: ["bread", "loaf", "బ్రెడ్"],
  },
  {
    triggers: ["biscuit", "biscuits", "cookies", "marie", "good day", "parle", "oreo"],
    te: "బిస్కెట్లు",
    aliases: ["biscuits", "cookies", "బిస్కెట్లు"],
  },
  {
    triggers: ["chips", "crisps", "lays", "kurkure", "bingo", "namkeen"],
    te: "చిప్స్",
    aliases: ["chips", "crisps", "చిప్స్"],
  },
  {
    triggers: ["mineral water", "drinking water", "water bottle", "bisleri", "kinley"],
    te: "మంచినీళ్ల బాటిల్",
    aliases: ["water bottle", "mineral water", "మంచినీళ్ల బాటిల్"],
  },

  // Personal Care, Cleaning & Pooja Items (specific cleaners/soaps BEFORE generic soap/detergent)
  {
    triggers: ["dishwash liquid", "dish wash liquid", "dishwashing liquid", "vim liquid", "pril", "exo liquid"],
    te: "గిన్నెల లిక్విడ్",
    aliases: ["dishwash liquid", "vessel cleaner", "గిన్నెల లిక్విడ్"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["dishwash bar", "dish wash bar", "vim bar", "vim soap", "micron", "scrub bar", "exo bar"],
    te: "గిన్నెల సబ్బు",
    aliases: ["dishwash bar", "ginnela sabbu", "గిన్నెల సబ్బు"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["fabric liquid", "fabric conditioner", "soft touch", "comfort", "after wash"],
    te: "బట్టల లిక్విడ్",
    aliases: ["fabric liquid", "fabric conditioner", "బట్టల లిక్విడ్"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["liquid detergent", "surf excel liquid", "ariel liquid", "matic liquid"],
    te: "లిక్విడ్ డిటర్జెంట్",
    aliases: ["liquid detergent", "detergent liquid", "లిక్విడ్ డిటర్జెంట్"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["detergent", "washing powder", "surf", "tide", "wheel", "ariel", "ghadi", "rin"],
    te: "డిటర్జెంట్ పౌడర్",
    aliases: ["detergent", "washing powder", "సబ్బు పొడి", "డిటర్జెంట్ పౌడర్"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["toilet cleaner", "floor cleaner", "surface cleaner", "harpic", "lizol", "phenyl", "colin", "domex"],
    te: "ఫ్లోర్ / టాయిలెట్ క్లీనర్",
    aliases: ["toilet cleaner", "floor cleaner", "క్లీనర్"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["handwash", "hand wash"],
    te: "హ్యాండ్ వాష్",
    aliases: ["handwash", "hand wash", "soap", "sabbu", "హ్యాండ్ వాష్"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["bath soap", "toilet soap", "santoor", "lux", "lifebuoy", "dettol", "dove", "pears", "medimix", "cinthol", "mysore sandal", "hamam", "rexona"],
    te: "స్నానపు సబ్బు",
    aliases: ["bath soap", "soap", "sabbu", "సబ్బు", "స్నానపు సబ్బు"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["soap", "sabbu", "vim"],
    te: "సబ్బు",
    aliases: ["soap", "sabbu", "సబ్బు"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["shampoo", "clinic plus", "head & shoulders", "pantene", "chik"],
    te: "షాంపూ",
    aliases: ["shampoo", "షాంపూ"],
    groups: ["soap_clean"],
  },
  {
    triggers: ["toothpaste", "tooth paste", "colgate", "pepsodent", "close up", "sensodyne", "meswak"],
    te: "టూత్ పేస్ట్",
    aliases: ["toothpaste", "paste", "టూత్ పేస్ట్"],
  },
  {
    triggers: ["toothbrush", "tooth brush"],
    te: "టూత్ బ్రష్",
    aliases: ["toothbrush", "టూత్ బ్రష్"],
  },
  {
    triggers: ["talcum powder", "talc", "ponds", "nycil"],
    te: "టాల్కమ్ పౌడర్",
    aliases: ["talcum powder", "powder", "టాల్కమ్ పౌడర్"],
  },
  {
    triggers: ["sanitary pad", "sanitary pads", "whisper", "stayfree", "sofy"],
    te: "శానిటరీ ప్యాడ్లు",
    aliases: ["sanitary pads", "శానిటరీ ప్యాడ్లు"],
  },
  {
    triggers: ["diaper", "diapers", "pampers", "huggies", "mamy poko"],
    te: "డైపర్లు",
    aliases: ["diapers", "డైపర్లు"],
  },
  {
    triggers: ["agarbatti", "agarbathi", "incense", "dhoop"],
    te: "అగరబత్తీలు",
    aliases: ["agarbatti", "agarubattilu", "incense sticks", "అగరబత్తీలు"],
  },
  {
    triggers: ["camphor", "karpuram", "kapoor"],
    te: "కర్పూరం",
    aliases: ["karpuram", "camphor", "కర్పూరం"],
  },
  {
    triggers: ["matchbox", "match box", "matches", "aggipette"],
    te: "అగ్గిపెట్టె",
    aliases: ["aggipette", "matchbox", "అగ్గిపెట్టె"],
  },
  {
    triggers: ["candle", "candles", "kovvotti", "wax candle"],
    te: "కొవ్వొత్తి",
    aliases: ["kovvotti", "candle", "కొవ్వొత్తి"],
  },
  {
    triggers: ["broom", "jhadu", "cheepuru"],
    te: "చీపురు",
    aliases: ["cheepuru", "broom", "jhadu", "చీపురు"],
  },
  {
    triggers: ["scrubber", "scotch brite", "steel wool"],
    te: "గిన్నెల స్క్రబ్బర్",
    aliases: ["scrubber", "గిన్నెల స్క్రబ్బర్"],
  },
  {
    triggers: ["mosquito coil", "good knight", "all out", "mortein"],
    te: "దోమల కాయిల్ / లిక్విడ్",
    aliases: ["mosquito coil", "దోమల కాయిల్"],
  },
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lexiconTriggerMatches(text: string, trigger: string): boolean {
  if (/[^\x00-\x7F]/.test(trigger)) return text.includes(trigger);
  return new RegExp(
    `(?:^|[^a-z0-9])${escapeRegExp(trigger)}(?:$|[^a-z0-9])`,
    "i",
  ).test(text);
}

const LEGACY_GENERIC_TELUGU = new Set([
  "వంట నూనె",
  "సబ్బు / హ్యాండ్ వాష్",
  "సబ్బు",
]);

function findPrimaryLexiconEntry(name: string) {
  const nameLower = name.toLowerCase();
  for (const entry of KIRANA_LEXICON) {
    if (entry.triggers.some((t) => lexiconTriggerMatches(nameLower, t))) {
      return entry;
    }
  }
  return undefined;
}

export function hasCuratedLexiconMatch(name: string): boolean {
  return Boolean(findPrimaryLexiconEntry(name));
}

const KIRANA_QUALIFIER_TE: Record<string, string> = {
  organic: "ఆర్గానిక్",
  roasted: "వేయించిన",
  salted: "ఉప్పు వేసిన",
  raw: "పచ్చి",
  dry: "ఎండు",
  dried: "ఎండు",
  sweet: "తీపి",
  spicy: "కారం",
  fresh: "తాజా",
  brown: "బ్రౌన్",
  black: "నల్ల",
  white: "తెల్ల",
  red: "ఎర్ర",
  green: "పచ్చ",
  yellow: "పసుపు",
  pure: "స్వచ్ఛమైన",
  desi: "నాటు",
  natu: "నాటు",
  country: "నాటు",
};

const KIRANA_FORM_TE: Record<string, string> = {
  powder: "పొడి",
  podi: "పొడి",
  flour: "పిండి",
  atta: "పిండి",
  pindi: "పిండి",
  batter: "పిండి",
  oil: "నూనె",
  nune: "నూనె",
  dal: "పప్పు",
  lentils: "పప్పు",
  pappu: "పప్పు",
  seeds: "గింజలు",
  seed: "గింజలు",
  leaves: "ఆకులు",
  leaf: "ఆకు",
  soap: "సబ్బు",
  liquid: "లిక్విడ్",
  gel: "జెల్",
  paste: "పేస్ట్",
  pickle: "పచ్చడి",
  achar: "పచ్చడి",
  mix: "మిక్స్",
  masala: "మసాలా",
  juice: "జ్యూస్",
  drink: "డ్రింక్",
  syrup: "షర్బత్",
  sharbat: "షర్బత్",
  chunks: "చంక్స్",
  flakes: "ఫ్లేక్స్",
  candy: "మిఠాయి",
  toffee: "మిఠాయి",
  chips: "చిప్స్",
  wafers: "చిప్స్",
  cream: "క్రీమ్",
  lotion: "లోషన్",
  nuts: "పప్పు",
  nut: "పప్పు",
  muesli: "ముఎస్లీ",
  granola: "గ్రానోలా",
  bar: "బార్",
};

const SYNTH_SKIP_WORDS = new Set([
  "the", "and", "with", "of", "for", "pack", "packet", "pcs", "pc", "gm", "gms",
  "kg", "ml", "ltr", "box", "bottle", "pouch", "jar", "refill", "extra", "free",
  "mega", "super", "premium", "gold", "silver", "classic", "royal", "special",
  "best", "quality", "plus", "mini", "big", "small", "brand", "new",
]);

const TE_CONSONANTS: [string, string][] = [
  ["ksh", "క్ష"],
  ["sh", "శ"],
  ["ch", "చ"],
  ["kh", "ఖ"],
  ["gh", "ఘ"],
  ["th", "త"],
  ["dh", "ద"],
  ["ph", "ఫ"],
  ["bh", "భ"],
  ["jh", "ఝ"],
  ["k", "క"],
  ["g", "గ"],
  ["c", "క"],
  ["j", "జ"],
  ["t", "ట"],
  ["d", "డ"],
  ["n", "న"],
  ["p", "ప"],
  ["f", "ఫ"],
  ["b", "బ"],
  ["m", "మ"],
  ["y", "య"],
  ["r", "ర"],
  ["l", "ల"],
  ["v", "వ"],
  ["w", "వ"],
  ["s", "స"],
  ["h", "హ"],
  ["z", "జ"],
  ["q", "క్వ"],
  ["x", "క్స"],
];

const TE_IND_VOWELS: [string, string][] = [
  ["ai", "ఐ"],
  ["au", "ఔ"],
  ["ou", "ఔ"],
  ["aa", "ఆ"],
  ["ee", "ఈ"],
  ["oo", "ఊ"],
  ["a", "అ"],
  ["e", "ఎ"],
  ["i", "ఇ"],
  ["o", "ఓ"],
  ["u", "ఉ"],
];

const TE_MATRAS: [string, string][] = [
  ["ai", "ై"],
  ["au", "ౌ"],
  ["ou", "ౌ"],
  ["aa", "ా"],
  ["ee", "ీ"],
  ["ea", "ీ"],
  ["oo", "ూ"],
  ["ia", "ియా"],
  ["ya", "్యా"],
  ["a", "ా"],
  ["e", "ె"],
  ["i", "ి"],
  ["o", "ో"],
  ["u", "ు"],
];

function transliterateWordToTelugu(rawWord: string): string {
  const collapsed = rawWord
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/([bcdfghjklmnpqrstvwxz])\1+/g, "$1");
  if (collapsed.length < 2) return "";
  if (collapsed === "bar") return "బార్";
  if (collapsed === "yoga") return "యోగా";
  const w = collapsed.replace(/ar$/, "aar");
  let i = 0;
  let out = "";
  while (i < w.length) {
    const rest = w.slice(i);
    if (i === 0) {
      const iv = TE_IND_VOWELS.find(([p]) => rest.startsWith(p));
      if (iv) {
        out += iv[1];
        i += iv[0].length;
        continue;
      }
    }
    const con = TE_CONSONANTS.find(([p]) => rest.startsWith(p));
    if (!con) {
      const iv = TE_IND_VOWELS.find(([p]) => rest.startsWith(p));
      if (iv) {
        out += iv[1];
        i += iv[0].length;
      } else {
        i += 1;
      }
      continue;
    }
    i += con[0].length;
    const afterCon = w.slice(i);
    const mat = TE_MATRAS.find(([p]) => afterCon.startsWith(p));
    if (mat) {
      // Short internal "a" doesn't carry a long matra (e.g. "karpuram" / "masala")
      const isShortMidA = mat[0] === "a" && i + 1 < w.length;
      out += con[1] + (isShortMidA ? "" : mat[1]);
      i += mat[0].length;
    } else if (i < w.length) {
      out += con[1] + "్";
    } else {
      out += con[1] + "్";
    }
  }
  return out;
}

/** Synthesizes Telugu + search aliases when a brand-new product is outside static KIRANA_LEXICON. */
function synthesizeUnknownKiranaTelugu(name: string): { nameTe?: string; aliases: string[] } {
  const tokens = name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !SYNTH_SKIP_WORDS.has(t));
  if (!tokens.length || tokens.join("").length < 3) {
    return { aliases: [] };
  }
  const teParts: string[] = [];
  const aliases: string[] = [];

  for (const tok of tokens.slice(0, 4)) {
    if (KIRANA_QUALIFIER_TE[tok]) {
      teParts.push(KIRANA_QUALIFIER_TE[tok]);
      aliases.push(tok, KIRANA_QUALIFIER_TE[tok]);
      continue;
    }
    if (KIRANA_FORM_TE[tok]) {
      teParts.push(KIRANA_FORM_TE[tok]);
      aliases.push(tok, KIRANA_FORM_TE[tok]);
      continue;
    }
    const rootEntry = findPrimaryLexiconEntry(tok);
    if (rootEntry) {
      teParts.push(rootEntry.te);
      aliases.push(tok, rootEntry.te, ...rootEntry.aliases.slice(0, 3));
      continue;
    }
    const translit = transliterateWordToTelugu(tok);
    if (translit) {
      teParts.push(translit);
      aliases.push(tok, translit);
    }
  }
  const nameTe = teParts.join(" ").trim();
  return {
    ...(nameTe ? { nameTe } : {}),
    aliases: Array.from(new Set(aliases.filter(Boolean))),
  };
}

export function autoEnrichProductAliases(
  name: string,
  existingAliases = "",
  existingTe?: string,
): { nameTe?: string; aliases: string } {
  const nameLower = name.toLowerCase();
  const combined = `${name} ${existingAliases}`.toLowerCase();
  const extraTokens: string[] = [];
  const rawExistingTe = existingTe?.trim() || "";
  const primaryNameEntry = findPrimaryLexiconEntry(name);
  let inferredTe = rawExistingTe;
  const matchedGroups = new Set<string>();

  for (const entry of KIRANA_LEXICON) {
    if (entry.groups?.some((g) => matchedGroups.has(g))) {
      continue;
    }
    const targetText = entry.matchNameOnly ? nameLower : combined;
    const matched = entry.triggers.some((t) =>
      lexiconTriggerMatches(targetText, t),
    );
    if (!matched) continue;
    entry.groups?.forEach((g) => matchedGroups.add(g));
    const existingHasTelugu = /[\u0C00-\u0C7F]/.test(rawExistingTe);
    if (!inferredTe) {
      inferredTe = entry.te;
    } else if (
      primaryNameEntry &&
      entry.te === primaryNameEntry.te &&
      rawExistingTe !== primaryNameEntry.te &&
      (!existingHasTelugu ||
        LEGACY_GENERIC_TELUGU.has(rawExistingTe) ||
        KIRANA_LEXICON.some(
          (other) =>
            other.te === rawExistingTe &&
            other.groups?.some((g) => primaryNameEntry.groups?.includes(g)),
        ))
    ) {
      // Repair non-Telugu or stale/conflicting Telugu label (e.g. "Hair oil" or "వంట నూనె")
      inferredTe = primaryNameEntry.te;
    }
    for (const a of entry.aliases) {
      if (!combined.includes(a.toLowerCase())) {
        extraTokens.push(a);
      }
    }
  }
  if (!primaryNameEntry) {
    const synth = synthesizeUnknownKiranaTelugu(name);
    if (!inferredTe && synth.nameTe) {
      inferredTe = synth.nameTe;
    }
    for (const a of synth.aliases) {
      if (!combined.includes(a.toLowerCase())) {
        extraTokens.push(a);
      }
    }
  } else if (!rawExistingTe && inferredTe === primaryNameEntry.te) {
    const nameTokens = nameLower.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const qual = nameTokens.find((t) =>
      ["dry", "dried", "roasted", "salted", "raw", "sweet"].includes(t),
    );
    const form = nameTokens.find(
      (t) =>
        ["paste", "pickle", "achar", "juice", "sharbat", "syrup", "chunks", "flakes", "powder"].includes(t) &&
        !/(?:పొడి|పిండి|నూనె|పప్పు|కారం|పసుపు|పేస్ట్|పచ్చడి)$/.test(inferredTe),
    );
    const qualTe = qual ? KIRANA_QUALIFIER_TE[qual] : "";
    const formTe = form ? KIRANA_FORM_TE[form] : "";
    if (qualTe || (formTe && !(form === "powder" && /^(?:పసుపు|మిరప కారం|కారం)$/.test(inferredTe)))) {
      inferredTe = [qualTe, inferredTe, formTe].filter(Boolean).join(" ").trim();
      if (qualTe) extraTokens.push(qualTe);
      if (formTe) extraTokens.push(formTe);
    }
  }
  const cleanRepaired =
    inferredTe && rawExistingTe && inferredTe !== rawExistingTe;
  const cleanedExisting = cleanRepaired
    ? existingAliases
        .replace(/వంట నూనె/g, "")
        .replace(/\b(?:freedom|sunflower|cooking oil)\b/gi, "")
        .trim()
    : existingAliases.trim();
  const merged = [cleanedExisting, ...extraTokens]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);

  return {
    ...(inferredTe ? { nameTe: inferredTe } : {}),
    aliases: merged,
  };
}

export function productTeluguLabel(p: Product): string | undefined {
  const rawTe = p.nameTe?.trim() || "";
  const hasTeChars = /[\u0C00-\u0C7F]/.test(rawTe);
  const primary = findPrimaryLexiconEntry(p.name);
  if (
    primary &&
    (!rawTe ||
      !hasTeChars ||
      (rawTe !== primary.te &&
        (LEGACY_GENERIC_TELUGU.has(rawTe) ||
          KIRANA_LEXICON.some(
            (other) =>
              other.te === rawTe &&
              other.groups?.some((g) => primary.groups?.includes(g)),
          ))))
  ) {
    return primary.te;
  }
  if (rawTe) return rawTe;
  const matches = p.aliases.match(/[\u0C00-\u0C7F]+(?:\s+[\u0C00-\u0C7F]+)*/g);
  if (matches?.[0]?.trim()) return matches[0].trim();
  return synthesizeUnknownKiranaTelugu(p.name).nameTe;
}

/** Normalizes Roman-Telugu / Indian English spelling variations into a phonetic skeleton. */
export function phoneticSkeleton(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z0-9\u0C00-\u0C7F]/g, "")
    .replace(/ph/g, "f")
    .replace(/bh/g, "b")
    .replace(/dh/g, "d")
    .replace(/th/g, "t")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/ee|ea|ie/g, "i")
    .replace(/oo|ou/g, "u")
    .replace(/aa/g, "a")
    .replace(/(.)\1+/g, "$1")
    .replace(/(?<=.)[aeiou](?=.)/g, "");
}

function boundedEditDistance(a: string, b: string, maxDist = 2): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const curr = new Array<number>(n + 1).fill(maxDist + 1);
    curr[0] = i;
    let rowMin = curr[0];
    const jStart = Math.max(1, i - maxDist);
    const jEnd = Math.min(n, i + maxDist);
    for (let j = jStart; j <= jEnd; j++) {
      const costSub = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + costSub);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    prev = curr;
  }
  return prev[n];
}

export function scoreProductSearch(rawQuery: string, p: Product): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;
  const nameLower = p.name.toLowerCase();
  const qCompact = q.replace(/[^a-z0-9\u0C00-\u0C7F]/g, "");
  const nameCompact = nameLower.replace(/[^a-z0-9\u0C00-\u0C7F]/g, "");
  const hay = [
    p.name,
    p.nameTe || "",
    p.aliases,
    p.barcode || "",
    cats[p.cat] || "",
  ]
    .join(" ")
    .toLowerCase();

  if (nameLower === q || (p.barcode && p.barcode.toLowerCase() === q)) return 140;
  if (qCompact.length >= 4 && nameCompact === qCompact) return 135;
  if (nameLower.startsWith(q) || (qCompact.length >= 4 && nameCompact.startsWith(qCompact))) return 115;
  if (nameLower.includes(q)) return 105;
  if (qCompact.length >= 4 && nameCompact.includes(qCompact)) return 98;
  if (hay.includes(q)) return 88;
  const hayCompact = hay.replace(/[^a-z0-9\u0C00-\u0C7F]/g, "");
  if (qCompact.length >= 5 && hayCompact.includes(qCompact)) return 84;

  const qTokens = q.split(/\s+/).filter(Boolean);
  const hayTokens = hay.match(/[a-z0-9]+|[\u0C00-\u0C7F]+/g) || [];
  if (!qTokens.length || !hayTokens.length) return 0;

  // Compact fuzzy match for slight STT spelling variance on joined brand words (e.g. "goldrop" -> "golddrop")
  if (qTokens.length === 1 && qCompact.length >= 6 && /^[a-z]+$/.test(qCompact)) {
    const nameWords = nameLower.match(/[a-z0-9]+/g) || [];
    for (let i = 0; i < nameWords.length; i++) {
      const pair = (nameWords[i] + (nameWords[i + 1] || "")).toLowerCase();
      if (pair.length >= 6 && boundedEditDistance(qCompact, pair, 1) <= 1) {
        return 76;
      }
      if (nameWords[i].length >= 5 && boundedEditDistance(qCompact, nameWords[i], 1) <= 1) {
        return 72;
      }
    }
  }

  let totalScore = 0;
  let matchedTokens = 0;
  let matchedInName = false;
  const sigQTokens = qTokens.filter((t) => t.length >= 2);
  const nameTokens = nameLower.match(/[a-z0-9]+|[\u0C00-\u0C7F]+/g) || [];

  for (const qt of sigQTokens) {
    let bestTok = 0;
    const qSkel = phoneticSkeleton(qt);

    for (const ht of hayTokens) {
      if (ht === qt) {
        bestTok = Math.max(bestTok, 60);
      } else if (
        (ht.includes(qt) && qt.length >= 3) ||
        (ht.length >= 5 && qt.startsWith(ht))
      ) {
        bestTok = Math.max(bestTok, 45);
      } else if (qt.length >= 5 && /^[a-z]+$/.test(qt) && /^[a-z]+$/.test(ht) && boundedEditDistance(qt, ht, 1) <= 1) {
        bestTok = Math.max(bestTok, 40);
      } else if (qSkel.length >= 3 && /^[a-z]+$/.test(qt) && /^[a-z]+$/.test(ht)) {
        const hSkel = phoneticSkeleton(ht);
        if (hSkel === qSkel && (qt[0] === ht[0] || boundedEditDistance(qt, ht, 3) <= 3)) {
          bestTok = Math.max(bestTok, 42);
        } else if (
          Math.min(hSkel.length, qSkel.length) >= 4 &&
          hSkel[0] === qSkel[0] &&
          (hSkel.includes(qSkel) || qSkel.includes(hSkel)) &&
          Math.abs(hSkel.length - qSkel.length) <= 1 &&
          boundedEditDistance(qt, ht, 2) <= 2
        ) {
          bestTok = Math.max(bestTok, 32);
        }
      }
    }

    if (bestTok > 0) {
      matchedTokens++;
      totalScore += bestTok;
      if (nameTokens.some((nt) => nt === qt || (qt.length >= 3 && nt.includes(qt)))) {
        matchedInName = true;
      }
    }
  }

  if (matchedTokens === 0) return 0;
  // Guard against multi-word brand queries (e.g. "Santoor Sandalwood Soap") false-matching generic aliases on unrelated SKUs
  if (
    sigQTokens.length >= 2 &&
    matchedTokens < sigQTokens.length &&
    (!matchedInName || matchedTokens < Math.ceil(sigQTokens.length / 2))
  ) {
    return 0;
  }
  return matchedTokens === sigQTokens.length
    ? totalScore + 20
    : totalScore;
}

export function matchesProductBilingual(rawQuery: string, p: Product): boolean {
  return scoreProductSearch(rawQuery, p) >= 32;
}

export const stockSeed = (): Product[] => {
  const rows: [string, string, number, number, string, string?][] = [
    ["Fresh toned milk", "500 ml", 32, 0, "paalu, palu, milk, పాలు", "పాలు"],
    ["Whole wheat atta", "5 kg", 248, 1, "pindi, godhuma, goduma, aashirvaad, flour, గోధుమ పిండి", "గోధుమ పిండి"],
    ["Sunflower oil", "1 L", 145, 2, "nune, noone, freedom, cooking oil, నూనె", "వంట నూనె"],
    ["Basmati rice", "1 kg", 115, 1, "biyyam, beeyam, biyam, rice, బియ్యం", "బాస్మతి బియ్యం"],
    ["Salted potato chips", "52 g", 20, 3, "crisps, wafers, చిప్స్", "చిప్స్"],
    ["Orange juice", "250 ml", 45, 4, "drink, juice, జ్యూస్", "ఆరెంజ్ జ్యూస్"],
    ["Fresh detergent", "1 kg", 120, 5, "washing powder, surf, sabbu, డిటర్జెంట్", "డిటర్జెంట్"],
    ["Rose handwash", "250 ml", 85, 5, "soap, sabbu, handwash, సబ్బు", "హ్యాండ్ వాష్"],
    ["White sugar", "kg", 48, 8, "panchadara, chakkera, చెక్కెర, పంచదార", "పంచదార"],
    ["Toor dal", "kg", 155, 8, "pappu, kandi pappu, dal, పప్పు, కందిపప్పు", "కంది పప్పు"],
    ["Fresh tomatoes", "kg", 36, 6, "tomato, tamata, టమాటా", "టమాటా"],
    ["Robusta bananas", "6 pcs", 42, 6, "arati, aratipandu, అరటి", "అరటిపండ్లు"],
    ["Brown bread", "400 g", 50, 7, "loaf, bread, బ్రెడ్", "బ్రెడ్"],
    ["Butter biscuits", "100 g", 25, 3, "cookies, biscuit, బిస్కెట్లు", "బిస్కెట్లు"],
    ["Garam masala", "100 g", 70, 2, "spices, masala, గరం మసాలా", "గరం మసాలా"],
    ["Farm fresh eggs", "6 pcs", 48, 0, "gudlu, guddlu, eggs, గుడ్లు", "కోడి గుడ్లు"],
    ["Maida (All-purpose flour)", "500 g", 28, 1, "maida, maida pindi, flour, pindi, మైదా పిండి", "మైదా పిండి"],
    ["Rice flour", "500 g", 35, 1, "beeyam pindi, biyyam pindi, biyam pindi, pindi, flour, బియ్యం పిండి", "బియ్యం పిండి"],
    ["Ragi flour", "500 g", 45, 1, "ragi powder, ragi pindi, raagi pindi, finger millet, pindi, రాగి పిండి", "రాగి పిండి"],
    ["Besan (Gram flour)", "500 g", 55, 1, "senaga pindi, chana pindi, gram flour, pindi, శనగపిండి", "శనగపిండి"],
    ["Mustard seeds", "100 g", 22, 2, "aavalu, aavulu, avalu, mustard, rai, ఆవాలు", "ఆవాలు"],
    ["Fenugreek seeds", "100 g", 25, 2, "menthulu, mentulu, mentlulu, menthi, methi, మెంతులు", "మెంతులు"],
    ["Cumin seeds", "100 g", 65, 2, "jeelakarra, jelakara, jeera, cumin, జీలకర్ర", "జీలకర్ర"],
    ["Jaggery", "kg", 75, 8, "bellam, gud, బెల్లం", "బెల్లం"],
    ["Turmeric powder", "100 g", 38, 2, "pasupu, turmeric, haldi, పసుపు", "పసుపు"],
  ];
  return rows.map(([name, unit, price, cat, aliases, nameTe], id) => ({
    name,
    ...(nameTe ? { nameTe } : {}),
    unit,
    price: price * 100,
    cat,
    aliases,
    id,
    active: true,
    stock: unit === "kg" ? 12000 : id === 14 ? 0 : 30,
  }));
};
