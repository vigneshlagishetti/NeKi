import { ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { GoogleGenAI } from "@google/genai";
import jsQR from "jsqr";
import sharp from "sharp";
import { autoEnrichProductAliases, cats, Product } from "../src/model";

const execFileAsync = promisify(execFile);

export type VinsaSceneKind =
  | "product"
  | "hand_with_product"
  | "loose_grocery"
  | "person"
  | "receipt"
  | "shelf"
  | "object"
  | "blank";

export type ScannedProductDraft = {
  name: string;
  nameTe?: string;
  productType: string;
  unit: string;
  price: number;
  mrpPrice?: number;
  costPrice?: number;
  cat: number;
  aliases: string;
  barcode?: string;
  promoText?: string;
  expiryDate?: string;
  qty: number;
  rawText: string;
  engine: string;
  matchedProductId?: number;
  confident?: boolean;
  sceneKind?: VinsaSceneKind;
  sceneSummary?: string;
  visualTags?: string[];
  suggestedAction?:
    | "add_product"
    | "restock"
    | "scan_receipt"
    | "show_product"
    | "none";
};

type BrandRule = {
  keywords: RegExp;
  canonical?: string;
  productType?: string;
  cat: number;
  aliases: string;
  defaultUnit?: string;
};

const BRAND_RULES: BrandRule[] = [
  {
    keywords: /\b(aashirvaad|ashirvad)\b.*\b(atta|wheat|chakki)\b|\b(aashirvaad|ashirvad)\b/i,
    canonical: "Aashirvaad whole wheat atta",
    productType: "Flour / Atta",
    cat: 1,
    aliases: "atta pindi flour wheat గోధుమ",
    defaultUnit: "5 kg",
  },
  {
    keywords: /\b(micron|micro\s*micron)\b|\bdishwash\s*bar\b.*\bleo\b|\bproduct\s+of\s+leo\b|\bleo\b/i,
    canonical: "Micron Dishwash Bar",
    productType: "Dishwash Bar",
    cat: 5,
    aliases: "micron leo dishwash bar soap",
    defaultUnit: "1 pack",
  },
  {
    keywords: /\bvim\b.*\b(liquid|gel)\b|\bdish\s*wash(ing)?\s*(liquid|gel)\b|\bpril\b|\bexo\b.*\b(liquid|gel)\b/i,
    productType: "Dishwash Liquid",
    cat: 5,
    aliases: "dishwash liquid gel vessel cleaner",
    defaultUnit: "500 ml",
  },
  {
    keywords: /\bvim\b.*\b(bar|soap|dish)\b|\bvim\b/i,
    canonical: "Vim soap",
    productType: "Dishwash Bar",
    cat: 5,
    aliases: "vim bar dishwash soap",
    defaultUnit: "75 g",
  },
  {
    keywords: /\b(soft\s*touch|comfort|ezee)\b|\bfabric\s*(conditioner|liquid|softener|wash)\b|\bafter\s*wash\b/i,
    productType: "Fabric Liquid",
    cat: 5,
    aliases: "fabric conditioner liquid wash soft touch comfort",
    defaultUnit: "500 ml",
  },
  {
    keywords: /\b(bajaj\s*almond|almond\s*(drops?|oil)|parachute|navratna|indulekha|kesh\s*king|hair\s*oil)\b/i,
    productType: "Hair Oil",
    cat: 5,
    aliases: "hair oil almond coconut kobbari nune తల నూనె కొబ్బరి నూనె",
    defaultUnit: "200 ml",
  },
  {
    keywords: /\b(lux|lifebuoy|dettol|santoor|dove|pears|medimix|cinthol|mysore\s*sandal|hamam|fiama|rexona)\b|\b(bath|toilet)\s*soap\b/i,
    productType: "Bath Soap",
    cat: 5,
    aliases: "soap bath body సబ్బు",
    defaultUnit: "100 g",
  },
  {
    keywords: /\b(surf\s*excel|rin|tide|wheel|ariel|ghadi)\b.*\b(liquid|matic\s*liquid)\b|\bliquid\s*detergent\b/i,
    productType: "Liquid Detergent",
    cat: 5,
    aliases: "detergent liquid washing",
    defaultUnit: "1 L",
  },
  {
    keywords: /\b(harpic|lizol|colin|domex)\b/i,
    productType: "Surface Cleaner",
    cat: 5,
    aliases: "toilet floor glass cleaner",
    defaultUnit: "500 ml",
  },
  {
    keywords: /\b(surf\s*excel|rin|tide|wheel|ariel|ghadi)\b/i,
    productType: "Washing Powder",
    cat: 5,
    aliases: "detergent cleaner washing powder",
    defaultUnit: "1 kg",
  },
  {
    keywords: /\b(amul|nandini|heritage|vijaya|mother\s*dairy)\b/i,
    productType: "Dairy",
    cat: 0,
    aliases: "dairy milk butter ghee పాలు",
    defaultUnit: "500 ml",
  },
  {
    keywords: /\b(fortune|freedom|saffola|gold\s*drop|sundrop|dhara)\b/i,
    productType: "Cooking Oil",
    cat: 2,
    aliases: "oil cooking nune నూనె",
    defaultUnit: "1 L",
  },
  {
    keywords: /\b(india\s*gate|daawat|kohinoor|basmati|sona\s*masoori)\b/i,
    productType: "Rice & Grains",
    cat: 1,
    aliases: "rice biyyam బియ్యం",
    defaultUnit: "1 kg",
  },
  {
    keywords: /\b(maggi|yippee|lays|kurkure|parle|britannia|good\s*day|marie|oreo|hide\s*&\s*seek|bingo|haldiram)\b/i,
    productType: "Snacks & Biscuits",
    cat: 3,
    aliases: "snacks biscuits noodles",
    defaultUnit: "1 pack",
  },
  {
    keywords: /\b(tata\s*salt|tata\s*sampann|everest|mdh|mtr|catch|jeera|cumin|jelakara|aavalu|menthulu)\b/i,
    productType: "Spices / Masala Pack",
    cat: 2,
    aliases: "masala spices salt jeera జీలకర్ర",
    defaultUnit: "100 g",
  },
  {
    keywords: /\b(maaza|frooti|tropicana|real|coca\s*cola|pepsi|sprite|thums\s*up|bru|nescafe|red\s*label|taj\s*mahal)\b/i,
    cat: 4,
    aliases: "drink beverage tea coffee",
    defaultUnit: "250 ml",
  },
  {
    keywords: /\b(sugar|dal|toor|moong|urad|chana|jaggery|poha|besan)\b/i,
    cat: 8,
    aliases: "dal sugar pulses pappu",
    defaultUnit: "kg",
  },
  {
    keywords: /\b(bread|bun|pav|rusk|cake)\b/i,
    cat: 7,
    aliases: "bakery loaf",
    defaultUnit: "400 g",
  },
];

function titleCase(text: string) {
  return text
    .toLowerCase()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase())
    .trim();
}

function extractPriceAndMrp(text: string): { price: number; mrpPrice?: number } {
  const cleaned = text
    .replace(/\b(?:save|off|discount)\s*(?:rs\.?|inr|₹)?\s*\d+(?:\.\d{1,2})?/gi, " ")
    .replace(/\bbuy\s+\d+\s+(?:at|for)\s*(?:rs\.?|inr|₹)?\s*\d+(?:\.\d{1,2})?/gi, " ");
  const explicitMrps: number[] = [];
  const mrpRe = /m\.?\s*r\.?\s*p\.?(?:\s*\(?incl[^)]*\)?)?\s*[:.\-\s]*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d{1,2})?)/gi;
  for (const m of cleaned.matchAll(mrpRe)) {
    const val = Number(m[1]);
    if (Number.isFinite(val) && val > 0 && val <= 10000) {
      explicitMrps.push(Math.round(val * 100));
    }
  }
  const allPrices: number[] = [];
  const pricePatterns = [
    /(?:price|rate|sell(?:ing)?|rs\.?|inr|₹)\s*[:.\-]?\s*(\d+(?:\.\d{1,2})?)/gi,
    /(\d+(?:\.\d{1,2})?)\s*\/-/g,
  ];
  for (const pat of pricePatterns) {
    for (const m of cleaned.matchAll(pat)) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && val <= 10000) {
        allPrices.push(Math.round(val * 100));
      }
    }
  }
  const mrpPrice = explicitMrps.length
    ? Math.max(...explicitMrps)
    : allPrices.length
      ? Math.max(...allPrices)
      : undefined;
  const sellCandidates = allPrices.filter((p) => (mrpPrice ? p <= mrpPrice : true));
  const price =
    sellCandidates.length > 0 && mrpPrice !== undefined && Math.min(...sellCandidates) < mrpPrice && explicitMrps.length > 0
      ? Math.min(...sellCandidates)
      : mrpPrice || allPrices[0] || 0;
  return {
    price,
    ...(mrpPrice && mrpPrice > 0 ? { mrpPrice: Math.max(mrpPrice, price) } : {}),
  };
}

function extractPricePaise(text: string): number {
  return extractPriceAndMrp(text).price;
}

function extractUnit(text: string): string | undefined {
  const m = text.match(
    /\b(\d+(?:\.\d+)?)\s*(kg|kgs|kilograms?|g|gms|grams?|l|ltr|litres?|liters?|m[li1|]|pcs|pieces?|packs?|packets?)\b/i,
  );
  if (!m) return undefined;
  const val = m[1];
  const rawUnit = m[2].toLowerCase();
  if (/^kg/.test(rawUnit) || /^kilo/.test(rawUnit)) return `${val} kg`;
  if (/^g/.test(rawUnit)) return `${val} g`;
  if (/^m[li1|]$/.test(rawUnit)) return `${val} ml`;
  if (/^l/.test(rawUnit)) return `${val} L`;
  if (/^pc|^piece/.test(rawUnit)) return `${val} pcs`;
  return `${val} pack`;
}

function extractBarcode(text: string): string | undefined {
  const m = text.match(/\b(\d{8}|\d{12,14})\b/);
  return m ? m[1] : undefined;
}

function extractExpiryDate(text: string): string | undefined {
  const iso = text.match(/\b(?:exp(?:iry)?|use\s*by|best\s*before)\s*[:.\-\s]*(\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?)\b/i);
  if (iso) return iso[1].replace(/\//g, "-");
  const dmy = text.match(/\b(?:exp(?:iry)?|use\s*by|best\s*before)\s*[:.\-\s]*(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/i);
  if (dmy) {
    const dd = dmy[1].padStart(2, "0");
    const mm = dmy[2].padStart(2, "0");
    const yyyy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  const mmYy = text.match(/\b(?:exp(?:iry)?|use\s*by|best\s*before)\s*[:.\-\s]*(\d{1,2})[/-](20\d{2}|\d{2})\b/i);
  if (mmYy) {
    const mm = mmYy[1].padStart(2, "0");
    const yyyy = mmYy[2].length === 2 ? `20${mmYy[2]}` : mmYy[2];
    return `${yyyy}-${mm}`;
  }
  return undefined;
}

function inferCategory(text: string): number {
  const lower = text.toLowerCase();
  if (/\b(milk|curd|paneer|butter|cheese|egg|ghee|yogurt|dahi)\b/.test(lower))
    return 0;
  if (/\b(atta|wheat|rice|flour|maida|rava|suji|poha)\b/.test(lower)) return 1;
  if (/\b(oil|masala|spice|chilli|turmeric|salt|jeera|mustard)\b/.test(lower))
    return 2;
  if (/\b(chips|biscuit|cookie|namkeen|noodle|maggi|chocolate|snack)\b/.test(lower))
    return 3;
  if (/\b(juice|drink|soda|cola|tea|coffee|water)\b/.test(lower)) return 4;
  if (/\b(soap|bar|dishwash|detergent|wash|cleaner|shampoo|paste|brush|vim|micron)\b/.test(lower))
    return 5;
  if (/\b(tomato|onion|potato|banana|apple|fruit|veg)\b/.test(lower)) return 6;
  if (/\b(bread|bun|cake|rusk|bakery)\b/.test(lower)) return 7;
  if (/\b(dal|sugar|jaggery|pulses|gram|chana)\b/.test(lower)) return 8;
  return 0;
}

const SHORT_GROCERY_WORDS = new Set([
  "bar",
  "gel",
  "oil",
  "dal",
  "tea",
  "jam",
  "mix",
  "dip",
  "leo",
  "vim",
  "rin",
  "lux",
  "mtr",
  "mdh",
  "egg",
  "bun",
  "ice",
  "7up",
]);

function isPlausibleWord(word: string): boolean {
  const lower = word.toLowerCase();
  if (SHORT_GROCERY_WORDS.has(lower)) return true;
  // Reject mixed letters + digits inside a word (classic foil glare OCR noise like "sumKS1c")
  if (!/^[a-zA-Z]{3,}$/.test(word)) return false;
  // Reject erratic mid-word capitalization like "toD" or "suM"
  if (/^[a-z]+[A-Z]/.test(word)) return false;
  if (!/[aeiouy]/i.test(word)) return false;
  // Reject 4+ consecutive consonants (e.g. "sumks", "tfcl") unless repeated doubled pair
  if (/[bcdfghjklmnpqrstvwxz]{5,}/i.test(word)) return false;
  if (
    /[bcdfghjklmnpqrstvwxz]{4}/i.test(word) &&
    !/^(?=.*(?:ch|sh|th|st|nd|ng|nt|rs|tr|pr|pl|bl|gr|cr|br|fr|sp|sc|sk|sl|sm|sn|sw|dw|tw))/i.test(
      word,
    )
  ) {
    return false;
  }
  return true;
}

function cleanProductName(rawText: string, rule?: BrandRule): string {
  if (rule?.canonical) return rule.canonical;
  const seen = new Set<string>();
  const words: string[] = [];
  for (const w of rawText.split(/\s+/)) {
    // Drop tokens containing symbol noise, exclamation marks, quotes, or replacement characters
    if (/[{}|~`^\\"'<>?_=+*!\u2018-\u201F\uFFFD]/.test(w)) continue;
    const clean = w.replace(/^[^a-zA-Z0-9&-]+|[^a-zA-Z0-9&-]+$/g, "");
    if (!clean || !/^[a-zA-Z0-9&-]+$/.test(clean)) continue;
    if (
      /^(mrp|incl|all|taxes|net|wt|weight|best|before|mfg|exp|batch|price|rate|product|of|a|by|the|rs|inr)$/i.test(
        clean,
      )
    )
      continue;
    if (/^\d+$/.test(clean)) continue;
    if (/^\d+(?:\.\d+)?(?:kg|kgs|g|gms|grams?|ml|l|ltr|pcs|packs?)$/i.test(clean))
      continue;
    if (!isPlausibleWord(clean)) continue;
    const key = clean.toLowerCase();
    if (clean.length <= 1 || seen.has(key)) continue;
    seen.add(key);
    words.push(clean);
    if (words.length >= 6) break;
  }
  return words.length ? titleCase(words.join(" ")) : "Scanned Item";
}

function normalizeUnitNum(u?: string): string {
  return String(u || "").toLowerCase().replace(/\s+/g, "").replace(/gms?$/, "g");
}

function matchExistingProduct(
  name: string,
  barcode: string | undefined,
  products: Product[],
  unitHint?: string,
): Product | undefined {
  if (barcode) {
    const byCode = products.find((p) => p.barcode === barcode);
    if (byCode) return byCode;
  }
  const lowerName = name.toLowerCase();
  const exact = products.find((p) => p.name.toLowerCase() === lowerName);
  if (exact) return exact;
  const tokens = lowerName.split(/\s+/).filter((t) => t.length >= 3);
  if (!tokens.length) return undefined;
  const primary = tokens[0];
  const wantLiquid = /\b(liquid|gel|oil|milk|juice)\b/i.test(lowerName);
  const wantBar = /\b(bar|soap)\b/i.test(lowerName) && !wantLiquid;
  const normHint = normalizeUnitNum(unitHint);
  let best: { product: Product; score: number } | undefined;
  for (const p of products) {
    const hay = (p.name + " " + p.aliases + " " + (p.productType || "")).toLowerCase();
    if (!hay.includes(primary)) continue;
    // Prevent matching e.g. "Vim Dishwash Liquid 500 ml" against "Vim soap 75 g"
    const pIsLiquid = /\b(liquid|gel|oil|ml|l)\b/i.test(hay + " " + p.unit);
    if (wantLiquid && !pIsLiquid && /\bbar\b/i.test(hay)) continue;
    if (wantBar && /\b(liquid|gel)\b/i.test(hay)) continue;
    let score = tokens.filter((t) => hay.includes(t)).length;
    if (normHint && normalizeUnitNum(p.unit) === normHint) {
      score += 2;
    }
    if ((score >= 2 || tokens.length === 1) && (!best || score > best.score)) {
      best = { product: p, score };
    }
  }
  return best?.product;
}

export function inferProductType(text: string, cat?: number): string {
  const s = text.toLowerCase();
  const rule = BRAND_RULES.find((r) => r.keywords.test(text));
  if (rule?.productType) return rule.productType;
  if (/\bdish\s*wash(ing)?\s*(liquid|gel)\b|\b(vessel|utensil)\s*(liquid|gel)\b/.test(s))
    return "Dishwash Liquid";
  if (/\bdish\s*wash(ing)?\s*bar\b|\bscrub\s*bar\b/.test(s)) return "Dishwash Bar";
  if (/\bfabric\s*(conditioner|liquid|softener)\b|\bsoft\s*touch\b/.test(s))
    return "Fabric Liquid";
  if (/\bliquid\s*detergent\b|\bwash(ing)?\s*liquid\b/.test(s))
    return "Liquid Detergent";
  if (/\b(bath|toilet|beauty|hand)\s*soap\b|\bsoap\b/.test(s)) return "Bath Soap";
  if (/\b(hair\s*oil|almond\s*oil|coconut\s*oil)\b/.test(s)) return "Hair Oil";
  if (/\b(sunflower|groundnut|mustard|cooking|edible)\s*oil\b|\boil\b/.test(s))
    return "Cooking Oil";
  if (/\b(shampoo|conditioner|face\s*wash|lotion|cream|paste|tooth\s*paste)\b/.test(s))
    return "Personal Care";
  if (/\b(detergent|surf|washing\s*powder)\b/.test(s)) return "Washing Powder";
  if (/\b(cleaner|harpic|lizol|phenyl|disinfectant)\b/.test(s))
    return "Surface Cleaner";
  if (/\b(atta|maida|besan|flour|pindi|rava)\b/.test(s)) return "Flour / Atta";
  if (/\b(jeera|masala|spice|turmeric|chilli|mirchi|pepper|salt)\b/.test(s))
    return "Spices / Masala Pack";
  if (/\b(milk|curd|paneer|butter|ghee|cheese)\b/.test(s)) return "Dairy";
  if (/\b(biscuit|chips|namkeen|noodles|snack|chocolate)\b/.test(s))
    return "Snacks & Biscuits";
  if (/\b(tea|coffee|juice|cola|drink|beverage)\b/.test(s)) return "Beverage";
  if (/\b(rice|biyyam|dal|pappu|sugar|jaggery|bellam)\b/.test(s))
    return "Grains & Staples";
  const byCat = [
    "Dairy",
    "Atta & Rice",
    "Oil & Masala",
    "Snacks & Biscuits",
    "Beverage",
    "Home & Personal Care",
    "Fresh Produce",
    "Bakery",
    "Pulses & Staples",
  ];
  return (cat !== undefined && byCat[cat]) || "Grocery Pack";
}

function extractPromoText(text: string): string | undefined {
  const m = text.match(
    /\b(buy\s*\d+\s*get\s*\d+(?:\s*free)?|buy\s*\d+\s*(?:at|for)\s*(?:rs\.?|inr|₹)?\s*\d+|bogo|free\s+[a-z0-9 ]{3,24}\s*pack|\d+%\s*extra)\b/i,
  );
  return m ? m[0].replace(/\s+/g, " ").trim() : undefined;
}

export function analyzePacketText(
  rawText: string,
  products: Product[],
  barcodeHint?: string,
  engine = "Local OCR + Stock Agent",
  nameSourceText?: string,
): ScannedProductDraft {
  const text = rawText.replace(/\s+/g, " ").trim();
  const rule = BRAND_RULES.find((r) => r.keywords.test(text));
  const unit = extractUnit(text) || rule?.defaultUnit || "1 pack";
  const { price, mrpPrice } = extractPriceAndMrp(text);
  const barcode = barcodeHint?.trim() || extractBarcode(text);
  const name = cleanProductName(nameSourceText || text, rule);
  const cat = rule ? rule.cat : inferCategory(text);
  const productType = inferProductType(
    [nameSourceText || "", name, text].join(" "),
    cat,
  );
  const promoText = extractPromoText(text);
  const matched = matchExistingProduct(name, barcode, products, unit);
  const wordCount =
    name && name !== "Scanned Item" ? name.split(/\s+/).length : 0;
  const hasNoise = /[\uFFFD{}|~`^\\"'<>?!\u2018-\u201F]/.test(text);
  const cleanScore = scoreOcrText(nameSourceText || text);
  const confident = Boolean(
    matched ||
      rule ||
      barcode ||
      (wordCount >= 1 &&
        !hasNoise &&
        cleanScore >= 6 &&
        (wordCount >= 2 || price > 0 || extractUnit(text) !== undefined)),
  );

  const looksLikeInvoice =
    /(?:tax\s*invoice|\bgstin\b|\bsub\s*total\b|\bgrand\s*total\b|\bwholesale\s*bill\b)/i.test(
      text,
    );
  const resolvedName = matched
    ? matched.name
    : name === "Scanned Item"
      ? ""
      : name;
  const sceneKind: VinsaSceneKind = looksLikeInvoice
    ? "receipt"
    : confident && resolvedName
      ? "product"
      : "blank";
  const visualTags = looksLikeInvoice
    ? ["Invoice", "Dealer Receipt"]
    : [productType, ...(promoText ? ["Offer"] : []), ...(barcode ? ["Barcode"] : [])].slice(0, 4);
  const suggestedAction: ScannedProductDraft["suggestedAction"] =
    looksLikeInvoice
      ? "scan_receipt"
      : matched
        ? "restock"
        : confident && resolvedName
          ? "add_product"
          : "show_product";
  const sceneSummary = looksLikeInvoice
    ? "Dealer invoice spotted — open Scan Dealer Receipt to add cases & extra stock"
    : matched
      ? `Catalog match: ${matched.name} (${productType})`
      : confident && resolvedName
        ? `Identified ${resolvedName} · ${productType}`
        : text
          ? "Reading object — hold steady or move closer"
          : "No product or text spotted yet";

  const ocrEnriched = resolvedName
    ? autoEnrichProductAliases(
        resolvedName,
        matched?.aliases || rule?.aliases || resolvedName.toLowerCase(),
        matched?.nameTe,
      )
    : undefined;
  const resolvedPrice = price > 0 ? price : matched?.price || 0;
  const rawMrp = mrpPrice || matched?.mrpPrice || (resolvedPrice > 0 ? resolvedPrice : undefined);
  const resolvedMrp = rawMrp && rawMrp > 0 ? Math.max(rawMrp, resolvedPrice) : undefined;
  const expiryDate = extractExpiryDate(text);
  return {
    name: resolvedName,
    ...(ocrEnriched?.nameTe ? { nameTe: ocrEnriched.nameTe } : {}),
    productType: matched?.productType || productType,
    unit: matched ? matched.unit : unit,
    price: resolvedPrice,
    ...(resolvedMrp ? { mrpPrice: resolvedMrp } : {}),
    ...(matched?.costPrice !== undefined ? { costPrice: matched.costPrice } : {}),
    cat: matched ? matched.cat : cat,
    aliases:
      matched?.aliases ||
      ocrEnriched?.aliases ||
      [rule?.aliases, name !== "Scanned Item" ? name.toLowerCase() : ""]
        .filter(Boolean)
        .join(" ")
        .slice(0, 140),
    ...(barcode ? { barcode } : matched?.barcode ? { barcode: matched.barcode } : {}),
    ...(promoText ? { promoText } : {}),
    ...(expiryDate ? { expiryDate } : {}),
    qty: 1,
    rawText: text,
    engine,
    confident,
    sceneKind,
    sceneSummary,
    visualTags,
    suggestedAction,
    ...(matched ? { matchedProductId: matched.id } : {}),
  };
}

function scoreOcrText(text: string): number {
  if (!text.trim()) return 0;
  let score = 0;
  const tokens = text.split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (/[{}|~`^\\"'<>?_=+*!\u2018-\u201F\uFFFD]/.test(tok)) {
      score -= 5;
      continue;
    }
    const clean = tok.replace(/^[^a-zA-Z0-9.,-]+|[^a-zA-Z0-9.,-]+$/g, "");
    if (!clean || !/^[a-zA-Z0-9.,-]+$/.test(clean)) {
      score -= 3;
      continue;
    }
    if (
      /^(mrp|rs|inr|kg|gm|gms|ml|ltr|bar|soap|dishwash|atta|wheat|dal|rice|oil|milk|pack|pcs|leo|vim|micron|product|santoor|sandal)$/i.test(
        clean,
      )
    ) {
      score += 5;
    } else if (/^\d+(?:\.\d+)?$/.test(clean)) {
      score += 2;
    } else if (isPlausibleWord(clean)) {
      score += clean.length >= 5 ? 3 : 2;
    } else {
      score -= 2;
    }
  }
  return score;
}

function mergeOcrStrings(texts: string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of texts) {
    for (const line of t.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
    }
  }
  return out.join(" ").trim();
}

type WinRtPendingJob = {
  jobId: string;
  buckets: string[][];
  preserveLines: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolve: (out: string[]) => void;
  reject: (err: Error) => void;
};

let winRtProc: ChildProcessWithoutNullStreams | undefined;
let winRtQueue: Promise<void> = Promise.resolve();
let winRtBuf = "";
let activeWinRtJob: WinRtPendingJob | undefined;

function resetWinRtWorker(errMsg?: string) {
  if (activeWinRtJob) {
    clearTimeout(activeWinRtJob.timer);
    activeWinRtJob.reject(new Error(errMsg || "WinRT worker reset"));
    activeWinRtJob = undefined;
  }
  const p = winRtProc;
  winRtProc = undefined;
  winRtBuf = "";
  if (p) {
    try {
      p.kill();
    } catch {
      // ignore cleanup error
    }
  }
}

function getWinRtWorker(): ChildProcessWithoutNullStreams | undefined {
  if (process.platform !== "win32") return undefined;
  if (winRtProc && !winRtProc.killed && winRtProc.exitCode === null) {
    return winRtProc;
  }
  const daemonScript = `
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  try {
    $jsonText = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))
    $job = $jsonText | ConvertFrom-Json
    $jobId = [string]$job.jobId
    $preserve = [bool]$job.preserveLines
    $idx = 0
    if ($engine) {
      foreach ($p in $job.paths) {
        if ([System.IO.File]::Exists($p)) {
          $fs = [System.IO.File]::OpenRead($p)
          try {
            $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
            $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
            $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            if ($preserve) {
              foreach ($ln in $result.Lines) {
                $t = ($ln.Text -replace '[\\r\\n]+', ' ').Trim()
                if ($t) { [Console]::Out.WriteLine("$jobId|$idx:::" + $t) }
              }
            } else {
              $single = ($result.Text -replace '[\\r\\n]+', ' ').Trim()
              if ($single) { [Console]::Out.WriteLine("$jobId|$idx:::" + $single) }
            }
          } catch {} finally {
            $fs.Dispose()
          }
        }
        $idx++
      }
    }
    [Console]::Out.WriteLine("__DONE__:$jobId")
    [Console]::Out.Flush()
  } catch {
    [Console]::Out.WriteLine("__DONE__:err")
    [Console]::Out.Flush()
  }
}
`;
  const encodedDaemon = Buffer.from(daemonScript, "utf16le").toString("base64");
  const proc = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedDaemon],
    { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
  );
  proc.unref();
  (proc.stdout as any)?.unref?.();
  (proc.stderr as any)?.unref?.();
  (proc.stdin as any)?.unref?.();

  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => {
    winRtBuf += chunk;
    const lines = winRtBuf.split(/\r?\n/);
    winRtBuf = lines.pop() || "";
    for (const rawLine of lines) {
      const job = activeWinRtJob;
      if (!job) continue;
      if (rawLine === `__DONE__:${job.jobId}` || rawLine === "__DONE__:err") {
        clearTimeout(job.timer);
        activeWinRtJob = undefined;
        job.resolve(
          job.buckets.map((x) =>
            x.join(job.preserveLines ? "\n" : " ").trim(),
          ),
        );
        continue;
      }
      const prefix = job.jobId + "|";
      if (!rawLine.startsWith(prefix)) continue;
      const rest = rawLine.slice(prefix.length);
      const sep = rest.indexOf(":::");
      if (sep > 0) {
        const idx = Number(rest.slice(0, sep));
        if (Number.isInteger(idx) && idx >= 0 && idx < job.buckets.length) {
          const piece = rest.slice(sep + 3).trim();
          if (piece) job.buckets[idx].push(piece);
        }
      }
    }
  });
  proc.on("exit", () => {
    if (winRtProc === proc) resetWinRtWorker("WinRT daemon exited");
  });
  proc.on("error", () => {
    if (winRtProc === proc) resetWinRtWorker("WinRT daemon error");
  });
  winRtProc = proc;
  process.once("exit", () => {
    try {
      proc.kill();
    } catch {
      // ignore
    }
  });
  return proc;
}

async function runWindowsOcrViaDaemon(
  pngPaths: string[],
  preserveLines: boolean,
): Promise<string[]> {
  const proc = getWinRtWorker();
  if (!proc) throw new Error("WinRT daemon unavailable");
  const jobId = randomUUID().slice(0, 8);
  const b64 = Buffer.from(
    JSON.stringify({ jobId, paths: pngPaths, preserveLines }),
    "utf8",
  ).toString("base64");
  const runJob = () =>
    new Promise<string[]>((resolve, reject) => {
      const buckets: string[][] = pngPaths.map(() => []);
      const timer = setTimeout(() => {
        resetWinRtWorker("WinRT daemon job timeout");
      }, 6500);
      activeWinRtJob = {
        jobId,
        buckets,
        preserveLines,
        timer,
        resolve,
        reject,
      };
      proc.stdin.write(b64 + "\n");
    });
  const next = winRtQueue.then(runJob, runJob);
  winRtQueue = next.then(
    () => {},
    () => {},
  );
  return next;
}

async function runWindowsOcrTagged(
  pngPaths: string[],
  preserveLines = false,
): Promise<string[]> {
  if (process.platform !== "win32" || !pngPaths.length) return [];
  try {
    return await runWindowsOcrViaDaemon(pngPaths, preserveLines);
  } catch {
    // Fallback to one-shot PowerShell if daemon fails
  }
  const pathList = pngPaths
    .map((p) => "'" + p.replace(/'/g, "''") + "'")
    .join(",");
  const emitLines = preserveLines
    ? `
      foreach ($ln in $result.Lines) {
        $t = ($ln.Text -replace '[\\r\\n]+', ' ').Trim()
        if ($t) { Write-Output ("$idx:::" + $t) }
      }`
    : `
      $single = ($result.Text -replace '[\\r\\n]+', ' ').Trim()
      Write-Output ("$idx:::" + $single)`;
  const script = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  return $netTask.Result
}
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType = WindowsRuntime]
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
$idx = 0
if ($engine) {
  foreach ($p in @(${pathList})) {
    $fs = [System.IO.File]::OpenRead($p)
    try {
      $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($fs)
      $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
      $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
      $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      ${emitLines}
    } finally {
      $fs.Dispose()
    }
    $idx++
  }
}
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    { timeout: 18000 },
  );
  const buckets: string[][] = pngPaths.map(() => []);
  for (const line of stdout.split(/\r?\n/)) {
    const sep = line.indexOf(":::");
    if (sep > 0) {
      const idx = Number(line.slice(0, sep));
      if (Number.isInteger(idx) && idx >= 0 && idx < buckets.length) {
        const piece = line.slice(sep + 3).trim();
        if (piece) buckets[idx].push(piece);
      }
    }
  }
  return buckets.map((b) => b.join(preserveLines ? "\n" : " ").trim());
}

const VALID_SCENE_KINDS = new Set<VinsaSceneKind>([
  "product",
  "hand_with_product",
  "loose_grocery",
  "person",
  "receipt",
  "shelf",
  "object",
  "blank",
]);

function safeParseAiJson(raw: string): any {
  const cleaned = String(raw || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        // continue to truncated field salvage below
      }
    }
    // Salvage partial fields if output tokens truncated before closing brace
    const strField = (k: string) => {
      const m = cleaned.match(new RegExp(`"${k}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"`));
      return m ? m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim() : "";
    };
    const numField = (k: string) => {
      const m = cleaned.match(new RegExp(`"${k}"\\s*:\\s*(\\d+(?:\\.\\d+)?)`));
      return m ? Number(m[1]) : 0;
    };
    const salvagedName = strField("name") || strField("productName") || strField("title");
    const salvagedScene = strField("sceneKind");
    const salvagedSummary = strField("sceneSummary");
    if (salvagedName || salvagedScene || salvagedSummary) {
      return {
        sceneKind: salvagedScene || (salvagedName ? "product" : "object"),
        sceneSummary: salvagedSummary || salvagedName,
        name: salvagedName,
        productType: strField("productType") || strField("type"),
        unit: strField("unit") || strField("weight") || strField("size"),
        priceInr: numField("priceInr") || numField("price") || numField("mrp"),
        category: strField("category"),
        nameTe: strField("nameTe"),
        barcode: strField("barcode"),
        promoText: strField("promoText"),
        aliases: strField("aliases"),
        rawText: strField("rawText") || salvagedName,
        visualTags: [],
      };
    }
    throw new Error("Invalid AI JSON");
  }
}

function normalizeSceneKind(raw: string): VinsaSceneKind {
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (VALID_SCENE_KINDS.has(s as VinsaSceneKind)) return s as VinsaSceneKind;
  if (s.includes("person") || s.includes("face") || s.includes("human")) return "person";
  if (s.includes("receipt") || s.includes("bill") || s.includes("invoice")) return "receipt";
  if (s.includes("hand")) return "hand_with_product";
  if (s.includes("loose") || s.includes("bulk") || s.includes("grain") || s.includes("dal")) {
    return "loose_grocery";
  }
  if (s.includes("shelf")) return "shelf";
  if (s.includes("non") || s.includes("object")) return "object";
  if (s.includes("product") || s.includes("item") || s.includes("pack") || s.includes("bottle")) {
    return "product";
  }
  return "product";
}

function draftFromAiJson(
  parsed: any,
  products: Product[],
  engine: string,
): ScannedProductDraft | undefined {
  const rawSceneStr = String(parsed?.sceneKind || "").trim();
  const rawScene = rawSceneStr ? normalizeSceneKind(rawSceneStr) : ("product" as VinsaSceneKind);
  const sceneSummaryRaw = String(parsed?.sceneSummary || "").trim();
  const visualTags = Array.isArray(parsed?.visualTags)
    ? parsed.visualTags.map((x: any) => String(x || "").trim()).filter(Boolean).slice(0, 5)
    : [];
  const rawCandidateName = String(
    parsed?.name || parsed?.productName || parsed?.title || "",
  ).trim();
  const name = /^(?:unknown|none|n\/a|scanned\s*item|grocery\s*product|product)$/i.test(
    rawCandidateName,
  )
    ? ""
    : rawCandidateName;

  // Handle Vinsa AI non-grocery or scene-only frames cleanly (Person, Receipt, Shelf, Everyday Object)
  if (!name) {
    if (
      sceneSummaryRaw ||
      ["person", "receipt", "shelf", "object"].includes(rawScene)
    ) {
      const kind: VinsaSceneKind = VALID_SCENE_KINDS.has(rawScene)
        ? rawScene
        : "object";
      const suggestedAction: ScannedProductDraft["suggestedAction"] =
        kind === "receipt"
          ? "scan_receipt"
          : kind === "person" || kind === "object" || kind === "shelf"
            ? "show_product"
            : "none";
      const defaultSummary =
        kind === "person"
          ? "Person in view — hold a grocery item in front of the camera to scan"
          : kind === "receipt"
            ? "Dealer bill or receipt detected — open Scan Dealer Receipt to add extra stock"
            : kind === "shelf"
              ? "Store shelf in view — focus closer on a single item"
              : "Non-grocery object detected";
      return {
        name: "",
        productType:
          kind === "person"
            ? "Person"
            : kind === "receipt"
              ? "Dealer Receipt"
              : kind === "shelf"
                ? "Shelf"
                : "Object",
        unit: "1 pack",
        price: 0,
        cat: 0,
        aliases: "",
        qty: 1,
        rawText: String(parsed?.rawText || sceneSummaryRaw || ""),
        engine,
        confident: false,
        sceneKind: kind,
        sceneSummary: sceneSummaryRaw || defaultSummary,
        visualTags: visualTags.length
          ? visualTags
          : [kind === "person" ? "Person" : kind === "receipt" ? "Receipt" : "Object"],
        suggestedAction,
      };
    }
    return undefined;
  }
  const rawText = String(parsed.rawText || sceneSummaryRaw || name);
  const catExact = cats.findIndex(
    (c) => c.toLowerCase() === String(parsed.category || "").toLowerCase(),
  );
  const catIdx =
    catExact >= 0
      ? catExact
      : inferCategory([name, String(parsed.category || ""), rawText].join(" "));
  const rawMrp = Number(parsed.mrpInr || parsed.mrp || 0);
  const rawSell = Number(parsed.priceInr || parsed.price || rawMrp || 0);
  const rawCost = Number(parsed.costInr || parsed.cost || 0);
  const highMrpInr = Math.max(
    Number.isFinite(rawMrp) && rawMrp > 0 ? rawMrp : 0,
    Number.isFinite(rawSell) && rawSell > 0 ? rawSell : 0,
  );
  const mrpPaise = highMrpInr > 0 ? Math.round(highMrpInr * 100) : 0;
  const sellInr =
    Number.isFinite(rawSell) && rawSell > 0
      ? highMrpInr > 0
        ? Math.min(rawSell, highMrpInr)
        : rawSell
      : highMrpInr;
  const price = Number.isFinite(sellInr) && sellInr > 0 ? Math.round(sellInr * 100) : 0;
  const costPrice =
    Number.isFinite(rawCost) && rawCost > 0 ? Math.round(rawCost * 100) : undefined;
  const rawUnit = String(parsed.unit || parsed.weight || parsed.size || "").trim();
  const validUnit = /\d|^(kg|1 pack)$/i.test(rawUnit)
    ? rawUnit
    : extractUnit(rawText) || "1 pack";
  const rawBarcode = parsed.barcode ? String(parsed.barcode).trim() : "";
  const barcode =
    rawBarcode && /^(?=.*\d)[A-Z0-9-]{6,20}$/i.test(rawBarcode)
      ? rawBarcode
      : undefined;
  const matched = matchExistingProduct(name, barcode, products, validUnit);
  const rawType = String(parsed.productType || parsed.type || "").trim();
  const productType =
    matched?.productType ||
    rawType ||
    inferProductType([name, rawText].join(" "), catIdx);
  const promoText =
    String(parsed.promoText || "").trim() || extractPromoText(rawText);
  const sceneKind: VinsaSceneKind = VALID_SCENE_KINDS.has(rawScene)
    ? rawScene
    : validUnit === "kg"
      ? "loose_grocery"
      : "product";
  const finalName = matched ? matched.name : name;
  const rawNameTe = String(parsed.nameTe || "").trim();
  const validAiTe =
    rawNameTe && /[\u0C00-\u0C7F]/.test(rawNameTe)
      ? rawNameTe
          .replace(/[\u0C80-\u0CFF]+/g, "")
          .replace(/\s+/g, " ")
          .trim()
      : "";
  const enriched = autoEnrichProductAliases(
    finalName,
    String(parsed.aliases || matched?.aliases || finalName.toLowerCase()),
    validAiTe || matched?.nameTe,
  );
  const resolvedNameTe =
    validAiTe && validAiTe !== "వంట నూనె"
      ? validAiTe
      : validAiTe === "వంట నూనె"
        ? enriched.nameTe
        : enriched.nameTe;
  const finalPrice = price > 0 ? price : matched?.price || 0;
  const finalMrp =
    mrpPaise > 0
      ? Math.max(mrpPaise, finalPrice)
      : matched?.mrpPrice
        ? Math.max(matched.mrpPrice, finalPrice)
        : finalPrice > 0
          ? finalPrice
          : undefined;
  const expiryDate =
    String(parsed.expiryDate || "").trim() || extractExpiryDate(rawText);
  return {
    name: finalName,
    ...(resolvedNameTe ? { nameTe: resolvedNameTe } : {}),
    productType,
    unit: matched ? matched.unit : validUnit,
    price: finalPrice,
    ...(finalMrp ? { mrpPrice: finalMrp } : {}),
    ...(costPrice !== undefined ? { costPrice } : matched?.costPrice !== undefined ? { costPrice: matched.costPrice } : {}),
    cat: matched ? matched.cat : catIdx,
    aliases: enriched.aliases.slice(0, 180),
    ...(barcode ? { barcode } : {}),
    ...(promoText ? { promoText } : {}),
    ...(expiryDate ? { expiryDate } : {}),
    qty: 1,
    rawText,
    engine,
    confident: true,
    sceneKind,
    sceneSummary:
      sceneSummaryRaw ||
      (matched
        ? `Catalog match: ${finalName} (${productType})`
        : `${finalName} · ${productType}`),
    visualTags: visualTags.length ? visualTags : [productType],
    suggestedAction: matched ? "restock" : "add_product",
    ...(matched ? { matchedProductId: matched.id } : {}),
  };
}

function visionPrompt(angleCount = 1, products: Product[] = []) {
  const multiNote =
    angleCount > 1
      ? `You are Vinsa AI analyzing ${angleCount} angled photos of the SAME scene/product (front, rotated side with ml/g, back MRP/barcode). Combine details across all angles.`
      : `You are Vinsa AI, an intelligent fast kirana vision camera that identifies people, hands holding items, grocery packs, loose grains/dal, soap bars, receipts, or non-grocery objects.`;
  const catalogHint = products.length
    ? `\nStore SKUs (prefer exact match if same brand & size): ${products
        .filter((p) => p.active)
        .slice(0, 28)
        .map((p) => `${p.name} (${p.unit})`)
        .join(", ")}.`
    : "";
  return `${multiNote}${catalogHint}
Classify accurately:
- Person/face without a clear product -> sceneKind:"person", name:"", sceneSummary:"Person in view — hold a grocery item to add stock", visualTags:["Person"].
- Wholesale bill/invoice -> sceneKind:"receipt", name:"", sceneSummary:"Receipt / Dealer bill detected", visualTags:["Receipt","Bill"].
- Non-grocery (phone/laptop/wall/counter) -> sceneKind:"object", name:"", sceneSummary:"Non-grocery: <object>", visualTags:["<object>"].
- Holding item -> "hand_with_product"; unwrapped/bulk dal/soap/produce -> "loose_grocery"; packaged -> "product".
- Read English, printed Telugu labels, or Hindi text cleanly. Extract BOTH printed packet mrpInr (highest M.R.P.) and priceInr (<= mrpInr), exact net weight unit (e.g. "500 ml", "100 g", "1 kg"), and expiryDate if visible (e.g. "06/2027").
- Fill nameTe in authentic Telugu script (e.g. Parachute Coconut Hair Oil -> "కొబ్బరి నూనె", Almond Hair Oil -> "తల నూనె", Gold Drop Sunflower Oil -> "వంట నూనె", Yoga Bar Millet Muesli -> "యోగా బార్ మిల్లెట్ ముఎస్లీ", Sensodyne Gel -> "సెన్సోడైన్ టూత్ పేస్ట్"); NEVER use "వంట నూనె" for hair oil, toothpaste, cereal, or snacks.
Return compact JSON only (include natural Telugu nameTe & Roman-Telugu aliases; keep rawText under 60 chars):
{"sceneKind":"product"|"hand_with_product"|"loose_grocery"|"person"|"receipt"|"shelf"|"object","sceneSummary":string,"visualTags":string[],"name":string,"nameTe":string,"productType":string,"unit":string,"mrpInr":number,"priceInr":number,"category":one of ${JSON.stringify(cats)},"barcode":string,"promoText":string,"expiryDate":string,"aliases":string,"rawText":string}`;
}

const VINSA_VISION_SCHEMA = {
  type: "object",
  properties: {
    sceneKind: {
      type: "string",
      enum: ["product", "hand_with_product", "loose_grocery", "person", "receipt", "shelf", "object"],
    },
    sceneSummary: { type: "string" },
    visualTags: { type: "array", items: { type: "string" } },
    name: { type: "string" },
    nameTe: { type: "string" },
    productType: { type: "string" },
    unit: { type: "string" },
    mrpInr: { type: "number" },
    priceInr: { type: "number" },
    category: { type: "string" },
    barcode: { type: "string" },
    promoText: { type: "string" },
    expiryDate: { type: "string" },
    aliases: { type: "string" },
    rawText: { type: "string" },
  },
  required: ["sceneKind", "sceneSummary", "visualTags", "name", "productType", "unit", "mrpInr", "priceInr", "category"],
};

type VisionFrame = { mimeType: string; base64: string; buf: Buffer };

let lastCloudVisionNote = "";

let cachedVisionClients: { key: string; ai: GoogleGenAI; aiBeta: GoogleGenAI } | undefined;
function getGeminiVisionClients(apiKey: string) {
  if (!cachedVisionClients || cachedVisionClients.key !== apiKey) {
    cachedVisionClients = {
      key: apiKey,
      ai: new GoogleGenAI({ apiKey }),
      aiBeta: new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta" } }),
    };
  }
  return cachedVisionClients;
}

async function runGeminiVision(
  frames: VisionFrame[],
  products: Product[],
  fast = false,
): Promise<ScannedProductDraft | undefined> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey || !frames.length) return undefined;
  const promptText = visionPrompt(
    frames.length,
    fast ? products.slice(0, 14) : products,
  );
  const configured = (process.env.GEMINI_VISION_MODEL || "").trim();
  const primaryModel = configured || "gemini-3.5-flash-lite";
  const { ai, aiBeta } = getGeminiVisionClients(apiKey);
  let skipPrimaryGenerate = false;

  // For fast live ticks, lead with v1beta gemini-3.1-flash-lite-preview (schema-free ~1.2s!) before heavier schema calls
  if (fast && !configured) {
    try {
      const fastRes = await Promise.race([
        aiBeta.models.generateContent({
          model: "gemini-3.1-flash-lite-preview",
          contents: [
            promptText,
            ...frames.map((f) => ({
              inlineData: { mimeType: f.mimeType, data: f.base64 },
            })),
          ],
          config: {
            responseMimeType: "application/json",
            temperature: 0.1,
            maxOutputTokens: 320,
            thinkingConfig: { thinkingLevel: "minimal" as any },
          },
        }),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error("timeout")), 2800),
        ),
      ]);
      if (fastRes?.text) {
        lastCloudVisionNote = "";
        return draftFromAiJson(
          safeParseAiJson(fastRes.text),
          products,
          "Vinsa AI Vision (gemini-3.1-flash-lite-preview)",
        );
      }
    } catch (err: any) {
      lastCloudVisionNote = String(err?.message || "3.1-lite fallback").slice(0, 48);
    }
  }

  // 1. Interactions API with minimal thinking latency for manual/fallback scans
  try {
    const interaction = await Promise.race([
      ai.interactions.create({
        model: primaryModel,
        input: [
          { type: "text", text: promptText },
          ...frames.map((f) => ({
            type: "image" as const,
            data: f.base64,
            mime_type: f.mimeType,
          })),
        ],
        store: false,
        generation_config: {
          thinking_level: "minimal",
          temperature: 0.1,
          max_output_tokens: fast ? 360 : 650,
        },
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: VINSA_VISION_SCHEMA,
        },
      }),
      new Promise<never>((_, rej) =>
        setTimeout(() => rej(new Error("timeout")), fast ? 3200 : 5200),
      ),
    ]);
    if (interaction?.output_text) {
      lastCloudVisionNote = "";
      return draftFromAiJson(
        safeParseAiJson(interaction.output_text),
        products,
        `Vinsa AI Vision (${primaryModel})`,
      );
    }
  } catch (err: any) {
    const msg = String(err?.message || "");
    lastCloudVisionNote = (msg || "Interactions fallback").slice(0, 48);
    if (/503|UNAVAILABLE|high demand|timeout/i.test(msg)) {
      skipPrimaryGenerate = true;
    }
  }

  // 2. Active Gemini 3.x v1beta generateContent fallbacks (no constrained schema compile delay; resilient to 503 spikes)
  const fallbackModels = configured
    ? [configured, "gemini-3.1-flash-lite-preview", "gemini-3-flash-preview", "gemini-3.5-flash-lite"]
    : [
        ...(fast ? [] : ["gemini-3.1-flash-lite-preview"]),
        "gemini-3-flash-preview",
        "gemini-3.5-flash-lite",
      ];
  const tried = new Set<string>(skipPrimaryGenerate ? [primaryModel] : []);
  for (const fbModel of fallbackModels) {
    if (tried.has(fbModel)) continue;
    tried.add(fbModel);
    try {
      const res = await Promise.race([
        aiBeta.models.generateContent({
          model: fbModel,
          contents: [
            promptText,
            ...frames.map((f) => ({
              inlineData: { mimeType: f.mimeType, data: f.base64 },
            })),
          ],
          config: {
            responseMimeType: "application/json",
            temperature: 0.1,
            maxOutputTokens: fast ? 450 : 750,
            thinkingConfig: { thinkingLevel: "minimal" as any },
          },
        }),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error("timeout")), fast ? 3200 : 5500),
        ),
      ]);
      const text = res?.text;
      if (text) {
        lastCloudVisionNote = "";
        return draftFromAiJson(
          safeParseAiJson(text),
          products,
          `Vinsa AI Vision (${fbModel})`,
        );
      }
    } catch (err: any) {
      lastCloudVisionNote = String(err?.message || fbModel).slice(0, 48);
    }
  }
  return undefined;
}

async function runOpenAiCompatVision(
  opts: {
    url: string;
    apiKey?: string;
    model: string;
    engineLabel: string;
    headers?: Record<string, string>;
    jsonFormat?: boolean;
  },
  frames: VisionFrame[],
  products: Product[],
): Promise<ScannedProductDraft | undefined> {
  if (!opts.apiKey || !frames.length) return undefined;
  const res = await fetch(opts.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + opts.apiKey,
      ...(opts.headers || {}),
    },
    body: JSON.stringify({
      model: opts.model,
      ...(opts.jsonFormat ? { response_format: { type: "json_object" } } : {}),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: visionPrompt(frames.length, products) },
            ...frames.map((f) => ({
              type: "image_url",
              image_url: { url: `data:${f.mimeType};base64,${f.base64}` },
            })),
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return undefined;
  const data: any = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) return undefined;
  const cleaned = String(text)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  const jsonStart = cleaned.indexOf("{");
  const jsonEnd = cleaned.lastIndexOf("}");
  const slice =
    jsonStart >= 0 && jsonEnd > jsonStart
      ? cleaned.slice(jsonStart, jsonEnd + 1)
      : cleaned;
  return draftFromAiJson(JSON.parse(slice), products, opts.engineLabel);
}

async function runOpenRouterVision(
  frames: VisionFrame[],
  products: Product[],
) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return undefined;
  const model = (
    process.env.OPENROUTER_VISION_MODEL ||
    "nvidia/llama-3.1-nemotron-nano-vl-8b-v1"
  ).trim();
  return runOpenAiCompatVision(
    {
      url: "https://openrouter.ai/api/v1/chat/completions",
      apiKey,
      model,
      engineLabel: `OpenRouter Vision (${model})`,
      headers: { "X-Title": "NearbyKiranam" },
    },
    frames,
    products,
  );
}

async function runNvidiaVision(
  frames: VisionFrame[],
  products: Product[],
) {
  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) return undefined;
  const model = (
    process.env.NVIDIA_VISION_MODEL || "nvidia/neva-22b"
  ).trim();
  return runOpenAiCompatVision(
    {
      url: "https://integrate.api.nvidia.com/v1/chat/completions",
      apiKey,
      model,
      engineLabel: `NVIDIA Vision (${model})`,
    },
    frames,
    products,
  );
}

async function runOpenAiVision(
  frames: VisionFrame[],
  products: Product[],
): Promise<ScannedProductDraft | undefined> {
  return runOpenAiCompatVision(
    {
      url: "https://api.openai.com/v1/chat/completions",
      apiKey: process.env.OPENAI_API_KEY,
      model: "gpt-4o-mini",
      engineLabel: "OpenAI Vision AI",
      jsonFormat: true,
    },
    frames,
    products,
  );
}

let cachedOllamaModel: { value?: string; until: number } | undefined;

async function resolveOllamaVisionModel(host: string): Promise<string | undefined> {
  if (process.env.OLLAMA_VISION_MODEL) return process.env.OLLAMA_VISION_MODEL;
  if (cachedOllamaModel && cachedOllamaModel.until > Date.now()) {
    return cachedOllamaModel.value;
  }
  try {
    const res = await fetch(host + "/api/tags", {
      signal: AbortSignal.timeout(250),
    });
    if (!res.ok) {
      cachedOllamaModel = { value: undefined, until: Date.now() + 15000 };
      return undefined;
    }
    const data: any = await res.json();
    const names: string[] = (data?.models || []).map((m: any) => String(m?.name || ""));
    const visionModels = names.filter((n) =>
      /(?:qwen\d*\.?\d*vl|llama3\.2-vision|minicpm-v|llava|moondream|gemma3|vision)/i.test(
        n,
      ),
    );
    const chosen =
      visionModels.find((n) => /qwen2\.5vl|qwen3-vl/i.test(n)) || visionModels[0];
    cachedOllamaModel = { value: chosen, until: Date.now() + 60000 };
    return chosen;
  } catch {
    cachedOllamaModel = { value: undefined, until: Date.now() + 15000 };
    return undefined;
  }
}

async function prepareCenterCrop(
  buf: Buffer,
  targetWidth: number,
): Promise<Buffer | undefined> {
  const meta = await sharp(buf).rotate().metadata();
  const w = meta.width || 0;
  const h = meta.height || 0;
  if (w < 320 || h < 240) return undefined;
  const cropW = Math.round(w * 0.72);
  const cropH = Math.round(h * 0.8);
  const left = Math.max(0, Math.round((w - cropW) / 2));
  const top = Math.max(0, Math.round((h - cropH) / 2));
  return sharp(buf)
    .rotate()
    .extract({ left, top, width: cropW, height: cropH })
    .resize({ width: targetWidth })
    .normalize()
    .png()
    .toBuffer();
}

async function runOllamaVision(
  imageBuffers: Buffer[],
  products: Product[],
): Promise<ScannedProductDraft | undefined> {
  const host = (process.env.OLLAMA_HOST || "http://127.0.0.1:11434").replace(
    /\/$/,
    "",
  );
  const model = await resolveOllamaVisionModel(host);
  if (!model || !imageBuffers.length) return undefined;
  const compactImages = await Promise.all(
    imageBuffers.slice(0, 4).map(async (imageBuffer) => {
      const meta = await sharp(imageBuffer).rotate().metadata();
      const w = meta.width || 0;
      const h = meta.height || 0;
      let visionPipe = sharp(imageBuffer).rotate();
      if (imageBuffers.length === 1 && w >= 480 && h >= 320 && w / Math.max(1, h) > 1.35) {
        const cw = Math.round(w * 0.76);
        const ch = Math.round(h * 0.86);
        visionPipe = visionPipe.extract({
          left: Math.round((w - cw) / 2),
          top: Math.round((h - ch) / 2),
          width: cw,
          height: ch,
        });
      }
      const compact = await visionPipe
        .resize({ width: 384, height: 384, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();
      return compact.toString("base64");
    }),
  );
  const res = await fetch(host + "/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: visionPrompt(compactImages.length, products),
      images: compactImages,
      format: "json",
      options: { num_ctx: 1536, num_predict: 260 },
      keep_alive: "30m",
      stream: false,
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return undefined;
  const data: any = await res.json();
  if (!data?.response) return undefined;
  return draftFromAiJson(
    safeParseAiJson(data.response),
    products,
    "Vinsa Local Vision (" + model + ")",
  );
}

export async function scanProductInput(
  input: {
    image?: string;
    images?: string[];
    text?: string;
    barcode?: string;
    fast?: boolean;
  },
  products: Product[],
): Promise<ScannedProductDraft> {
  if (
    (typeof input.image === "string" && input.image.trim() && !input.image.startsWith("data:image/")) ||
    (Array.isArray(input.images) && input.images.some((x) => typeof x === "string" && x.trim() && !x.startsWith("data:image/")))
  ) {
    throw new Error("Unsupported image format");
  }
  const rawImages = [
    ...(Array.isArray(input.images) ? input.images : []),
    ...(input.image ? [input.image] : []),
  ]
    .filter((x): x is string => typeof x === "string" && x.startsWith("data:image/"))
    .slice(0, 6);

  if (rawImages.length > 0) {
    const decoded = rawImages.map((imgUrl) => {
      const m = imgUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!m) throw new Error("Unsupported image format");
      return {
        mimeType: m[1],
        base64: m[2],
        buf: Buffer.from(m[2], "base64"),
      };
    });
    const primary = decoded[0];
    const buf = primary.buf;

    // 1. Decode QR / barcode across any captured side in ~10ms first
    let qrValue: string | undefined;
    for (const item of decoded) {
      try {
        const { data, info } = await sharp(item.buf)
          .rotate()
          .resize({ width: 960, withoutEnlargement: true })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
        if (qr?.data) {
          qrValue = qr.data;
          break;
        }
      } catch {
        // ignore QR decode error
      }
    }

    // Immediate match if QR or caller-supplied barcode is already in catalog
    const immediateBarcode = input.barcode || qrValue;
    if (immediateBarcode) {
      const directHit = matchExistingProduct("", immediateBarcode, products);
      if (directHit) {
        return {
          name: directHit.name,
          productType:
            directHit.productType || inferProductType(directHit.name, directHit.cat),
          unit: directHit.unit,
          price: directHit.price,
          cat: directHit.cat,
          aliases: directHit.aliases,
          barcode: immediateBarcode,
          qty: 1,
          rawText: immediateBarcode,
          engine: "Instant Barcode AI Match",
          confident: true,
          sceneKind: "product",
          sceneSummary: `Catalog barcode match: ${directHit.name}`,
          visualTags: [
            directHit.productType || inferProductType(directHit.name, directHit.cat),
            "Barcode",
          ],
          suggestedAction: "restock",
          matchedProductId: directHit.id,
        };
      }
    }

    // 2. Normalize all angles to crisp compact JPEG frames for multimodal Vision AI
    // Live fast ticks use ultra-light 512px (~20 KB) JPEG so latency stays well under 1s.
    const visionFrames: VisionFrame[] = await Promise.all(
      decoded.map(async (item) => {
        if (
          !input.fast &&
          item.buf.length <= 120_000 &&
          item.mimeType === "image/jpeg"
        ) {
          return item;
        }
        try {
          const normalized = await sharp(item.buf)
            .rotate()
            .resize({ width: input.fast ? 512 : 960, withoutEnlargement: true })
            .jpeg({ quality: input.fast ? 74 : 82 })
            .toBuffer();
          return {
            mimeType: "image/jpeg",
            base64: normalized.toString("base64"),
            buf: normalized,
          };
        } catch {
          return item;
        }
      }),
    );

    const visionTimeoutProviders = input.fast
      ? [
          () => runGeminiVision(visionFrames, products, true),
          () => runOpenRouterVision(visionFrames, products),
        ]
      : [
          () => runGeminiVision(visionFrames, products, false),
          () => runOpenRouterVision(visionFrames, products),
          () => runNvidiaVision(visionFrames, products),
          () => runOpenAiVision(visionFrames, products),
        ];
    for (const run of visionTimeoutProviders) {
      try {
        const aiResult = await run();
        if (aiResult) return aiResult;
      } catch {
        // Fall back to next Vision AI provider or local OCR / Ollama vision
      }
    }

    // 3. Fast Two-Stage Local Multi-Angle + Center-Crop OCR
    // Stage 0 scans just 0-deg full + 0-deg center (~250-400ms) and returns early if confident!
    const id = randomUUID();
    const uprightFiles = [
      join(tmpdir(), `neki-scan-${id}-u0.png`),
      join(tmpdir(), `neki-scan-${id}-uctr.png`),
    ];
    const extraAngles = [90, 180, 270];
    const extraFiles = [
      ...extraAngles.map((a) => join(tmpdir(), `neki-scan-${id}-e${a}.png`)),
      join(tmpdir(), `neki-scan-${id}-ctrhi.png`),
    ];
    const stage2Files = input.fast
      ? []
      : [
          join(tmpdir(), `neki-scan-${id}-m15.png`),
          join(tmpdir(), `neki-scan-${id}-p15.png`),
          join(tmpdir(), `neki-scan-${id}-neg.png`),
        ];
    const extraRawFiles: string[] = [];
    let ocrText = "";
    let bestPassText = "";
    try {
      const baseImg = await sharp(buf)
        .rotate()
        .resize({ width: input.fast ? 960 : 1280, withoutEnlargement: true })
        .normalize()
        .png()
        .toBuffer();
      const centerImg = await prepareCenterCrop(buf, input.fast ? 960 : 1200);

      // Stage 0: fast upright + additional angle / center OCR check
      await Promise.all([
        sharp(baseImg).toFile(uprightFiles[0]),
        sharp(centerImg || baseImg).sharpen().toFile(uprightFiles[1]),
        ...decoded.slice(1).map(async (extra, idx) => {
          const p = join(tmpdir(), `neki-scan-${id}-ang${idx}.png`);
          extraRawFiles.push(p);
          await sharp(extra.buf)
            .rotate()
            .resize({ width: 960, withoutEnlargement: true })
            .normalize()
            .png()
            .toFile(p);
        }),
      ]);
      const stage0Outputs = await runWindowsOcrTagged([
        ...uprightFiles,
        ...extraRawFiles,
      ]);
      const stage0Scores = stage0Outputs.map((txt) => ({
        txt,
        score: scoreOcrText(txt),
      }));
      stage0Scores.sort((a, b) => b.score - a.score);
      const fastBest = stage0Scores[0];
      const fastCombined = mergeOcrStrings([
        ...stage0Scores.filter((s) => s.score >= 3).map((s) => s.txt),
        qrValue || "",
        input.text || "",
      ]);
      const fastDraft = analyzePacketText(
        fastCombined || input.barcode || "",
        products,
        immediateBarcode,
        extraRawFiles.length ? "Multi-Angle OCR + Stock Agent" : "Fast OCR + Stock Agent",
        fastBest?.score >= 4 ? fastBest.txt : undefined,
      );
      if (fastDraft.confident) {
        return fastDraft;
      }
      stage0Outputs.splice(2);

      // Escalate to rotated & high-contrast passes whenever upright wasn't confident
      await Promise.all([
        ...extraAngles.map((angle, i) =>
          sharp(baseImg).rotate(angle).toFile(extraFiles[i]),
        ),
        ...(centerImg
          ? [
              sharp(centerImg).greyscale().normalize().sharpen().toFile(extraFiles[3]),
            ]
          : []),
      ]);
      const batchExtraFiles = centerImg
        ? extraFiles
        : extraFiles.slice(0, extraAngles.length);
      const extraOutputs = await runWindowsOcrTagged(batchExtraFiles);

      const cardinalAngles = [0, 90, 180, 270];
      const cardinalOutputs = [
        stage0Outputs[0],
        extraOutputs[0] || "",
        extraOutputs[1] || "",
        extraOutputs[2] || "",
      ];
      const centerOutputs = [
        stage0Outputs[1],
        ...extraOutputs.slice(extraAngles.length),
      ].filter((t) => scoreOcrText(t) >= 4);

      const scored = cardinalOutputs.map((txt, idx) => ({
        angle: cardinalAngles[idx],
        txt,
        score: scoreOcrText(txt),
      }));
      scored.sort((a, b) => b.score - a.score);
      const best = scored[0];

      // Skip skewed Stage 2 entirely when no readable characters appeared at all across 0/90/180/270 or in live fast mode
      const anyReadable = [...stage0Outputs, ...extraOutputs].some(
        (t) => t.replace(/[^a-zA-Z0-9]/g, "").length >= 2,
      );
      let validStage2: string[] = [];
      if (!input.fast && anyReadable) {
        const focusBase = centerImg || baseImg;
        const upright = best.angle
          ? await sharp(focusBase).rotate(best.angle).png().toBuffer()
          : focusBase;
        await Promise.all([
          sharp(upright).rotate(-15, { background: "#ffffff" }).toFile(stage2Files[0]),
          sharp(upright).rotate(15, { background: "#ffffff" }).toFile(stage2Files[1]),
          sharp(upright).greyscale().negate().normalize().toFile(stage2Files[2]),
        ]);
        const stage2Outputs = await runWindowsOcrTagged(stage2Files);
        validStage2 = stage2Outputs.filter((t) => scoreOcrText(t) >= 4);
      }
      const candidatePasses = [
        ...(best.score >= 4 ? [best.txt] : []),
        ...centerOutputs,
        ...validStage2,
      ].filter(Boolean);
      candidatePasses.sort((a, b) => scoreOcrText(b) - scoreOcrText(a));
      bestPassText = candidatePasses[0] || "";

      // Include secondary cardinal angles only if they hold MRP/weight/barcode without heavy noise
      const orthogonalAdditions = scored
        .slice(1)
        .filter(
          (s) =>
            s.score >= 4 &&
            s.angle !== (best.angle + 180) % 360 &&
            /(?:mrp|rs|₹|\d+\s*(?:kg|g|ml|l)|\d{8,})/i.test(s.txt),
        )
        .map((s) => s.txt);

      ocrText = mergeOcrStrings([
        ...candidatePasses,
        ...orthogonalAdditions,
      ]);
    } finally {
      await Promise.all(
        [...uprightFiles, ...extraRawFiles, ...extraFiles, ...stage2Files].map((f) =>
          unlink(f).catch(() => {}),
        ),
      );
    }

    const combined = [ocrText, qrValue, input.text]
      .filter(Boolean)
      .join(" ")
      .trim();
    const initialDraft = analyzePacketText(
      combined || input.barcode || "",
      products,
      immediateBarcode,
      "Local Multi-Angle OCR + Stock Agent",
      bestPassText || undefined,
    );

    if (
      !initialDraft.confident &&
      initialDraft.name &&
      initialDraft.name !== "Scanned Item" &&
      !/[{}|~`^\\"'<>?_=+*!\u2018-\u201F\uFFFD]/.test(initialDraft.name) &&
      (initialDraft.price > 0 || extractUnit(initialDraft.rawText) !== undefined) &&
      scoreOcrText(bestPassText || combined) >= 4
    ) {
      initialDraft.confident = true;
      initialDraft.sceneKind = initialDraft.unit === "kg" ? "loose_grocery" : "product";
      initialDraft.suggestedAction =
        initialDraft.matchedProductId !== undefined ? "restock" : "add_product";
    }

    if (initialDraft.confident || input.barcode) {
      return initialDraft;
    }

    // 4. Escalate to local Ollama Vision when not in fast live-poll mode
    if (!input.fast) {
      try {
        const ollamaResult = await runOllamaVision(
          visionFrames.map((f) => f.buf),
          products,
        );
        if (ollamaResult) return ollamaResult;
      } catch {
        // Fall back if Ollama fails
      }
    }

    if (!combined || !initialDraft.name) {
      return {
        name: "",
        productType: inferProductType(combined || "", initialDraft.cat || 0),
        unit: "1 pack",
        price: initialDraft.price || 0,
        cat: initialDraft.cat || 0,
        aliases: "",
        qty: 1,
        rawText: combined,
        confident: false,
        sceneKind: "blank",
        sceneSummary: combined
          ? "Low-clarity text — hold steady inside frame or tap Capture"
          : "No label or product detected — present item clearly in frame",
        visualTags: [combined ? "Low clarity" : "Ready"],
        suggestedAction: "show_product",
        engine:
          (combined
            ? "Low-clarity text — hold packet steady inside frame or tap Capture manually"
            : "No text detected — hold packet closer in good light") +
          (lastCloudVisionNote ? ` (${lastCloudVisionNote})` : ""),
      };
    }
    return initialDraft;
  }

  const raw = [input.text, input.barcode].filter(Boolean).join(" ").trim();
  return analyzePacketText(raw, products, input.barcode, "Packet Text Agent");
}

export async function scanListPhoto(
  imageDataUrl: string,
  mode: "list" | "dealer_bill" = "list",
): Promise<{ text: string; engine: string }> {
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) throw new Error("Unsupported image format");
  const mimeType = match[1];
  const base64 = match[2];
  const buf = Buffer.from(base64, "base64");

  // 1. Cloud Vision AI if configured in .env (active Gemini 3.x models)
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (geminiKey) {
    try {
      const normalizedJpeg = await sharp(buf)
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer();
      const configuredListModel = (process.env.GEMINI_VISION_MODEL || "").trim();
      const listModels = configuredListModel
        ? [configuredListModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite-preview"]
        : ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite-preview"];
      const promptText =
        mode === "dealer_bill"
          ? "Read this wholesale dealer receipt / purchase invoice accurately. Return one line per product in plain text including: product name + net size (e.g. 500 ml, 600 ml, 100 g), quantity received (preserve cases/boxes and pieces per case like '1 case (12 pcs)' or '6 pcs'), dealer cost rate per unit (e.g. 'rate 165'), and printed MRP if shown (e.g. 'MRP 195'). Ignore GST subtotals, phone numbers, and store footer lines."
          : "Extract ONLY real grocery, food, or household items and quantities from this handwritten or printed shopping list photo, one item per plain text line (no bullets, no markdown). Neglect prices, price-per-unit lines (e.g. 0.60 each, 3.82/lb), section headings (Important, Item, Price, Good Prices), store slogans, website URLs, watermarks, and copyright footers.";
      const { aiBeta } = getGeminiVisionClients(geminiKey);
      for (const listModel of [...new Set(listModels)]) {
        try {
          const res = await Promise.race([
            aiBeta.models.generateContent({
              model: listModel,
              contents: [
                promptText,
                {
                  inlineData: {
                    mimeType: "image/jpeg",
                    data: normalizedJpeg.toString("base64"),
                  },
                },
              ],
              config: {
                thinkingConfig: { thinkingLevel: "minimal" as any },
              },
            }),
            new Promise<never>((_, rej) =>
              setTimeout(() => rej(new Error("timeout")), 10000),
            ),
          ]);
          const rawTxt = String(res?.text || "")
            .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/gi, ""))
            .split(/\r?\n/)
            .map((l) => l.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, "").trim())
            .filter(Boolean)
            .join("\n");
          if (rawTxt) return { text: rawTxt, engine: `Gemini Vision (${listModel})` };
        } catch {
          // try next active Gemini model
        }
      }
    } catch {
      // fall through to local OCR
    }
  }

  // 2. Upscaled high-contrast multi-pass Windows WinRT OCR preserving line breaks
  const id = randomUUID();
  const files = [
    join(tmpdir(), `neki-list-${id}-hi.png`),
    join(tmpdir(), `neki-list-${id}-neg.png`),
  ];
  try {
    const meta = await sharp(buf).rotate().metadata();
    const targetW = Math.min(2000, Math.max(1500, meta.width || 1500));
    const norm = await sharp(buf)
      .rotate()
      .resize({ width: targetW })
      .greyscale()
      .normalize()
      .sharpen()
      .png()
      .toBuffer();
    await Promise.all([
      sharp(norm).toFile(files[0]),
      sharp(norm).negate().normalize().toFile(files[1]),
    ]);
    const outputs = await runWindowsOcrTagged(files, true);
    const best =
      outputs
        .filter(Boolean)
        .sort((a, b) => scoreOcrText(b) - scoreOcrText(a))[0] || "";
    return {
      text: best,
      engine: best ? "Windows Multi-Contrast OCR" : "none",
    };
  } finally {
    await Promise.all(files.map((f) => unlink(f).catch(() => {})));
  }
}

export type StudioPhotoMode = "standard" | "ai_pro";

export type StudioPhotoResult = {
  image: string;
  enhanced: boolean;
  bgRemoved: boolean;
  boundsUsed: boolean;
  engine: string;
  elapsedMs: number;
};

async function runNanoBananaStudioEdit(
  uprightBuf: Buffer,
): Promise<Buffer | undefined> {
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!geminiKey) return undefined;
  const jpg = await sharp(uprightBuf)
    .resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer();
  const base64Img = jpg.toString("base64");
  const { ai, aiBeta } = getGeminiVisionClients(geminiKey);
  const prompt =
    "Isolate ONLY the single retail grocery or household product into a pure solid white (#FFFFFF) Amazon main catalog studio photo. Completely erase ALL human hands, fingers, palms, wrists, skin, tabletop, counter, shelves, and room background. Place ONLY the clean upright centered product on pure #FFFFFF white with balanced studio lighting and a soft faint shadow directly under its base. Preserve the authentic brand logo, colors, typography, and printed net weight labels accurately.";
  const attempts: { client: GoogleGenAI; model: string; isV3?: boolean }[] = [
    { client: ai, model: "gemini-3.1-flash-lite-image" },
    { client: ai, model: "gemini-nano-banana-2.1" },
    { client: aiBeta, model: "gemini-nano-banana-3", isV3: true },
  ];
  for (const { client, model, isV3 } of attempts) {
    try {
      const interaction: any = await Promise.race([
        client.interactions.create({
          model,
          input: [
            { type: "text", text: prompt },
            {
              type: "image",
              mime_type: "image/jpeg",
              data: base64Img,
            },
          ],
          response_format: {
            type: "image",
            mime_type: "image/jpeg",
            aspect_ratio: "1:1",
          },
          ...(isV3 ? { generation_config: { thinking_level: "minimal" } } : {}),
          store: false,
        } as any),
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error("timeout")), 10500),
        ),
      ]);
      const outData =
        interaction?.output_image?.data ||
        interaction?.outputs?.find?.((o: any) => o?.type === "image" && o?.data)?.data;
      if (typeof outData === "string" && outData.length > 200) {
        return Buffer.from(outData, "base64");
      }
    } catch {
      // Try next active Nano Banana model or fall back to segmentation + pixel cutout
    }
  }
  return undefined;
}

type SubjectSegmentation = {
  box: [number, number, number, number];
  polygon?: [number, number][];
  hasHands: boolean;
  handBoxes: [number, number, number, number][];
};

async function detectProductSegmentation(
  buf: Buffer,
): Promise<SubjectSegmentation | undefined> {
  const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!geminiKey) return undefined;
  try {
    const thumb = await sharp(buf)
      .rotate()
      .resize({ width: 384, height: 384, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 74 })
      .toBuffer();
    const { aiBeta } = getGeminiVisionClients(geminiKey);
    const configured = (process.env.GEMINI_VISION_MODEL || "").trim();
    const model = configured || "gemini-3.5-flash-lite";
    const res = await Promise.race([
      aiBeta.models.generateContent({
        model,
        contents: [
          'Segment ONLY the primary retail product package (bottle, jar, soap, box, or pouch). Strictly EXCLUDE any human fingers, hand, palm, wrist, tabletop, shelf, and room background. Return JSON with 0..1000 coordinates: {"box_2d":[ymin,xmin,ymax,xmax],"polygon":[[x,y],...],"hasHands":boolean,"handBoxes":[[ymin,xmin,ymax,xmax],...]}. Keep polygon 6..18 points tracing ONLY the product contour.',
          {
            inlineData: {
              mimeType: "image/jpeg",
              data: thumb.toString("base64"),
            },
          },
        ],
        config: {
          responseMimeType: "application/json",
          temperature: 0.05,
          maxOutputTokens: 320,
          thinkingConfig: { thinkingLevel: "minimal" as any },
        },
      }),
      new Promise<never>((_, rej) =>
        setTimeout(() => rej(new Error("timeout")), 3800),
      ),
    ]);
    const parsed = safeParseAiJson(res?.text || "");
    const b = Array.isArray(parsed?.box_2d) ? parsed.box_2d.map(Number) : undefined;
    if (
      b &&
      b.length === 4 &&
      b.every((n: number) => Number.isFinite(n)) &&
      b[0] >= 0 &&
      b[1] >= 0 &&
      b[2] <= 1000 &&
      b[3] <= 1000 &&
      b[2] - b[0] >= 80 &&
      b[3] - b[1] >= 80 &&
      (b[2] - b[0]) * (b[3] - b[1]) >= 25000
    ) {
      const polyRaw = Array.isArray(parsed?.polygon) ? parsed.polygon : [];
      const polygon: [number, number][] = polyRaw
        .map((pt: any) =>
          Array.isArray(pt) && pt.length >= 2 ? [Number(pt[0]), Number(pt[1])] : null,
        )
        .filter(
          (pt: [number, number] | null): pt is [number, number] =>
            Boolean(pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1]) && pt[0] >= 0 && pt[0] <= 1000 && pt[1] >= 0 && pt[1] <= 1000),
        );
      const handRaw = Array.isArray(parsed?.handBoxes) ? parsed.handBoxes : [];
      const handBoxes: [number, number, number, number][] = handRaw
        .map((hb: any) => (Array.isArray(hb) && hb.length === 4 ? hb.map(Number) : null))
        .filter(
          (hb: number[] | null): hb is [number, number, number, number] =>
            Boolean(hb && hb.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && hb[2] > hb[0] && hb[3] > hb[1]),
        );
      return {
        box: [b[0], b[1], b[2], b[3]],
        ...(polygon.length >= 4 ? { polygon } : {}),
        hasHands: Boolean(parsed?.hasHands || handBoxes.length > 0),
        handBoxes,
      };
    }
  } catch {
    // Fall back silently to deterministic cutout + skin eraser
  }
  return undefined;
}

function isHumanSkinPixel(r: number, g: number, b: number): boolean {
  if (r < 75 || g < 35 || b < 15) return false;
  if (!(r > g && r > b && r - Math.min(g, b) >= 12)) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 74 && cb <= 132 && cr >= 131 && cr <= 178;
}

function pointInPolygon(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Converts a camera/uploaded grocery photo into an Amazon-style white-background
 * product studio image (`#FFFFFF`, auto-cropped, color & lighting boosted, grounded shadow)
 * without distorting printed packet labels or logos.
 */
export async function enhanceAmazonStudioPhoto(
  imageDataUrl: string,
  mode: StudioPhotoMode = "standard",
): Promise<StudioPhotoResult> {
  const started = Date.now();
  const match = String(imageDataUrl || "").match(
    /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/,
  );
  if (!match) throw new Error("Unsupported image format");
  const rawBuf = Buffer.from(match[2], "base64");
  if (!rawBuf.length || rawBuf.length > 12_000_000) {
    throw new Error("Photo size must be under 12 MB");
  }

  // Normalize upright RGB working image (flatten any alpha PNGs cleanly to white)
  const uprightBuf = await sharp(rawBuf, { limitInputPixels: 24_000_000 })
    .rotate()
    .resize({ width: 900, height: 900, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .toBuffer();

  const [hiMeta, seg] = await Promise.all([
    sharp(uprightBuf).metadata(),
    detectProductSegmentation(uprightBuf),
  ]);
  const geminiBox = seg?.box;

  // Whenever AI Studio Pro is selected OR Vision sees hands/fingers holding the product, invoke active Nano Banana Studio Edit!
  if (mode === "ai_pro" || seg?.hasHands) {
    const proBuf = await runNanoBananaStudioEdit(uprightBuf);
    if (proBuf?.length) {
      try {
        const flat = await sharp(proBuf)
          .rotate()
          .flatten({ background: "#ffffff" })
          .toBuffer();
        let trimmed: Buffer;
        try {
          trimmed = await sharp(flat)
            .trim({ threshold: 16 })
            .resize(672, 672, { fit: "inside" })
            .toBuffer();
        } catch {
          trimmed = await sharp(flat)
            .resize(672, 672, { fit: "inside" })
            .toBuffer();
        }
        const canvasSize = 800;
        const proOut = await sharp({
          create: {
            width: canvasSize,
            height: canvasSize,
            channels: 3,
            background: { r: 255, g: 255, b: 255 },
          },
        })
          .composite([{ input: trimmed, gravity: "center" }])
          .jpeg({ quality: 90 })
          .toBuffer();
        return {
          image: `data:image/jpeg;base64,${proOut.toString("base64")}`,
          enhanced: true,
          bgRemoved: true,
          boundsUsed: true,
          engine: seg?.hasHands ? "Nano Banana AI (Hands & BG Removed)" : "Nano Banana AI Studio Pro",
          elapsedMs: Date.now() - started,
        };
      } catch {
        // Fall through cleanly to polygon + YCbCr hand-removing pixel cutout
      }
    }
  }

  const hiW = hiMeta.width || 640;
  const hiH = hiMeta.height || 640;

  // Work on a compact mask grid (max 360px) for fast deterministic cutout
  const scale = Math.min(1, 360 / Math.max(hiW, hiH));
  const mw = Math.max(24, Math.round(hiW * scale));
  const mh = Math.max(24, Math.round(hiH * scale));
  const { data: smallRgb } = await sharp(uprightBuf)
    .resize(mw, mh, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Compute luminance + Sobel edge magnitude at every mask pixel
  const total = mw * mh;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const o = i * 3;
    lum[i] =
      0.299 * smallRgb[o] + 0.587 * smallRgb[o + 1] + 0.114 * smallRgb[o + 2];
  }
  const edge = new Float32Array(total);
  for (let y = 1; y < mh - 1; y++) {
    for (let x = 1; x < mw - 1; x++) {
      const idx = y * mw + x;
      const gx =
        -lum[idx - mw - 1] +
        lum[idx - mw + 1] -
        2 * lum[idx - 1] +
        2 * lum[idx + 1] -
        lum[idx + mw - 1] +
        lum[idx + mw + 1];
      const gy =
        -lum[idx - mw - 1] -
        2 * lum[idx - mw] -
        lum[idx - mw + 1] +
        lum[idx + mw - 1] +
        2 * lum[idx + mw] +
        lum[idx + mw + 1];
      edge[idx] = Math.hypot(gx, gy) * 0.25;
    }
  }

  // Convert optional normalized [ymin, xmin, ymax, xmax] -> pixel bounds + protected inner core
  const box = geminiBox
    ? {
        ymin: Math.max(0, Math.floor((geminiBox[0] / 1000) * mh) - Math.round(mh * 0.025)),
        xmin: Math.max(0, Math.floor((geminiBox[1] / 1000) * mw) - Math.round(mw * 0.025)),
        ymax: Math.min(mh - 1, Math.ceil((geminiBox[2] / 1000) * mh) + Math.round(mh * 0.025)),
        xmax: Math.min(mw - 1, Math.ceil((geminiBox[3] / 1000) * mw) + Math.round(mw * 0.025)),
      }
    : undefined;
  const core = box
    ? {
        ymin: Math.round(box.ymin + (box.ymax - box.ymin) * 0.24),
        ymax: Math.round(box.ymax - (box.ymax - box.ymin) * 0.24),
        xmin: Math.round(box.xmin + (box.xmax - box.xmin) * 0.28),
        xmax: Math.round(box.xmax - (box.xmax - box.xmin) * 0.28),
      }
    : {
        ymin: Math.round(mh * 0.34),
        ymax: Math.round(mh * 0.66),
        xmin: Math.round(mw * 0.34),
        xmax: Math.round(mw * 0.66),
      };

  // Sample border background color anchors (strictly outside detected subject box when present)
  const bgSamples: [number, number, number][] = [];
  const sampleStep = Math.max(2, Math.floor(Math.min(mw, mh) / 28));
  const addBorderSample = (x: number, y: number, strictOutside = true) => {
    if (
      strictOutside &&
      box &&
      x >= box.xmin &&
      x <= box.xmax &&
      y >= box.ymin &&
      y <= box.ymax
    ) {
      return;
    }
    const idx = y * mw + x;
    if (strictOutside && edge[idx] > 24) return;
    const o = idx * 3;
    bgSamples.push([smallRgb[o], smallRgb[o + 1], smallRgb[o + 2]]);
  };
  for (let x = 0; x < mw; x += sampleStep) {
    addBorderSample(x, 0);
    addBorderSample(x, Math.min(mh - 1, 2));
    addBorderSample(x, mh - 1);
    addBorderSample(x, Math.max(0, mh - 3));
  }
  for (let y = 0; y < mh; y += sampleStep) {
    addBorderSample(0, y);
    addBorderSample(Math.min(mw - 1, 2), y);
    addBorderSample(mw - 1, y);
    addBorderSample(Math.max(0, mw - 3), y);
  }
  if (!bgSamples.length) {
    addBorderSample(0, 0, false);
    addBorderSample(mw - 1, 0, false);
    addBorderSample(0, mh - 1, false);
    addBorderSample(mw - 1, mh - 1, false);
  }

  const colorDist = (
    o: number,
    refR: number,
    refG: number,
    refB: number,
  ): number => {
    const dr = smallRgb[o] - refR;
    const dg = smallRgb[o + 1] - refG;
    const db = smallRgb[o + 2] - refB;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  const minBgClusterDist = (o: number): number => {
    let best = 999;
    for (let s = 0; s < bgSamples.length; s++) {
      const d = colorDist(o, bgSamples[s][0], bgSamples[s][1], bgSamples[s][2]);
      if (d < best) {
        best = d;
        if (best <= 8) break;
      }
    }
    return best;
  };

  // Multi-seed edge-aware BFS flood fill from all outer edges (plus outside Gemini subject box)
  const bgMask = new Uint8Array(total); // 1 = background
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;

  const pushBg = (idx: number) => {
    if (bgMask[idx]) return;
    bgMask[idx] = 1;
    queue[qTail++] = idx;
  };

  for (let x = 0; x < mw; x++) {
    pushBg(x);
    pushBg((mh - 1) * mw + x);
  }
  for (let y = 1; y < mh - 1; y++) {
    pushBg(y * mw);
    pushBg(y * mw + (mw - 1));
  }
  // Any region strictly outside Gemini's product bounding box (+ polygon contour when available) is erased cleanly
  if (box) {
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        if (x < box.xmin || x > box.xmax || y < box.ymin || y > box.ymax) {
          pushBg(y * mw + x);
        }
      }
    }
  }
  if (seg?.polygon && seg.polygon.length >= 4) {
    const pxPoly: [number, number][] = seg.polygon.map(([px, py]) => [
      (px / 1000) * mw,
      (py / 1000) * mh,
    ]);
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        if (!pointInPolygon(x + 0.5, y + 0.5, pxPoly)) {
          // Keep 2px safety dilation so label border never gets shaved
          const nearInside =
            pointInPolygon(x + 2, y + 0.5, pxPoly) ||
            pointInPolygon(x - 2, y + 0.5, pxPoly) ||
            pointInPolygon(x + 0.5, y + 2, pxPoly) ||
            pointInPolygon(x + 0.5, y - 2, pxPoly);
          if (!nearInside) pushBg(y * mw + x);
        }
      }
    }
  }
  // Explicitly clear overlapping hands/fingers regions spotted by Vision segmentation
  if (seg?.handBoxes?.length) {
    for (const [hy0, hx0, hy1, hx1] of seg.handBoxes) {
      const y0 = Math.max(0, Math.floor((hy0 / 1000) * mh));
      const x0 = Math.max(0, Math.floor((hx0 / 1000) * mw));
      const y1 = Math.min(mh - 1, Math.ceil((hy1 / 1000) * mh));
      const x1 = Math.min(mw - 1, Math.ceil((hx1 / 1000) * mw));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const idx = y * mw + x;
          const o = idx * 3;
          if (isHumanSkinPixel(smallRgb[o], smallRgb[o + 1], smallRgb[o + 2])) {
            pushBg(idx);
          }
        }
      }
    }
  }

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % mw;
    const cy = (cur - cx) / mw;
    const co = cur * 3;
    const curOutsideBox = Boolean(
      box && (cx < box.xmin || cx > box.xmax || cy < box.ymin || cy > box.ymax),
    );
    const nbrs = [
      cx > 0 ? cur - 1 : -1,
      cx < mw - 1 ? cur + 1 : -1,
      cy > 0 ? cur - mw : -1,
      cy < mh - 1 ? cur + mw : -1,
    ];
    for (let k = 0; k < 4; k++) {
      const nxt = nbrs[k];
      if (nxt < 0 || bgMask[nxt]) continue;
      const nx = nxt % mw;
      const ny = (nxt - nx) / mw;
      const inCore =
        nx >= core.xmin && nx <= core.xmax && ny >= core.ymin && ny <= core.ymax;
      const no = nxt * 3;
      const stepDiff = colorDist(no, smallRgb[co], smallRgb[co + 1], smallRgb[co + 2]);
      const borderDist = minBgClusterDist(no);
      const edgeMag = edge[nxt];

      if (inCore) continue;
      if (curOutsideBox && edgeMag < 32 && stepDiff < 48) {
        pushBg(nxt);
        continue;
      }
      if (edgeMag < 24 && (borderDist < 54 || stepDiff < 24) && borderDist < 78) {
        pushBg(nxt);
      }
    }
  }

  // Sweep border-connected human skin components (arm, wrist, palm, fingers gripping bottle/pack)
  // Seed from frame perimeter even if box already marked outer edge, so arm->wrist->fingers trace cleanly inward!
  const skinQueue = new Int32Array(total);
  const skinVisited = new Uint8Array(total);
  let skHead = 0;
  let skTail = 0;
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      if (!(x <= 4 || x >= mw - 5 || y <= 4 || y >= mh - 5)) continue;
      const idx = y * mw + x;
      const o = idx * 3;
      if (isHumanSkinPixel(smallRgb[o], smallRgb[o + 1], smallRgb[o + 2])) {
        skinVisited[idx] = 1;
        skinQueue[skTail++] = idx;
      }
    }
  }
  while (skHead < skTail) {
    const cur = skinQueue[skHead++];
    bgMask[cur] = 1;
    const cx = cur % mw;
    const cy = (cur - cx) / mw;
    const co = cur * 3;
    const nbrs = [
      cx > 0 ? cur - 1 : -1,
      cx < mw - 1 ? cur + 1 : -1,
      cy > 0 ? cur - mw : -1,
      cy < mh - 1 ? cur + mw : -1,
    ];
    for (let k = 0; k < 4; k++) {
      const nxt = nbrs[k];
      if (nxt < 0 || skinVisited[nxt]) continue;
      const no = nxt * 3;
      const skinMatch = isHumanSkinPixel(smallRgb[no], smallRgb[no + 1], smallRgb[no + 2]);
      const closeShade = colorDist(no, smallRgb[co], smallRgb[co + 1], smallRgb[co + 2]) < 34;
      if (skinMatch || (bgMask[nxt] === 0 && closeShade && edge[nxt] < 20)) {
        skinVisited[nxt] = 1;
        skinQueue[skTail++] = nxt;
      }
    }
  }

  // Sweep concave holes / trapped background pockets outside protected center core matching sampled perimeter background
  for (let y = 1; y < mh - 1; y++) {
    for (let x = 1; x < mw - 1; x++) {
      const idx = y * mw + x;
      if (bgMask[idx]) continue;
      if (x >= core.xmin && x <= core.xmax && y >= core.ymin && y <= core.ymax) continue;
      if (edge[idx] < 16 && minBgClusterDist(idx * 3) < 38) {
        bgMask[idx] = 1;
      }
    }
  }

  // Keep ONLY the primary connected product component (removes stray corner/finger/table scraps)
  const compId = new Int32Array(total).fill(-1);
  const compSizes: number[] = [];
  const compTouchesCore: boolean[] = [];
  const ccQueue = new Int32Array(total);
  for (let start = 0; start < total; start++) {
    if (bgMask[start] || compId[start] >= 0) continue;
    const cid = compSizes.length;
    let cHead = 0;
    let cTail = 0;
    let hitsCore = false;
    compId[start] = cid;
    ccQueue[cTail++] = start;
    while (cHead < cTail) {
      const p = ccQueue[cHead++];
      const px = p % mw;
      const py = (p - px) / mw;
      if (px >= core.xmin && px <= core.xmax && py >= core.ymin && py <= core.ymax) {
        hitsCore = true;
      }
      const nbs = [
        px > 0 ? p - 1 : -1,
        px < mw - 1 ? p + 1 : -1,
        py > 0 ? p - mw : -1,
        py < mh - 1 ? p + mw : -1,
      ];
      for (let k = 0; k < 4; k++) {
        const nb = nbs[k];
        if (nb >= 0 && !bgMask[nb] && compId[nb] < 0) {
          compId[nb] = cid;
          ccQueue[cTail++] = nb;
        }
      }
    }
    compSizes.push(cTail);
    compTouchesCore.push(hitsCore);
  }
  if (compSizes.length > 1) {
    let bestCid = 0;
    for (let c = 1; c < compSizes.length; c++) {
      if (
        (compTouchesCore[c] && !compTouchesCore[bestCid]) ||
        (compTouchesCore[c] === compTouchesCore[bestCid] && compSizes[c] > compSizes[bestCid])
      ) {
        bestCid = c;
      }
    }
    const minKeepSize = Math.max(20, Math.round(compSizes[bestCid] * 0.15));
    for (let i = 0; i < total; i++) {
      const cid = compId[i];
      if (cid >= 0 && cid !== bestCid && (!compTouchesCore[cid] || compSizes[cid] < minKeepSize)) {
        bgMask[i] = 1;
      }
    }
  }

  // Smooth alpha map (0..255): 1-ring boundary feathering
  const alphaSmall = Buffer.alloc(total);
  let fgCount = 0;
  let fgMinX = mw;
  let fgMaxX = 0;
  let fgMinY = mh;
  let fgMaxY = 0;

  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const idx = y * mw + x;
      if (!bgMask[idx]) {
        // Count how many 4-neighbors are background for smooth anti-aliased edge
        let bgNbr = 0;
        if (x === 0 || bgMask[idx - 1]) bgNbr++;
        if (x === mw - 1 || bgMask[idx + 1]) bgNbr++;
        if (y === 0 || bgMask[idx - mw]) bgNbr++;
        if (y === mh - 1 || bgMask[idx + mw]) bgNbr++;
        alphaSmall[idx] = bgNbr >= 3 ? 65 : bgNbr >= 2 ? 155 : bgNbr === 1 ? 225 : 255;
        fgCount++;
        if (x < fgMinX) fgMinX = x;
        if (x > fgMaxX) fgMaxX = x;
        if (y < fgMinY) fgMinY = y;
        if (y > fgMaxY) fgMaxY = y;
      }
    }
  }

  const fgRatio = fgCount / Math.max(1, total);
  const validCutout =
    fgRatio >= 0.04 &&
    fgMaxX - fgMinX >= Math.round(mw * 0.12) &&
    fgMaxY - fgMinY >= Math.round(mh * 0.12);

  // Enhance lighting, clarity, and sharpness on product RGB (preserving label text pixels)
  const enhancedRgbBuf = await sharp(uprightBuf)
    .modulate({ brightness: 1.04, saturation: 1.11 })
    .linear(1.06, -5)
    .sharpen({ sigma: 0.85, m1: 0.7, m2: 1.3 })
    .toBuffer();

  const canvasSize = 800;
  const targetFit = 672; // ~84% Amazon main-image frame fill

  if (!validCutout) {
    // Edge case (e.g., blank uniform input or borderless full-frame texture): clean white studio center
    const fitted = await sharp(enhancedRgbBuf)
      .resize(targetFit, targetFit, { fit: "inside" })
      .toBuffer();
    const out = await sharp({
      create: {
        width: canvasSize,
        height: canvasSize,
        channels: 3,
        background: { r: 255, g: 255, b: 255 },
      },
    })
      .composite([{ input: fitted, gravity: "center" }])
      .jpeg({ quality: 90 })
      .toBuffer();
    return {
      image: `data:image/jpeg;base64,${out.toString("base64")}`,
      enhanced: true,
      bgRemoved: false,
      boundsUsed: Boolean(geminiBox),
      engine: geminiBox ? "Vinsa Amazon Studio (Gemini Focus)" : "Vinsa Amazon Studio",
      elapsedMs: Date.now() - started,
    };
  }

  // Upscale soft alpha mask smoothly to hi-res and attach as alpha channel
  const hiAlpha = await sharp(alphaSmall, {
    raw: { width: mw, height: mh, channels: 1 },
  })
    .resize(hiW, hiH, { kernel: "cubic" })
    .blur(0.75)
    .toBuffer();

  const cutLeft = Math.max(0, Math.floor((fgMinX / mw) * hiW) - 4);
  const cutTop = Math.max(0, Math.floor((fgMinY / mh) * hiH) - 4);
  const cutRight = Math.min(hiW, Math.ceil(((fgMaxX + 1) / mw) * hiW) + 4);
  const cutBottom = Math.min(hiH, Math.ceil(((fgMaxY + 1) / mh) * hiH) + 4);
  const cutW = Math.max(16, cutRight - cutLeft);
  const cutH = Math.max(16, cutBottom - cutTop);

  const cutoutPng = await sharp(enhancedRgbBuf)
    .joinChannel(hiAlpha, { raw: { width: hiW, height: hiH, channels: 1 } })
    .extract({ left: cutLeft, top: cutTop, width: cutW, height: cutH })
    .resize(targetFit, targetFit, { fit: "inside" })
    .png()
    .toBuffer();

  const cutMeta = await sharp(cutoutPng).metadata();
  const cw = cutMeta.width || targetFit;
  const ch = cutMeta.height || targetFit;
  const ox = Math.round((canvasSize - cw) / 2);
  const oy = Math.max(24, Math.round((canvasSize - ch) / 2) - 8);

  // Subtle realistic elliptical contact shadow under base of cutout (Amazon look)
  const shadowRx = Math.max(30, Math.round(cw * 0.42));
  const shadowRy = Math.max(8, Math.round(Math.min(20, ch * 0.045)));
  const shadowCy = Math.min(canvasSize - shadowRy - 12, oy + ch - Math.round(shadowRy * 0.35));
  const shadowSvg = Buffer.from(
    `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="s" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#0f172a" stop-opacity="0.16"/>
          <stop offset="65%" stop-color="#0f172a" stop-opacity="0.06"/>
          <stop offset="100%" stop-color="#0f172a" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <ellipse cx="${Math.round(canvasSize / 2)}" cy="${shadowCy}" rx="${shadowRx}" ry="${shadowRy}" fill="url(#s)"/>
    </svg>`,
  );

  const studioJpeg = await sharp({
    create: {
      width: canvasSize,
      height: canvasSize,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite([
      { input: shadowSvg, left: 0, top: 0 },
      { input: cutoutPng, left: ox, top: oy },
    ])
    .jpeg({ quality: 90 })
    .toBuffer();

  return {
    image: `data:image/jpeg;base64,${studioJpeg.toString("base64")}`,
    enhanced: true,
    bgRemoved: true,
    boundsUsed: Boolean(geminiBox),
    engine: geminiBox
      ? "Vinsa Amazon Studio AI (BG Removed + Enhanced)"
      : "Vinsa Amazon Studio (BG Removed + Enhanced)",
    elapsedMs: Date.now() - started,
  };
}
