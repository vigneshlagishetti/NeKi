import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { canStaffPerform } from "../build/server/shop.js";

const url = "http://127.0.0.1:3197";
const root = await mkdtemp(join(tmpdir(), "neki-platform-"));

async function start(database = "platform") {
  const server = spawn(process.execPath, ["server/launch.mjs"], {
    env: {
      ...process.env,
      PORT: "3197",
      NEKI_DATA: join(root, database),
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

function client(role = "customer", store = "") {
  let cookie = "";
  const headers = {
    "content-type": "application/json",
    "x-neki": role,
    ...(store ? { "x-neki-store": store } : {}),
  };
  const call = async (data, fail = false, overrideStore) => {
    const reqHeaders = {
      ...headers,
      cookie,
      ...(overrideStore ? { "x-neki-store": overrideStore } : {}),
    };
    const r = await fetch(url + "/api/action", {
      headers: reqHeaders,
      method: "POST",
      body: JSON.stringify({ key: randomUUID(), ...data }),
    });
    const d = await r.json();
    assert.equal(r.ok, !fail, JSON.stringify(d));
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    return d;
  };
  return {
    call,
    state: async (overrideStore) => {
      const r = await fetch(
        url +
          "/api/state" +
          (overrideStore ? "?store=" + encodeURIComponent(overrideStore) : ""),
        { headers: { ...headers, cookie } },
      );
      const d = await r.json();
      assert.equal(r.ok, true, JSON.stringify(d));
      return d;
    },
  };
}

const loginCustomer = async (c, phone, name = "Shopper") => {
  const { code } = await c.call({ op: "otp", phone });
  await c.call({ op: "login", name, phone, code });
};

test("RBAC rules restrict Packer and Cashier permissions", () => {
  assert.equal(canStaffPerform("Owner", "settings"), true);
  assert.equal(canStaffPerform("Manager", "import_products"), true);
  assert.equal(canStaffPerform("Packer", "pack"), true);
  assert.equal(canStaffPerform("Packer", "collect"), false);
  assert.equal(canStaffPerform("Packer", "settings"), false);
  assert.equal(canStaffPerform("Cashier", "verify"), true);
  assert.equal(canStaffPerform("Cashier", "collect"), true);
  assert.equal(canStaffPerform("Cashier", "pack"), false);
});

test("F1-F3 multi-store onboarding, isolation, RBAC, discovery, batches, ledger and subscriptions", async () => {
  const srv = await start();
  try {
    const admin = client("admin");
    await admin.call({ op: "login", password: "test-admin" });

    // Partner applies -> Admin approves -> receives PK1002
    const applyRes = await fetch(url + "/api/apply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        shopName: "Lakshmi Mart",
        ownerName: "Lakshmi",
        phone: "9000000088",
        address: "Station Road",
        locality: "Jubilee",
        postalCode: "500033",
        settlementUpi: "lakshmi@upi",
        openHour: 7,
        closeHour: 22,
        capacity: 6,
      }),
    });
    assert.equal(applyRes.ok, true);
    const { id: appId } = await applyRes.json();
    const approved = await admin.call({
      op: "approve_application",
      id: appId,
      password: "partner-login",
    });
    assert.equal(approved.code, "PK1002");

    // Discovery search by locality, postal code, and store code without GPS
    const byPin = await (await fetch(url + "/api/stores?q=500033")).json();
    assert.equal(byPin.stores.length, 1);
    assert.equal(byPin.stores[0].code, "PK1002");

    // Two stores set different prices for the same item; strict isolation between staff
    const staffA = client("merchant", "pooja");
    await staffA.call({ op: "login", password: "test-login", store: "pooja" });
    const staffB = client("merchant", "PK1002");
    await staffB.call({
      op: "login",
      password: "partner-login",
      phone: "9000000088",
      store: "PK1002",
    });

    const stateA = await staffA.state();
    const stateB = await staffB.state();
    assert.equal(stateA.store.code, "PK1001");
    assert.equal(stateB.store.code, "PK1002");

    // Staff B updates milk price to ₹35 and imports CSV with barcode + cost
    await staffB.call({
      op: "product",
      previous: stateB.products[0].stock,
      product: { ...stateB.products[0], price: 3500 },
    });
    await staffB.call({
      op: "import_products",
      rows: [
        {
          name: "Organic Jaggery",
          unit: "kg",
          price: 9000,
          stock: 3000,
          barcode: "890999001",
          costPrice: 7000,
          aliases: "bellam",
        },
      ],
    });

    // Staff A cannot access Store B via ?store override
    const crossRes = await fetch(url + "/api/state?store=PK1002", {
      headers: { "x-neki": "merchant" },
    });
    assert.equal(crossRes.ok, true);
    await staffA.call({ op: "product", product: stateB.products[0], previous: 15 }, true, "PK1002");

    // Staff B adds a Packer and Cashier and tests role enforcement
    await staffB.call({
      op: "upsert_member",
      name: "Raju Packer",
      phone: "9000000071",
      role: "Packer",
      password: "packer-pw",
    });
    await staffB.call({
      op: "upsert_member",
      name: "Sita Cashier",
      phone: "9000000072",
      role: "Cashier",
      password: "cashier-pw",
    });
    const packer = client("merchant", "PK1002");
    await packer.call({
      op: "login",
      phone: "9000000071",
      password: "packer-pw",
      store: "PK1002",
    });
    const cashier = client("merchant", "PK1002");
    await cashier.call({
      op: "login",
      phone: "9000000072",
      password: "cashier-pw",
      store: "PK1002",
    });

    // Shopper sets Home Store to PK1002, subscribes to restock alert on Garam masala (stock 0 in Pooja, 15 in B -> let's set 0 in B)
    const afterImportB = await staffB.state();
    await staffB.call({
      op: "product",
      previous: afterImportB.products[14].stock,
      product: { ...afterImportB.products[14], stock: 0 },
    });
    const buyer = client("customer", "PK1002");
    await loginCustomer(buyer, "9000000055", "Ananya");
    await buyer.call({ op: "set_home_store", store: "PK1002" });
    await buyer.call({ op: "subscribe_restock", productId: 14 });
    assert.equal((await buyer.state()).restockAlerts[0].inStock, false);

    // Restock via batch updates stock & cost, triggers restock alert notification
    await staffB.call({
      op: "add_batch",
      productId: 14,
      batchCode: "GM-01",
      supplier: "Spice Co",
      costPrice: 5000,
      qty: 10,
      expiryDate: "2027-06-01",
    });
    const buyerState = await buyer.state();
    assert.equal(buyerState.restockAlerts[0].inStock, true);
    assert.ok(buyerState.restockAlerts[0].notifiedAt);

    // Shopper places prepaid order at Store B (milk @ ₹35)
    const slotB = buyerState.slots[1];
    const { id: orderB } = await buyer.call({
      op: "checkout",
      lines: [{ id: 0, qty: 1, price: 3500 }],
      total: 3500,
      method: "Demo prepaid",
      bag: "Own",
      slot: slotB,
    });

    // Store A staff cannot accept or collect Store B's order
    await staffA.call({ op: "accept", id: orderB, version: 1 }, true);

    // Packer cannot change settings or collect, but CAN accept, pack, ready
    await packer.call(
      { op: "settings", settings: { ...afterImportB.settings, capacity: 10 } },
      true,
    );
    await packer.call({ op: "accept", id: orderB, version: 1 });
    await packer.call({ op: "pack", id: orderB, version: 2, product: 0 });
    await packer.call({ op: "ready", id: orderB, version: 3 });

    // Simulate subscription billing failure (Grace) AND suspend Store B:
    // neither blocks collecting an existing order!
    await staffB.call({
      op: "update_subscription",
      action: "simulate_failure",
    });
    await admin.call({
      op: "store_status",
      storeId: approved.storeId,
      status: "Suspended",
      reason: "Verification pause",
    });
    // New orders on suspended store are rejected
    await buyer.call(
      {
        op: "checkout",
        lines: [{ id: 0, qty: 1, price: 3500 }],
        total: 3500,
        method: "Counter",
        bag: "Own",
        slot: slotB,
      },
      true,
    );

    // Cashier completes pickup despite Grace subscription & Suspended status
    const buyerOrder = (await buyer.state("PK1002")).orders.find(
      (o) => o.id === orderB,
    );
    await cashier.call({
      op: "collect",
      id: orderB,
      version: 4,
      proof: buyerOrder.pin,
    });

    // Ledger statement & exception reconciliation
    await staffB.call({
      op: "record_ledger_exception",
      orderId: orderB,
      amount: 1200,
      status: "Failed",
    });
    const finalB = await staffB.state();
    assert.equal(finalB.statement.captures, 3500);
    assert.equal(finalB.statement.exceptions.length, 1);
    await staffB.call({
      op: "reconcile_ledger",
      id: finalB.statement.exceptions[0].id,
    });
    assert.equal((await staffB.state()).statement.exceptions.length, 0);

    // Support ticket & audited admin inspection
    const { id: ticketId } = await buyer.call({
      op: "create_ticket",
      store: "PK1002",
      orderId: orderB,
      subject: "Receipt check",
      message: "Need GST copy",
    });
    await admin.call({
      op: "inspect_store",
      storeId: approved.storeId,
      reason: "Reviewing " + ticketId,
    });
    await admin.call({ op: "update_ticket", id: ticketId, status: "Resolved" });
    const adminState = await admin.state();
    assert.ok(adminState.audits.some((a) => a.action === "inspect_store"));
    assert.equal(
      adminState.tickets.find((t) => t.id === ticketId).status,
      "Resolved",
    );
  } finally {
    srv.kill();
    await once(srv, "exit");
  }
});

test("Browser shopper denying GPS switches stores while keeping independent carts", async () => {
  const srv = await start("browser-platform");
  let browser;
  try {
    const admin = client("admin");
    await admin.call({ op: "login", password: "test-admin" });
    const applyRes = await fetch(url + "/api/apply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        shopName: "Green Valley Mart",
        ownerName: "Vikram",
        phone: "9000000099",
        address: "Market Lane",
        locality: "Madhapur",
        postalCode: "500081",
      }),
    });
    const { id: appId } = await applyRes.json();
    const { code } = await admin.call({
      op: "approve_application",
      id: appId,
    });

    browser = await chromium.launch({
      channel: process.env.NEKI_BROWSER || "chrome",
    });
    const context = await browser.newContext({ permissions: [] });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);

    await page.goto(url);
    await page.getByRole("button", { name: "Add" }).first().click();
    await page.locator(".basket-bubble").getByText("1 item").waitFor();

    await page.locator(".shopname").click();
    await page.getByRole("button", { name: /Find nearby/ }).click();
    await page.getByText(/Location permission declined|Location unavailable/).waitFor();
    await page.getByPlaceholder(/Search shop name/).fill("500081");
    await page.getByText("Green Valley Mart").waitFor();
    await page.getByRole("button", { name: "Open store" }).click();

    await page.getByText("Green Valley Mart").first().waitFor();
    assert.equal(await page.locator(".basket-bubble").count(), 0);

    // Switch back to Pooja Kiranam and verify earlier cart is intact
    await page.goto(url + "/store/PK1001");
    await page.locator(".basket-bubble").getByText("1 item").waitFor();

    // Navigate from /admin to /apply via Partner apply link
    await page.goto(url + "/admin");
    await page.getByRole("link", { name: /Partner apply/ }).click();
    await page.getByRole("heading", { name: "Partner with NearbyKiranam" }).waitFor();

    // Test packet photo OCR scan -> inventory addition (Vim soap ₹5 and Aashirvaad atta)
    await page.goto(url + "/merchant");
    await page.getByLabel("Password").fill("test-login");
    await page.getByRole("button", { name: "Open dashboard" }).click();
    await page.getByRole("button", { name: "Inventory" }).click();
    await page.getByRole("button", { name: /Scan packet/ }).click();

    const vimPng = await sharp(
      Buffer.from(
        "<svg width='520' height='160' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' fill='white'/><text x='20' y='60' font-size='36' font-family='Arial' fill='black'>VIM BAR SOAP</text><text x='20' y='120' font-size='30' font-family='Arial' fill='black'>MRP Rs 5  75 g</text></svg>",
      ),
    )
      .png()
      .toBuffer();

    const scanDialog = page.getByRole("dialog");
    await scanDialog.locator("input[type='file']").setInputFiles({
      name: "vim.png",
      mimeType: "image/png",
      buffer: vimPng,
    });
    await scanDialog.getByText(/VIM BAR SOAP/i).waitFor();
    assert.equal(
      await scanDialog.getByLabel("Product name").inputValue(),
      "Vim soap",
    );
    assert.equal(
      await scanDialog.getByLabel("Price in ₹").inputValue(),
      "5",
    );
    await scanDialog.getByLabel(/stock qty/i).fill("12");
    await scanDialog.getByRole("button", { name: "Add to stock" }).click();
    await page
      .locator(".item")
      .filter({ hasText: "Vim soap" })
      .getByText(/12 stock/)
      .waitFor();

    // Test 90°-rotated packet image (simulating vertical phone photo) for Micron Dishwash Bar
    await page.getByRole("button", { name: /Scan packet/ }).click();
    const micronRotatedPng = await sharp(
      Buffer.from(
        "<svg width='520' height='160' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' fill='white'/><text x='20' y='60' font-size='34' font-family='Arial' fill='black'>MICRON DISHWASH BAR</text><text x='20' y='120' font-size='26' font-family='Arial' fill='black'>A Product of Leo  MRP Rs 10</text></svg>",
      ),
    )
      .rotate(90)
      .png()
      .toBuffer();
    const scanDialog2 = page.getByRole("dialog");
    await scanDialog2.locator("input[type='file']").setInputFiles({
      name: "micron.png",
      mimeType: "image/png",
      buffer: micronRotatedPng,
    });
    await scanDialog2.getByText(/MICRON/i).waitFor();
    assert.equal(
      await scanDialog2.getByLabel("Product name").inputValue(),
      "Micron Dishwash Bar",
    );
    assert.equal(
      await scanDialog2.getByLabel("Price in ₹").inputValue(),
      "10",
    );
    await scanDialog2.getByRole("button", { name: "Add to stock" }).click();
    await page
      .locator(".item")
      .filter({ hasText: "Micron Dishwash Bar" })
      .waitFor();

    // Test upside-down (180°) + tilted (-12°) colored packet for arbitrary product
    await page.getByRole("button", { name: /Scan packet/ }).click();
    const upsideDownPng = await sharp(
      Buffer.from(
        "<svg width='620' height='240' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' fill='#f5e03b'/><text x='90' y='75' font-size='34' font-weight='bold' font-family='Arial' fill='#111' transform='rotate(-12 300 75)'>SANTOOR SANDAL SOAP</text><rect x='70' y='155' width='340' height='48' fill='#1366b5'/><text x='85' y='188' font-size='26' font-weight='bold' font-family='Arial' fill='white'>100 g   MRP Rs 35</text></svg>",
      ),
    )
      .rotate(180)
      .png()
      .toBuffer();
    const scanDialog3 = page.getByRole("dialog");
    await scanDialog3.locator("input[type='file']").setInputFiles({
      name: "santoor.png",
      mimeType: "image/png",
      buffer: upsideDownPng,
    });
    await scanDialog3.getByText(/SANTOOR/i).waitFor();
    assert.equal(
      await scanDialog3.getByLabel("Price in ₹").inputValue(),
      "35",
    );
    await scanDialog3.getByRole("button", { name: "Add to stock" }).click();
    await page
      .locator(".item")
      .filter({ hasText: /Santoor/i })
      .waitFor();

    // Verify scanned product photo was stored and rendered, and survives/updates/removes in Edit modal
    const santoorRow = page.locator(".item").filter({ hasText: /Santoor/i });
    const photoImg = santoorRow.locator("img[src*='/api/product-photo/']");
    await photoImg.waitFor();
    const initialSrc = await photoImg.getAttribute("src");
    assert.ok(initialSrc && initialSrc.includes("/api/product-photo/"));
    const origin = new URL(page.url()).origin;
    const photoRes = await fetch(origin + initialSrc);
    assert.equal(photoRes.status, 200);
    assert.equal(photoRes.headers.get("content-type"), "image/webp");

    // Fast live-camera mode (/api/scan-product with fast: true)
    const fastRes = await page.request.post(origin + "/api/scan-product", {
      headers: { "x-neki": "merchant" },
      data: {
        image: `data:image/png;base64,${upsideDownPng.toString("base64")}`,
        fast: true,
      },
    });
    assert.ok(fastRes.ok());
    const fastDraft = await fastRes.json();
    assert.match(fastDraft.name || "", /santoor/i);
    assert.equal(fastDraft.confident, true);

    // Wide 16:9 webcam scene where small packet sits only inside the center frame
    const webcamCenterPng = await sharp(
      Buffer.from(
        "<svg width='960' height='540' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' fill='#3b3f46'/><rect x='310' y='160' width='340' height='210' rx='10' fill='#ffe24a'/><text x='345' y='245' font-size='28' font-weight='bold' font-family='Arial' fill='#b71c1c'>AMUL BUTTER</text><text x='345' y='305' font-size='22' font-weight='bold' font-family='Arial' fill='#111'>100 g MRP Rs 58</text></svg>",
      ),
    )
      .jpeg({ quality: 82 })
      .toBuffer();
    const webcamRes = await page.request.post(origin + "/api/scan-product", {
      headers: { "x-neki": "merchant" },
      data: {
        image: `data:image/jpeg;base64,${webcamCenterPng.toString("base64")}`,
        fast: true,
      },
    });
    assert.ok(webcamRes.ok());
    const webcamDraft = await webcamRes.json();
    assert.match(webcamDraft.name || "", /amul/i);
    assert.equal(webcamDraft.price, 5800);
    assert.equal(webcamDraft.confident, true);

    // Noisy/garbled OCR text must be rejected (confident: false, never returned as product name)
    const noisyRes = await page.request.post(origin + "/api/scan-product", {
      headers: { "x-neki": "merchant" },
      data: { text: '110"!!! *sumKS1c Ito"!!! toD!Wi' },
    });
    assert.ok(noisyRes.ok());
    const noisyDraft = await noisyRes.json();
    assert.equal(noisyDraft.name, "");
    assert.equal(noisyDraft.confident, false);

    // Edit modal: keep photo when updating stock without uploading a new photo
    await santoorRow.getByRole("button", { name: "Edit" }).click();
    const editDialog1 = page.getByRole("dialog");
    await editDialog1.getByText(/Product photo/i).waitFor();
    await editDialog1.getByLabel(/On hand/i).fill("25");
    await editDialog1.getByRole("button", { name: /Save/i }).click();
    await santoorRow.getByText(/25 stock/i).waitFor();
    assert.equal(await photoImg.getAttribute("src"), initialSrc);

    // Edit modal: replace product photo with a new custom image
    const replacementPng = await sharp({
      create: {
        width: 120,
        height: 120,
        channels: 3,
        background: { r: 30, g: 140, b: 80 },
      },
    })
      .png()
      .toBuffer();
    await santoorRow.getByRole("button", { name: "Edit" }).click();
    const editDialog2 = page.getByRole("dialog");
    await editDialog2.locator("input[type='file']").setInputFiles({
      name: "custom.png",
      mimeType: "image/png",
      buffer: replacementPng,
    });
    await editDialog2.getByRole("button", { name: /Save/i }).click();
    await page.waitForFunction(
      (prev) => {
        const rows = [...document.querySelectorAll(".item")];
        const row = rows.find((el) => /santoor/i.test(el.textContent || ""));
        const img = row?.querySelector("img[src*='/api/product-photo/']");
        return img && img.getAttribute("src") !== prev;
      },
      initialSrc,
    );

    // Edit modal: remove custom photo
    await santoorRow.getByRole("button", { name: "Edit" }).click();
    const editDialog3 = page.getByRole("dialog");
    await editDialog3
      .getByRole("button", { name: "Remove custom photo" })
      .click();
    await editDialog3.getByRole("button", { name: /Save/i }).click();
    await photoImg.waitFor({ state: "detached" });

    // Edit modal: capture custom photo directly with live camera
    await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 160;
      c.height = 160;
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#1d6fe2";
        ctx.fillRect(0, 0, 160, 160);
      }
      const stream = c.captureStream(15);
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => stream,
        },
      });
    });
    await santoorRow.getByRole("button", { name: "Edit" }).click();
    const editDialog4 = page.getByRole("dialog");
    await editDialog4
      .getByRole("button", { name: "Capture with camera" })
      .click();
    await editDialog4.locator("video").waitFor();
    await editDialog4.getByRole("button", { name: "Snap photo" }).click();
    const previewBox = await editDialog4
      .locator(".photo-picker .photo")
      .boundingBox();
    assert.ok(previewBox && previewBox.width <= 80 && previewBox.height <= 80);
    await editDialog4.getByRole("button", { name: /Save/i }).click();
    await photoImg.waitFor();
  } finally {
    await browser?.close();
    srv.kill();
    await once(srv, "exit");
  }
});
