import { amount, loose, Product, scoreProductSearch } from "./model";
import { isNonGroceryLine } from "./ocr";

type Match = {
  product: Product & { reserved?: number };
  start: number;
  end: number;
};
type ParsedQty = { value: number; unit?: string; start: number; end: number };

export type ItemCheck = {
  id: number;
  name: string;
  status: string;
  available: boolean;
  needsCheck?: boolean;
  required?: number;
  stock: number;
  product: Product;
  start: number;
  end: number;
  matchedFrom?: string;
};

const QTY_UNITS =
  "kilograms?|kgs?|kg|grams?|g|litres?|liters?|l|millilitres?|milliliters?|ml|packets?|packs?|pieces?|pcs?";

const GENERIC_WORDS = new Set([
  "fresh",
  "pure",
  "pack",
  "loose",
  "farm",
  "white",
  "brown",
  "red",
  "green",
  "gold",
  "natural",
  "whole",
  "fine",
  "best",
  "good",
]);

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[a.length][b.length];
}

function stripPriceNoise(segment: string): string {
  return segment
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/(?:₹|rs\.?|inr|\$|mrp|price)\s*[:.\-]?\s*\d+(?:[.,]\d{1,2})?/gi, " ")
    .replace(/\b\d+\/\d+\b/g, " ")
    .replace(/\b0\.\d{2,}\b/g, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/[^\p{L}\p{N}\s.,/-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractLooseQty(segment: string): ParsedQty | undefined {
  const unitMatch = segment.match(
    new RegExp("(\\d+(?:[.,]\\d+)?)\\s*(" + QTY_UNITS + ")(?=$|\\s|[,;])", "i"),
  );
  if (unitMatch && unitMatch.index !== undefined) {
    return {
      value: Number(unitMatch[1].replace(",", ".")),
      unit: unitMatch[2].toLowerCase(),
      start: unitMatch.index,
      end: unitMatch.index + unitMatch[0].length,
    };
  }
  const leadNum = segment.match(/^\s*(\d+(?:\.\d+)?)\s+(?=[A-Za-z])/);
  if (leadNum) {
    const val = Number(leadNum[1]);
    if (Number.isFinite(val) && val > 0 && val <= 25) {
      return { value: val, start: 0, end: leadNum[0].length };
    }
  }
  return undefined;
}

function fuzzyMatchSegment(
  rawSegment: string,
  products: (Product & { reserved?: number })[],
): { product: Product & { reserved?: number }; qty?: ParsedQty; label: string } | undefined {
  const cleaned = stripPriceNoise(rawSegment);
  if (!cleaned) return undefined;
  const qty = extractLooseQty(cleaned);
  const words = (
    cleaned
      .replace(
        new RegExp("\\b\\d+(?:[.,]\\d+)?\\s*(?:" + QTY_UNITS + ")?\\b", "gi"),
        " ",
      )
      .toLowerCase()
      .match(/[a-z]{3,}/g) || []
  ).filter((w) => !/^(?:mrp|price|item|qty|per|and|the|with|for)$/.test(w));

  if (!words.length) return undefined;
  const joinedSeg = words.join("");

  let best:
    | { product: Product & { reserved?: number }; score: number }
    | undefined;
  let tied = false;

  for (const product of products) {
    const candidates = [
      product.name,
      ...product.aliases.split(/[,;|/]+/),
    ]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    let productBest = 0;
    for (const cand of candidates) {
      const candWords = cand.match(/[a-z]{3,}/g) || [];
      if (!candWords.length) continue;
      const candJoined = candWords.join("");

      // 1. Multi-word phrase / partial missing-prefix match (e.g. "ce cream" / "ice crem" -> "ice cream")
      if (candJoined.length >= 6 && joinedSeg.length >= 5) {
        const dist = editDistance(joinedSeg, candJoined);
        const maxLen = Math.max(joinedSeg.length, candJoined.length);
        const sim = 1 - dist / maxLen;
        if (sim >= 0.72) {
          productBest = Math.max(productBest, 100 * sim);
        }
        if (
          candWords.length >= 2 &&
          joinedSeg.length >= 5 &&
          (candJoined.includes(joinedSeg) || joinedSeg.includes(candJoined))
        ) {
          productBest = Math.max(productBest, 84);
        }
      }

      // 2. Core token fuzzy match (e.g. "anples" -> "apples", "onoin" -> "onion", "crem" -> "cream")
      const nonAttaFlour =
        /\b(?:tortillas?|wraps?|chips|dough|noodles?|biscuits?|cakes?)\b/i.test(
          cleaned,
        );
      for (const w of words) {
        for (const cw of candWords) {
          if (GENERIC_WORDS.has(cw) && candWords.length > 1) continue;
          if (nonAttaFlour && cw === "flour") continue;
          const dist = editDistance(w, cw);
          const maxAllowed = cw.length >= 7 ? 2 : cw.length >= 4 ? 1 : 0;
          if (dist <= maxAllowed) {
            const sim = 1 - dist / Math.max(w.length, cw.length);
            const baseWeight = cw.length >= 6 && sim >= 0.8 ? 85 : 75;
            productBest = Math.max(
              productBest,
              baseWeight * sim + (dist === 0 ? 15 : 0),
            );
          }
        }
      }
    }

    if (productBest >= 68) {
      if (!best || productBest > best.score + 2) {
        best = { product, score: productBest };
        tied = false;
      } else if (Math.abs(productBest - best.score) <= 2) {
        tied = true;
      }
    }
  }

  if (!best || tied) return undefined;
  return { product: best.product, qty, label: cleaned };
}

export function stripLeadingQuantity(text: string) {
  return text
    .replace(
      new RegExp("^\\s*\\d+(?:[.,]\\d+)?\\s*(?:" + QTY_UNITS + ")?\\s*", "i"),
      "",
    )
    .trim();
}

function quantityBefore(
  text: string,
  start: number,
  previousEnd: number,
): ParsedQty | undefined {
  const between = text.slice(previousEnd, start);
  const lastSeparator = Math.max(
    between.lastIndexOf("\n"),
    between.lastIndexOf("\r"),
    between.lastIndexOf(","),
    between.lastIndexOf(";"),
    between.lastIndexOf("|"),
  );
  const segmentStart = previousEnd + lastSeparator + 1;
  const raw = text
    .slice(segmentStart, start)
    .match(new RegExp("(\\d+(?:[.,]\\d+)?)\\s*(" + QTY_UNITS + ")?\\s*$", "i"));
  if (!raw || raw.index === undefined) return undefined;
  const value = Number(raw[1].replace(",", "."));
  const unit = raw[2]?.toLowerCase();
  const absStart = segmentStart + raw.index;
  return { value, unit, start: absStart, end: start };
}

function quantityAfter(
  text: string,
  end: number,
  limitEnd: number,
): ParsedQty | undefined {
  const raw = text
    .slice(end, limitEnd)
    .match(
      new RegExp(
        "^\\s*(?:[-–:]\\s*)?(\\d+(?:[.,]\\d+)?)\\s*(" +
          QTY_UNITS +
          ")?(?=$|\\s|[,;])",
        "i",
      ),
    );
  if (!raw) return undefined;
  const value = Number(raw[1].replace(",", "."));
  const unit = raw[2]?.toLowerCase();
  return { value, unit, start: end, end: end + raw[0].length };
}

function requestedUnits(product: Product, quantity?: ParsedQty) {
  if (!quantity) return undefined;
  const { value } = quantity;
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const unit = quantity.unit || "";
  if (!unit) return loose(product) ? undefined : Math.ceil(value);
  const requestedMass = /^(kg|kgs|kilogram|kilograms)$/.test(unit)
    ? value * 1000
    : /^(g|gram|grams)$/.test(unit)
      ? value
      : undefined;
  const requestedVolume = /^(l|litre|litres|liter|liters)$/.test(unit)
    ? value * 1000
    : /^(ml|millilitre|millilitres|milliliter|milliliters)$/.test(unit)
      ? value
      : undefined;
  if (loose(product))
    return requestedMass === undefined ? Number.NaN : Math.ceil(requestedMass);
  if (/^(pack|packs|packet|packets|piece|pieces|pc|pcs)$/.test(unit))
    return Math.ceil(value);
  const packageMeasure = product.unit.match(/^(\d+(?:\.\d+)?)\s*(kg|g|l|ml)$/i);
  if (!packageMeasure) return Number.NaN;
  const packageValue = Number(packageMeasure[1]);
  const packageUnit = packageMeasure[2].toLowerCase();
  const packageMass =
    packageUnit === "kg"
      ? packageValue * 1000
      : packageUnit === "g"
        ? packageValue
        : undefined;
  const packageVolume =
    packageUnit === "l"
      ? packageValue * 1000
      : packageUnit === "ml"
        ? packageValue
        : undefined;
  if (requestedMass !== undefined && packageMass !== undefined)
    return Math.ceil(requestedMass / packageMass);
  if (requestedVolume !== undefined && packageVolume !== undefined)
    return Math.ceil(requestedVolume / packageVolume);
  return Number.NaN;
}

export function checkItems(
  rawNote: string,
  products: (Product & { reserved?: number })[],
) {
  const note = rawNote
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => !isNonGroceryLine(line))
    .join("\n");
  const tokenCounts = new Map<string, number>();
  for (const product of products) {
    const words = new Set(
      (product.name + " " + product.aliases)
        .toLocaleLowerCase()
        .match(/[\p{L}\p{N}]+/gu) || [],
    );
    for (const word of words)
      tokenCounts.set(word, (tokenCounts.get(word) || 0) + 1);
  }
  const matches: Match[] = [];
  for (const product of products) {
    const phrases = [
      product.name,
      ...product.aliases.split(/[,;|/]+/),
      ...(
        (product.name + " " + product.aliases).match(/[\p{L}\p{N}]{3,}/gu) || []
      ).filter((word) => tokenCounts.get(word.toLocaleLowerCase()) === 1),
    ];
    const unique = [
      ...new Set(phrases.map((phrase) => phrase.trim()).filter(Boolean)),
    ];
    for (const phrase of unique) {
      const pattern = new RegExp(
        "(?:^|[^\\p{L}\\p{N}])(" +
          escape(phrase).replace(/\s+/g, "\\s+") +
          ")(?=$|[^\\p{L}\\p{N}])",
        "giu",
      );
      for (const match of note.matchAll(pattern)) {
        const start = match.index! + match[0].indexOf(match[1]);
        const end = start + match[1].length;
        // Do not match "Flour Tortillas" to "Whole wheat atta" just via the "flour" alias.
        if (
          /^flour$/i.test(match[1]) &&
          /^\s+(?:tortillas?|wraps?|chips|dough|noodles?|biscuits?|cakes?)\b/i.test(
            note.slice(end),
          )
        ) {
          continue;
        }
        matches.push({ product, start, end });
      }
    }
  }
  matches.sort(
    (a, b) => a.start - b.start || b.end - b.start - (a.end - a.start),
  );
  const found: Match[] = [];
  for (const match of matches) {
    if (found.some((item) => match.start < item.end && match.end > item.start))
      continue;
    found.push(match);
  }

  let previousEnd = 0;
  const beforeQtys = found.map((match) => {
    const qty = quantityBefore(note, match.start, previousEnd);
    previousEnd = match.end;
    return qty;
  });

  const coverStarts = found.map(
    (match, i) => beforeQtys[i]?.start ?? match.start,
  );
  const afterQtys = found.map((match, i) => {
    if (beforeQtys[i]) return undefined;
    const limitEnd = i + 1 < found.length ? coverStarts[i + 1] : note.length;
    return quantityAfter(note, match.end, limitEnd);
  });
  const coverEnds = found.map((match, i) => afterQtys[i]?.end ?? match.end);

  function buildCheck(
    product: Product & { reserved?: number },
    quantity: ParsedQty | undefined,
    start: number,
    end: number,
    matchedFrom?: string,
  ): ItemCheck {
    const stock = Math.max(0, product.stock - (product.reserved || 0));
    const required = requestedUnits(product, quantity);
    const needsCheck = Number.isNaN(required);
    const enough =
      stock > 0 && (required === undefined || needsCheck || stock >= required);
    const stockSummary = amount(product, stock) + " in stock";
    const status =
      stock <= 0
        ? "Out of stock"
        : required === undefined
          ? "Available · " + amount(product, stock) + " in stock"
          : Number.isNaN(required)
            ? "Shop will confirm pack size · " +
              amount(product, stock) +
              " in stock"
            : stock >= required
              ? "Available · " + stockSummary
              : "Only " + amount(product, stock) + " available";
    return {
      id: product.id,
      name: product.name,
      status,
      available: enough,
      needsCheck,
      required,
      stock,
      product,
      start,
      end,
      ...(matchedFrom ? { matchedFrom } : {}),
    };
  }

  const checks: ItemCheck[] = found.map((match, i) =>
    buildCheck(
      match.product,
      beforeQtys[i] ?? afterQtys[i],
      coverStarts[i],
      coverEnds[i],
    ),
  );

  const gaps: string[] = [];
  let cursor = 0;
  for (let i = 0; i < found.length; i++) {
    if (coverStarts[i] > cursor) gaps.push(note.slice(cursor, coverStarts[i]));
    cursor = Math.max(cursor, coverEnds[i]);
  }
  if (cursor < note.length) gaps.push(note.slice(cursor));

  const unknown: string[] = [];
  const seenUnknown = new Set<string>();
  const rawSegments = gaps
    .flatMap((gap) => gap.split(/[,;\n&|]+|\band\b/gi))
    .map((chunk) =>
      chunk.replace(/^[\s\-–:.,;•*[\]()]+|[\s\-–:.,;•*[\]()]+$/g, "").trim(),
    )
    .filter(Boolean);

  for (const segment of rawSegments) {
    if (isNonGroceryLine(segment)) continue;
    const fuzzy = fuzzyMatchSegment(segment, products);
    if (fuzzy) {
      if (
        !checks.some(
          (c) => c.id === fuzzy.product.id && c.required === undefined,
        )
      ) {
        checks.push(buildCheck(fuzzy.product, fuzzy.qty, 0, 0, fuzzy.label));
      }
      continue;
    }
    const cleanAlphaWords = segment.match(/[a-zA-Z]{2,}/g) || [];
    const longAlphaWords = segment.match(/[a-zA-Z]{3,}/g) || [];
    const totalLetters = (segment.match(/\p{L}/gu) || []).length;
    const hasLatin = /[a-zA-Z]/.test(segment);
    if (totalLetters < 2) continue;
    if (hasLatin && longAlphaWords.length === 0 && cleanAlphaWords.length <= 2) {
      continue;
    }
    const uKey = segment.toLowerCase();
    if (seenUnknown.has(uKey)) continue;
    seenUnknown.add(uKey);
    unknown.push(segment);
  }

  // Deduplicate repeated catalog matches when a second reference has no quantity (e.g. "Tomato - Roma" after "4 Tomatoes")
  const dedupedChecks: ItemCheck[] = [];
  for (const c of checks) {
    if (
      dedupedChecks.some(
        (existing) =>
          existing.id === c.id &&
          (c.required === undefined || existing.required === c.required),
      )
    ) {
      continue;
    }
    dedupedChecks.push(c);
  }

  return { checks: dedupedChecks, unknown };
}

export function evaluateEntry(query: string, products: Product[]) {
  const trimmed = query.trim();
  const parsedQty = trimmed ? extractLooseQty(trimmed) : undefined;
  const strippedTrailing = trimmed
    .replace(
      new RegExp("\\s*(\\d+(?:[.,]\\d+)?)\\s*(?:" + QTY_UNITS + ")?\\s*$", "i"),
      "",
    )
    .trim();
  const searchTerm = stripLeadingQuantity(strippedTrailing || trimmed)
    .replace(
      new RegExp("\\b\\d+(?:[.,]\\d+)?\\s*(?:" + QTY_UNITS + ")?\\b", "gi"),
      " ",
    )
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

  const analysis = trimmed ? checkItems(trimmed, products) : undefined;
  const checkById = new Map<number, ItemCheck>();
  for (const c of analysis?.checks || []) {
    if (!checkById.has(c.id)) checkById.set(c.id, c);
  }

  const scored = products
    .map((p) => ({
      product: p,
      score:
        !trimmed || !searchTerm
          ? 1
          : Math.max(
              scoreProductSearch(searchTerm, p),
              checkById.has(p.id) ? 70 : 0,
            ),
    }))
    .filter((x) => x.score >= 32 || !trimmed || !searchTerm)
    .sort((a, b) => b.score - a.score);

  const matches = scored.map((x) => x.product);
  const entryChecks: ItemCheck[] =
    trimmed && searchTerm
      ? matches.map((p) => {
          const existing = checkById.get(p.id);
          if (existing) return existing;
          const reqQty = requestedUnits(p, parsedQty);
          const needsCheck = Number.isNaN(reqQty);
          const avail = p.stock;
          const enough =
            avail > 0 && (reqQty === undefined || needsCheck || avail >= reqQty);
          const status =
            avail <= 0
              ? "Out of stock"
              : reqQty === undefined
                ? "Available · " + amount(p, avail) + " in stock"
                : needsCheck
                  ? "Shop will confirm pack size · " + amount(p, avail) + " in stock"
                  : avail >= reqQty
                    ? "Available · " + amount(p, avail) + " in stock"
                    : "Only " + amount(p, avail) + " available";
          return {
            id: p.id,
            name: p.name,
            status,
            available: enough,
            needsCheck,
            required: reqQty,
            stock: avail,
            product: p,
            start: 0,
            end: trimmed.length,
          };
        })
      : analysis?.checks || [];

  const unknownEntries =
    trimmed && searchTerm && matches.length === 0
      ? analysis?.unknown.length
        ? analysis.unknown
        : [searchTerm]
      : [];
  return { trimmed, searchTerm, matches, entryChecks, unknownEntries };
}

export function ListAvailability({
  note,
  products,
}: {
  note: string;
  products: Product[];
}) {
  if (!note.trim()) return null;
  const { checks, unknown } = checkItems(
    note,
    products.filter((p) => p.active),
  );
  return (
    <aside className="list-availability" aria-live="polite">
      <div className="row between wrap">
        <b className="avail-title">Items in shop</b>
        <div className="row wrap">
          {checks.length > 0 && (
            <span className="inv-badge avail-ok">
              {checks.filter((c) => c.available).length} available
            </span>
          )}
          {unknown.length > 0 && (
            <span className="inv-badge avail-warn">
              {unknown.length} shop check
            </span>
          )}
        </div>
      </div>
      {checks.map((item, index) => (
        <div
          className={
            "availability-row " +
            (item.needsCheck
              ? "needs-check"
              : item.available
                ? "in-stock"
                : "out-stock")
          }
          key={item.id + "-" + index}
        >
          <span>
            {item.name}
            {item.required !== undefined &&
              !Number.isNaN(item.required) &&
              " · " + amount(item.product, item.required)}
            {item.matchedFrom && (
              <small style={{ display: "block", fontWeight: 400 }}>
                Matched from “{item.matchedFrom}”
              </small>
            )}
          </span>
          <strong>{item.status}</strong>
        </div>
      ))}
      {unknown.length > 3 ? (
        <details className="original-list-text amber-summary amber-box">
            <summary>
              {unknown.length} other items (shop will confirm · tap to view)
            </summary>
            <div className="stack">
              {unknown.map((item, index) => (
                <div
                  className="availability-row needs-check"
                  key={"unknown-" + index}
                >
                  <span>{item}</span>
                  <strong>Not matched</strong>
                </div>
              ))}
            </div>
        </details>
      ) : (
        unknown.map((item, index) => (
          <div className="availability-row needs-check" key={"unknown-" + index}>
            <span>{item}</span>
            <strong>Not matched</strong>
          </div>
        ))
      )}
      <small>Shop will confirm any unlisted items before billing.</small>
    </aside>
  );
}
