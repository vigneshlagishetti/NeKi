import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import jsQR from "jsqr";
import sharp from "sharp";
import { cats, Product } from "../src/model";

const execFileAsync = promisify(execFile);

export type ScannedProductDraft = {
  name: string;
  productType: string;
  unit: string;
  price: number;
  cat: number;
  aliases: string;
  barcode?: string;
  promoText?: string;
  qty: number;
  rawText: string;
  engine: string;
  matchedProductId?: number;
  confident?: boolean;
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
    aliases: "hair oil almond coconut తల నూనె",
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

function extractPricePaise(text: string): number {
  const mrpPatterns = [
    /(?:m\.?\s*r\.?\s*p\.?|price|rate|rs\.?|inr|₹)\s*[:.\-]?\s*(\d+(?:\.\d{1,2})?)/i,
    /(\d+(?:\.\d{1,2})?)\s*\/-/,
  ];
  for (const pat of mrpPatterns) {
    const m = text.match(pat);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > 0 && val <= 10000) {
        return Math.round(val * 100);
      }
    }
  }
  return 0;
}

function extractUnit(text: string): string | undefined {
  const m = text.match(
    /\b(\d+(?:\.\d+)?)\s*(kg|kgs|kilograms?|g|gms|grams?|l|ltr|litres?|liters?|ml|pcs|pieces?|packs?|packets?)\b/i,
  );
  if (!m) return undefined;
  const val = m[1];
  const rawUnit = m[2].toLowerCase();
  if (/^kg/.test(rawUnit) || /^kilo/.test(rawUnit)) return `${val} kg`;
  if (/^g/.test(rawUnit)) return `${val} g`;
  if (/^ml/.test(rawUnit)) return `${val} ml`;
  if (/^l/.test(rawUnit)) return `${val} L`;
  if (/^pc|^piece/.test(rawUnit)) return `${val} pcs`;
  return `${val} pack`;
}

function extractBarcode(text: string): string | undefined {
  const m = text.match(/\b(\d{8}|\d{12,14})\b/);
  return m ? m[1] : undefined;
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

function matchExistingProduct(
  name: string,
  barcode: string | undefined,
  products: Product[],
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
  let best: { product: Product; score: number } | undefined;
  for (const p of products) {
    const hay = (p.name + " " + p.aliases).toLowerCase();
    if (!hay.includes(primary)) continue;
    const score = tokens.filter((t) => hay.includes(t)).length;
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
  const price = extractPricePaise(text);
  const barcode = barcodeHint?.trim() || extractBarcode(text);
  const name = cleanProductName(nameSourceText || text, rule);
  const cat = rule ? rule.cat : inferCategory(text);
  const productType = inferProductType(
    [nameSourceText || "", name, text].join(" "),
    cat,
  );
  const promoText = extractPromoText(text);
  const matched = matchExistingProduct(name, barcode, products);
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

  return {
    name: matched ? matched.name : name === "Scanned Item" ? "" : name,
    productType: matched?.productType || productType,
    unit: matched ? matched.unit : unit,
    price: price > 0 ? price : matched?.price || 0,
    cat: matched ? matched.cat : cat,
    aliases:
      matched?.aliases ||
      [rule?.aliases, name !== "Scanned Item" ? name.toLowerCase() : ""]
        .filter(Boolean)
        .join(" ")
        .slice(0, 140),
    ...(barcode ? { barcode } : matched?.barcode ? { barcode: matched.barcode } : {}),
    ...(promoText ? { promoText } : {}),
    qty: 1,
    rawText: text,
    engine,
    confident,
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

async function runWindowsOcrTagged(
  pngPaths: string[],
  preserveLines = false,
): Promise<string[]> {
  if (process.platform !== "win32" || !pngPaths.length) return [];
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

function draftFromAiJson(
  parsed: any,
  products: Product[],
  engine: string,
): ScannedProductDraft | undefined {
  const name = String(parsed?.name || "").trim();
  if (!name) return undefined;
  const rawText = String(parsed.rawText || name);
  const catExact = cats.findIndex(
    (c) => c.toLowerCase() === String(parsed.category || "").toLowerCase(),
  );
  const catIdx =
    catExact >= 0
      ? catExact
      : inferCategory([name, String(parsed.category || ""), rawText].join(" "));
  const priceNum = Number(parsed.priceInr || 0);
  const price =
    Number.isFinite(priceNum) && priceNum > 0 ? Math.round(priceNum * 100) : 0;
  const rawUnit = String(parsed.unit || "").trim();
  const validUnit = /\d|^(kg|1 pack)$/i.test(rawUnit)
    ? rawUnit
    : extractUnit(rawText) || "1 pack";
  const rawBarcode = parsed.barcode ? String(parsed.barcode).trim() : "";
  const barcode =
    rawBarcode && /^(?=.*\d)[A-Z0-9-]{6,20}$/i.test(rawBarcode)
      ? rawBarcode
      : undefined;
  const matched = matchExistingProduct(name, barcode, products);
  const rawType = String(parsed.productType || "").trim();
  const productType =
    matched?.productType ||
    rawType ||
    inferProductType([name, rawText].join(" "), catIdx);
  const promoText =
    String(parsed.promoText || "").trim() || extractPromoText(rawText);
  return {
    name: matched ? matched.name : name,
    productType,
    unit: matched ? matched.unit : validUnit,
    price: price > 0 ? price : matched?.price || 0,
    cat: matched ? matched.cat : catIdx,
    aliases: String(parsed.aliases || name.toLowerCase()).slice(0, 140),
    ...(barcode ? { barcode } : {}),
    ...(promoText ? { promoText } : {}),
    qty: 1,
    rawText,
    engine,
    confident: true,
    ...(matched ? { matchedProductId: matched.id } : {}),
  };
}

function visionPrompt() {
  return `Read this grocery product packet or label (even if rotated, tilted, upside down, or stylized brand art) and return JSON only:
{"name": string (brand + product name e.g. "Micron Dishwash Bar", "Vim Dishwash Liquid", "Soft Touch Fabric Liquid", "Bajaj Almond Drops Hair Oil", "Aashirvaad whole wheat atta"), "productType": string (precise kind e.g. "Bath Soap", "Dishwash Bar", "Dishwash Liquid", "Fabric Liquid", "Hair Oil", "Cooking Oil", "Liquid Detergent", "Washing Powder", "Spices / Masala Pack", "Flour / Atta", "Dairy", "Snacks & Biscuits"), "unit": string (use "kg" only for loose items, else e.g. "75 g", "5 kg", "500 ml", "1 L", "1 pack"), "priceInr": number (0 if MRP is not visible), "category": one of ${JSON.stringify(cats)}, "barcode": string or "", "promoText": string (any printed promo like "Buy 1 Get 1", "Buy 2 at Rs 150", "Free small pack", else ""), "aliases": string, "rawText": string}.`;
}

async function runGeminiVision(
  base64Image: string,
  mimeType: string,
  products: Product[],
): Promise<ScannedProductDraft | undefined> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return undefined;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: visionPrompt() },
              { inlineData: { mimeType, data: base64Image } },
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
      signal: AbortSignal.timeout(7000),
    },
  );
  if (!res.ok) return undefined;
  const data: any = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) return undefined;
  const cleaned = String(text)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  return draftFromAiJson(JSON.parse(cleaned), products, "Gemini Vision AI");
}

async function runOpenAiVision(
  dataUrl: string,
  products: Product[],
): Promise<ScannedProductDraft | undefined> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return undefined;
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + apiKey,
    },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      response_format: { type: "json_object" },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: visionPrompt() },
            { type: "image_url", image_url: { url: dataUrl } },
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
  return draftFromAiJson(JSON.parse(text), products, "OpenAI Vision AI");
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
  imageBuffer: Buffer,
  products: Product[],
): Promise<ScannedProductDraft | undefined> {
  const host = (process.env.OLLAMA_HOST || "http://127.0.0.1:11434").replace(
    /\/$/,
    "",
  );
  const model = await resolveOllamaVisionModel(host);
  if (!model) return undefined;
  const meta = await sharp(imageBuffer).rotate().metadata();
  const w = meta.width || 0;
  const h = meta.height || 0;
  let visionPipe = sharp(imageBuffer).rotate();
  if (w >= 480 && h >= 320 && w / Math.max(1, h) > 1.35) {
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
    .resize({ width: 448, height: 448, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  const res = await fetch(host + "/api/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      prompt: visionPrompt(),
      images: [compact.toString("base64")],
      format: "json",
      options: { num_ctx: 2048, num_predict: 220 },
      keep_alive: "30m",
      stream: false,
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return undefined;
  const data: any = await res.json();
  if (!data?.response) return undefined;
  return draftFromAiJson(
    JSON.parse(data.response),
    products,
    "Ollama Vision (" + model + ")",
  );
}

export async function scanProductInput(
  input: { image?: string; text?: string; barcode?: string; fast?: boolean },
  products: Product[],
): Promise<ScannedProductDraft> {
  if (input.image) {
    const match = input.image.match(
      /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/,
    );
    if (!match) {
      throw new Error("Unsupported image format");
    }
    const mimeType = match[1];
    const base64 = match[2];
    const buf = Buffer.from(base64, "base64");

    // 1. Decode any QR / barcode synchronously inside ~10ms first
    let qrValue: string | undefined;
    try {
      const { data, info } = await sharp(buf)
        .rotate()
        .resize({ width: 960, withoutEnlargement: true })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
      if (qr?.data) qrValue = qr.data;
    } catch {
      // ignore QR decode error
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
          matchedProductId: directHit.id,
        };
      }
    }

    // 2. Try fast Cloud Vision AI (768px/896px compact JPEG + thinkingBudget=0 -> ~0.6-1.3s)
    let visionMime = mimeType;
    let visionBase64 = base64;
    if (buf.length > 120_000 || mimeType !== "image/jpeg") {
      try {
        const normalized = await sharp(buf)
          .rotate()
          .resize({ width: input.fast ? 768 : 960, withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer();
        visionMime = "image/jpeg";
        visionBase64 = normalized.toString("base64");
      } catch {
        // Keep original payload if sharp fails
      }
    }
    for (const run of [
      () => runGeminiVision(visionBase64, visionMime, products),
      () => runOpenAiVision(`data:${visionMime};base64,${visionBase64}`, products),
    ]) {
      try {
        const aiResult = await run();
        if (aiResult) return aiResult;
      } catch {
        // Fall back to local OCR / local Ollama vision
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

      // Stage 0: fast upright + center OCR check
      await Promise.all([
        sharp(baseImg).toFile(uprightFiles[0]),
        sharp(centerImg || baseImg).sharpen().toFile(uprightFiles[1]),
      ]);
      const stage0Outputs = await runWindowsOcrTagged(uprightFiles);
      const stage0Scores = stage0Outputs.map((txt) => ({
        txt,
        score: scoreOcrText(txt),
      }));
      stage0Scores.sort((a, b) => b.score - a.score);
      const fastBest = stage0Scores[0];
      const fastCombined = [
        ...stage0Scores.filter((s) => s.score >= 4).map((s) => s.txt),
        qrValue,
        input.text,
      ]
        .filter(Boolean)
        .join(" ")
        .trim();
      const fastDraft = analyzePacketText(
        fastCombined || input.barcode || "",
        products,
        immediateBarcode,
        "Fast OCR + Stock Agent",
        fastBest?.score >= 4 ? fastBest.txt : undefined,
      );
      if (fastDraft.confident) {
        return fastDraft;
      }

      // Escalate to rotated & high-contrast passes only when upright wasn't confident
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

      // Skip skewed Stage 2 entirely when no readable characters appeared at all across 0/90/180/270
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
        [...uprightFiles, ...extraFiles, ...stage2Files].map((f) =>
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
      input.barcode || qrValue,
      "Local Multi-Angle OCR + Stock Agent",
      bestPassText || undefined,
    );

    if (initialDraft.confident || input.barcode) {
      return initialDraft;
    }

    // 4. Escalate to local Ollama Vision when not in fast live-poll mode
    if (!input.fast) {
      try {
        const ollamaResult = await runOllamaVision(buf, products);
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
        engine: combined
          ? "Low-clarity text — hold packet steady inside frame or tap Capture manually"
          : "No text detected — hold packet closer in good light",
      };
    }
    return initialDraft;
  }

  const raw = [input.text, input.barcode].filter(Boolean).join(" ").trim();
  return analyzePacketText(raw, products, input.barcode, "Packet Text Agent");
}

export async function scanListPhoto(
  imageDataUrl: string,
): Promise<{ text: string; engine: string }> {
  const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) throw new Error("Unsupported image format");
  const mimeType = match[1];
  const base64 = match[2];
  const buf = Buffer.from(base64, "base64");

  // 1. Cloud Vision AI if configured in .env
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    try {
      const normalizedJpeg = await sharp(buf)
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .jpeg({ quality: 88 })
        .toBuffer();
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: "Extract ONLY real grocery, food, or household items and quantities from this handwritten or printed shopping list photo, one item per plain text line (no bullets, no markdown). Neglect prices, price-per-unit lines (e.g. 0.60 each, 3.82/lb), section headings (Important, Item, Price, Good Prices), store slogans, website URLs, watermarks, and copyright footers.",
                  },
                  {
                    inlineData: {
                      mimeType: "image/jpeg",
                      data: normalizedJpeg.toString("base64"),
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              thinkingConfig: { thinkingBudget: 0 },
            },
          }),
          signal: AbortSignal.timeout(10000),
        },
      );
      if (res.ok) {
        const data: any = await res.json();
        const rawTxt = String(
          data?.candidates?.[0]?.content?.parts?.[0]?.text || "",
        )
          .replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-z]*\n?/gi, ""))
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*(?:[-*•]+|\d+[.)])\s*/, "").trim())
          .filter(Boolean)
          .join("\n");
        if (rawTxt) return { text: rawTxt, engine: "Gemini Vision" };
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
