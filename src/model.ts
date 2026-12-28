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
}[] = [
  {
    triggers: ["milk", "paalu", "palu"],
    te: "పాలు",
    aliases: ["paalu", "palu", "milk", "పాలు"],
  },
  {
    triggers: ["atta", "whole wheat", "aashirvaad", "ashirvad", "godhuma", "goduma"],
    te: "గోధుమ పిండి",
    aliases: ["godhuma pindi", "goduma", "atta", "aashirvaad", "wheat flour", "pindi", "గోధుమ పిండి"],
  },
  {
    triggers: ["maida", "all-purpose flour", "all purpose flour", "refined flour"],
    te: "మైదా పిండి",
    aliases: ["maida", "maida pindi", "flour", "pindi", "మైదా పిండి"],
  },
  {
    triggers: ["rice flour", "beeyam pindi", "biyyam pindi", "biyam pindi"],
    te: "బియ్యం పిండి",
    aliases: ["beeyam pindi", "biyyam pindi", "biyam pindi", "rice flour", "rice powder", "pindi", "బియ్యం పిండి"],
  },
  {
    triggers: ["ragi", "raagi", "finger millet"],
    te: "రాగి పిండి",
    aliases: ["ragi pindi", "raagi pindi", "ragi powder", "ragi flour", "pindi", "రాగి పిండి"],
  },
  {
    triggers: ["jonnalu", "jonna", "jowar", "sorghum"],
    te: "జొన్నలు",
    aliases: ["jonnalu", "jonna", "jowar", "sorghum", "jonna pindi", "జొన్నలు", "జొన్న పిండి"],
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
  },
  {
    triggers: ["idli rava", "rava", "suji", "sooji", "semolina", "bombay rava"],
    te: "రవ్వ",
    aliases: ["rava", "ravva", "suji", "idli rava", "రవ్వ"],
  },
  {
    triggers: ["sunflower oil", "freedom oil", "cooking oil", "oil", "nune", "noone"],
    te: "వంట నూనె",
    aliases: ["nune", "noone", "oil", "freedom", "sunflower", "నూనె"],
  },
  {
    triggers: ["basmati rice", "sona masoori", "rice", "biyyam", "beeyam"],
    te: "బియ్యం",
    aliases: ["biyyam", "beeyam", "biyam", "rice", "బియ్యం"],
  },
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
    triggers: ["toor dal", "kandi pappu", "tuar"],
    te: "కంది పప్పు",
    aliases: ["pappu", "kandi pappu", "kandipappu", "toor dal", "dal", "పప్పు", "కంది పప్పు"],
  },
  {
    triggers: ["moong dal", "pesara pappu"],
    te: "పెసర పప్పు",
    aliases: ["pesara pappu", "pesarapappu", "moong dal", "pappu", "పెసర పప్పు"],
  },
  {
    triggers: ["urad dal", "minapa pappu"],
    te: "మినప పప్పు",
    aliases: ["minapa pappu", "minapappu", "urad dal", "pappu", "మినప పప్పు"],
  },
  {
    triggers: ["mustard", "aavalu", "aavulu", "avalu"],
    te: "ఆవాలు",
    aliases: ["aavalu", "aavulu", "avalu", "avulu", "mustard", "rai", "ఆవాలు"],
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
    triggers: ["chilli", "mirchi", "karam"],
    te: "మిరప కారం",
    aliases: ["karam", "kaaram", "mirchi", "chilli", "కారం", "మిరప"],
  },
  {
    triggers: ["coriander", "dhaniyalu", "dhaniya"],
    te: "ధనియాలు",
    aliases: ["dhaniyalu", "dhaniya", "coriander", "ధనియాలు"],
  },
  {
    triggers: ["tamarind", "chintapandu", "imli"],
    te: "చింతపండు",
    aliases: ["chintapandu", "chinthapandu", "tamarind", "చింతపండు"],
  },
  {
    triggers: ["salt", "uppu", "namak"],
    te: "ఉప్పు",
    aliases: ["uppu", "salt", "ఉప్పు"],
  },
  {
    triggers: ["garam masala", "spices"],
    te: "గరం మసాలా",
    aliases: ["garam masala", "masala", "spices", "గరం మసాలా"],
  },
  {
    triggers: ["tomato", "tamata"],
    te: "టమాటా",
    aliases: ["tamata", "tomato", "టమాటా"],
  },
  {
    triggers: ["onion", "ullipaya", "eragadda"],
    te: "ఉల్లిపాయలు",
    aliases: ["ullipaya", "ullipayalu", "eragadda", "onion", "ఉల్లిపాయలు"],
  },
  {
    triggers: ["potato", "bangaladumpa", "aloo"],
    te: "బంగాళాదుంప",
    aliases: ["bangaladumpa", "aloo", "potato", "బంగాళాదుంప"],
  },
  {
    triggers: ["banana", "arati"],
    te: "అరటిపండ్లు",
    aliases: ["arati", "aratipandu", "banana", "అరటి"],
  },
  {
    triggers: ["egg", "eggs", "gudlu"],
    te: "కోడి గుడ్లు",
    aliases: ["gudlu", "guddlu", "eggs", "గుడ్లు"],
  },
  {
    triggers: ["bread", "loaf"],
    te: "బ్రెడ్",
    aliases: ["bread", "loaf", "బ్రెడ్"],
  },
  {
    triggers: ["biscuit", "cookies"],
    te: "బిస్కెట్లు",
    aliases: ["biscuits", "cookies", "బిస్కెట్లు"],
  },
  {
    triggers: ["chips", "crisps"],
    te: "చిప్స్",
    aliases: ["chips", "crisps", "చిప్స్"],
  },
  {
    triggers: ["juice", "orange juice"],
    te: "ఆరెంజ్ జ్యూస్",
    aliases: ["juice", "drink", "జ్యూస్"],
  },
  {
    triggers: ["detergent", "washing powder", "surf"],
    te: "డిటర్జెంట్ పౌడర్",
    aliases: ["detergent", "washing powder", "surf", "సబ్బు పొడి"],
  },
  {
    triggers: ["handwash", "soap", "sabbu", "vim"],
    te: "సబ్బు / హ్యాండ్ వాష్",
    aliases: ["soap", "sabbu", "handwash", "సబ్బు"],
  },
  {
    triggers: ["ghee", "neyyi"],
    te: "నెయ్యి",
    aliases: ["neyyi", "ghee", "నెయ్యి"],
  },
  {
    triggers: ["curd", "perugu", "dahi"],
    te: "పెరుగు",
    aliases: ["perugu", "curd", "dahi", "పెరుగు"],
  },
];

export function autoEnrichProductAliases(
  name: string,
  existingAliases = "",
  existingTe?: string,
): { nameTe?: string; aliases: string } {
  const combined = `${name} ${existingAliases}`.toLowerCase();
  const extraTokens: string[] = [];
  let inferredTe = existingTe?.trim() || "";

  for (const entry of KIRANA_LEXICON) {
    if (entry.triggers.some((t) => combined.includes(t))) {
      if (!inferredTe) inferredTe = entry.te;
      for (const a of entry.aliases) {
        if (!combined.includes(a.toLowerCase())) {
          extraTokens.push(a);
        }
      }
    }
  }
  const merged = [existingAliases.trim(), ...extraTokens]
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
  if (p.nameTe && p.nameTe.trim()) return p.nameTe.trim();
  const matches = p.aliases.match(/[\u0C00-\u0C7F]+(?:\s+[\u0C00-\u0C7F]+)*/g);
  return matches?.[0]?.trim() || undefined;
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

export function scoreProductSearch(rawQuery: string, p: Product): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;
  const nameLower = p.name.toLowerCase();
  const hay = [
    p.name,
    p.nameTe || "",
    p.aliases,
    p.barcode || "",
    cats[p.cat] || "",
  ]
    .join(" ")
    .toLowerCase();

  if (nameLower === q || (p.barcode && p.barcode.toLowerCase() === q)) return 120;
  if (nameLower.startsWith(q)) return 100;
  if (hay.includes(q)) return 85;

  const qTokens = q.split(/\s+/).filter(Boolean);
  const hayTokens = hay.match(/[a-z0-9]+|[\u0C00-\u0C7F]+/g) || [];
  if (!qTokens.length || !hayTokens.length) return 0;

  let totalScore = 0;
  let matchedTokens = 0;

  for (const qt of qTokens) {
    if (qt.length < 2) continue;
    let bestTok = 0;
    const qSkel = phoneticSkeleton(qt);

    for (const ht of hayTokens) {
      if (ht === qt) {
        bestTok = Math.max(bestTok, 60);
      } else if (ht.includes(qt) || (qt.length >= 4 && qt.includes(ht) && ht.length >= 4)) {
        bestTok = Math.max(bestTok, 45);
      } else if (qSkel.length >= 3 && /^[a-z]+$/.test(qt) && /^[a-z]+$/.test(ht)) {
        const hSkel = phoneticSkeleton(ht);
        if (hSkel === qSkel) {
          bestTok = Math.max(bestTok, 42);
        } else if (
          hSkel.length >= 3 &&
          (hSkel.includes(qSkel) || qSkel.includes(hSkel)) &&
          Math.abs(hSkel.length - qSkel.length) <= 1
        ) {
          bestTok = Math.max(bestTok, 32);
        }
      }
    }

    if (bestTok > 0) {
      matchedTokens++;
      totalScore += bestTok;
    }
  }

  if (matchedTokens === 0) return 0;
  return matchedTokens === qTokens.filter((t) => t.length >= 2).length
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
