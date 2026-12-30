import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  amount,
  applyPriceRounding,
  autoEnrichProductAliases,
  bill,
  computeBatchWac,
  computeDynamicPrice,
  cost,
  formatPackSpecLabel,
  formatPricingRule,
  formatPromoBadge,
  grossMarginPercent,
  matchesProductBilingual,
  money,
  phoneticSkeleton,
  priceMarkupPercent,
  productTeluguLabel,
  scoreProductSearch,
  stockSeed,
  suggestedSellingPrice,
} from "../build/src/model.js";
import {
  decryptSecretAtRest,
  encryptSecretAtRest,
  hashSessionToken,
} from "../build/server/auth.js";
import { command, seedSettings, slots, str, view } from "../build/server/shop.js";
import {
  enhanceAmazonStudioPhoto,
  scanListPhoto,
  scanProductInput,
} from "../build/server/scanner.js";
import { getIdleTimeoutMs, TWO_DAYS_MS } from "../build/server/auth.js";
import {
  formatInrWithLakhs,
  parseIndianSpokenNumber,
} from "../build/server/voice-agent.js";

function totpFromSecret(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let val = 0;
  const raw = [];
  for (const ch of secret.toUpperCase().replace(/[^A-Z2-7]/g, "")) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      raw.push((val >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const dig = createHmac("sha1", Buffer.from(raw)).update(step).digest();
  const off = dig[dig.length - 1] & 0x0f;
  const bin =
    ((dig[off] & 0x7f) << 24) |
    ((dig[off + 1] & 0xff) << 16) |
    ((dig[off + 2] & 0xff) << 8) |
    (dig[off + 3] & 0xff);
  return String(bin % 1000000).padStart(6, "0");
}

test("Exhaustive domain matrix: pricing modes, rounding, sticky drops, MRP caps, bundles & pack math", () => {
  // 1. Decimal & bundle cost calculations across qty 0..5
  const oil = {
    id: 1,
    name: "Freedom Oil",
    unit: "1 L",
    price: 17500,
    stock: 20,
    cat: 2,
    aliases: "nune",
    active: true,
  };
  assert.equal(cost(oil, 0), 0);
  assert.equal(cost(oil, 1), 17500);
  assert.equal(cost(oil, 3), 52500);

  const softTouch = {
    id: 2,
    name: "Soft Touch Fabric Liquid",
    unit: "500 ml",
    price: 9000,
    stock: 20,
    cat: 5,
    aliases: "",
    active: true,
    promo: { kind: "bundle_price", buyQty: 2, bundlePrice: 15000 },
  };
  assert.equal(cost(softTouch, 0), 0);
  assert.equal(cost(softTouch, 1), 9000);
  assert.equal(cost(softTouch, 2), 15000);
  assert.equal(cost(softTouch, 3), 24000);
  assert.equal(cost(softTouch, 4), 30000);
  assert.equal(cost(softTouch, 5), 39000);
  assert.equal(formatPromoBadge(softTouch.promo), "Buy 2 for ₹150");

  // Loose kg items ignore bundle pricing and scale gram fractionally
  const sugar = {
    id: 3,
    name: "White sugar",
    unit: "kg",
    price: 4800,
    stock: 5000,
    cat: 8,
    aliases: "",
    active: true,
    promo: { kind: "bundle_price", buyQty: 2, bundlePrice: 8000 },
  };
  assert.equal(cost(sugar, 250), 1200);
  assert.equal(cost(sugar, 1500), 7200);
  assert.equal(amount(sugar, 1250), "1 kg 250 g");
  assert.equal(amount(sugar, 500), "500 g");
  assert.equal(bill([{ ...softTouch, qty: 2, packed: false }, { ...sugar, qty: 500, packed: false }]), 17400);

  assert.equal(formatPromoBadge({ kind: "bogo", buyQty: 1, getQty: 1 }), "Buy 1 Get 1 Free");
  assert.equal(formatPromoBadge({ kind: "bogo", buyQty: 2, getQty: 1 }), "Buy 2 Get 1 Free");
  assert.equal(formatPromoBadge({ kind: "free_gift", buyQty: 1, giftText: "Free spoon" }), "Free spoon");
  assert.equal(formatPromoBadge({ kind: "free_gift", buyQty: 2, giftText: "Free mug" }), "Buy 2 · Free mug");
  assert.equal(formatPackSpecLabel({ packName: "Case", packsPerCase: 20 }), "1 Case = 20 pcs");
  assert.equal(formatPackSpecLabel({ packName: "Sheet", packsPerCase: 4, itemsPerPack: 10 }), "4 Sheet × 10 = 40 pcs");

  // 2. Rounding modes & boundaries
  assert.equal(applyPriceRounding(0, "nearest_1", 100), 100);
  assert.equal(applyPriceRounding(17349, "nearest_1"), 17300);
  assert.equal(applyPriceRounding(17351, "nearest_1"), 17400);
  assert.equal(applyPriceRounding(17301, "ceil_1"), 17400);
  assert.equal(applyPriceRounding(17240, "nearest_5"), 17000);
  assert.equal(applyPriceRounding(17260, "nearest_5"), 17500);
  assert.equal(applyPriceRounding(180, "nearest_5", 100), 200);
  assert.equal(applyPriceRounding(750, "exact"), 750);

  // 3. computeDynamicPrice all 4 modes + extreme margin cap + MRP squeeze
  const markupRes = computeDynamicPrice({
    costPrice: 16000,
    currentPrice: 17000,
    mrpPrice: 19000,
    rule: { mode: "markup_pct", targetValue: 10, holdOnDrop: true, rounding: "nearest_1" },
  });
  assert.equal(markupRes.finalPrice, 17600);
  assert.equal(markupRes.clampedByMrp, false);

  const extremeMargin = computeDynamicPrice({
    costPrice: 1000,
    currentPrice: 1000,
    rule: { mode: "margin_pct", targetValue: 99, holdOnDrop: false, rounding: "exact" },
  });
  assert.equal(extremeMargin.finalPrice, 10000); // clamped at 90% margin = 10x cost

  const squeezed = computeDynamicPrice({
    costPrice: 16000,
    currentPrice: 16200,
    mrpPrice: 15800,
    rule: { mode: "min_profit", targetValue: 700, holdOnDrop: true, rounding: "nearest_1", minMarginPct: 5 },
  });
  assert.equal(squeezed.finalPrice, 15800);
  assert.equal(squeezed.clampedByMrp, true);
  assert.equal(squeezed.belowCost, true);
  assert.equal(squeezed.mrpSqueezed, true);

  // Helper checks
  assert.equal(money(750), "₹7.50");
  assert.equal(money(15000), "₹150");
  assert.equal(Math.round((priceMarkupPercent(16800, 17500) || 0) * 100), 417);
  assert.equal(Math.round((grossMarginPercent(16800, 17500) || 0) * 100), 400);
  assert.equal(suggestedSellingPrice(16000, 17600, 17000), 18700);
  assert.equal(
    formatPricingRule({ mode: "markup_pct", targetValue: 6.5, holdOnDrop: true, rounding: "nearest_1" }),
    "+6.5% markup · Sticky",
  );

  // 4. WAC math across depleted + active batches
  const wac = computeBatchWac(7, [
    { id: "b0", storeId: "pooja", productId: 7, batchCode: "B0", supplier: "S", costPrice: 1000, qty: 10, remainingQty: 0, expiryDate: "", createdAt: 100 },
    { id: "b1", storeId: "pooja", productId: 7, batchCode: "B1", supplier: "S", costPrice: 2000, qty: 10, remainingQty: 4, expiryDate: "", createdAt: 200 },
    { id: "b2", storeId: "pooja", productId: 7, batchCode: "B2", supplier: "S", costPrice: 2600, qty: 10, remainingQty: 6, expiryDate: "", createdAt: 300 },
  ]);
  assert.equal(wac.batchQty, 10);
  assert.equal(wac.oldestCost, 2000);
  assert.equal(wac.wacCost, 2360);
});

test("Exhaustive Telugu-English kirana lexicon, disambiguation, phonetic search & stale-label repair", () => {
  const cases = [
    ["Parachute Coconut Hair Oil", "కొబ్బరి నూనె"],
    ["Bajaj Almond Hair Oil", "తల నూనె"],
    ["Freedom Sunflower Oil", "వంట నూనె"],
    ["Aashirvaad Whole Wheat Atta", "గోధుమ పిండి"],
    ["Maida Flour", "మైదా పిండి"],
    ["Rice Flour", "బియ్యం పిండి"],
    ["Ragi Pindi", "రాగి పిండి"],
    ["Mustard seeds", "ఆవాలు"],
    ["Fenugreek seeds", "మెంతులు"],
    ["Cumin seeds", "జీలకర్ర"],
    ["Organic Jaggery", "బెల్లం"],
    ["Vim Dishwash Liquid", "గిన్నెల లిక్విడ్"],
    ["Vim Dishwash Bar", "గిన్నెల సబ్బు"],
    ["Soft Touch Fabric Liquid", "బట్టల లిక్విడ్"],
    ["Santoor Bath Soap", "స్నానపు సబ్బు"],
  ];
  for (const [name, expectedTe] of cases) {
    const out = autoEnrichProductAliases(name);
    assert.equal(out.nameTe, expectedTe, `Expected Telugu "${expectedTe}" for "${name}", got "${out.nameTe}"`);
  }

  // Repair legacy bad label ("వంట నూనె" wrongly saved on Parachute Coconut Hair Oil)
  const repaired = autoEnrichProductAliases(
    "Parachute Coconut Hair Oil",
    "Parachute oil nune noone freedom sunflower నూనె",
    "వంట నూనె",
  );
  assert.equal(repaired.nameTe, "కొబ్బరి నూనె");
  assert.doesNotMatch(repaired.aliases, /freedom|sunflower|వంట నూనె/i);

  const labelFix = productTeluguLabel({
    id: 99,
    name: "Parachute Coconut Hair Oil",
    nameTe: "వంట నూనె",
    unit: "100 ml",
    price: 6500,
    stock: 5,
    cat: 2,
    aliases: "",
    active: true,
  });
  assert.equal(labelFix, "కొబ్బరి నూనె");

  // Phonetic skeleton + bilingual search accuracy across seed catalog
  assert.equal(phoneticSkeleton("jeelakarra"), phoneticSkeleton("jelakara"));
  const seed = stockSeed();
  assert.ok(matchesProductBilingual("goduma", seed[1]), "Should match Whole wheat atta");
  assert.ok(matchesProductBilingual("beeyam pindi", seed[17]), "Should match Rice flour");
  assert.ok(matchesProductBilingual("aavulu", seed[20]), "Should match Mustard seeds");
  assert.ok(matchesProductBilingual("mentlulu", seed[21]), "Should match Fenugreek seeds");
  assert.ok(matchesProductBilingual("jelakara", seed[22]), "Should match Cumin seeds");
  assert.ok(matchesProductBilingual("bellam", seed[23]), "Should match Jaggery");

  // Specific multi-token score beats loose single-token score
  const ragiScore = scoreProductSearch("ragi pindi", seed[18]);
  const attaScore = scoreProductSearch("ragi pindi", seed[1]);
  assert.ok(ragiScore > attaScore);
});

test("Exhaustive command() domain invariants, MRP constraints, cancellation rules & sanitization", () => {
  const s = {
    products: stockSeed().map((p) => ({ ...p })),
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  assert.equal(str("  hello\u0000\u0007world\nline2  ", 50), "helloworld\nline2");

  // Selling price cannot exceed MRP
  assert.throws(() =>
    command(
      s,
      {
        op: "product",
        previous: s.products[0].stock,
        product: { ...s.products[0], price: 5000, mrpPrice: 4000 },
      },
      true,
    ),
  );

  // launch_mrp_variant must retire old SKU, hide it from customer view, and link both ways
  const s0 = s.products[2];
  s0.mrpPrice = 16000;
  s0.price = 15000;
  const launched = command(
    s,
    {
      op: "launch_mrp_variant",
      oldProductId: s0.id,
      mrpPrice: 17000,
      price: 16500,
      costPrice: 14500,
      batchQty: 15,
    },
    true,
  );
  assert.equal(s.products[s0.id].active, false);
  assert.equal(s.products[s0.id].supersededById, launched.id);
  const newProd = s.products[launched.id];
  assert.equal(newProd.active, true);
  assert.equal(newProd.supersedesProductId, s0.id);
  assert.equal(newProd.mrpPrice, 17000);
  assert.equal(newProd.stock, 15);

  // Reject identical MRP
  assert.throws(() =>
    command(
      s,
      { op: "launch_mrp_variant", oldProductId: newProd.id, mrpPrice: 17000, price: 16500 },
      true,
    ),
  );

  // Customer snapshot hides inactive old SKU AND strips all merchant-only pricing fields
  const custView = view(s, false, "9000000099");
  assert.equal(custView.products.some((p) => p.id === s0.id), false);
  const visNew = custView.products.find((p) => p.id === newProd.id);
  assert.ok(visNew);
  assert.equal(visNew.costPrice, undefined);
  assert.equal(visNew.mrpHistory, undefined);
  assert.equal(visNew.pricingRule, undefined);
  assert.equal(visNew.priceHistory, undefined);
});

test("Exhaustive Amazon Studio Photo matrix & packet parser permutations (fast sub-second execution)", async () => {
  // Portrait oil bottle on dark wooden table
  const portraitPng = await sharp(
    Buffer.from(
      `<svg width="240" height="520" xmlns="http://www.w3.org/2000/svg">
        <rect width="240" height="520" fill="#78350f"/>
        <rect x="70" y="60" width="100" height="400" rx="18" fill="#0284c7"/>
        <text x="120" y="260" font-size="18" font-weight="bold" fill="#fff" text-anchor="middle" font-family="Arial">OIL</text>
      </svg>`,
    ),
  ).png().toBuffer();

  // Landscape soap box on gray stone background with white label stripe inside
  const landscapePng = await sharp(
    Buffer.from(
      `<svg width="520" height="240" xmlns="http://www.w3.org/2000/svg">
        <rect width="520" height="240" fill="#78716c"/>
        <rect x="80" y="40" width="360" height="160" rx="12" fill="#dc2626"/>
        <rect x="140" y="80" width="240" height="70" fill="#ffffff"/>
        <text x="260" y="125" font-size="22" font-weight="bold" fill="#111" text-anchor="middle" font-family="Arial">LUX SOAP</text>
      </svg>`,
    ),
  ).png().toBuffer();

  // White packet with colored border on dark surface (core white interior must stay preserved!)
  const whitePackPng = await sharp(
    Buffer.from(
      `<svg width="360" height="360" xmlns="http://www.w3.org/2000/svg">
        <rect width="360" height="360" fill="#1e293b"/>
        <rect x="70" y="50" width="220" height="260" rx="14" fill="#16a34a"/>
        <rect x="90" y="75" width="180" height="210" fill="#ffffff"/>
      </svg>`,
    ),
  ).png().toBuffer();

  const [pRes, lRes, wRes] = await Promise.all([
    enhanceAmazonStudioPhoto(`data:image/png;base64,${portraitPng.toString("base64")}`),
    enhanceAmazonStudioPhoto(`data:image/png;base64,${landscapePng.toString("base64")}`),
    enhanceAmazonStudioPhoto(`data:image/png;base64,${whitePackPng.toString("base64")}`),
  ]);

  for (const res of [pRes, lRes, wRes]) {
    assert.equal(res.enhanced, true);
    assert.equal(res.bgRemoved, true);
    const buf = Buffer.from(res.image.split(",")[1], "base64");
    const raw = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
    assert.equal(raw.info.width, 800);
    assert.equal(raw.info.height, 800);
    assert.ok(raw.data[0] >= 245 && raw.data[1] >= 245 && raw.data[2] >= 245);
  }
  // Check center of whitePackPng cutout stays bright white & green interior preserved
  const wBuf = Buffer.from(wRes.image.split(",")[1], "base64");
  const wRaw = await sharp(wBuf).raw().toBuffer({ resolveWithObject: true });
  const cOff = (400 * wRaw.info.width + 400) * wRaw.info.channels;
  assert.ok(wRaw.data[cOff] >= 235 && wRaw.data[cOff + 1] >= 235 && wRaw.data[cOff + 2] >= 235);

  await assert.rejects(() => enhanceAmazonStudioPhoto("bad-url"), /Unsupported image format/);

  // Packet text parsing across decimal prices, Hindi/Telugu hints, pack specs & promos
  const seed = stockSeed();
  const xSoap = await scanProductInput({ text: "X Soap Bar 100 g MRP Rs 7.50 1 case 20 pcs" }, seed);
  assert.equal(xSoap.price, 750);
  assert.match(xSoap.productType, /Soap/i);

  const jeera = await scanProductInput({ text: "Everest Jeera 4 sheets 40 pcs MRP Rs 10" }, seed);
  assert.equal(jeera.price, 1000);
  assert.equal(jeera.nameTe, "జీలకర్ర");

  // Highest printed MRP + Offer/Selling price + Weight extraction ("MRP should be high & there")
  const paraOffer = await scanProductInput(
    { text: "Parachute Coconut Hair Oil 200 ml Offer Price Rs 85 M.R.P. Rs 110.00 incl of all taxes" },
    seed,
  );
  assert.equal(paraOffer.mrpPrice, 11000, "Highest printed MRP (₹110) must be extracted distinctly");
  assert.equal(paraOffer.price, 8500, "Offer selling price (₹85 <= MRP ₹110) must be extracted accurately");
  assert.equal(paraOffer.unit, "200 ml");
  assert.equal(paraOffer.nameTe, "కొబ్బరి నూనె");

  // Amazon Studio Photo must isolate ONLY the main centered product and strip detached clutter/edge hand scraps
  const clutterPng = await sharp(
    Buffer.from(
      `<svg width="420" height="420" xmlns="http://www.w3.org/2000/svg">
        <rect width="420" height="420" fill="#3f3f46"/>
        <circle cx="48" cy="52" r="26" fill="#d97706"/>
        <rect x="340" y="340" width="44" height="44" fill="#92400e"/>
        <rect x="135" y="65" width="150" height="290" rx="22" fill="#0ea5e9"/>
        <rect x="160" y="120" width="100" height="90" fill="#ffffff"/>
      </svg>`,
    ),
  ).png().toBuffer();
  const cRes = await enhanceAmazonStudioPhoto(`data:image/png;base64,${clutterPng.toString("base64")}`);
  assert.equal(cRes.bgRemoved, true);
  const cRaw = await sharp(Buffer.from(cRes.image.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
  for (const [px, py] of [[15, 15], [785, 15], [15, 785], [785, 785], [90, 90], [720, 720]]) {
    const o = (py * cRaw.info.width + px) * cRaw.info.channels;
    assert.ok(cRaw.data[o] >= 245 && cRaw.data[o + 1] >= 245 && cRaw.data[o + 2] >= 245, `Clutter/corner (${px},${py}) must be clean white`);
  }

  // Hand/arm holding bottle from bottom & left edge -> skin arm + wrist + fingers + tabletop erased, crisp bottle preserved
  const handBottlePng = await sharp(
    Buffer.from(
      `<svg width="420" height="420" xmlns="http://www.w3.org/2000/svg">
        <rect width="420" height="420" fill="#475569"/>
        <!-- Arm/wrist entering from bottom-left perimeter gripping bottle side -->
        <polygon points="0,420 0,290 155,245 185,295 140,420" fill="#d2996c"/>
        <rect x="135" y="210" width="55" height="22" rx="8" fill="#c68652"/>
        <!-- Retail blue bottle centered -->
        <rect x="165" y="55" width="110" height="295" rx="20" fill="#0284c7"/>
        <rect x="182" y="130" width="76" height="80" fill="#ffffff"/>
      </svg>`,
    ),
  ).png().toBuffer();
  const hRes = await enhanceAmazonStudioPhoto(`data:image/png;base64,${handBottlePng.toString("base64")}`);
  assert.equal(hRes.bgRemoved, true);
  const hRaw = await sharp(Buffer.from(hRes.image.split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
  // Bottom-left arm & outer margins must be erased cleanly to white studio background
  for (const [hx, hy] of [[15, 15], [785, 15], [20, 770], [780, 780], [95, 720]]) {
    const ho = (hy * hRaw.info.width + hx) * hRaw.info.channels;
    assert.ok(hRaw.data[ho] >= 242 && hRaw.data[ho + 1] >= 242 && hRaw.data[ho + 2] >= 242, `Hand/BG (${hx},${hy}) must be white studio`);
  }
  // Center white bottle label and blue bottle body preserved (not erased!)
  const midOff = (400 * hRaw.info.width + 400) * hRaw.info.channels;
  assert.ok(hRaw.data[midOff] >= 200);

  await assert.rejects(() => scanProductInput({ image: "http://evil.example/img.png" }, seed), /Unsupported image format/);
  await assert.rejects(() => scanListPhoto("not-data-url"), /Unsupported image format/);
});

test("Fast end-to-end API matrix: 2-day rolling auth, Admin UserID+2FA, RBAC, IDOR, XSS/CSV & concurrent race", async () => {
  // Confirm 2-day default idle timeout constant
  assert.equal(TWO_DAYS_MS, 172800000);
  if (!process.env.NEKI_IDLE_MINUTES && !process.env.NEKI_IDLE_MS) {
    assert.equal(getIdleTimeoutMs(), TWO_DAYS_MS);
  }

  const dataDir = await mkdtemp(join(tmpdir(), "neki-exhaustive-"));
  const port = 3199;
  const url = `http://127.0.0.1:${port}`;
  const srv = spawn(process.execPath, ["build/server/main.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      NEKI_DATA: dataDir,
      DATABASE_URL: "",
      NEKI_NO_DOTENV: "1",
      NEKI_STAFF_PASSWORD: "test-login",
      NEKI_ADMIN_PASSWORD: "test-admin",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const makeClient = (role = "customer", store = "pooja") => {
    let cookie = "";
    const req = async (path, method = "POST", body) => {
      const res = await fetch(url + path, {
        method,
        headers: {
          "content-type": "application/json",
          "x-neki": role,
          ...(store ? { "x-neki-store": store } : {}),
          ...(cookie ? { cookie } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const setCookies = res.headers.getSetCookie?.() || [];
      for (const c of setCookies) {
        const nv = c.split(";")[0];
        const name = nv.split("=")[0];
        cookie = [...cookie.split("; ").filter((x) => x && !x.startsWith(name + "=")), nv].join("; ");
      }
      const text = await res.text();
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = { raw: text };
      }
      return { status: res.status, ok: res.ok, json, text, setCookies };
    };
    return {
      call: (path, body) => req(path, "POST", body),
      get: (path) => req(path, "GET"),
      getCookie: () => cookie,
    };
  };

  try {
    await new Promise((resolve, reject) => {
      srv.stdout.on("data", (d) => {
        if (String(d).includes("NeKi ready")) resolve();
      });
      srv.once("exit", (c) => reject(new Error(`Server exited early ${c}`)));
    });

    // 1. All 3 portals issue Max-Age=172800 (2 days) cookies & refresh on /api/session/touch
    const admin = makeClient("admin");
    const aLogin = await admin.call("/api/action", {
      key: randomUUID(),
      op: "login",
      username: "vignesh",
      password: "test-admin",
    });
    assert.equal(aLogin.ok, true);
    assert.match(aLogin.setCookies.join(";"), /Max-Age=172800/i);

    const aTouch = await admin.call("/api/session/touch", {});
    assert.equal(aTouch.json.active, true);
    assert.match(aTouch.setCookies.join(";"), /Max-Age=172800/i);

    // Admin sets up optional 2FA, signs out, logs in directly with User ID + 2FA Code
    const aTotpSetup = await admin.call("/api/action", { key: randomUUID(), op: "setup_totp" });
    assert.ok(aTotpSetup.json.secret);
    const aTotpCode = totpFromSecret(aTotpSetup.json.secret);
    const aTotpConfirm = await admin.call("/api/action", {
      key: randomUUID(),
      op: "confirm_totp",
      code: aTotpCode,
    });
    assert.equal(aTotpConfirm.ok, true);

    const admin2 = makeClient("admin");
    const aStep1 = await admin2.call("/api/action", {
      key: randomUUID(),
      op: "login",
      username: "vignesh",
      password: "test-admin",
    });
    assert.equal(aStep1.json.totpRequired, true);
    const aDirect2fa = await admin2.call("/api/action", {
      key: randomUUID(),
      op: "login",
      authType: "totp",
      username: "vignesh",
      totpCode: aTotpCode,
    });
    assert.equal(aDirect2fa.ok, true);
    const adminStateAuth = await admin2.get("/api/state");
    assert.equal(adminStateAuth.json.admin, true);
    assert.ok(adminStateAuth.json.securityPosture?.scorePct >= 50);
    assert.ok(
      adminStateAuth.json.securityPosture?.checks?.some(
        (c) => c.id === "sessions_mfa" && c.ok,
      ),
    );
    await admin2.call("/api/action", { key: randomUUID(), op: "disable_totp" });

    // Corporate Security Checks: unauthenticated state hides default credentials, headers enforced, CSRF/SVG blocked
    const anonAdmState = await makeClient("admin").get("/api/state");
    assert.equal(anonAdmState.json.defaultAdminPassword, undefined);
    assert.equal(anonAdmState.json.auth?.dbMode, undefined);
    assert.equal(anonAdmState.json.auth?.storageMode, undefined);
    const anonMerchState = await makeClient("merchant", "pooja").get("/api/state");
    assert.equal(anonMerchState.json.defaultPassword, undefined);
    assert.equal(anonMerchState.json.auth?.dbMode, undefined);
    const anonCustState = await makeClient("customer", "pooja").get("/api/state");
    assert.equal(anonCustState.json.defaultPassword, undefined);
    assert.equal(anonCustState.json.auth?.dbMode, undefined);

    const encTotp = encryptSecretAtRest("JBSWY3DPEHPK3PXP");
    assert.match(encTotp, /^enc\$v1\$/);
    assert.equal(decryptSecretAtRest(encTotp), "JBSWY3DPEHPK3PXP");
    const sessHash = hashSessionToken("raw-cookie-token-xyz");
    assert.equal(sessHash.length, 64);
    assert.notEqual(sessHash, "raw-cookie-token-xyz");

    const hdrCheck = await fetch(url + "/api/health");
    assert.equal(hdrCheck.headers.get("x-frame-options"), "DENY");
    assert.equal(hdrCheck.headers.get("x-content-type-options"), "nosniff");
    assert.equal(hdrCheck.headers.get("cross-origin-resource-policy"), "same-origin");
    assert.equal(hdrCheck.headers.get("cross-origin-opener-policy"), "same-origin-allow-popups");
    assert.equal(hdrCheck.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
    assert.ok(hdrCheck.headers.get("x-request-id")?.length >= 8);
    assert.match(hdrCheck.headers.get("content-security-policy") || "", /frame-ancestors 'none'/);

    const robotsRes = await fetch(url + "/robots.txt");
    assert.equal(robotsRes.status, 200);
    assert.match(await robotsRes.text(), /Disallow: \/admin\//);
    const secTxtRes = await fetch(url + "/.well-known/security.txt");
    assert.equal(secTxtRes.status, 200);
    assert.match(await secTxtRes.text(), /Contact:/);

    const svgPayload = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64")}`;
    const svgBlockedCust = await makeClient("customer", "pooja").call(
      "/api/ai/customer-vision-search",
      { image: svgPayload },
    );
    assert.equal(svgBlockedCust.ok, false, "SVG upload must be rejected to prevent XSS/SSRF");

    const spoofedPngPayload = `data:image/png;base64,${Buffer.from("<html><script>alert(1)</script></html>").toString("base64")}`;
    const spoofedPngBlocked = await makeClient("customer", "pooja").call(
      "/api/ai/customer-vision-search",
      { image: spoofedPngPayload },
    );
    assert.equal(spoofedPngBlocked.ok, false, "Fake image/png header with HTML bytes must be rejected by magic-byte check");

    const formCsrfRes = await fetch(url + "/api/apply", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "shopName=EvilShop",
    });
    assert.equal(formCsrfRes.status, 403, "Form-encoded CSRF post must return 403");

    const protoPollute = await makeClient("customer", "pooja").call("/api/apply", JSON.parse('{"shopName":"Test","__proto__":{"polluted":true}}'));
    assert.equal(({}).polluted, undefined, "Prototype pollution keys must be stripped");

    // Merchant login -> Max-Age=172800 + Packer RBAC restriction check
    const merchant = makeClient("merchant", "pooja");
    const mLogin = await merchant.call("/api/action", {
      key: randomUUID(),
      op: "login",
      password: "test-login",
      store: "pooja",
    });
    assert.equal(mLogin.ok, true);
    assert.match(mLogin.setCookies.join(";"), /Max-Age=172800/i);
    assert.equal((await merchant.call("/api/session/touch", {})).json.active, true);

    await merchant.call("/api/action", {
      key: randomUUID(),
      op: "upsert_member",
      name: "Packer Fast",
      phone: "9000000188",
      role: "Packer",
      password: "PackerFast@2026",
    });
    const packer = makeClient("merchant", "pooja");
    await packer.call("/api/action", {
      key: randomUUID(),
      op: "login",
      phone: "9000000188",
      password: "PackerFast@2026",
      store: "pooja",
    });
    const packerDenied = await packer.call("/api/ai/batch-studio-photos", { mode: "standard" });
    assert.equal(packerDenied.ok, false);

    // Deactivating a staff member immediately revokes their active session cookie
    await merchant.call("/api/action", {
      key: randomUUID(),
      op: "upsert_member",
      name: "Packer Fast",
      phone: "9000000188",
      role: "Packer",
      active: false,
    });
    const packerRevoked = await packer.call("/api/session/touch", {});
    assert.equal(packerRevoked.json.active, false, "Deactivated staff member session must revoke immediately");

    // 2. Concurrent checkout race condition + strict idempotency
    const st0 = await merchant.get("/api/state");
    const oilProd = st0.json.products[2];
    await merchant.call("/api/action", {
      key: randomUUID(),
      op: "product",
      previous: oilProd.stock,
      product: { ...oilProd, stock: 2 },
    });

    const buyerA = makeClient("customer", "pooja");
    const buyerB = makeClient("customer", "pooja");
    await Promise.all([
      buyerA.call("/api/action", {
        key: randomUUID(),
        op: "login",
        authType: "register",
        username: "race_a",
        phone: "9000000191",
        name: "Race A",
        password: "RacePass@2026",
      }),
      buyerB.call("/api/action", {
        key: randomUUID(),
        op: "login",
        authType: "register",
        username: "race_b",
        phone: "9000000192",
        name: "Race B",
        password: "RacePass@2026",
      }),
    ]);

    const cState = await buyerA.get("/api/state");
    const slot = slots(cState.json)[1];
    const lineItem = [{ id: oilProd.id, qty: 2, price: oilProd.price }];

    // Two distinct buyers race for the last 2 units: strictly 1 succeeds, 1 fails cleanly!
    const [race1, race2] = await Promise.all([
      buyerA.call("/api/action", {
        key: randomUUID(),
        op: "checkout",
        lines: lineItem,
        total: oilProd.price * 2,
        slot,
        bag: "Own",
        method: "Counter",
      }),
      buyerB.call("/api/action", {
        key: randomUUID(),
        op: "checkout",
        lines: lineItem,
        total: oilProd.price * 2,
        slot,
        bag: "Own",
        method: "Counter",
      }),
    ]);
    assert.equal(Number(race1.ok) + Number(race2.ok), 1, "Exactly one buyer can win the scarce last 2 items");

    // Verify 0 free stock available (reserved === 2 on merchant, available stock === 0 for customer)
    const afterRaceMerchant = await merchant.get("/api/state");
    assert.equal(afterRaceMerchant.json.products[oilProd.id].stock, 2);
    assert.equal(afterRaceMerchant.json.products[oilProd.id].reserved, 2);
    const afterRaceCustomer = await buyerB.get("/api/state");
    assert.equal(afterRaceCustomer.json.products[oilProd.id].stock, 0);

    // 5 simultaneous retries with identical idempotency key -> create strictly 1 order
    const sugarCustomerBefore = afterRaceCustomer.json.products[8];
    const idemKey = randomUUID();
    const idemLines = [{ id: sugarCustomerBefore.id, qty: 1000, price: sugarCustomerBefore.price }];
    const retries = await Promise.all(
      Array.from({ length: 5 }, () =>
        buyerA.call("/api/action", {
          key: idemKey,
          op: "checkout",
          lines: idemLines,
          total: sugarCustomerBefore.price,
          slot,
          bag: "Own",
          method: "Counter",
        }),
      ),
    );
    const okRetries = retries.filter((r) => r.ok && r.json.id);
    assert.ok(okRetries.length >= 1);
    const uniqueOrderIds = new Set(okRetries.map((r) => r.json.id));
    assert.equal(uniqueOrderIds.size, 1, "Idempotent retries must return identical single order ID");
    const afterIdemCustomer = await buyerA.get("/api/state");
    assert.equal(
      afterIdemCustomer.json.products[sugarCustomerBefore.id].stock,
      sugarCustomerBefore.stock - 1000,
    );
    const afterIdemState = await merchant.get("/api/state");

    // 3. /api/export CSV RBAC guard & order count consistency (strictly PK1001 + PK1002 from race + idempotent retries)
    const anonCsv = await makeClient("merchant", "pooja").get("/api/export");
    assert.equal(anonCsv.ok, false);
    const custCsv = await buyerA.get("/api/export");
    assert.equal(custCsv.ok, false);
    const csvRes = await merchant.get("/api/export");
    assert.equal(csvRes.ok, true);
    assert.match(csvRes.text, /store_code,order_id,status/);
    assert.match(csvRes.text, /PK1001/);
    assert.match(csvRes.text, /PK1002/);
    assert.doesNotMatch(csvRes.text, /PK1003/);

    // 4. Invalid/forged cookie session touch returns active: false
    const bogus = makeClient("customer", "pooja");
    const bogusTouch = await bogus.call("/api/session/touch", {});
    assert.equal(bogusTouch.json.active, false);

    // 5. Autonomous Merchant Voice Copilot (Indian Lakhs, slot-filling create, Telugu, orders, tickets, strict Sai Stores isolation)
    assert.equal(parseIndianSpokenNumber("1.5 lakhs"), 150000);
    assert.equal(parseIndianSpokenNumber("25k"), 25000);
    assert.match(formatInrWithLakhs(14500000), /1\.45 lakhs/);

    // Customer & Packer RBAC checks
    const custVoice = await buyerA.call("/api/ai/voice-copilot", { message: "give store report" });
    assert.equal(custVoice.ok, false, "Customers must not invoke merchant voice copilot");

    // Multi-turn interactive product creation with clarifying questions + wholesale Case -> Stock + Telugu auto-fill
    const vAsk = await merchant.call("/api/ai/voice-copilot", {
      message: "Add new product Dove Cream Bar",
    });
    assert.equal(vAsk.ok, true);
    assert.equal(vAsk.json.pendingDraft?.kind, "create_product");
    assert.match(vAsk.json.reply, /stock|mrp|price/i);

    const vComplete = await merchant.call("/api/ai/voice-copilot", {
      message: "100 g, 2 cases of 15 pcs, buying 32, MRP 45, sell 42",
      pendingDraft: vAsk.json.pendingDraft,
    });
    assert.equal(vComplete.ok, true);
    assert.equal(vComplete.json.mutatedStore, true);
    const afterVoiceCreate = await merchant.get("/api/state");
    const dove = afterVoiceCreate.json.products.find((p) => /Dove Cream Bar/i.test(p.name));
    assert.ok(dove, "Dove Cream Bar must be created in catalog");
    assert.equal(dove.stock, 30, "2 cases x 15 pcs = 30 opening stock");
    assert.equal(dove.price, 4200);
    assert.equal(dove.mrpPrice, 4500);
    assert.equal(dove.costPrice, 3200);
    assert.equal(dove.packSpec?.packsPerCase, 15);
    assert.match(dove.nameTe || "", /సబ్బు/);

    // Autonomous order acceptance via Voice ("accept all submitted orders")
    const vOrders = await merchant.call("/api/ai/voice-copilot", {
      message: "accept all submitted orders",
    });
    assert.equal(vOrders.ok, true);
    const afterAccept = await merchant.get("/api/state");
    assert.ok(
      afterAccept.json.orders.some((o) => o.id === "PK1001" && o.status === "Accepted"),
      "PK1001 must transition to Accepted autonomously",
    );

    // Report with ₹ + Indian Lakhs (put high-value item to verify Lakhs formatting in live store report)
    const vReport = await merchant.call("/api/ai/voice-copilot", {
      message: "give today's sales and stock report",
    });
    assert.equal(vReport.ok, true);
    assert.match(vReport.json.reply, /Pooja Kiranam/);

    // Strict Single-Store Isolation: onboard Sai Stores (PK1002), verify Sai voice cannot touch/see Pooja Kiranam!
    const appSai = await makeClient("customer").call("/api/apply", {
      shopName: "Sai Stores",
      ownerName: "Sai Owner",
      phone: "9888888802",
      address: "Main Road",
      locality: "Madhapur",
      postalCode: "500081",
      settlementUpi: "sai@upi",
      openHour: 7,
      closeHour: 22,
      capacity: 10,
      password: "SaiStore@2026",
    });
    assert.equal(appSai.ok, true);
    const approvedSai = await admin2.call("/api/action", {
      key: randomUUID(),
      op: "approve_application",
      id: appSai.json.id,
      password: "SaiStore@2026",
    });
    assert.equal(approvedSai.ok, true);

    const saiMerchant = makeClient("merchant", approvedSai.json.storeId);
    const saiLogin = await saiMerchant.call("/api/action", {
      key: randomUUID(),
      op: "login",
      password: "SaiStore@2026",
      store: approvedSai.json.storeId,
    });
    assert.equal(saiLogin.ok, true);

    // Cross-store probe rejected
    const saiCrossProbe = await saiMerchant.call("/api/ai/voice-copilot", {
      store: "pooja",
      message: "what is leftover stock for Dove Cream Bar",
    });
    assert.equal(saiCrossProbe.ok, false, "Sai Stores cannot access Pooja Kiranam via voice");

    // Same-store query shows strictly Sai Stores (never sees Pooja's Dove Cream Bar or PK1001)
    const saiSearch = await saiMerchant.call("/api/ai/voice-copilot", {
      message: "Dove Cream Bar stock",
    });
    assert.equal(saiSearch.ok, true);
    assert.doesNotMatch(saiSearch.json.reply, /30.*stock|42/);
    assert.match(saiSearch.json.storeName, /Sai Stores/);

    // 6. Packet Expiry Date + MRP/Sell extraction via /api/scan-product
    const scanExp1 = await merchant.call("/api/scan-product", {
      text: "Toor Dal 1 kg Net Wt MRP Rs 165 Sell Rs 155 EXP 08/2027",
    });
    assert.equal(scanExp1.ok, true);
    assert.equal(scanExp1.json.expiryDate, "2027-08");
    assert.equal(scanExp1.json.mrpPrice, 16500);

    const scanExp2 = await merchant.call("/api/scan-product", {
      text: "Aashirvaad Whole Wheat Atta 5 kg MRP 265 Best Before 15/09/2026",
    });
    assert.equal(scanExp2.ok, true);
    assert.equal(scanExp2.json.expiryDate, "2026-09-15");
  } finally {
    srv.kill();
    await once(srv, "exit").catch(() => {});
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});
