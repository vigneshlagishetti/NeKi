import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { get as httpGet } from "node:http";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { canStaffPerform } from "../build/server/shop.js";

const url = "http://127.0.0.1:3197";
const root = await mkdtemp(join(tmpdir(), "neki-platform-"));

async function start(database = "platform") {
  const server = spawn(process.execPath, ["server/launch.mjs"], {
    env: {
      ...process.env,
      NEKI_NO_DOTENV: "1",
      DATABASE_URL: "",
      SUPABASE_URL: "",
      SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      R2_ACCOUNT_ID: "",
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
  await c.call({
    op: "login",
    authType: "register",
    username: "cust_" + phone.slice(-4),
    phone,
    name,
    password: "CustPass@" + phone.slice(-4),
  });
  const { code } = await c.call({ op: "otp", phone });
  await c.call({ op: "login", phone, code });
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
    // Cross-store ticket IDOR blocked: staffA (Pooja) cannot update Store B's ticket
    await staffA.call({ op: "update_ticket", id: ticketId, status: "Resolved" }, true);
    // Packer least-privilege: sensitive financial fields and members stripped
    const packerState = await packer.state("PK1002");
    assert.equal(packerState.ledger.length, 0);
    assert.equal(packerState.statement, undefined);
    assert.equal(packerState.products[0].costPrice, undefined);
    // Security headers & strict cross-origin / Host checks
    const docRes = await fetch(url + "/merchant/");
    assert.equal(docRes.headers.get("x-powered-by"), null);
    assert.equal(docRes.headers.get("x-frame-options"), "DENY");
    assert.match(docRes.headers.get("content-security-policy") || "", /default-src 'self'/);
    const foreignPost = await fetch(url + "/api/action", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-neki": "customer",
        origin: "https://evil.example",
      },
      body: JSON.stringify({ op: "logout" }),
    });
    assert.equal(foreignPost.status, 403);
    const spoofStatus = await new Promise((resolve, reject) => {
      const req = httpGet(
        {
          hostname: "127.0.0.1",
          port: 3197,
          path: "/api/health",
          headers: { Host: "evil.example" },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
    });
    assert.equal(spoofStatus, 403);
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
    await page.locator(".login-welcome").getByText("Skip the queue.").waitFor();
    // Unregistered mobile number -> says not registered and automatically switches to Create account pre-filled
    assert.equal(await page.locator(".login-portal-card").getByLabel("Your name").count(), 0);
    await page.locator(".login-portal-card").getByLabel("Mobile number").fill("9000000021");
    await page.locator(".login-portal-card").getByRole("button", { name: "Get OTP" }).click();
    await page.locator(".login-portal-card aside").getByText(/not registered/i).waitFor();
    assert.equal(await page.locator(".login-portal-card").getByLabel("Mobile number").inputValue(), "9000000021");
    await page.locator(".login-portal-card").getByLabel("Full name").fill("Platform Shopper");
    await page.locator(".login-portal-card").getByLabel(/Username/i).fill("plat_shopper");
    await page.locator(".login-portal-card").getByLabel("Password").fill("PlatPass@2026");
    await page.locator(".login-portal-card").getByRole("button", { name: "Create account", exact: true }).click();

    await page.getByRole("button", { name: "Add" }).first().click();
    await page.locator(".basket-bubble").getByText("1 item").waitFor();

    await page.locator(".shopname").click();
    const modalSearch = await page.getByRole("dialog").locator(".search").boundingBox();
    const modalCard = await page.getByRole("dialog").locator(".card").first().boundingBox();
    assert.ok(modalSearch && modalSearch.height <= 56 && (!modalCard || modalSearch.y < modalCard.y));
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

    // Verify desktop 1280px search width and uniform navbar action alignment
    const searchBox = await page.locator(".search").boundingBox();
    const ordersBox = await page.locator(".nav-actions .order-link").boundingBox();
    const supportBox = await page.locator(".nav-actions .support-link").boundingBox();
    const cartBox = await page.locator(".nav-actions .cart").boundingBox();
    const deskAccBox = await page.locator(".nav-actions .icon.account").boundingBox();
    assert.ok(searchBox && searchBox.width >= 220);
    assert.ok(
      ordersBox &&
        supportBox &&
        cartBox &&
        deskAccBox &&
        Math.abs(ordersBox.height - supportBox.height) <= 2 &&
        Math.abs(supportBox.height - cartBox.height) <= 2 &&
        ordersBox.x < supportBox.x &&
        supportBox.x < cartBox.x &&
        cartBox.x < deskAccBox.x,
    );

    // Verify 375px mobile header keeps Bell and Account avatar on one top row
    await page.setViewportSize({ width: 375, height: 667 });
    const bellBox = await page.locator(".bell-btn").boundingBox();
    const accBox = await page.locator(".icon.account").boundingBox();
    assert.ok(bellBox && accBox && Math.abs(bellBox.y - accBox.y) < 8);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Sign out inside Account panel redirects cleanly back to dedicated /login page -> verify login tabs & reset UI
    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sign out", exact: true }).click();
    await page.locator(".login-welcome").getByText("Skip the queue.").waitFor();
    await page.locator(".login-portal-card").getByRole("button", { name: /Create account/i }).click();
    await page.locator(".login-portal-card").getByPlaceholder(/ravi_k/i).waitFor();
    await page.locator(".login-portal-card").getByRole("button", { name: /^Sign in$/i }).click();
    await page.locator(".login-portal-card").getByRole("tab", { name: /Password/i }).click();
    await page.locator(".login-portal-card").getByRole("button", { name: /Forgot password/i }).click();
    await page.locator(".login-portal-card").getByRole("heading", { name: /Reset Password & PIN/i }).waitFor();

    // Navigate from /admin to /apply via Partner apply link + verify Admin Control Tower desktop & mobile
    await page.goto(url + "/admin");
    await page.setViewportSize({ width: 375, height: 667 });
    const adminSignedOutOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(adminSignedOutOverflow, false);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("link", { name: /Partner apply/ }).click();
    await page.getByRole("heading", { name: "Partner with NearbyKiranam" }).waitFor();

    await page.goto(url + "/admin");
    await page.getByLabel("Password").fill("test-admin");
    await page.getByRole("button", { name: "Open platform admin" }).click();
    await page.locator(".admin-hero-card").getByRole("heading", { name: "Control Tower" }).waitFor();
    await page.getByRole("button", { name: /AI Ops Copilot/i }).click();
    await page.locator(".admin-ai-panel").getByText(/Health /i).first().waitFor();
    await page.locator(".admin-ai-ask-row input").fill("Payment exceptions");
    await page.getByRole("button", { name: "Ask AI" }).click();
    await page.locator(".admin-ai-answer").waitFor();
    await page.getByRole("button", { name: /^Stores$/i }).click();
    await page.getByPlaceholder(/Search store name/i).fill("Green Valley");
    await page.getByText("Green Valley Mart").waitFor();
    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByRole("button", { name: /^Settlements$/i }).click();
    await page.getByRole("heading", { name: "Platform settlement ledger" }).waitFor();
    const adminMobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(adminMobileOverflow, false);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole("button", { name: "Account" }).click();
    await page.getByRole("menu").getByRole("button", { name: "Sign out", exact: true }).click();
    await page.getByRole("button", { name: "Open platform admin" }).waitFor();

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

    // Verify streamlined product-first Inventory Smart Tools & mobile 375px layout
    await page.getByRole("button", { name: /Smart Tools/i }).click();
    await page.getByRole("tab", { name: "Expiring Discounts" }).click();
    await page.getByRole("tab", { name: "Telugu Names" }).click();
    await page.getByRole("button", { name: /Smart Tools/i }).click();
    await page.setViewportSize({ width: 375, height: 667 });
    const merchInvOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    assert.equal(merchInvOverflow, false);
    await page.getByRole("button", { name: /Daily Rate & Margin Desk/i }).click();
    const rateDialogBox = await page.getByRole("dialog").boundingBox();
    assert.ok(rateDialogBox);
    const leftGap = rateDialogBox.x;
    const rightGap = 375 - (rateDialogBox.x + rateDialogBox.width);
    assert.ok(Math.abs(leftGap - rightGap) <= 6, `Dialog off-center: left=${leftGap}, right=${rightGap}`);
    const threeColsY = await page
      .locator(".rate-sheet-row")
      .first()
      .locator(".rate-inputs-grid input")
      .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().y)));
    assert.equal(threeColsY.length, 3);
    assert.ok(Math.abs(threeColsY[0] - threeColsY[2]) <= 4, `Inputs misaligned: ${threeColsY.join(",")}`);
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await page.setViewportSize({ width: 1280, height: 800 });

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
    await scanDialog2.getByText(/MICRON/i).first().waitFor();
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
    await scanDialog3.getByText(/SANTOOR/i).first().waitFor();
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

    // Add Ice cream to inventory and verify shopping-list OCR + fuzzy matching
    await page.getByRole("button", { name: "Add product" }).click();
    const addDialog = page.getByRole("dialog");
    await addDialog.getByLabel("Name").fill("Ice cream");
    await addDialog.getByLabel(/Unit label/i).fill("1 pack");
    await addDialog.getByLabel("Price in ₹", { exact: true }).fill("60");
    await addDialog.getByLabel(/On hand/i).fill("10");
    await addDialog.getByRole("button", { name: /Save/i }).click();
    await page.locator(".item").filter({ hasText: "Ice cream" }).waitFor();

    // /api/scan-list preserves clean lines from a tabular list image
    const listPng = await sharp(
      Buffer.from(
        "<svg width='700' height='260' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' fill='#fff'/><text x='40' y='80' font-size='34' font-family='Arial' fill='#111'>2 Ice Cream   Rs 60</text><text x='40' y='160' font-size='34' font-family='Arial' fill='#111'>1 kg Tomatoes   Rs 36</text></svg>",
      ),
    )
      .png()
      .toBuffer();
    const scanListRes = await page.request.post(origin + "/api/scan-list", {
      data: {
        image: `data:image/png;base64,${listPng.toString("base64")}`,
      },
    });
    assert.ok(scanListRes.ok());
    const scanListJson = await scanListRes.json();
    assert.match(scanListJson.text || "", /cream/i);
    assert.match(scanListJson.text || "", /tomato/i);

    // Upload list: fuzzy-matches OCR errors ("ce cream", "tomatos") & filters checkbox noise ("౨ ik i")
    await page.request.post(url + "/api/action", {
      headers: { "x-neki": "customer" },
      data: {
        key: randomUUID(),
        op: "login",
        authType: "register",
        username: "list_tester",
        phone: "9000000077",
        name: "List Tester",
        password: "ListPass@2026",
      },
    });
    const otpRes = await page.request.post(url + "/api/action", {
      headers: { "x-neki": "customer" },
      data: { key: randomUUID(), op: "otp", phone: "9000000077" },
    });
    const { code: custOtp } = await otpRes.json();
    await page.request.post(url + "/api/action", {
      headers: { "x-neki": "customer" },
      data: {
        key: randomUUID(),
        op: "login",
        phone: "9000000077",
        code: custOtp,
      },
    });
    await page.goto(url + "/store/" + code);
    await page.getByRole("button", { name: "Upload list" }).click();
    const listDialog = page.getByRole("dialog");
    await listDialog
      .getByPlaceholder(/2 kg rice/)
      .fill(
        "Important\n2 ce cream Rs 60\n1 kg tomatos\nFlour Tortillas\n0.60 each\n3.82 Illb\n2. IS / gal\nGOOD PRICES FOR COMMON ITEMS\nhttp:nwww.vcrtex42. :om Ex :crrcmpl teIgroccry Ii$t.htmI\n@ 2018 LLC\n౨ ik i",
      );
    const availBox = listDialog.locator(".list-availability");
    await availBox
      .locator(".availability-row.in-stock")
      .filter({ hasText: "Ice cream" })
      .waitFor();
    await availBox
      .locator(".availability-row.in-stock")
      .filter({ hasText: "Fresh tomatoes" })
      .waitFor();
    assert.equal(await availBox.getByText("Whole wheat atta").count(), 0);
    assert.equal(await availBox.getByText("0.60 each").count(), 0);
    assert.equal(await availBox.getByText("3.82 Illb").count(), 0);
    assert.equal(await availBox.getByText(/vcrtex42/i).count(), 0);
    assert.equal(await availBox.getByText(/2018 LLC/i).count(), 0);
    assert.equal(await availBox.getByText("౨ ik i").count(), 0);
    const overflow = await availBox.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    assert.ok(overflow <= 2);

    // Realtime ticket creation -> Merchant Tickets tab live push -> Escalate to Admin & Developers
    const merchPage = await context.newPage();
    merchPage.setDefaultTimeout(12000);
    await merchPage.goto(url + "/merchant");
    await merchPage.getByRole("button", { name: /^Tickets/ }).click();

    await listDialog.getByRole("button", { name: "Close" }).click();
    await page.goto(url);
    await page.getByRole("button", { name: "Account" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Help & support/i })
      .click();
    const supportDialog = page.getByRole("dialog");
    await supportDialog
      .getByPlaceholder(/Missing item/i)
      .fill("Payment gateway timeout");
    await supportDialog.locator("textarea").fill("UPI timeout on checkout");
    await supportDialog
      .getByRole("button", { name: "Submit support ticket" })
      .click();
    await supportDialog.getByText("Payment gateway timeout").waitFor();

    // Wait for realtime SSE arrival on merchant without reload
    await merchPage
      .locator(".ticket-card")
      .filter({ hasText: "Payment gateway timeout" })
      .waitFor();
    await merchPage
      .locator(".ticket-card")
      .filter({ hasText: "Payment gateway timeout" })
      .getByRole("button", { name: /Forward to Admin/i })
      .click();
    await merchPage
      .getByText("Sent to Admin", { exact: true })
      .first()
      .waitFor();

    // Admin sees forwarded ticket & resolves with live reply
    const adminPage = await context.newPage();
    adminPage.setDefaultTimeout(12000);
    await adminPage.goto(url + "/admin");
    await adminPage.getByLabel("Password").fill("test-admin");
    await adminPage
      .getByRole("button", { name: "Open platform admin" })
      .click();
    await adminPage.getByRole("button", { name: /^Support/ }).click();
    // Store-only tickets should NOT appear in Admin's default Escalated queue
    await supportDialog
      .getByPlaceholder(/Missing item/i)
      .fill("Packing bag request");
    await supportDialog.locator("textarea").fill("Need extra carry bag");
    await supportDialog
      .getByRole("button", { name: "Submit support ticket" })
      .click();
    await merchPage
      .locator(".ticket-card")
      .filter({ hasText: "Packing bag request" })
      .waitFor();
    assert.equal(
      await adminPage
        .locator(".ticket-card")
        .filter({ hasText: "Packing bag request" })
        .count(),
      0,
    );
    const devCard = adminPage
      .locator(".ticket-card")
      .filter({ hasText: "Payment gateway timeout" });
    await devCard.waitFor();
    await devCard
      .getByPlaceholder(/Add reply or admin note/i)
      .fill("Fixed gateway webhook");
    await devCard.getByRole("button", { name: "Resolve" }).click();

    // Realtime SSE pushes resolution + reply back to Customer and Merchant
    await supportDialog.getByText("Fixed gateway webhook").waitFor();
    await merchPage.getByText("Fixed gateway webhook").waitFor();

    // Customer raises dispute on ticket -> ONLY Admin gets it; Merchant is excluded
    await supportDialog
      .getByRole("button", { name: /Not resolved\? Raise dispute/i })
      .click();
    await supportDialog
      .getByPlaceholder(/Why isn't this resolved/i)
      .fill("UPI debit still not refunded");
    await supportDialog
      .getByRole("button", { name: /Raise dispute & notify Admin/i })
      .click();
    await supportDialog
      .locator(".ticket-card.status-disputed")
      .getByText("Disputed")
      .waitFor();
    await adminPage.getByRole("button", { name: /^Disputed/ }).click();
    const disputeCard = adminPage
      .locator(".ticket-card.status-disputed")
      .filter({ hasText: "UPI debit still not refunded" });
    await disputeCard.waitFor();

    // Merchant must NOT see the customer dispute in the middle
    assert.equal(
      await merchPage
        .locator(".ticket-card")
        .filter({ hasText: "UPI debit still not refunded" })
        .count(),
      0,
    );

    // Direct Customer <-> Admin conversation on dispute
    await disputeCard
      .getByPlaceholder(/Add reply or admin note/i)
      .fill("Share your UPI transaction ID");
    await disputeCard.getByRole("button", { name: "Send reply" }).click();
    await supportDialog.getByText("Share your UPI transaction ID").waitFor();
    await supportDialog
      .locator(".ticket-card.status-disputed")
      .getByPlaceholder(/Message Admin directly/i)
      .fill("UTR 99887766");
    await supportDialog
      .locator(".ticket-card.status-disputed")
      .getByRole("button", { name: "Send to Admin" })
      .click();
    await disputeCard.getByText("UTR 99887766").waitFor();
    // Still excluded from Merchant
    assert.equal(
      await merchPage
        .locator(".ticket-card")
        .filter({ hasText: "UTR 99887766" })
        .count(),
      0,
    );

    // Separate Admin -> Merchant issue channel
    await disputeCard
      .getByRole("button", { name: /Message Merchant separately/i })
      .click();
    const a2mForm = adminPage.locator("#admin-to-merchant-form");
    await a2mForm
      .getByPlaceholder(/Verify refund/i)
      .fill("Check gateway settlement");
    await a2mForm
      .getByPlaceholder(/Write clear instructions/i)
      .fill("Confirm if settlement batch arrived");
    await a2mForm.getByRole("button", { name: "Send to Merchant" }).click();

    await merchPage.getByRole("button", { name: /^From Admin/ }).click();
    const merchAdminCard = merchPage
      .locator(".ticket-card.route-from-admin")
      .filter({ hasText: "Check gateway settlement" });
    await merchAdminCard.waitFor();
    await merchAdminCard
      .getByPlaceholder(/Write reply back to Admin/i)
      .fill("Verified settlement batch #42");
    await merchAdminCard
      .getByRole("button", { name: "Reply to Admin" })
      .click();
    await adminPage
      .getByRole("button", { name: /^Admin -> Merchant/ })
      .click();
    await adminPage
      .locator(".ticket-card.route-from-admin")
      .getByText("Verified settlement batch #42")
      .waitFor();

    // Unresolved normal Store ticket can also be disputed directly to Admin (excluding Merchant)
    await supportDialog
      .locator(".ticket-card")
      .filter({ hasText: "Packing bag request" })
      .getByRole("button", { name: /Shop didn't resolve\? Raise dispute to Admin/i })
      .click();
    await supportDialog
      .getByPlaceholder(/Why isn't this resolved/i)
      .fill("No response from store");
    await supportDialog
      .getByRole("button", { name: /Raise dispute & notify Admin/i })
      .click();
    await adminPage.getByRole("button", { name: /^Disputed/ }).click();
    await adminPage
      .locator(".ticket-card.status-disputed")
      .filter({ hasText: "No response from store" })
      .waitFor();
    await merchPage.getByRole("button", { name: "All", exact: true }).click();
    assert.equal(
      await merchPage
        .locator(".ticket-card")
        .filter({ hasText: "Packing bag request" })
        .count(),
      0,
    );
  } finally {
    await browser?.close();
    srv.kill();
    await once(srv, "exit");
  }
});

test("mobile camera capture uploads photo + bundle offer + wholesale case pack flows cleanly", async () => {
  const srv = await start("camera-promo");
  let browser;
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
    const merchPage = await context.newPage();
    merchPage.setDefaultTimeout(12000);
    const merchResp = await merchPage.goto(url + "/merchant");
    const permHeader = merchResp?.headers()["permissions-policy"] || "";
    assert.match(permHeader, /camera=\(self\)/);
    assert.match(permHeader, /microphone=\(self\)/);
    await merchPage.getByLabel("Password").fill("test-login");
    await merchPage.getByRole("button", { name: "Open dashboard" }).click();
    await merchPage.getByRole("button", { name: "Inventory" }).click();

    await merchPage.getByRole("button", { name: /Scan packet \/ Photo/i }).click();
    const scanDialog = merchPage.getByRole("dialog", { name: /Scan packet to add stock/i });
    await scanDialog.waitFor();

    // Start live camera and wait for video stream to actually play + AI HUD
    await scanDialog.getByRole("button", { name: "Use live camera" }).click();
    await scanDialog.locator(".ai-cam-hud").getByText(/AI Camera/i).waitFor();
    await scanDialog.locator("video").waitFor();
    await merchPage.waitForFunction(() => {
      const v = document.querySelector("video");
      return Boolean(v && v.readyState >= 2 && v.videoWidth > 0);
    });

    // Capture manually while live camera is running (must never be dropped)
    await scanDialog.getByRole("button", { name: "Capture manually now" }).click();
    await scanDialog.locator('img[alt="Scanned packet"]').waitFor();

    // Fill Soft Touch Fabric Liquid with Product type, bundle offer, and wholesale case pack
    await scanDialog.getByLabel("Product name").fill("Soft Touch Fabric Liquid");
    await scanDialog.getByLabel(/Unit \(use kg for loose\)/i).fill("500 ml");
    await scanDialog.getByLabel("Price in ₹").fill("90");
    await scanDialog.getByLabel(/Opening stock qty/i).fill("10");
    await scanDialog.getByLabel(/Product type/i).fill("Fabric Liquid");
    await scanDialog.getByText(/Wholesale Cases \/ Sheets & Offers/i).click();
    await scanDialog.getByLabel(/Offer \/ Combo preset/i).selectOption("bundle_price");
    await scanDialog.getByLabel(/Buy qty/i).fill("2");
    await scanDialog.getByLabel(/Bundle total/i).fill("150");
    await scanDialog.getByRole("button", { name: "Add to stock" }).click();
    await scanDialog.waitFor({ state: "detached" });

    // Confirm item + promo + type badges appear and horizontal overflow stays 0 on 375px
    const invCard = merchPage.locator(".inv-card").filter({ hasText: "Soft Touch Fabric Liquid" });
    await invCard.waitFor();
    await invCard.getByText("Fabric Liquid", { exact: true }).waitFor();
    await invCard.getByText("Buy 2 for ₹150", { exact: true }).waitFor();
    // Photo saved onto product from captured camera frame (/api/media/product/...)
    const imgSrc = await invCard.locator("img").getAttribute("src");
    assert.ok(imgSrc && /product-photo\//.test(imgSrc), `expected saved camera photo src, got ${imgSrc}`);

    const merchOverflow = await merchPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.equal(merchOverflow, 0, "merchant mobile inventory should not overflow");

    // Sign in customer on the browser context so storefront renders
    const shopPage = await context.newPage();
    shopPage.setDefaultTimeout(12000);
    await shopPage.goto(url + "/");
    const regCustRes = await shopPage.request.post(url + "/api/action", {
      headers: { "x-neki": "customer" },
      data: {
        key: randomUUID(),
        op: "login",
        authType: "register",
        username: "promo_tester",
        phone: "9000000079",
        name: "Promo Tester",
        password: "PromoPass@2026",
      },
    });
    assert.ok(regCustRes.ok());
    await shopPage.goto(url + "/");
    const prodCard = shopPage.locator("article.product").filter({ hasText: "Soft Touch Fabric Liquid" });
    await prodCard.waitFor();
    await prodCard.getByText("Buy 2 for ₹150").waitFor();
    await prodCard.getByRole("button", { name: /Add/i }).click();
    await prodCard.getByRole("button", { name: "Add Soft Touch Fabric Liquid" }).click();

    await shopPage.getByRole("button", { name: /^Basket \(/ }).click();
    const basketDialog = shopPage.getByRole("dialog", { name: "My basket" });
    await basketDialog.getByText(/₹150.*Buy 2 for ₹150 applied/).waitFor();
  } finally {
    await browser?.close();
    srv.kill();
    await once(srv, "exit");
  }
});
