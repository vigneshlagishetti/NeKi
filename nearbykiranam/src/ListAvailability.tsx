import { amount, loose, Product } from "./model";

type Match = { product: Product; start: number; end: number };
type ParsedQty = { value: number; unit?: string; start: number; end: number };

export type ItemCheck = {
  id: number;
  name: string;
  status: string;
  available: boolean;
  required?: number;
  stock: number;
  product: Product;
  start: number;
  end: number;
};

const QTY_UNITS =
  "kilograms?|kgs?|kg|grams?|g|litres?|liters?|l|millilitres?|milliliters?|ml|packets?|packs?|pieces?|pcs?";

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  const raw = text
    .slice(previousEnd, start)
    .match(new RegExp("(\\d+(?:[.,]\\d+)?)\\s*(" + QTY_UNITS + ")?\\s*$", "i"));
  if (!raw || raw.index === undefined) return undefined;
  const value = Number(raw[1].replace(",", "."));
  const unit = raw[2]?.toLowerCase();
  const absStart = previousEnd + raw.index;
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
    return requestedMass === undefined ? undefined : Math.ceil(requestedMass);
  if (/^(pack|packs|packet|packets|piece|pieces|pc|pcs)$/.test(unit))
    return Math.ceil(value);
  const packageMeasure = product.unit.match(/^(\d+(?:\.\d+)?)\s*(kg|g|l|ml)$/i);
  if (!packageMeasure) return undefined;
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
  return undefined;
}

export function checkItems(note: string, products: Product[]) {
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
        matches.push({ product, start, end: start + match[1].length });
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

  const checks: ItemCheck[] = found.map((match, i) => {
    const product = match.product;
    const quantity = beforeQtys[i] ?? afterQtys[i];
    const required = requestedUnits(product, quantity);
    const enough =
      product.stock > 0 &&
      (required === undefined || product.stock >= required);
    const status =
      product.stock <= 0
        ? "Out of stock"
        : required === undefined
          ? "Available · " + amount(product, product.stock) + " in stock"
          : product.stock >= required
            ? "Available"
            : "Out of stock · Only " +
              amount(product, product.stock) +
              " in stock";
    return {
      id: product.id,
      name: product.name,
      status,
      available: enough,
      required,
      stock: product.stock,
      product,
      start: coverStarts[i],
      end: coverEnds[i],
    };
  });

  const gaps: string[] = [];
  let cursor = 0;
  for (let i = 0; i < found.length; i++) {
    if (coverStarts[i] > cursor) gaps.push(note.slice(cursor, coverStarts[i]));
    cursor = Math.max(cursor, coverEnds[i]);
  }
  if (cursor < note.length) gaps.push(note.slice(cursor));

  const unknown = gaps
    .flatMap((gap) => gap.split(/[,;\n&]+|\band\b/gi))
    .map((chunk) => chunk.replace(/^[\s\-–:.,;]+|[\s\-–:.,;]+$/g, "").trim())
    .filter(Boolean);

  return { checks, unknown };
}

export function evaluateEntry(query: string, products: Product[]) {
  const trimmed = query.trim();
  const searchTerm = stripLeadingQuantity(trimmed).toLowerCase();
  const analysis = trimmed ? checkItems(trimmed, products) : undefined;
  const matchedIds = new Set(analysis?.checks.map((c) => c.id) || []);
  const matches = products.filter((p) => {
    if (!trimmed) return true;
    if (matchedIds.has(p.id)) return true;
    if (!searchTerm) return true;
    return (p.name + " " + p.aliases).toLowerCase().includes(searchTerm);
  });
  const singleMatchCheck: ItemCheck | undefined =
    trimmed &&
    searchTerm &&
    (!analysis || !analysis.checks.length) &&
    matches.length === 1
      ? (() => {
          const p = matches[0];
          return {
            id: p.id,
            name: p.name,
            status:
              p.stock > 0
                ? "Available · " + amount(p, p.stock) + " in stock"
                : "Out of stock",
            available: p.stock > 0,
            stock: p.stock,
            product: p,
            start: 0,
            end: trimmed.length,
          };
        })()
      : undefined;
  const entryChecks =
    analysis && analysis.checks.length > 0
      ? analysis.checks
      : singleMatchCheck
        ? [singleMatchCheck]
        : [];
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
      <b>Live availability check</b>
      {checks.map((item, index) => (
        <div
          className={
            "availability-row " + (item.available ? "in-stock" : "out-stock")
          }
          key={item.id + "-" + index}
        >
          <span>
            {item.name}
            {item.required !== undefined &&
              " · " + amount(item.product, item.required)}
          </span>
          <strong>{item.status}</strong>
        </div>
      ))}
      {unknown.map((item, index) => (
        <div className="availability-row out-stock" key={"unknown-" + index}>
          <span>{item}</span>
          <strong>Out of stock</strong>
        </div>
      ))}
      <small>
        Based on current inventory. Items not in stock cannot be ordered until
        restocked.
      </small>
    </aside>
  );
}
