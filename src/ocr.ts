export type OCRUpdate = { status: string; progress: number };

const HEADER_OR_SECTION_NOISE =
  /^(?:important|note|notes|reminder|reminders|header|item|items|price|prices|qty|quantity|unit|units|amount|total|sub\s*total|grand\s+total|tax|discount|groceries|products|shopping\s+list|grocery\s+list|to\s+buy|good\s+prices(?:\s+for\s+common\s+items)?|common\s+items|puce\s+lem|important\s+rem.*)$/i;

const PRICE_UNIT_ONLY =
  /^\s*(?:₹|rs\.?|inr|\$)?\s*\d+(?:[.,\s]\d{1,3}|[.,]\s*[ilI|S]{1,2})?\s*(?:\/\s*)?(?:each|ea|pc|pcs|pk|pack|lb|lbs|llb|illb|1lb|oz|gal|gallon|kg|g|ml|l|ltr|doz|dozen)?\s*$/i;

/** Returns true for non-grocery lines (URLs, watermarks, headers, copyright, unit prices). */
export function isNonGroceryLine(line: string): boolean {
  const s = line.replace(/\s+/g, " ").trim();
  if (!s) return true;
  if (HEADER_OR_SECTION_NOISE.test(s)) return true;
  // URLs, domains, email/template watermarks
  if (
    /(?:https?:|www\.|\.com\b|\.htm\b|\.html\b|\.org\b|\.net\b|\.in\b|vcrtex|vertex42|teigroccry|ex\s*:?crrcmpl)/i.test(
      s,
    )
  ) {
    return true;
  }
  // Copyright or company suffixes
  if (/(?:©|\ball\s+rights\s+reserved\b|\bllc\b|\binc\b\.?|@\s*20\d{2})/i.test(s)) {
    return true;
  }
  // All-caps multi-word headings (e.g. "GOOD PRICES FOR COMMON ITEMS")
  const words = s.split(/\s+/);
  if (words.length >= 3 && s === s.toUpperCase() && /[A-Z]{3}/.test(s)) {
    return true;
  }
  // Price-per-unit lines without a real product name (e.g. "0.60 each", "3.82 Illb", "2. IS / gal")
  if (PRICE_UNIT_ONLY.test(s)) return true;
  if (/^\d+(?:\.\d+)?\s*(?:\/|\beach\b|\billb\b|\b1lb\b|\blb\b|\bgal\b|\boz\b)/i.test(s)) {
    return true;
  }
  if (/^\d+\.\s*[A-Z]{1,3}\s*\/\s*(?:gal|lb|kg|each|oz)/i.test(s)) return true;
  return false;
}

/** Strip table headers, checkbox OCR hallucinations, URLs, copyrights, and unit-price rows. */
export function cleanListOcrText(raw: string): string {
  const seen = new Set<string>();
  const cleanedLines: string[] = [];

  for (const rawLine of raw.replace(/\r/g, "").split("\n")) {
    const chunks = rawLine.split(/\s*\|\s*|\s{3,}/);
    for (let piece of chunks) {
      const latinCount = (piece.match(/[a-zA-Z]/g) || []).length;
      if (latinCount >= 2) {
        piece = piece.replace(/[^\x20-\x7E₹]/g, " ");
      }
      piece = piece
        .replace(/\[[^\]]*\]/g, " ")
        .replace(/(?:₹|rs\.?|inr|\$)\s*\d+(?:[.,]\d{1,2})?/gi, " ")
        .replace(/\b\d+\/\d+\b/g, " ")
        .replace(/\b0\.\d{3,}\b/g, " ")
        .replace(/\b\d{5,}\b/g, " ")
        .replace(/[_|~`^\\"'<>]+/g, " ")
        .replace(/^[\s\-–:.,;•*+[\]()]+|[\s\-–:.,;•*+[\]()]+$/g, "")
        .replace(/^(?:[oO0Il]|Yo|Se|Fu|Re|II|ik|SE)\s+(?=[A-Za-z0-9])/i, "")
        .replace(/\s+(?:[ilI]{1,3}|Sei|ik)$/i, "")
        // Clean common OCR weight glitches like "71b" -> "7 lb"
        .replace(/\b(\d+)1b\b/gi, "$1 lb")
        .replace(/\s+/g, " ")
        .trim();

      if (!piece || isNonGroceryLine(piece)) continue;
      const letters = (piece.match(/[a-zA-Z]/g) || []).length;
      const words = piece.split(/\s+/).filter((w) => /[a-zA-Z]{2,}/.test(w));
      if (letters < 3 || !words.length) continue;
      if (words.every((w) => w.length <= 2) && words.length <= 2) continue;

      const key = piece.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      cleanedLines.push(piece);
    }
  }
  return cleanedLines.join("\n");
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Read failed"));
    reader.readAsDataURL(file);
  });
}

async function preprocessForTesseract(file: File): Promise<Blob | File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = bitmap.width < 1200 ? Math.min(2, 1600 / bitmap.width) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return file;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      // Boost contrast cleanly so faint print and tables read clearly
      const boosted = Math.max(0, Math.min(255, (lum - 128) * 1.45 + 128));
      d[i] = d[i + 1] = d[i + 2] = boosted;
    }
    ctx.putImageData(img, 0, 0);
    return await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b || file), "image/png"),
    );
  } catch {
    return file;
  }
}

export async function readDealerBillPhoto(
  file: File,
  onProgress: (update: OCRUpdate) => void,
) {
  onProgress({ status: "scanning", progress: 0.2 });
  try {
    const image = await fileToDataUrl(file);
    if (image) {
      const res = await fetch("/api/scan-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, mode: "dealer_bill" }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const data = await res.json();
        const raw = String(data?.text || "").trim();
        if (raw) {
          onProgress({ status: "done", progress: 1 });
          return raw;
        }
      }
    }
  } catch {
    // Fall back to local Tesseract without stripping numbers/rates
  }
  const { createWorker, OEM } = await import("tesseract.js");
  const prepared = await preprocessForTesseract(file);
  const base = import.meta.env.BASE_URL + "ocr/";
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: base + "worker.min.js",
    corePath: base + "core",
    langPath: base + "lang",
    gzip: true,
    workerBlobURL: false,
    logger: ({ status, progress }) => onProgress({ status, progress }),
  });
  try {
    const result = await worker.recognize(prepared, { rotateAuto: true });
    return result.data.text
      .replace(/\r/g, "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .join("\n");
  } finally {
    await worker.terminate();
  }
}

export async function readShoppingListPhoto(
  file: File,
  onProgress: (update: OCRUpdate) => void,
) {
  onProgress({ status: "scanning", progress: 0.2 });
  // 1. Try fast server OCR (upscaled multi-contrast Windows WinRT / Vision AI)
  try {
    const image = await fileToDataUrl(file);
    if (image) {
      const res = await fetch("/api/scan-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const data = await res.json();
        const cleaned = cleanListOcrText(String(data?.text || ""));
        if (cleaned) {
          onProgress({ status: "done", progress: 1 });
          return cleaned;
        }
      }
    }
  } catch {
    // Fall back to in-browser Tesseract
  }

  // 2. Preprocessed browser Tesseract fallback
  const { createWorker, OEM } = await import("tesseract.js");
  const prepared = await preprocessForTesseract(file);
  const base = import.meta.env.BASE_URL + "ocr/";
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    workerPath: base + "worker.min.js",
    corePath: base + "core",
    langPath: base + "lang",
    gzip: true,
    workerBlobURL: false,
    logger: ({ status, progress }) => onProgress({ status, progress }),
  });
  try {
    const result = await worker.recognize(prepared, { rotateAuto: true });
    return cleanListOcrText(result.data.text);
  } finally {
    await worker.terminate();
  }
}
