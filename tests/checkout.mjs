import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import sharp from "sharp";
import jsQR from "jsqr";
const url = "http://127.0.0.1:3196";
const root = await mkdtemp(join(tmpdir(), "neki-test-"));
async function start(database = "shop") {
  const server = spawn(process.execPath, ["server/launch.mjs"], {
    env: {
      ...process.env,
      NEKI_NO_DOTENV: "1",
      DATABASE_URL: "",
      SUPABASE_URL: "",
      SUPABASE_ANON_KEY: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      R2_ACCOUNT_ID: "",
      PORT: "3196",
      NEKI_DATA: join(root, database),
      NEKI_STAFF_PASSWORD: "test-login",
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
function client(role = "customer") {
  let cookie = "";
  const headers = { "content-type": "application/json", "x-neki": role };
  const call = async (data, fail = false) => {
    const r = await fetch(url + "/api/action", {
      headers: { ...headers, cookie },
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
    state: async () =>
      await (
        await fetch(url + "/api/state", { headers: { ...headers, cookie } })
      ).json(),
  };
}
const login = async (c, phone) => {
  await fetch(url + "/api/action", {
    method: "POST",
    headers: { "content-type": "application/json", "x-neki": "customer" },
    body: JSON.stringify({
      key: randomUUID(),
      op: "login",
      authType: "register",
      username: "user_" + phone.slice(-4),
      phone,
      name: "Test",
      password: "TestUser@" + phone.slice(-4),
    }),
  });
  const { code } = await c.call({ op: "otp", phone });
  await c.call({ op: "login", phone, code });
};
test("Private lists, concurrent stock reservations, idempotent checkout, counter and demo payments, restart and isolation", async () => {
  let srv = await start();
  try {
    const duplicate = execFileSync(
      process.execPath,
      ["server/launch.mjs", "--build"],
      {
        env: {
          ...process.env,
          NEKI_NO_DOTENV: "1",
          DATABASE_URL: "",
          PORT: "3196",
          NEKI_DATA: join(root, "shop"),
        },
        encoding: "utf8",
        timeout: 6000,
      },
    );
    assert.match(duplicate, /already running/);
    assert.ok(duplicate.includes(url + "/merchant"));
    const m = client("merchant"),
      a = client(),
      b = client();
    await m.call({ op: "login", password: "test-login" });
    await login(a, "9000000011");
    await login(b, "9000000012");
    const state = await m.state();
    const product = { ...state.products[0], price: 3100, stock: 1 };
    await a.call({ op: "product", product, previous: 30 }, true);
    await m.call({ op: "product", product, previous: 30 });
    const list = await a.call({
      op: "list",
      photo:
        "data:image/png;base64," +
        readFileSync("public/192.png").toString("base64"),
      note: "milk",
    });
    assert.equal((await b.state()).requests.length, 0);
    assert.equal((await fetch(url + "/api/photo/" + list.id)).ok, false);
    const lines = [{ id: 0, price: 3100, qty: 1 }];
    await m.call({ op: "quote", request: list.id, rev: 1, lines });
    const order = {
      op: "checkout",
      method: "Demo prepaid",
      bag: "Own",
      lines,
      slot: state.slots[1],
      total: 3100,
    };
    await a.call({ ...order, request: list.id, rev: 1 }, true);
    await a.call({ ...order, lines: [{ ...lines[0], price: 1 }] }, true);
    const key = randomUUID();
    const [x, y] = await Promise.all([
      a.call({ ...order, key }),
      a.call({ ...order, key }),
    ]);
    assert.equal(x.id, y.id);
    assert.equal((await a.state()).orders.length, 1);
    assert.equal((await b.state()).orders.length, 0);
    await b.call(order, true);
    await b.call({ op: "cancel", id: x.id, version: 1, reason: "test" }, true);
    await a.call({ op: "cancel", id: x.id, version: 1, reason: "test" });
    assert.equal((await a.state()).orders[0].paid, 0);
    const first = await Promise.all(
      [a, b].map(async (c) => {
        const res = await c.call({
          ...order,
          lines: [{ id: 1, qty: 1, price: 24800 }],
          total: 24800,
        });
        return res.id;
      }),
    );
    assert.notEqual(...first);
    const results = await Promise.allSettled([a.call(order), b.call(order)]);
    assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal((await b.state()).products[0].stock, 0);
    srv.kill();
    await once(srv, "exit");
    srv = await start();
    const after = await b.state();
    assert.equal(after.products[0].price, 3100);
    assert.equal(after.products[0].stock, 0);
    await login(a, "9000000011");
    assert((await a.state()).orders.some((o) => o.id === first[0]));
  } finally {
    srv.kill();
    await once(srv, "exit");
  }
});
test("Phone shopper and desktop merchant handle pickup, cancellations and missing items", async () => {
  const srv = await start("browser-shop");
  let browser;
  try {
    browser = await chromium.launch({
      channel: process.env.NEKI_BROWSER || "chrome",
    });
    const a = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const m = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    for (const p of [a, m]) {
      p.on("pageerror", (e) => errors.push(e.message));
      p.setDefaultTimeout(12000);
    }
    const click = (p, name) =>
      p.getByRole("button", { name, exact: true }).first().click();
    await m.goto(url + "/merchant");
    await m.getByLabel("Password").fill("test-login");
    await click(m, "Open dashboard");
    await m.getByText("Merchant workspace", { exact: false }).waitFor();
    await a.goto(url);
    await click(a, "Create account");
    await a.locator(".login-portal-card").getByLabel("Full name").fill("Browser pilot");
    await a.locator(".login-portal-card").getByLabel("Mobile number").fill("9000000014");
    await a.locator(".login-portal-card").getByLabel(/Username/i).fill("browser_pilot");
    await a.locator(".login-portal-card").getByLabel("Email address").fill("pilot@example.com");
    await a.locator(".login-portal-card").getByLabel("Password").fill("PilotPass@2026");
    await a.locator(".login-portal-card").getByLabel(/Quick PIN/i).fill("2580");
    await click(a, "Create account");
    await a.getByRole("searchbox").fill("పంచదార");
    await click(a, "Add");
    await click(a, "By amount");
    await a.getByText("625 g · ₹30").waitFor();
    await click(a, "Add to basket");
    await a
      .locator(".basket-bubble")
      .getByText(/sugar added/i)
      .waitFor();
    assert.match(await a.locator(".basket-bubble").innerText(), /₹30/);
    await a.locator(".basket-bubble").click();
    await click(a, "Checkout");
    await a
      .getByLabel("Pickup time", { exact: false })
      .selectOption({ index: 2 });
    await click(a, "Place order");
    await a
      .locator(".live-update")
      .getByText(/Order placed/)
      .waitFor();
    await a.getByText("Submitted", { exact: true }).waitFor();
    const qr = await a.getByAltText("Pickup QR").getAttribute("src");
    const pin = await a.locator(".pass h2").innerText();
    assert.match(pin, /^\d{6}$/);
    const { data, info } = await sharp(Buffer.from(qr.split(",")[1], "base64"))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const decoded = jsQR(new Uint8ClampedArray(data), info.width, info.height);
    assert.ok(decoded?.data);
    await a.reload();
    await click(a, "Orders");
    assert.equal(await a.locator(".pass h2").innerText(), pin);
    await click(a, "Close");
    await a.locator(".order-bubble").getByText("Order placed").waitFor();
    await m
      .getByPlaceholder("Search order, phone or name")
      .fill("Browser pilot");
    await click(m, "Accept order");
    await a
      .locator(".live-update")
      .getByText(/accepted your order/)
      .waitFor();
    await a.locator(".order-bubble").getByText("Order accepted").waitFor();
    if (process.env.NEKI_PREVIEW)
      await a.screenshot({ path: join(tmpdir(), "nekiTracking.png") });
    await click(m, "Pack");
    await a.locator(".order-bubble").getByText("Packing · 1 of 1").waitFor();
    assert.equal(await m.getByLabel("Choose shelf").count(), 0);
    await click(m, "Mark ready");
    await a
      .locator(".live-update")
      .getByText(/Ready for pickup/)
      .waitFor();
    await a.locator(".order-bubble").getByText("Show QR").click();
    await a
      .getByRole("dialog")
      .getByText("Ready for pickup", { exact: true })
      .waitFor();
    if (process.env.NEKI_PREVIEW)
      await a.screenshot({ path: join(tmpdir(), "nekiTimeline.png") });
    await click(a, "I'm on my way");
    await click(a, "I've arrived");
    await m.getByText(/Customer at counter/).waitFor();
    assert.equal(await a.getByAltText("Pickup QR").getAttribute("src"), qr);
    assert.equal(await a.locator(".pass h2").innerText(), pin);
    const headers = { "x-neki": "merchant" };
    const state = await (
      await m.request.get(url + "/api/state", { headers })
    ).json();
    const order = state.orders.find((o) => o.user.name === "Browser pilot");
    assert.ok(!order.pin && !order.pass);
    const verifyQR = () =>
      m.request.post(url + "/api/action", {
        headers,
        data: {
          op: "verify",
          id: order.id,
          version: order.version,
          proof: decoded.data,
          key: randomUUID(),
        },
      });
    assert.equal((await verifyQR()).ok(), true);
    await m.getByPlaceholder("Pickup PIN").fill("000000");
    await click(m, "Verify PIN");
    await m.getByText("Incorrect pickup code").waitFor();
    await m.getByPlaceholder("Pickup PIN").fill(pin);
    await click(m, "Verify PIN");
    await m.getByText("Code verified for", { exact: false }).waitFor();
    const complete = m.getByRole("button", { name: "Complete pickup" });
    assert(await complete.isDisabled());
    await m.locator("article select").selectOption("Cash");
    await complete.click();
    await a.locator('.ticket[data-status="Collected"] .pill').waitFor();
    assert.equal((await verifyQR()).ok(), false);
    assert.equal(await a.getByAltText("Pickup QR").count(), 0);
    await click(a, "Close");
    await a.reload();
    await click(a, "Notifications");
    const feed = a.locator(".update-feed");
    await feed.getByText(/Order collected/).waitFor();
    assert.equal(await feed.locator("button").count(), 7);
    await click(a, "Close");
    await click(a, "Orders");
    await click(a, "Collected");
    const [receiptDl] = await Promise.all([
      a.waitForEvent("download"),
      click(a, "Download receipt (PDF)"),
    ]);
    assert.match(receiptDl.suggestedFilename(), /-receipt\.pdf$/);
    const pdfPath = await receiptDl.path();
    const pdfBuf = readFileSync(pdfPath);
    assert.equal(pdfBuf.subarray(0, 8).toString("latin1"), "%PDF-1.4");
    assert.match(pdfBuf.subarray(-32).toString("latin1"), /%%EOF/);
    assert.ok(pdfBuf.length > 10000);
    await click(a, "Order again");
    await click(a, "Checkout");
    await a
      .getByLabel("Pickup time", { exact: false })
      .selectOption({ index: 2 });
    await click(a, "Place order");
    await click(a, "Cancel order");
    await click(a, "Keep order");
    await a.getByAltText("Pickup QR").waitFor();
    await click(a, "Cancel order");
    await click(a, "Ordered by mistake");
    await click(a, "Confirm cancellation");
    await a
      .locator('.ticket[data-status="Cancelled"]')
      .getByText("No payment taken")
      .waitFor();
    assert.equal(await a.getByAltText("Pickup QR").count(), 0);
    await a.reload();
    await click(a, "Orders");
    await click(a, "Cancelled");
    await a.locator(".cancel-info").getByText("Ordered by mistake").waitFor();
    await click(a, "Order again");
    await click(a, "Checkout");
    await a
      .getByLabel("Pickup time", { exact: false })
      .selectOption({ index: 2 });
    await a
      .getByLabel("Payment", { exact: false })
      .selectOption("Demo prepaid");
    await click(a, "Simulate payment & order");
    await a.getByAltText("Pickup QR").waitFor();
    await click(a, "Close");
    await click(m, "Cancel order");
    await click(m, "Out of stock");
    await click(m, "Confirm cancellation");
    await a
      .locator(".live-update.cancelled")
      .getByRole("button", { name: "View" })
      .click();
    await a.locator(".cancel-info").getByText("Out of stock").waitFor();
    await a.locator(".cancel-info").getByText("Demo refund · ₹30").waitFor();
    assert.equal(await a.locator(".ticket").count(), 2);
    await click(m, "Cancelled");
    await m.locator(".cancel-info").getByText("Out of stock").waitFor();
    if (process.env.NEKI_PREVIEW)
      await a.screenshot({ path: join(tmpdir(), "nekiCancelled.png") });
    await click(a, "Close");
    await click(a, "Upload list");
    await a
      .getByPlaceholder(/2 kg rice/)
      .fill("2kg paneer 1kg dal garam masala");
    await a
      .locator(".list-availability .availability-row.needs-check")
      .filter({ hasText: "2kg paneer" })
      .getByText("Not matched")
      .waitFor();
    await a
      .locator(".list-availability .availability-row.out-stock")
      .filter({ hasText: "Garam masala" })
      .getByText("Out of stock")
      .waitFor();
    await a
      .locator(".list-availability .availability-row.in-stock")
      .filter({ hasText: "Toor dal" })
      .getByText("Available")
      .waitFor();
    await a.getByPlaceholder(/2 kg rice/).fill("500 g sugar and milk");
    await a
      .locator(".list-availability .availability-row.in-stock")
      .filter({ hasText: "White sugar" })
      .getByText("Available")
      .waitFor();
    await click(a, "Send list for quote");
    await a.getByText("Waiting for shop review").waitFor();
    await click(a, "Close");
    await m
      .locator(".live-update")
      .filter({ hasText: "new grocery list" })
      .getByRole("button", { name: "View" })
      .click();
    await click(m, "Prepare quote");
    await m.getByRole("button", { name: /Add unlisted brand/i }).click();
    await m.getByLabel(/Brand & item name/i).fill("Masoor dal");
    await m.getByLabel(/Pack size/i).fill("1 kg");
    await m.getByLabel(/Price in ₹/i).fill("110");
    await m.getByLabel(/Stock qty/i).fill("5");
    await m.getByRole("button", { name: /Save & select item/i }).click();
    await m.getByText("Added Masoor dal to inventory").waitFor();
    await m.getByRole("spinbutton", { name: /Masoor dal/i }).fill("0");
    const entryBox = m.getByPlaceholder(/Enter or find an item/);
    await entryBox.fill("paneer");
    await m
      .locator(".item-check .needs-check")
      .filter({ hasText: "paneer" })
      .getByText(/Not matched/)
      .waitFor();
    await entryBox.fill("garam masala");
    await m
      .locator(".item-check .out-stock")
      .filter({ hasText: "Garam masala" })
      .getByText("Out of stock")
      .waitFor();
    assert.equal(
      await m.getByRole("spinbutton", { name: "Garam masala" }).isDisabled(),
      true,
    );
    await entryBox.fill("500 g sugar");
    await m
      .locator(".item-check .in-stock")
      .filter({ hasText: "White sugar" })
      .getByText("Available")
      .waitFor();
    await entryBox.press("Enter");
    await m.getByText(/White sugar · 500 g entered/).waitFor();
    assert.equal(
      await m.getByRole("spinbutton", { name: /sugar/i }).first().inputValue(),
      "500",
    );
    await m
      .locator(".quote-note .availability-row.in-stock")
      .filter({ hasText: "Fresh toned milk" })
      .getByRole("button", { name: /Enter/ })
      .click();
    await m.getByText(/Fresh toned milk · 1 × 500 ml entered/).waitFor();
    assert.equal(
      await m.getByRole("spinbutton", { name: /toned milk/i }).inputValue(),
      "1",
    );
    await m.getByRole("button", { name: /Send for approval/ }).click();
    await a
      .locator(".live-update")
      .filter({ hasText: "quote is ready" })
      .getByRole("button", { name: "View" })
      .click();
    await a.getByText("Your list is priced").waitFor();
    await a.getByRole("button", { name: /Review basket/ }).click();
    await click(a, "Checkout");
    await a
      .getByLabel("Pickup time", { exact: false })
      .selectOption({ index: 2 });
    await a.getByLabel("Payment", { exact: false }).selectOption({ index: 0 });
    await click(a, "Place order");
    await click(a, "Active");
    await a.getByAltText("Pickup QR").waitFor();
    await m
      .locator(".live-update")
      .filter({ hasText: "Order placed" })
      .getByRole("button", { name: "View" })
      .click();
    await click(m, "Accept order");
    const milk = m
      .locator(".ticket .item")
      .filter({ hasText: "Fresh toned milk" });
    const sugar = m.locator(".ticket .item").filter({ hasText: "White sugar" });
    // Direct Out of stock on a multi-item order drops immediately with NO customer approval
    // and can be restored from Queue if stock arrives, with strictly ZERO customer notifications
    await milk.getByRole("button", { name: "Out of stock" }).click();
    await m
      .locator(".dropped-items")
      .getByText("Fresh toned milk (1 × 500 ml)")
      .waitFor();
    await click(m, "Got stock · Restore");
    await milk.getByRole("button", { name: "Pack", exact: true }).waitFor();
    await milk.getByRole("button", { name: "Out of stock" }).click();
    await m
      .locator(".dropped-items")
      .getByText("Fresh toned milk (1 × 500 ml)")
      .waitFor();
    assert.equal(await m.getByRole("dialog").count(), 0);
    assert.equal(await a.locator(".review-change").count(), 0);
    await sugar.getByRole("button", { name: "Pack", exact: true }).click();
    // Customer does not get out-of-stock message or live toast mid-packing
    await a.waitForTimeout(1200);
    assert.equal(await a.locator(".dropped-items").count(), 0);
    assert.equal(
      await a.locator(".live-update").filter({ hasText: /out of stock/i }).count(),
      0,
    );
    // Once merchant marks Ready, customer sees final packed items and out-of-stock summary in order card
    await click(m, "Mark ready");
    await a
      .locator(".dropped-items")
      .getByText("Fresh toned milk (1 × 500 ml)")
      .waitFor();
    assert.equal(await milk.count(), 0);
    // Place quick 1-item order and verify last-item Out of stock opens Cancel dialog
    await click(a, "Close");
    await a.getByRole("searchbox").fill("Fresh detergent");
    await click(a, "Add");
    await a.locator(".basket-bubble").click();
    await click(a, "Checkout");
    await a
      .getByLabel("Pickup time", { exact: false })
      .selectOption({ index: 2 });
    await click(a, "Place order");
    await m
      .locator(".live-update")
      .filter({ hasText: "Order placed" })
      .getByRole("button", { name: "View" })
      .click();
    await click(m, "Accept order");
    await m
      .locator(".ticket")
      .filter({ hasText: "Fresh detergent" })
      .getByRole("button", { name: "Out of stock" })
      .click();
    await m
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel order" })
      .click();
    await click(m, "Shop closing early");
    await click(m, "Confirm cancellation");
    await click(a, "Cancelled");
    await a.locator(".cancel-info").getByText("Shop closing early").waitFor();
    assert.equal(
      await a.getByRole("button", { name: "Cancelled", pressed: true }).count(),
      1,
    );
    await click(a, "Close");
    await click(m, "Inventory");
    await click(m, "Add product");
    const productDialog = m.getByRole("dialog");
    await productDialog.getByLabel("Name").fill("Ghee");
    await productDialog.getByLabel(/Unit label/).fill("kg");
    await productDialog.getByLabel(/Price in/).fill("600");
    await productDialog.getByLabel(/On hand/).fill("2000");
    await click(m, "Save product");
    await m.locator(".item").filter({ hasText: "Ghee" }).waitFor();
    const invEntry = m.getByPlaceholder(/Enter item & qty/);
    await invEntry.fill("ghee 1kg");
    await m
      .locator(".item-check .in-stock")
      .filter({ hasText: "Ghee" })
      .getByText("Available · 1 kg left after update")
      .waitFor();
    await invEntry.press("Enter");
    await m
      .getByText(/Ghee · 1 kg deducted · DB updated: 2 kg → 1 kg remaining/)
      .waitFor();
    await m.reload();
    await click(m, "Inventory");
    await m
      .locator(".item")
      .filter({ hasText: "Ghee" })
      .getByText(/1000 g stock/)
      .waitFor();
    await m.getByPlaceholder(/Enter item & qty/).fill("ghee 2kg");
    await m
      .locator(".item-check .out-stock")
      .filter({ hasText: "Ghee" })
      .getByText("Only 1 kg available")
      .waitFor();
    for (const width of [320, 390, 768, 1024, 1366]) {
      await a.setViewportSize({ width, height: 844 });
      assert(
        await a.evaluate(() => document.body.scrollWidth <= window.innerWidth),
        "Overflow at " + width,
      );
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    srv.kill();
    await once(srv, "exit");
  }
});

function totpFromSecret(secret) {
  const b32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let val = 0;
  const raw = [];
  for (const c of secret) {
    val = (val << 5) | b32.indexOf(c);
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

test("Customer and merchant 2FA setup, 2-step prompt, and direct 2FA login", async () => {
  const srv = await start("mfa");
  try {
    const cust = client("customer");
    await cust.call({
      op: "login",
      authType: "register",
      username: "mfa_buyer",
      phone: "9876500099",
      name: "MFA Buyer",
      password: "MfaPassword@1",
    });
    const setup = await cust.call({ op: "setup_totp" });
    assert.ok(setup.secret && setup.uri.startsWith("otpauth://totp/"));
    const code = totpFromSecret(setup.secret);
    await cust.call({ op: "confirm_totp", code });
    const s1 = await cust.state();
    assert.equal(s1.customerTotpEnabled, true);
    await cust.call({ op: "logout" });

    // Password login prompts for 2nd-factor 2FA via mfaToken
    const c2 = client("customer");
    const step1 = await c2.call({
      op: "login",
      authType: "userid",
      identifier: "mfa_buyer",
      password: "MfaPassword@1",
    });
    assert.equal(step1.totpRequired, true);
    assert.ok(step1.mfaToken);
    await c2.call({ op: "login", mfaToken: step1.mfaToken, totpCode: code });
    assert.equal((await c2.state()).user?.phone, "9876500099");
    await c2.call({ op: "logout" });

    // Direct 2FA login without password
    const c3 = client("customer");
    await c3.call({
      op: "login",
      authType: "totp",
      identifier: "mfa_buyer",
      totpCode: code,
    });
    assert.equal((await c3.state()).user?.phone, "9876500099");
    await c3.call({ op: "disable_totp" });
    assert.equal((await c3.state()).customerTotpEnabled, false);

    // Merchant setup + direct 2FA login
    const merch = client("merchant");
    await merch.call({ op: "login", password: "test-login" });
    const mSetup = await merch.call({ op: "setup_totp" });
    const mCode = totpFromSecret(mSetup.secret);
    await merch.call({ op: "confirm_totp", code: mCode });
    assert.equal((await merch.state()).merchantTotpEnabled, true);
    await merch.call({ op: "logout" });

    const merchDirect = client("merchant");
    await merchDirect.call({
      op: "login",
      authType: "totp",
      totpCode: mCode,
    });
    const mState = await merchDirect.state();
    assert.equal(mState.staff, true);
    assert.equal(mState.merchantTotpEnabled, true);
    await merchDirect.call({ op: "disable_totp" });
    assert.equal((await merchDirect.state()).merchantTotpEnabled, false);

    // Web Push VAPID public key + subscription lifecycle for customer & merchant
    const vapidRes = await fetch(url + "/api/push/vapid");
    assert.equal(vapidRes.ok, true);
    const { publicKey } = await vapidRes.json();
    assert.ok(publicKey && publicKey.length > 40);

    await c3.call({
      op: "push_subscribe",
      subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/live_cust_test",
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      },
    });
    assert.equal((await c3.state()).pushSubscribed, true);
    await c3.call({
      op: "push_unsubscribe",
      endpoint: "https://fcm.googleapis.com/fcm/send/live_cust_test",
    });
    assert.equal((await c3.state()).pushSubscribed, false);

    await merchDirect.call({
      op: "push_subscribe",
      subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/live_merch_test",
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      },
    });
    assert.equal((await merchDirect.state()).pushSubscribed, true);
  } finally {
    srv.kill();
    await once(srv, "exit");
  }
});
