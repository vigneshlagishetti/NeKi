import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import QRCode from "qrcode";

const port = 3199;
const url = `http://127.0.0.1:${port}`;
const root = await mkdtemp(join(tmpdir(), "neki-camera-all-"));

async function startServer(dbName = "cam") {
  const server = spawn(process.execPath, ["server/launch.mjs"], {
    env: {
      ...process.env,
      NEKI_NO_DOTENV: "1",
      DATABASE_URL: "",
      SUPABASE_URL: "",
      SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      R2_ACCOUNT_ID: "",
      PORT: String(port),
      NEKI_DATA: join(root, dbName),
      NEKI_STAFF_PASSWORD: "test-login",
      NEKI_ADMIN_PASSWORD: "test-admin",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((ok, fail) => {
    server.stdout.on("data", (d) => {
      if (String(d).includes("NeKi ready")) ok();
    });
    server.once("exit", (c) => fail(Error("API failed " + c)));
  });
  return server;
}

function makeClient(role = "customer", store = "pooja") {
  let cookie = "";
  const call = async (opUrl, body, expectOk = true) => {
    const res = await fetch(url + opUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-neki": role,
        ...(store ? { "x-neki-store": store } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie?.() || []) {
      const nv = c.split(";")[0];
      const name = nv.split("=")[0];
      const rest = cookie
        .split("; ")
        .filter((x) => x && !x.startsWith(name + "="));
      cookie = [...rest, nv].join("; ");
    }
    const text = await res.text();
    let json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (expectOk && !res.ok) {
      throw new Error(`HTTP ${res.status} on ${opUrl}: ${text}`);
    }
    return { status: res.status, ok: res.ok, json };
  };
  return { call };
}

async function renderPacketPng({
  w = 560,
  h = 180,
  bg = "#ffffff",
  fg = "#000000",
  line1,
  line2 = "",
  rotate = 0,
}) {
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="${bg}"/>
    <text x="24" y="${Math.round(h * 0.42)}" font-size="30" font-weight="bold" font-family="Arial" fill="${fg}">${line1}</text>
    ${line2 ? `<text x="24" y="${Math.round(h * 0.78)}" font-size="25" font-weight="bold" font-family="Arial" fill="${fg}">${line2}</text>` : ""}
  </svg>`;
  let pipe = sharp(Buffer.from(svg));
  if (rotate) pipe = pipe.rotate(rotate);
  return pipe.png().toBuffer();
}

test("All camera & scanner routes: headers, RBAC guards, multi-angle 360, QR, product types, bill OCR, and throughput", async () => {
  const srv = await startServer("routes-api");
  try {
    // 1. All portal HTML routes advertise camera=(self) & microphone=(self) Permissions-Policy
    for (const path of ["/", "/login", "/merchant", "/admin", "/apply"]) {
      const resp = await fetch(url + path);
      assert.equal(resp.status, 200, `GET ${path} should return 200`);
      const pp = resp.headers.get("permissions-policy") || "";
      assert.match(pp, /camera=\(self\)/, `${path} missing camera=(self)`);
      assert.match(pp, /microphone=\(self\)/, `${path} missing microphone=(self)`);
    }

    // 2. Auth & RBAC enforcement on POST /api/scan-product
    const anonScan = await makeClient("merchant").call(
      "/api/scan-product",
      { text: "VIM BAR SOAP MRP Rs 5" },
      false,
    );
    assert.equal(anonScan.ok, false, "Unauthenticated scan-product must fail");

    const owner = makeClient("merchant");
    await owner.call("/api/action", {
      key: randomUUID(),
      op: "login",
      password: "test-login",
      store: "pooja",
    });

    // Add Packer staff account and verify Packer cannot call Owner/Manager-only scan-product
    await owner.call("/api/action", {
      key: randomUUID(),
      op: "upsert_member",
      name: "Packer One",
      phone: "9000000051",
      role: "Packer",
      password: "PackerPass@2026",
    });
    const packer = makeClient("merchant");
    await packer.call("/api/action", {
      key: randomUUID(),
      op: "login",
      phone: "9000000051",
      password: "PackerPass@2026",
      store: "pooja",
    });
    const packerScan = await packer.call(
      "/api/scan-product",
      { text: "VIM BAR SOAP MRP Rs 5" },
      false,
    );
    assert.equal(packerScan.ok, false, "Packer must be rejected on scan-product");
    assert.match(packerScan.json.message || "", /Owner or Manager/i);

    // Customer cannot call merchant scan-product either
    const customer = makeClient("customer");
    await customer.call("/api/action", {
      key: randomUUID(),
      op: "login",
      authType: "register",
      username: "cam_api_cust",
      phone: "9000000052",
      name: "Cam Api Cust",
      password: "CustPass@2026",
    });
    const custScan = await customer.call(
      "/api/scan-product",
      { text: "Lux Soap" },
      false,
    );
    assert.equal(custScan.ok, false, "Customer must not invoke merchant scan-product");

    // 3. Invalid & blank payloads fail gracefully
    const badFormat = await owner.call(
      "/api/scan-product",
      { image: "not-a-valid-data-url" },
      false,
    );
    assert.equal(badFormat.status, 400);

    const blankImg = await sharp({
      create: {
        width: 320,
        height: 200,
        channels: 3,
        background: { r: 245, g: 245, b: 245 },
      },
    })
      .jpeg({ quality: 75 })
      .toBuffer();
    const blankRes = await owner.call("/api/scan-product", {
      image: `data:image/jpeg;base64,${blankImg.toString("base64")}`,
      fast: true,
    });
    assert.equal(blankRes.json.confident, false);
    assert.equal(blankRes.json.name, "");

    // 3b. Noisy packet glare / partial punctuation in photo still parses clean product name + weight/price
    const noisyImg = await renderPacketPng({
      line1: "| ORGANIC FOXTAIL MILLET ~",
      line2: "500 g MRP Rs 95 '",
    });
    const noisyTextRes = await owner.call("/api/scan-product", {
      image: `data:image/png;base64,${noisyImg.toString("base64")}`,
    });
    assert.equal(noisyTextRes.json.confident, true);
    assert.match(noisyTextRes.json.name, /Organic Foxtail Millet/i);
    assert.equal(noisyTextRes.json.unit, "500 g");
    assert.equal(noisyTextRes.json.price, 9500);

    // 4. Synchronous QR code decode inside camera image matches catalog barcode cleanly
    const barcodeTarget = "8901234500999";
    await owner.call("/api/action", {
      key: randomUUID(),
      op: "product",
      previous: 0,
      product: {
        id: -1,
        name: "Bajaj Almond Drops",
        productType: "Hair Oil",
        unit: "200 ml",
        price: 13500,
        stock: 8,
        cat: 5,
        aliases: "almond oil hair",
        barcode: barcodeTarget,
        active: true,
      },
    });
    const qrPng = await QRCode.toBuffer(barcodeTarget, { width: 260, margin: 2 });
    const qrT0 = performance.now();
    const qrRes = await owner.call("/api/scan-product", {
      image: `data:image/png;base64,${qrPng.toString("base64")}`,
      fast: true,
    });
    const qrElapsedMs = performance.now() - qrT0;
    assert.equal(qrRes.json.name, "Bajaj Almond Drops");
    assert.equal(qrRes.json.productType, "Hair Oil");
    assert.equal(qrRes.json.barcode, barcodeTarget);
    assert.equal(qrRes.json.engine, "Instant Barcode AI Match");
    assert.ok(qrElapsedMs < 1500, `QR decode took too long: ${qrElapsedMs}ms`);

    // 5. All productType classifications & rotations (90/180/270 + fast live + multi-side 360)
    // Add Vim Bar 75g to catalog first and verify Vim Liquid 500ml does NOT mismatch it!
    await owner.call("/api/action", {
      key: randomUUID(),
      op: "product",
      previous: 0,
      product: {
        id: -1,
        name: "Vim soap",
        productType: "Dishwash Bar",
        unit: "75 g",
        price: 500,
        stock: 20,
        cat: 5,
        aliases: "vim bar dishwash soap",
        active: true,
      },
    });
    const vimLiqPng = await renderPacketPng({
      line1: "VIM DISHWASH LIQUID",
      line2: "500 ml MRP Rs 105",
      rotate: 90,
    });
    const vimLiqRes = await owner.call("/api/scan-product", {
      image: `data:image/png;base64,${vimLiqPng.toString("base64")}`,
      fast: true,
    });
    assert.equal(vimLiqRes.json.productType, "Dishwash Liquid");
    assert.equal(vimLiqRes.json.matchedProductId, undefined, "Vim Liquid 500 ml must not falsely match Vim soap 75 g");
    assert.equal(vimLiqRes.json.price, 10500);
    assert.match(vimLiqRes.json.unit, /500\s*ml/i);

    const softTouchPng = await renderPacketPng({
      line1: "SOFT TOUCH FABRIC LIQUID",
      line2: "500 ml Buy 2 at Rs 150",
      rotate: 270,
    });
    const softRes = await owner.call("/api/scan-product", {
      image: `data:image/png;base64,${softTouchPng.toString("base64")}`,
      fast: true,
    });
    assert.equal(softRes.json.productType, "Fabric Liquid");
    assert.match(softRes.json.promoText || "", /buy 2 at rs 150/i);
    assert.equal(softRes.json.sceneKind, "product");

    // Invoice / Tax Bill detection suggests Dealer Receipt workflow
    const invScene = await owner.call("/api/scan-product", {
      text: "TAX INVOICE GSTIN 36AABCU9603R1ZM GRAND TOTAL 4500",
    });
    assert.equal(invScene.json.sceneKind, "receipt");
    assert.equal(invScene.json.suggestedAction, "scan_receipt");

    // 360-degree multi-side fusion (3 separate side angles)
    const pFront = await renderPacketPng({ line1: "PARACHUTE HAIR OIL", line2: "100% Pure" });
    const pSide = await renderPacketPng({ line1: "Net Volume", line2: "600 ml" });
    const pBack = await renderPacketPng({ line1: "MRP Rs 215", line2: "8901088136914" });
    const multiRes = await owner.call("/api/scan-product", {
      images: [pFront, pSide, pBack].map(
        (b) => `data:image/png;base64,${b.toString("base64")}`,
      ),
      fast: false,
    });
    assert.equal(multiRes.json.confident, true);
    assert.equal(multiRes.json.productType, "Hair Oil");
    assert.match(multiRes.json.unit, /600\s*ml/i);
    assert.equal(multiRes.json.price, 21500);
    assert.equal(multiRes.json.barcode, "8901088136914");

    // 6. High-frequency live polling burst (30 rapid calls must NOT hit 429 limit)
    for (let i = 0; i < 30; i++) {
      const burst = await owner.call(
        "/api/scan-product",
        { barcode: barcodeTarget, fast: true },
        false,
      );
      assert.equal(burst.status, 201, `Burst call #${i} was blocked: ${burst.status}`);
    }

    // 7. POST /api/scan-list in both "list" & "dealer_bill" modes
    const billPng = await renderPacketPng({
      w: 680,
      h: 210,
      line1: "Sunflower oil 1 case (12 pcs) rate 165",
      line2: "Bajaj Almond Drops 6 pcs MRP 135",
    });
    const billScan = await owner.call("/api/scan-list", {
      image: `data:image/png;base64,${billPng.toString("base64")}`,
      mode: "dealer_bill",
    });
    assert.match(billScan.json.text || "", /sunflower oil/i);
    assert.match(billScan.json.text || "", /165/);
    assert.match(billScan.json.text || "", /12/);

    // 8. POST /api/ai/studio-photo (Amazon white background cutout + RBAC guard)
    const tablePhotoSvg = Buffer.from(
      `<svg width="400" height="400" xmlns="http://www.w3.org/2000/svg">
        <rect width="400" height="400" fill="#b45309"/>
        <rect x="110" y="70" width="180" height="260" rx="14" fill="#1d4ed8"/>
        <text x="200" y="210" font-size="24" font-weight="bold" fill="#ffffff" text-anchor="middle" font-family="Arial">PARACHUTE</text>
      </svg>`,
    );
    const tablePhotoPng = await sharp(tablePhotoSvg).png().toBuffer();
    const tableDataUrl = `data:image/png;base64,${tablePhotoPng.toString("base64")}`;

    const custStudio = await customer.call(
      "/api/ai/studio-photo",
      { image: tableDataUrl },
      false,
    );
    assert.equal(custStudio.ok, false, "Customer must not call studio-photo");

    const studioRes = await owner.call("/api/ai/studio-photo", {
      image: tableDataUrl,
    });
    assert.equal(studioRes.ok, true, "Merchant studio-photo must succeed");
    assert.equal(studioRes.json.bgRemoved, true);
    assert.match(studioRes.json.image || "", /^data:image\/jpeg;base64,/);
    const outBuf = Buffer.from(studioRes.json.image.split(",")[1], "base64");
    const outPixels = await sharp(outBuf).raw().toBuffer({ resolveWithObject: true });
    const tlIdx = 0; // (0, 0) top-left corner must now be pure white studio #FFFFFF
    assert.ok(
      outPixels.data[tlIdx] >= 245 &&
        outPixels.data[tlIdx + 1] >= 245 &&
        outPixels.data[tlIdx + 2] >= 245,
      `Expected pure white corner after BG removal, got rgb(${outPixels.data[tlIdx]},${outPixels.data[tlIdx + 1]},${outPixels.data[tlIdx + 2]})`,
    );
    // Center product pixel remains intact blue bottle
    const midIdx = (400 * outPixels.info.width + 400) * outPixels.info.channels;
    assert.ok(
      outPixels.data[midIdx + 2] > outPixels.data[midIdx],
      "Center product blue bottle pixel must remain preserved",
    );

    // 9. POST /api/ai/batch-studio-photos converts saved custom store photos to white-BG Amazon look
    const stInit = await (await fetch(`${url}/api/state`)).json();
    const firstProd = stInit.products[0];
    await owner.call("/api/action", {
      key: randomUUID(),
      op: "product",
      previous: firstProd.stock,
      photo: tableDataUrl,
      product: firstProd,
    });
    const batchRes = await owner.call("/api/ai/batch-studio-photos", {
      mode: "standard",
    });
    assert.equal(batchRes.ok, true, "Batch studio cleanup must succeed");
    assert.ok(batchRes.json.updatedCount >= 1, "At least 1 custom product photo updated");
    const savedWebpResp = await fetch(`${url}/api/product-photo/pooja/${firstProd.id}`);
    assert.equal(savedWebpResp.ok, true);
    const savedWebpBuf = Buffer.from(await savedWebpResp.arrayBuffer());
    const savedPixels = await sharp(savedWebpBuf).raw().toBuffer({ resolveWithObject: true });
    assert.ok(
      savedPixels.data[0] >= 245 && savedPixels.data[1] >= 245 && savedPixels.data[2] >= 245,
      "Batch-converted product photo corner must be studio white #FFFFFF",
    );

    // 10. Edge cases: transparent PNG, blank image, corrupted/bad MIME, Packer RBAC on batch-studio-photos
    const alphaPng = await sharp(
      Buffer.from(
        `<svg width="240" height="240" xmlns="http://www.w3.org/2000/svg"><rect x="70" y="40" width="100" height="160" fill="#16a34a"/></svg>`,
      ),
    )
      .png()
      .toBuffer();
    const alphaStudio = await owner.call("/api/ai/studio-photo", {
      image: `data:image/png;base64,${alphaPng.toString("base64")}`,
    });
    assert.equal(alphaStudio.ok, true);
    const alphaBuf = Buffer.from(alphaStudio.json.image.split(",")[1], "base64");
    const alphaPx = await sharp(alphaBuf).raw().toBuffer({ resolveWithObject: true });
    assert.ok(
      alphaPx.data[0] >= 245 && alphaPx.data[1] >= 245 && alphaPx.data[2] >= 245,
      "Transparent PNG corners must flatten & render pure white #FFFFFF, never black",
    );

    const tinyBlankPng = await sharp({
      create: { width: 80, height: 80, channels: 3, background: { r: 240, g: 240, b: 240 } },
    })
      .png()
      .toBuffer();
    const blankStudioRes = await owner.call("/api/ai/studio-photo", {
      image: `data:image/png;base64,${tinyBlankPng.toString("base64")}`,
      mode: "ai_pro",
    });
    assert.equal(blankStudioRes.ok, true, "Blank uniform photo must degrade cleanly without crash");

    const badStudio = await owner.call(
      "/api/ai/studio-photo",
      { image: "not-a-valid-image" },
      false,
    );
    assert.equal(badStudio.ok, false);

    const custBatch = await customer.call(
      "/api/ai/batch-studio-photos",
      { mode: "standard" },
      false,
    );
    assert.equal(custBatch.ok, false, "Customer must not invoke batch-studio-photos");

    // 7. Customer Visual Product Search (sanitized active SKUs only; zero cost/rule leakage)
    await owner.call("/api/action", {
      key: randomUUID(),
      op: "bulk_reprice",
      updates: [{ id: 2, price: 14500, costPrice: 12900, reason: "Test cost privacy" }],
    });
    const custPng = await renderPacketPng({
      line1: "SUNFLOWER OIL",
      line2: "1 L MRP Rs 145",
    });
    const custVision = await makeClient("customer").call("/api/ai/customer-vision-search", {
      store: "pooja",
      image: `data:image/png;base64,${custPng.toString("base64")}`,
    });
    assert.equal(custVision.ok, true);
    assert.ok(
      custVision.json.matchedProducts?.some((p) => /Sunflower oil/i.test(p.name)),
      "Customer visual search should match Sunflower oil",
    );
    for (const mp of custVision.json.matchedProducts || []) {
      assert.equal(mp.costPrice, undefined, "Must never expose dealer cost to shoppers");
      assert.equal(mp.pricingRule, undefined, "Must never expose pricingRule to shoppers");
      assert.equal(mp.mrpHistory, undefined, "Must never expose mrpHistory to shoppers");
    }
  } finally {
    srv.kill();
    await once(srv, "exit");
  }
});

test("Real-time AI Camera, 360 Sweep, ProductPhotoPicker, Vision Search, Dealer Receipt +Stock & Pickup QR Scanner in Chrome", async () => {
  const srv = await startServer("routes-browser");
  let browser;
  const pageErrors = [];
  try {
    browser = await chromium.launch({
      channel: process.env.NEKI_BROWSER || "chrome",
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    });
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      permissions: ["camera", "microphone"],
    });

    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => pageErrors.push(String(e)));

    // Sign in Merchant on mobile 375px
    await page.goto(url + "/merchant");
    await page.getByLabel("Password").fill("test-login");
    await page.getByRole("button", { name: "Open dashboard" }).click();

    // Inject a realistic dynamic product-label canvas video stream on getUserMedia
    // so live continuous scanning reads real packet text directly from the <video> stream!
    await page.addInitScript(() => {
      const origGUM = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (constraints && constraints.video) {
          const canvas = document.createElement("canvas");
          canvas.width = 640;
          canvas.height = 480;
          const ctx = canvas.getContext("2d");
          const draw = () => {
            if (!ctx) return;
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, 640, 480);
            ctx.fillStyle = "#000000";
            ctx.font = "bold 38px Arial";
            ctx.fillText("LUX BATH SOAP", 110, 190);
            ctx.font = "bold 30px Arial";
            ctx.fillText("100 g   MRP Rs 38", 110, 265);
          };
          draw();
          window.setInterval(draw, 120);
          return canvas.captureStream(15);
        }
        return origGUM ? origGUM(constraints) : new MediaStream();
      };
    });
    await page.reload();
    await page.getByRole("button", { name: "Inventory" }).click();

    // A. Real-Time Continuous AI Camera -> live HUD overlay detects "Lux Bath Soap" automatically!
    await page.getByRole("button", { name: /Scan packet \/ Photo/i }).click();
    const scanDialog = page.getByRole("dialog", { name: /Scan packet to add stock/i });
    await scanDialog.waitFor();
    await scanDialog.getByRole("button", { name: "Use live camera" }).click();

    // Verify Live AI HUD card detects directly off live camera stream BEFORE closing camera
    const liveCard = scanDialog.locator(".ai-cam-live-card");
    await liveCard.waitFor({ timeout: 10000 });
    await liveCard.locator("b").getByText(/Lux Bath Soap/i).waitFor();
    await liveCard.locator("small").getByText(/Bath Soap/i).waitFor();
    await liveCard.getByRole("button", { name: /Use & Lock/i }).click();

    // Preview captured & form prefilled
    await scanDialog.locator('img[alt="Scanned packet"]').waitFor();
    assert.match(await scanDialog.getByLabel("Product name").inputValue(), /Lux/i);
    assert.equal(await scanDialog.getByLabel("Price in ₹").inputValue(), "38");
    await scanDialog.getByLabel(/Opening stock qty/i).fill("15");
    await scanDialog.getByRole("button", { name: "Add to stock" }).click();
    await scanDialog.waitFor({ state: "detached" });

    const luxCard = page.locator(".inv-card").filter({ hasText: /Lux Bath Soap/i });
    await luxCard.waitFor();
    await luxCard.getByText("Bath Soap", { exact: true }).waitFor();
    const luxPhoto = luxCard.locator("img[src*='/api/product-photo/']");
    await luxPhoto.waitFor();

    // B. 360° Multi-Side Sweep & Vinsa Person Telemetry Detection in Chrome
    await page.getByRole("button", { name: /Scan packet \/ Photo/i }).click();
    const dialog360 = page.getByRole("dialog", { name: /Scan packet to add stock/i });
    await dialog360.waitFor();
    // Toggle Vinsa voice announcements on & verify accessible toggle
    await page.evaluate(() => {
      // Simulate blank scene with a face detected for Vinsa Person HUD test
      const origGUM = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      (window).FaceDetector = class {
        async detect() {
          return [{ boundingBox: { x: 100, y: 100, width: 120, height: 120 } }];
        }
      };
      navigator.mediaDevices.getUserMedia = async (c) => {
        if (c?.video) {
          const cv = document.createElement("canvas");
          cv.width = 320;
          cv.height = 240;
          const cx = cv.getContext("2d");
          if (cx) {
            cx.fillStyle = "#e2e8f0";
            cx.fillRect(0, 0, 320, 240);
          }
          return cv.captureStream(15);
        }
        return origGUM(c);
      };
    });
    await dialog360.getByRole("button", { name: "Use live camera" }).click();
    await dialog360.getByRole("button", { name: /Enable Vinsa voice/i }).click();
    await dialog360.locator(".ai-cam-live-card .vinsa-badge.kind-person").waitFor({ timeout: 10000 });
    await dialog360.getByRole("button", { name: /360° Multi-Side/i }).click();
    // 4 human-paced angles captured & thumbnails rendered (can also tap Snap Side Now / Finish)
    await dialog360.locator('img[alt="Side 2"]').waitFor({ timeout: 8000 });
    await dialog360.locator('img[alt="Side 4"]').waitFor({ timeout: 12000 });
    // Closes camera cleanly after sweep finishes, generates clean Amazon studio photo from front frame, and scans all 4 sides
    await dialog360.locator('img[alt="Scanned packet"]').waitFor();
    await dialog360.locator('img[alt="Main product studio preview"]').waitFor();
    // Can still upload an alternate dedicated Main Product Photo -> auto Amazon studio preview -> remove cleanly
    const cleanMainPng = await renderPacketPng({
      w: 320,
      h: 320,
      bg: "#9a3412",
      fg: "#ffffff",
      line1: "ATTA",
      line2: "5 KG",
    });
    await dialog360
      .locator(".studio-photo-box label")
      .filter({ hasText: /Upload Main Photo/i })
      .locator("input[type='file']")
      .setInputFiles({
        name: "clean-main.png",
        mimeType: "image/png",
        buffer: cleanMainPng,
      });
    await dialog360.locator('img[alt="Main product studio preview"]').waitFor();
    await dialog360.getByRole("button", { name: "Remove photo" }).click();
    await dialog360.locator('img[alt="Main product studio preview"]').waitFor({ state: "detached" });
    await dialog360.getByRole("button", { name: "Close" }).click();

    // C. ProductPhotoPicker in Edit Modal (Capture -> Snap photo -> Save -> Remove custom photo)
    await luxCard.getByRole("button", { name: "Edit" }).click();
    const editDialog = page.getByRole("dialog", { name: "Product details" });
    await editDialog.getByRole("button", { name: "Remove custom photo" }).click();
    await editDialog.getByRole("button", { name: /Save product/i }).click();
    await luxPhoto.waitFor({ state: "detached" });

    await luxCard.getByRole("button", { name: "Edit" }).click();
    await editDialog.getByRole("button", { name: "Capture with camera" }).click();
    await editDialog.locator("video").waitFor();
    await editDialog.getByRole("button", { name: "Snap photo" }).click();
    await editDialog.getByRole("button", { name: /Save product/i }).click();
    await luxPhoto.waitFor();

    // D. UnifiedInventoryBar AI Vision quick-find button
    const searchLuxPng = await renderPacketPng({
      line1: "LUX BATH SOAP",
      line2: "100 g MRP Rs 38",
    });
    const visionInput = page.locator(".inv-vision-btn input[type='file']");
    await visionInput.setInputFiles({
      name: "find-lux.png",
      mimeType: "image/png",
      buffer: searchLuxPng,
    });
    await page.getByText(/AI Vision.*matched Lux Bath Soap/i).waitFor();
    await page.locator('.inv-search-row input[type="search"]').fill("");

    // E. Scan Dealer Receipt (+Stock) -> Case expansion (1 case 12 pcs -> +12 extra on Sunflower oil)
    await page.getByRole("button", { name: /Scan Dealer Receipt/i }).click();
    const deskDialog = page.getByRole("dialog", { name: "Daily Rate & Margin Desk" });
    await deskDialog.waitFor();
    const receiptPng = await renderPacketPng({
      w: 680,
      h: 210,
      line1: "Sunflower oil 1 case (12 pcs) rate 165",
    });
    await deskDialog
      .locator("label")
      .filter({ hasText: /Scan Dealer Bill/i })
      .locator("input[type='file']")
      .setInputFiles({
        name: "dealer-bill.png",
        mimeType: "image/png",
        buffer: receiptPng,
      });
    await deskDialog.getByText(/Add extra stock to inventory/i).waitFor({ timeout: 10000 });
    await deskDialog.getByText(/30 \+ 12 = 42/i).waitFor();
    await deskDialog.getByRole("button", { name: /Apply 1 Selected Update/i }).click();
    await deskDialog.waitFor({ state: "detached" });

    // Confirm Sunflower oil stock jumped from 30 -> 42
    await page
      .locator(".inv-card")
      .filter({ hasText: "Sunflower oil" })
      .getByText(/42 stock/i)
      .waitFor();

    // F. Orders tab -> Pickup QR <Scanner> starts video cleanly & stops cleanly
    const custPage = await context.newPage();
    custPage.setDefaultTimeout(12000);
    await custPage.request.post(url + "/api/action", {
      headers: { "x-neki": "customer" },
      data: {
        key: randomUUID(),
        op: "login",
        authType: "register",
        username: "qr_shopper",
        phone: "9000000059",
        name: "QR Shopper",
        password: "QrPass@2026",
      },
    });
    const stRes = await (
      await custPage.request.get(url + "/api/state", {
        headers: { "x-neki": "customer", "x-neki-store": "pooja" },
      })
    ).json();
    const slot = (await import("../build/server/shop.js")).slots(stRes)[2];
    const chkRes = await custPage.request.post(url + "/api/action", {
      headers: { "x-neki": "customer", "x-neki-store": "pooja" },
      data: {
        key: randomUUID(),
        op: "checkout",
        lines: [{ id: 2, qty: 1, price: stRes.products[2].price }],
        total: stRes.products[2].price,
        slot,
        bag: "Own",
        method: "Counter",
      },
    });
    assert.ok(chkRes.ok(), `checkout failed: ${await chkRes.text()}`);

    await page.getByRole("button", { name: "Queue" }).click();
    const qrOrderCard = page.locator(".ticket-card, article").filter({ hasText: "QR Shopper" }).first();
    await qrOrderCard.waitFor();
    await qrOrderCard.getByRole("button", { name: "Accept" }).click();
    await qrOrderCard.getByRole("button", { name: "Pack" }).click();
    await qrOrderCard.getByRole("button", { name: "Mark ready" }).click();
    await qrOrderCard.getByRole("button", { name: /Scan pickup QR/i }).click();
    await page.locator("video").waitFor();
    await page.waitForFunction(() => {
      const v = document.querySelector("video");
      return Boolean(v && v.readyState >= 2 && v.videoWidth > 0);
    });
    await qrOrderCard.getByRole("button", { name: /Stop scanner/i }).click();

    // G. Customer Portal Visual Packet Search on mobile 375px viewport (0px horizontal overflow)
    await custPage.goto(url + "/");
    const custVisInput = custPage.locator(".search-vision-btn input[type='file']");
    await custVisInput.waitFor({ state: "attached" });
    await custVisInput.setInputFiles({
      name: "cust-lux.png",
      mimeType: "image/png",
      buffer: searchLuxPng,
    });
    await custPage.getByText(/Vinsa Visual Shop/i).waitFor({ timeout: 10000 });
    await custPage.getByRole("button", { name: /Add 1 matched to basket/i }).waitFor();
    const custOverflow = await custPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.equal(custOverflow, 0, "Customer 375px header with camera vision icon must not overflow");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.equal(overflow, 0, "Merchant mobile viewport must not overflow after all camera flows");
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
  } finally {
    await browser?.close();
    srv.kill();
    await once(srv, "exit");
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});
