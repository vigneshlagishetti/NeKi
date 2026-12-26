import QRCode from "qrcode";
import {
  amount,
  cats,
  cost,
  loose,
  money,
  Order,
  Settings,
  StoreSummary,
  time,
} from "./model";
import { updatesFor } from "./Tracking";

export type ReceiptContext = {
  order: Order;
  store?: StoreSummary;
  settings?: Settings;
  origin?: string;
};

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const candidate = line ? `${line} ${w}` : w;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      if (line) lines.push(line);
      line = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines.length ? lines : [text.slice(0, 32)];
}

function formatHours(open?: number, close?: number) {
  if (open === undefined || close === undefined) return "Daily pickup open";
  if (open === 0 && close === 24) return "Open 24 hours";
  const fmt = (h: number) =>
    h === 0 || h === 24
      ? "12:00 am"
      : h === 12
        ? "12:00 pm"
        : h < 12
          ? `${h}:00 am`
          : `${h - 12}:00 pm`;
  return `Hours ${fmt(open)} – ${fmt(close)}`;
}

function deduplicateParts(parts: (string | undefined)[]) {
  const unique: string[] = [];
  for (const raw of parts) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (
      unique.some(
        (existing) =>
          existing.toLowerCase().includes(lower) ||
          lower.includes(existing.toLowerCase()),
      )
    ) {
      continue;
    }
    unique.push(trimmed);
  }
  return unique;
}

function buildPdfFromJpeg(
  jpegBytes: Uint8Array,
  pixelW: number,
  pixelH: number,
): Blob {
  const encoder = new TextEncoder();
  const pageW = 595.28;
  const pageH = Number(((pageW * pixelH) / pixelW).toFixed(2));
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let bytePos = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    bytePos += bytes.length;
  };
  const pushStr = (s: string) => pushBytes(encoder.encode(s));

  pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

  const startObj = (id: number, body: string) => {
    offsets[id] = bytePos;
    pushStr(`${id} 0 obj\n${body}\nendobj\n`);
  };

  startObj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  startObj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  startObj(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
  );

  offsets[4] = bytePos;
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pixelW} /Height ${pixelH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`,
  );
  pushBytes(jpegBytes);
  pushStr("\nendstream\nendobj\n");

  const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
  startObj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);

  const xrefStart = bytePos;
  pushStr("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) {
    pushStr(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  }
  pushStr(
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`,
  );

  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

export async function generateOrderReceiptPdf({
  order,
  store,
  settings,
  origin = typeof location !== "undefined"
    ? location.origin
    : "http://127.0.0.1:3177",
}: ReceiptContext): Promise<Blob> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const fontSans =
    '"Manrope Variable", "Manrope", "Segoe UI", system-ui, sans-serif';
  const fontDisplay =
    '"Outfit Variable", "Outfit", "Segoe UI", system-ui, sans-serif';

  const storeName = store?.name || "Pooja Kiranam";
  const storeCode = store?.code || "PK1001";
  const storeUrl = `${origin}/store/${encodeURIComponent(storeCode)}`;
  const addressParts = deduplicateParts([
    settings?.address || store?.address,
    store?.locality,
    store?.postalCode ? `PIN ${store.postalCode}` : undefined,
  ]);
  const addressText = addressParts.join(" · ") || "Pooja Kiranam · Local Store";
  const bagLabel = /bag/i.test(order.bag) ? order.bag : `${order.bag} bag`;

  const [qrDataUrl, logoImg] = await Promise.all([
    QRCode.toDataURL(storeUrl, {
      width: 280,
      margin: 1,
      color: { dark: "#124c37", light: "#ffffff" },
    }),
    loadImage(`${origin}/logo.svg`).catch(() => undefined),
  ]);
  const qrImg = await loadImage(qrDataUrl);

  const updates = updatesFor(order).slice(-6);
  const rowHeight = 76;
  const rowsHeight = Math.max(1, order.lines.length) * rowHeight;
  const timelineStepH = 34;
  const timelineHeight = Math.max(108, updates.length * timelineStepH + 74);
  const bannerH = 204;
  const metaH = 172;
  const totH = 152;
  const footH = 182;

  const W = 1320;
  const cardX = 56;
  const cardW = W - cardX * 2;
  const H =
    48 + // top outer margin
    28 + // top card padding
    bannerH +
    22 +
    metaH +
    24 +
    52 + // table header
    rowsHeight +
    26 + // tear line spacing
    22 +
    totH +
    22 +
    timelineHeight +
    22 +
    footH +
    28 + // bottom card padding
    48; // bottom outer margin

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  // Poster backdrop
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, "#eaf6ef");
  bgGrad.addColorStop(0.55, "#f7fbf9");
  bgGrad.addColorStop(1, "#fbf4e3");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Decorative background orbs for poster feel
  ctx.fillStyle = "rgba(20, 90, 65, 0.05)";
  ctx.beginPath();
  ctx.arc(W - 90, 95, 220, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(220, 170, 50, 0.06)";
  ctx.beginPath();
  ctx.arc(90, H - 90, 180, 0, Math.PI * 2);
  ctx.fill();

  // Main white receipt card with soft shadow
  const cardY = 48;
  const cardH = H - 96;
  ctx.save();
  ctx.shadowColor = "rgba(15, 58, 40, 0.12)";
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = "#ffffff";
  drawRoundRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = "#cfe3d7";
  ctx.lineWidth = 2;
  drawRoundRect(ctx, cardX, cardY, cardW, cardH, 28);
  ctx.stroke();

  let y = cardY + 28;
  const innerX = cardX + 34;
  const innerW = cardW - 68;

  // Emerald hero banner
  const bannerGrad = ctx.createLinearGradient(
    innerX,
    y,
    innerX + innerW,
    y + bannerH,
  );
  bannerGrad.addColorStop(0, "#104532");
  bannerGrad.addColorStop(0.65, "#155c42");
  bannerGrad.addColorStop(1, "#1e7a58");
  ctx.fillStyle = bannerGrad;
  drawRoundRect(ctx, innerX, y, innerW, bannerH, 22);
  ctx.fill();

  // Subtle decorative ring inside banner
  ctx.save();
  drawRoundRect(ctx, innerX, y, innerW, bannerH, 22);
  ctx.clip();
  ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
  ctx.beginPath();
  ctx.arc(innerX + innerW - 90, y + bannerH - 10, 140, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Logo badge + Eyebrow
  let titleX = innerX + 28;
  if (logoImg) {
    ctx.fillStyle = "#ffffff";
    drawRoundRect(ctx, innerX + 28, y + 26, 60, 60, 16);
    ctx.fill();
    ctx.drawImage(logoImg, innerX + 36, y + 34, 44, 44);
    titleX = innerX + 104;
  }

  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  drawRoundRect(ctx, titleX, y + 26, 290, 32, 16);
  ctx.fill();
  ctx.fillStyle = "#dcf8e7";
  ctx.font = `700 14px ${fontSans}`;
  ctx.fillText("NeKi · VERIFIED STORE RECEIPT", titleX + 18, y + 47);

  // Store name
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 42px ${fontDisplay}`;
  ctx.fillText(storeName, titleX, y + 102);

  // Store address & hours
  ctx.fillStyle = "#daf0e4";
  ctx.font = `500 18px ${fontSans}`;
  ctx.fillText(addressText, innerX + 28, y + 144);
  ctx.font = `600 16px ${fontSans}`;
  ctx.fillStyle = "#b5e0c9";
  ctx.fillText(
    `Store ID ${storeCode}  ·  ${formatHours(settings?.open, settings?.close)}${settings?.settlementUpi ? `  ·  UPI ${settings.settlementUpi}` : ""}`,
    innerX + 28,
    y + 174,
  );

  // Right status & Receipt # pill in banner
  ctx.fillStyle = "#dff6e8";
  drawRoundRect(ctx, innerX + innerW - 252, y + 26, 224, 40, 20);
  ctx.fill();
  ctx.fillStyle = "#104532";
  ctx.font = `800 16px ${fontSans}`;
  ctx.textAlign = "center";
  ctx.fillText("COLLECTED · PAID", innerX + innerW - 140, y + 52);

  ctx.textAlign = "right";
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 34px ${fontDisplay}`;
  ctx.fillText(`#${order.id}`, innerX + innerW - 28, y + 114);
  ctx.font = `700 18px ${fontSans}`;
  ctx.fillStyle = "#ccf0dc";
  ctx.fillText(
    `${order.method} · ${money(order.paid)}`,
    innerX + innerW - 28,
    y + 146,
  );
  ctx.textAlign = "left";

  y += bannerH + 22;

  // Metadata summary grid (2 columns)
  ctx.fillStyle = "#f7fbf9";
  drawRoundRect(ctx, innerX, y, innerW, metaH, 18);
  ctx.fill();
  ctx.strokeStyle = "#dcebe2";
  ctx.lineWidth = 1.5;
  drawRoundRect(ctx, innerX, y, innerW, metaH, 18);
  ctx.stroke();

  const drawMetaRow = (
    xPos: number,
    rowY: number,
    label: string,
    value: string,
  ) => {
    ctx.fillStyle = "#5f756b";
    ctx.font = `700 13px ${fontSans}`;
    ctx.fillText(label.toUpperCase(), xPos, rowY);
    ctx.fillStyle = "#15251e";
    ctx.font = `700 20px ${fontSans}`;
    ctx.fillText(value, xPos, rowY + 26);
  };

  const col1X = innerX + 26;
  const col2X = innerX + Math.round(innerW / 2) + 24;
  drawMetaRow(
    col1X,
    y + 36,
    "Customer",
    `${order.user.name} · ${order.user.phone}`,
  );
  drawMetaRow(col1X, y + 100, "Ordered on", time(order.created));
  drawMetaRow(
    col2X,
    y + 36,
    "Pickup Slot & Bag",
    `${time(order.slot)} · ${bagLabel}`,
  );
  const collectedEntry = [...updates]
    .reverse()
    .find((u) => /collect/i.test(u.message) && u.at);
  drawMetaRow(
    col2X,
    y + 100,
    "Collected & Settled",
    collectedEntry?.at ? time(collectedEntry.at) : time(Date.now()),
  );

  ctx.strokeStyle = "#dcebe2";
  ctx.beginPath();
  ctx.moveTo(innerX + innerW / 2, y + 20);
  ctx.lineTo(innerX + innerW / 2, y + metaH - 20);
  ctx.stroke();

  y += metaH + 24;

  // Table Header
  const colIdx = innerX + 22;
  const colName = innerX + 74;
  const colQty = innerX + 695;
  const colRate = innerX + 895;
  const colAmt = innerX + innerW - 24;

  ctx.fillStyle = "#145a41";
  drawRoundRect(ctx, innerX, y, innerW, 52, 12);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillText("#", colIdx, y + 32);
  ctx.fillText("ITEM & PACK", colName, y + 32);
  ctx.fillText("QTY", colQty, y + 32);
  ctx.fillText("RATE", colRate, y + 32);
  ctx.textAlign = "right";
  ctx.fillText("AMOUNT", colAmt, y + 32);
  ctx.textAlign = "left";
  y += 52;

  // Line item rows
  order.lines.forEach((l, idx) => {
    const rowY = y + idx * rowHeight;
    if (idx % 2 === 1) {
      ctx.fillStyle = "#f9fcfa";
      ctx.fillRect(innerX, rowY, innerW, rowHeight);
    }
    ctx.strokeStyle = "#e6efe9";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(innerX, rowY + rowHeight);
    ctx.lineTo(innerX + innerW, rowY + rowHeight);
    ctx.stroke();

    ctx.fillStyle = "#5b7167";
    ctx.font = `700 17px ${fontSans}`;
    ctx.fillText(String(idx + 1).padStart(2, "0"), colIdx, rowY + 38);

    ctx.fillStyle = "#12211b";
    ctx.font = `700 20px ${fontSans}`;
    const nameLines = wrapLines(ctx, l.name, colQty - colName - 24, 1);
    ctx.fillText(nameLines[0], colName, rowY + 33);

    ctx.fillStyle = "#62786e";
    ctx.font = `500 15px ${fontSans}`;
    const catName = cats[l.cat] || "Grocery";
    ctx.fillText(`${catName} · Pack ${l.unit}`, colName, rowY + 57);

    ctx.fillStyle = "#1c2d26";
    ctx.font = `600 18px ${fontSans}`;
    ctx.fillText(amount(l, l.qty), colQty, rowY + 42);
    ctx.fillText(
      loose(l) ? `${money(l.price)} / kg` : money(l.price),
      colRate,
      rowY + 42,
    );

    ctx.textAlign = "right";
    ctx.fillStyle = "#12211b";
    ctx.font = `800 20px ${fontSans}`;
    ctx.fillText(money(cost(l, l.qty)), colAmt, rowY + 42);
    ctx.textAlign = "left";
  });

  y += rowsHeight + 26;

  // Perforated dashed tear-line with side notches
  ctx.save();
  ctx.setLineDash([8, 8]);
  ctx.strokeStyle = "#b9d3c4";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, y);
  ctx.lineTo(innerX + innerW, y);
  ctx.stroke();
  ctx.restore();

  y += 22;

  // Totals & Verified Stamp row
  ctx.save();
  ctx.translate(innerX + 150, y + totH / 2);
  ctx.rotate(-0.07);
  ctx.strokeStyle = "#1b7854";
  ctx.lineWidth = 3;
  drawRoundRect(ctx, -132, -44, 264, 88, 16);
  ctx.stroke();
  ctx.fillStyle = "rgba(21, 108, 75, 0.08)";
  ctx.fill();
  ctx.textAlign = "center";
  ctx.fillStyle = "#145a41";
  ctx.font = `800 19px ${fontDisplay}`;
  ctx.fillText("VERIFIED & PAID", 0, -6);
  ctx.font = `700 14px ${fontSans}`;
  ctx.fillText(`#${order.id} · ${order.method.toUpperCase()}`, 0, 20);
  ctx.restore();

  const summaryBoxW = 460;
  const summaryBoxX = innerX + innerW - summaryBoxW;
  ctx.fillStyle = "#f4faf6";
  drawRoundRect(ctx, summaryBoxX, y, summaryBoxW, totH, 16);
  ctx.fill();
  ctx.strokeStyle = "#cce2d5";
  ctx.lineWidth = 1.5;
  drawRoundRect(ctx, summaryBoxX, y, summaryBoxW, totH, 16);
  ctx.stroke();

  const totalUnits = order.lines.reduce(
    (sum, l) => sum + (loose(l) ? 1 : l.qty),
    0,
  );
  ctx.fillStyle = "#4d645a";
  ctx.font = `600 18px ${fontSans}`;
  ctx.fillText(
    `Items (${order.lines.length} lines · ${totalUnits} units)`,
    summaryBoxX + 24,
    y + 38,
  );
  ctx.textAlign = "right";
  ctx.fillStyle = "#16261f";
  ctx.font = `700 20px ${fontSans}`;
  ctx.fillText(money(order.total), summaryBoxX + summaryBoxW - 24, y + 38);

  ctx.textAlign = "left";
  ctx.fillStyle = "#4d645a";
  ctx.font = `600 18px ${fontSans}`;
  ctx.fillText(`Payment (${order.method})`, summaryBoxX + 24, y + 72);
  ctx.textAlign = "right";
  ctx.fillStyle = "#145a41";
  ctx.font = `700 18px ${fontSans}`;
  ctx.fillText("Settled", summaryBoxX + summaryBoxW - 24, y + 72);

  ctx.strokeStyle = "#cfe3d7";
  ctx.beginPath();
  ctx.moveTo(summaryBoxX + 24, y + 92);
  ctx.lineTo(summaryBoxX + summaryBoxW - 24, y + 92);
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.fillStyle = "#12211b";
  ctx.font = `800 24px ${fontDisplay}`;
  ctx.fillText("TOTAL PAID", summaryBoxX + 24, y + 130);
  ctx.textAlign = "right";
  ctx.fillStyle = "#145a41";
  ctx.font = `800 32px ${fontDisplay}`;
  ctx.fillText(money(order.paid), summaryBoxX + summaryBoxW - 24, y + 132);
  ctx.textAlign = "left";

  y += totH + 22;

  // Order timeline card with vertical step rail
  ctx.fillStyle = "#fbfdfc";
  drawRoundRect(ctx, innerX, y, innerW, timelineHeight, 16);
  ctx.fill();
  ctx.strokeStyle = "#e1ece5";
  ctx.lineWidth = 1.5;
  drawRoundRect(ctx, innerX, y, innerW, timelineHeight, 16);
  ctx.stroke();

  ctx.fillStyle = "#145a41";
  ctx.font = `800 15px ${fontSans}`;
  ctx.fillText("ORDER TIMELINE", innerX + 24, y + 34);

  if (updates.length > 1) {
    ctx.strokeStyle = "#cfe3d7";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(innerX + 34, y + 66);
    ctx.lineTo(innerX + 34, y + 66 + (updates.length - 1) * timelineStepH);
    ctx.stroke();
  }

  updates.forEach((u, idx) => {
    const uy = y + 70 + idx * timelineStepH;
    ctx.fillStyle = idx === updates.length - 1 ? "#145a41" : "#2e8b67";
    ctx.beginPath();
    ctx.arc(innerX + 34, uy - 5, 5.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#5f756b";
    ctx.font = `600 15px ${fontSans}`;
    const ts = u.at ? time(u.at) : "Logged";
    ctx.fillText(ts, innerX + 56, uy);

    ctx.fillStyle = "#1b2c25";
    ctx.font = `600 16px ${fontSans}`;
    const lineMsg = wrapLines(ctx, u.message, innerW - 265, 1)[0];
    ctx.fillText(lineMsg, innerX + 240, uy);
  });

  y += timelineHeight + 22;

  // Footer Poster Banner (exact fixed height, crisp centered QR + poster CTA)
  const footGrad = ctx.createLinearGradient(
    innerX,
    y,
    innerX + innerW,
    y + footH,
  );
  footGrad.addColorStop(0, "#edf7f1");
  footGrad.addColorStop(1, "#faf4e3");
  ctx.fillStyle = footGrad;
  drawRoundRect(ctx, innerX, y, innerW, footH, 18);
  ctx.fill();
  ctx.strokeStyle = "#cce3d5";
  ctx.lineWidth = 1.5;
  drawRoundRect(ctx, innerX, y, innerW, footH, 18);
  ctx.stroke();

  const qrSize = 142;
  const qrY = y + Math.round((footH - qrSize) / 2);
  ctx.fillStyle = "#ffffff";
  drawRoundRect(ctx, innerX + 22, qrY, qrSize, qrSize, 14);
  ctx.fill();
  ctx.strokeStyle = "#d4e6dc";
  ctx.lineWidth = 1;
  drawRoundRect(ctx, innerX + 22, qrY, qrSize, qrSize, 14);
  ctx.stroke();
  ctx.drawImage(qrImg, innerX + 28, qrY + 6, qrSize - 12, qrSize - 12);

  const fTextX = innerX + 22 + qrSize + 28;
  ctx.fillStyle = "#124c37";
  ctx.font = `800 14px ${fontSans}`;
  ctx.fillText("SCAN TO RE-ORDER & CHECK LIVE STOCK", fTextX, y + 48);

  ctx.fillStyle = "#12211b";
  ctx.font = `800 28px ${fontDisplay}`;
  ctx.fillText(`Thank you for shopping at ${storeName}!`, fTextX, y + 86);

  ctx.fillStyle = "#3f574d";
  ctx.font = `600 17px ${fontSans}`;
  ctx.fillText(
    "Zero-queue counter pickup · Scan the QR code anytime to place your next order.",
    fTextX,
    y + 118,
  );

  ctx.fillStyle = "#145a41";
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillText(`${storeUrl}  ·  Powered by NeKi`, fTextX, y + 148);

  const jpegUrl = canvas.toDataURL("image/jpeg", 0.94);
  const base64 = jpegUrl.split(",")[1];
  const bin = atob(base64);
  const jpegBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) jpegBytes[i] = bin.charCodeAt(i);

  return buildPdfFromJpeg(jpegBytes, W, H);
}

export async function downloadOrderReceiptPdf(ctx: ReceiptContext) {
  const blob = await generateOrderReceiptPdf(ctx);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${ctx.order.id}-receipt.pdf`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
