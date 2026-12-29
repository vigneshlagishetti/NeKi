import { createHmac } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import {
  backfillPasses,
  command,
  held,
  quoted,
  seedSettings,
  str,
  view,
  slots,
} from "../build/server/shop.js";
import {
  assertNotLocked,
  assertStrongPassword,
  assertStrongPin,
  authenticatePlatformAdmin,
  authenticatePlatformAdminWithTotp,
  changeAuthenticatedPassword,
  clearAuthFailure,
  completePasswordReset,
  deleteSession,
  generateTotpSecret,
  getCustomerTotpSecret,
  getSession,
  hashPassword,
  issueMobileOtp,
  listPlatformAdmins,
  loginCustomerWithTotp,
  loginWithIdentifierPassword,
  loginWithPhonePin,
  recordAuthFailure,
  registerCustomerAccount,
  registerOrLoginCustomerPassword,
  requestPasswordReset,
  revokeSessionsBySubject,
  saveSession,
  upsertPlatformAdmin,
  verifyPassword,
  verifySupabaseJwt,
  verifyTotpCode,
} from "../build/server/auth.js";
import {
  buildUpiLink,
  verifyRazorpaySignature,
  verifyRazorpayWebhookSignature,
} from "../build/server/payments.js";
import {
  runAdminOpsAgent,
  runCatalogIndexAgent,
  runCustomerMealAgent,
  runCustomerReorderAgent,
  runExpiryClearanceAgent,
  runMerchantRestockAgent,
  runPricingCopilotAgent,
  runQuoteBuilderAgent,
  runShopAssistantAgent,
  runSmartSearchAgent,
  runSubstitutionAgent,
  runSupportTriageAgent,
} from "../build/server/agents.js";
import {
  authenticateStaff,
  authenticateStaffWithTotp,
  findStore,
  initDatabase,
  listActiveLockouts,
  listBatches,
  listComplianceAlerts,
  listMaintenanceStats,
  runDatabaseMaintenance,
} from "../build/server/db.js";
import {
  getStorageProvider,
  signR2Request,
} from "../build/server/storage.js";
import {
  buildStorePushEvents,
  hasPushSubscription,
  initPush,
  removePushSubscription,
  savePushSubscription,
} from "../build/server/push.js";
import {
  addInventoryBatch,
  consumeBatchesFifo,
  createSupportTicket,
  resolveComplianceAlert,
  updateSupportTicket,
  writeCompliance,
} from "../build/server/platform.js";
import {
  autoEnrichProductAliases,
  computeBatchWac,
  computeDynamicPrice,
  cost,
  formatPackSpecLabel,
  formatPromoBadge,
  grossMarginPercent,
  priceMarkupPercent,
  productTeluguLabel,
  scoreProductSearch,
  stockSeed,
} from "../build/src/model.js";
import { scanProductInput } from "../build/server/scanner.js";
const user = { phone: "9000000018", name: "Test" };
function setup() {
  const s = {
    products: stockSeed(),
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  const submit = {
    op: "checkout",
    lines: [{ id: 0, qty: 1, price: 3200 }],
    total: 3200,
    slot: slots(s)[2],
    bag: "Test",
    method: "Demo prepaid",
  };
  const { id } = command(s, submit, false, user);
  const order = s.orders[0];
  const run = (op, staff, body = {}) =>
    command(
      s,
      { op, id, version: order.version, ...body },
      staff,
      staff ? undefined : user,
    );
  return { s, submit, run, order };
}
test("early pickup is blocked and older open orders get stable credentials", () => {
  const { s, order: o, run } = setup();
  assert.match(o.pin, /^\d{6}$/);
  assert.ok(o.pass);
  assert.throws(() => run("verify", true, { proof: o.pin }));
  assert.throws(() => run("collect", true, { proof: o.pass }));
  delete o.pin;
  delete o.pass;
  assert.equal(backfillPasses(s), 1);
  const { pin, pass } = o;
  assert.equal(backfillPasses(s), 0);
  run("accept", true);
  run("pack", true, { product: 0 });
  assert.throws(() => run("verify", true, { proof: pass }));
  run("ready", true);
  assert.equal(o.pin, pin);
  assert.equal(o.pass, pass);
  assert.throws(() => run("verify", false, { proof: pass }));
  run("verify", true, { proof: pin });
  assert.equal(o.status, "Ready");
  run("collect", true, { proof: pass });
  assert.equal(backfillPasses(s), 0);
  assert.ok(!o.pass && !o.pin);
});
test("approved add-ons reserve stock and update demo balance, rejected changes release stock", () => {
  const { s, submit, order: o, run } = setup();
  run("accept", true);
  const lines = [...submit.lines, { id: 8, qty: 625, price: 4800 }];
  run("propose", false, { lines });
  assert.equal(view(s, false, user).products[8].stock, 11375);
  assert.throws(() => run("resolve", false, { approve: true, total: 6200 }));
  run("resolve", true, { approve: true, total: 6200 });
  assert.equal(o.paid, 6200);
  run("pack", true, { product: 0 });
  run("propose", true, { lines: [...lines, { id: 4, qty: 1, price: 2000 }] });
  assert.throws(() => run("ready", true));
  run("resolve", false, { approve: false });
  assert.equal(view(s, false, user).products[4].stock, 30);
  run("propose", true, { lines: submit.lines });
  run("resolve", false, { approve: true, total: 3200 });
  assert.equal(o.paid, 3200);
  assert.equal(view(s, false, user).products[8].stock, 12000);
});
test("stock issues hold the replacement and protect the original until shopper approval", () => {
  const { s, run, order: o, submit } = setup();
  const bread = { id: 12, qty: 1, price: 5000 };
  const chips = { id: 4, qty: 1, price: 2000 };
  const replace = { unavailable: 0, lines: [chips] };
  run("accept", true);
  assert.throws(() => run("propose", true, { unavailable: 0, lines: [] }));
  assert.throws(() => run("propose", false, replace));
  assert.throws(() =>
    run("propose", true, { unavailable: 0, lines: [{ ...chips, qty: 31 }] }),
  );
  assert.throws(() =>
    run("propose", true, { unavailable: 0, lines: [{ ...chips, price: 1 }] }),
  );
  assert.equal(o.proposal, undefined);
  run("propose", true, replace);
  assert.equal(o.unavailable, 0);
  assert.equal(o.paid, 3200);
  assert.equal(view(s, false, user).products[0].stock, 29);
  assert.equal(view(s, false, user).products[4].stock, 29);
  assert.throws(() => run("pack", true, { product: 0 }));
  assert.throws(() => run("pack", true, { product: 4 }));
  assert.throws(() => run("resolve", true, { approve: true, total: 2000 }));
  assert.throws(() => run("resolve", false, { approve: true, total: 3200 }));
  run("resolve", false, { approve: false });
  assert.equal(view(s, false, user).products[4].stock, 30);
  assert.equal(o.paid, 3200);
  assert.equal(o.unavailable, undefined);
  run("propose", false, { lines: [...submit.lines, bread] });
  run("resolve", true, { approve: true, total: 8200 });
  run("propose", true, { unavailable: 0, lines: [bread, chips] });
  const version = o.version;
  run("pack", true, { product: 12 });
  assert.throws(() => run("ready", true));
  assert.throws(() =>
    run("resolve", false, { approve: true, total: 7000, version }),
  );
  run("resolve", false, { approve: true, total: 7000 });
  assert.equal(o.paid, 7000);
  assert.match(o.history.at(-1).message, /Demo refund ₹12/);
  assert.equal(view(s, false, user).products[0].stock, 30);
  assert.equal(o.lines[0].packed, true);
  assert.equal(o.lines[1].packed, false);
  assert.throws(() => run("ready", true));
  run("pack", true, { product: 4 });
  run("ready", true);
  run("collect", true, { proof: o.pin });
  assert.equal(s.products[0].stock, 30);
  assert.equal(s.products[4].stock, 29);
  assert.equal(s.products[12].stock, 29);
});
test("family pass revocation, expiry, one collection and no double charge", () => {
  const { s, run, order: o } = setup();
  run("accept", true);
  run("pack", true, { product: 0 });
  run("ready", true);
  assert.equal(view(s, true).orders[0].pin, undefined);
  run("share", false);
  const old = o.family;
  run("share", false, { revoke: true });
  assert.throws(() => run("collect", true, { proof: old }));
  run("share", false);
  const pin = o.pin,
    valid = o.slot;
  o.slot = Date.now() - 7201000;
  assert.throws(() => run("collect", true, { proof: pin }));
  o.slot = valid;
  run("collect", true, { proof: o.family });
  assert.throws(() => run("collect", true, { proof: pin }));
  assert.equal(s.products[0].stock, 29);
  assert.equal(o.paid, 3200);
  assert.equal(o.family, undefined);
});
test("slot capacity, concurrent ready orders and no-show recovery", () => {
  const { s, run, submit, order: o } = setup();
  s.settings.capacity = 1;
  assert.throws(() => command(s, submit, false, user));
  s.settings.capacity = 2;
  const { id } = command(s, submit, false, user);
  run("accept", true);
  run("pack", true, { product: 0 });
  run("ready", true);
  run("accept", true, { id, version: 1 });
  run("pack", true, { id, product: 0, version: 2 });
  run("ready", true, { id, version: 3 });
  assert.equal(s.orders.filter((order) => order.status === "Ready").length, 2);
  assert.throws(() => run("missed", true, { reason: "Late" }));
  o.slot = Date.now() - 1900000;
  run("missed", true, { reason: "Late" });
  assert.equal(o.paid, 0);
  assert.equal(view(s, false, user).products[0].stock, 29);
});

test("account updates cover every transition and are private to the buyer", () => {
  const { s, run, order: o } = setup();
  run("accept", true);
  assert.throws(() => run("ready", true));
  run("pack", true, { product: 0 });
  run("ready", true);
  run("arrival", false);
  run("arrived", false);
  run("collect", true, { proof: o.pin });
  const history = view(s, false, user).orders[0].history;
  assert.equal(history.length, 7);
  for (const [index, word] of [
    "placed",
    "accepted",
    "packed",
    "ready",
    "way",
    "arrived",
    "collected",
  ].entries()) {
    assert.ok(history[index].at > 0);
    assert.ok(history[index].message.toLowerCase().includes(word));
  }
  assert.equal(
    view(s, false, { phone: "9000000020", name: "Other" }).orders.length,
    0,
  );
});

test("inventory deduction checks stock, updates DB math, and avoids double deduction", () => {
  const { s } = setup();
  s.products[9].stock = 1000;
  assert.throws(() =>
    command(s, { op: "deduct", id: 9, qty: 2000 }, true),
  );
  assert.equal(s.products[9].stock, 1000);

  s.products[9].stock = 2000;
  const res = command(s, { op: "deduct", id: 9, qty: 1000 }, true);
  assert.equal(res.previousStock, 2000);
  assert.equal(res.stock, 1000);
  assert.equal(s.products[9].stock, 1000);

  const { id: reqId } = command(
    s,
    { op: "list", note: "1kg dal" },
    false,
    user,
  );
  command(s, { op: "deduct", id: 9, qty: 1000, request: reqId }, true);
  assert.equal(s.products[9].stock, 0);
  const dalLine = [{ id: 9, qty: 1000, price: s.products[9].price }];
  command(s, { op: "quote", request: reqId, rev: 1, lines: dalLine }, true);
  const { id: orderId } = command(
    s,
    {
      op: "checkout",
      request: reqId,
      rev: 2,
      lines: dalLine,
      total: s.products[9].price,
      slot: slots(s)[2],
      bag: "Own",
      method: "Demo prepaid",
    },
    false,
    user,
  );
  const order = s.orders.find((o) => o.id === orderId);
  command(s, { op: "accept", id: orderId, version: order.version }, true);
  command(
    s,
    { op: "pack", id: orderId, version: order.version, product: 9 },
    true,
  );
  command(s, { op: "ready", id: orderId, version: order.version }, true);
  command(
    s,
    { op: "collect", id: orderId, version: order.version, proof: order.pin },
    true,
  );
  assert.equal(s.products[9].stock, 0);

  s.products[9].stock = 2000;
  const { id: req2 } = command(
    s,
    { op: "list", note: "1kg dal" },
    false,
    user,
  );
  command(s, { op: "deduct", id: 9, qty: 1000, request: req2 }, true);
  assert.equal(s.products[9].stock, 1000);
  command(s, { op: "dismiss", request: req2, rev: 1 }, true);
  assert.equal(s.products[9].stock, 2000);

  // Store note on brand replacement proposals is saved and cleared on resolve
  s.products[1].stock = 5;
  s.products[2].stock = 5;
  const { id: brandOrderId } = command(
    s,
    {
      op: "checkout",
      lines: [{ id: 1, qty: 1, price: s.products[1].price }],
      total: s.products[1].price,
      slot: slots(s)[2],
      bag: "Own",
      method: "Counter",
    },
    false,
    user,
  );
  const brandOrder = s.orders.find((o) => o.id === brandOrderId);
  command(
    s,
    {
      op: "propose",
      id: brandOrderId,
      version: brandOrder.version,
      unavailable: 1,
      lines: [{ id: 2, qty: 1, price: s.products[2].price }],
      note: "Only Aashirvaad available today",
    },
    true,
  );
  assert.equal(brandOrder.proposalNote, "Only Aashirvaad available today");
  command(
    s,
    {
      op: "resolve",
      id: brandOrderId,
      version: brandOrder.version,
      approve: true,
      total: brandOrder.proposal[0].price,
    },
    false,
    user,
  );
  assert.equal(brandOrder.proposalNote, undefined);
});

test("list quotes hold stock virtually until customer declines or approves", () => {
  const { s } = setup();
  const baseStock = s.products[0].stock; // 30
  const { id: reqA } = command(
    s,
    { op: "list", note: "3 milk" },
    false,
    user,
  );
  command(
    s,
    {
      op: "quote",
      request: reqA,
      rev: 1,
      lines: [{ id: 0, qty: 3, price: s.products[0].price }],
    },
    true,
  );
  // Real shelf stock stays intact while temporary virtual quote holds 3 units
  assert.equal(s.products[0].stock, baseStock);
  assert.equal(quoted(s, 0), 3);
  assert.equal(view(s, true).products[0].quoted, 3);

  // If customer declines (dismiss), virtual hold clears and shelf stock remains untouched
  command(s, { op: "dismiss", request: reqA, rev: 2 }, false, user);
  assert.equal(s.products[0].stock, baseStock);
  assert.equal(quoted(s, 0), 0);
  assert.equal(view(s, true).products[0].quoted, 0);

  // If customer approves & checks out, hold moves cleanly until collected, then cuts permanently
  const { id: reqB } = command(
    s,
    { op: "list", note: "3 milk" },
    false,
    user,
  );
  command(
    s,
    {
      op: "quote",
      request: reqB,
      rev: 1,
      lines: [{ id: 0, qty: 3, price: s.products[0].price }],
    },
    true,
  );
  const { id: ordId } = command(
    s,
    {
      op: "checkout",
      request: reqB,
      rev: 2,
      lines: [{ id: 0, qty: 3, price: s.products[0].price }],
      total: 3 * s.products[0].price,
      slot: slots(s)[2],
      bag: "Own",
      method: "Counter",
    },
    false,
    user,
  );
  assert.equal(s.products[0].stock, baseStock);
  assert.equal(quoted(s, 0), 0);
  assert.equal(held(s, 0), 4); // 1 from setup order + 3 from this approved order
  const ord = s.orders.find((o) => o.id === ordId);
  command(s, { op: "accept", id: ordId, version: ord.version }, true);
  command(s, { op: "pack", id: ordId, version: ord.version, product: 0 }, true);
  command(s, { op: "ready", id: ordId, version: ord.version }, true);
  command(
    s,
    {
      op: "collect",
      id: ordId,
      version: ord.version,
      proof: ord.pin,
      receipt: "Cash",
    },
    true,
  );
  assert.equal(s.products[0].stock, baseStock - 3);
  assert.equal(held(s, 0), 1);
});

test("multiple items can be marked out of stock together or appended while waiting approval", () => {
  const { s } = setup();
  const { id } = command(
    s,
    {
      op: "checkout",
      lines: [
        { id: 0, qty: 1, price: s.products[0].price },
        { id: 1, qty: 1, price: s.products[1].price },
        { id: 2, qty: 1, price: s.products[2].price },
      ],
      total:
        s.products[0].price + s.products[1].price + s.products[2].price,
      slot: slots(s)[2],
      bag: "Own",
      method: "Counter",
    },
    false,
    user,
  );
  const o = s.orders.find((x) => x.id === id);
  command(s, { op: "accept", id, version: o.version }, true);
  // Mark 2 items out of stock together in one batch
  command(
    s,
    {
      op: "propose",
      id,
      version: o.version,
      unavailables: [0, 1],
      lines: [{ id: 2, qty: 1, price: s.products[2].price }],
      note: "Only oil in stock",
    },
    true,
  );
  assert.deepEqual(o.unavailables, [0, 1]);
  assert.equal(o.proposalNote, "Only oil in stock");

  // Also allow appending a replacement for 2 while Store proposal is awaiting customer approval
  command(
    s,
    {
      op: "propose",
      id,
      version: o.version,
      unavailables: [2],
      lines: [{ id: 3, qty: 1, price: s.products[3].price }],
      note: "Basmati rice instead",
    },
    true,
  );
  assert.deepEqual(o.unavailables, [0, 1, 2]);
  assert.equal(o.proposalNote, "Only oil in stock · Basmati rice instead");

  command(
    s,
    {
      op: "resolve",
      id,
      version: o.version,
      approve: true,
      total: s.products[3].price,
    },
    false,
    user,
  );
  assert.equal(o.unavailables, undefined);
  assert.equal(o.lines.length, 1);
  assert.equal(o.lines[0].id, 3);
});

test("separate per-item stockProposals can be approved or declined independently", () => {
  const { s } = setup();
  const milk = s.products[0];
  const atta = s.products[1];
  const eggs = s.products[15];
  const { id } = command(
    s,
    {
      op: "checkout",
      lines: [
        { id: milk.id, qty: 1, price: milk.price },
        { id: atta.id, qty: 1, price: atta.price },
        { id: eggs.id, qty: 1, price: eggs.price },
      ],
      total: milk.price + atta.price + eggs.price,
      slot: slots(s)[2],
      bag: "Own",
      method: "Demo prepaid",
    },
    false,
    user,
  );
  const o = s.orders.find((x) => x.id === id);
  command(s, { op: "accept", id, version: o.version }, true);
  command(
    s,
    {
      op: "propose",
      id,
      version: o.version,
      stockIssues: [
        { missingId: milk.id, note: "Fresh toned milk empty" },
        {
          missingId: atta.id,
          replacement: { id: 3, qty: 1, price: s.products[3].price },
          note: "Only rice available",
        },
      ],
    },
    true,
  );
  assert.equal(o.stockProposals.length, 2);
  const [pMilk, pAtta] = o.stockProposals;

  // Approve item 1 (milk removal) alone — item 2 (atta) remains open
  command(
    s,
    {
      op: "resolve",
      id,
      version: o.version,
      proposalId: pMilk.id,
      approve: true,
      total: atta.price + eggs.price,
    },
    false,
    user,
  );
  assert.equal(o.stockProposals.length, 1);
  assert.equal(o.stockProposals[0].id, pAtta.id);
  assert.equal(o.paid, atta.price + eggs.price);

  // Decline item 2 (atta swap) separately — atta stays on order unchanged
  command(
    s,
    {
      op: "resolve",
      id,
      version: o.version,
      proposalId: pAtta.id,
      approve: false,
    },
    false,
    user,
  );
  assert.equal(o.stockProposals, undefined);
  assert.deepEqual(
    o.lines.map((l) => l.id),
    [atta.id, eggs.id],
  );
});

test("durable scrypt auth, customer PIN login, and persistent DB sessions survive reloads", async () => {
  const hash = hashPassword("pass1234");
  assert.ok(hash.startsWith("scrypt$"));
  assert.equal(verifyPassword("pass1234", hash), true);
  assert.equal(verifyPassword("wrong", hash), false);

  const dir = await mkdtemp(join(tmpdir(), "neki-auth-"));
  try {
    const db = await initDatabase(dir);
    const created = await registerOrLoginCustomerPassword(db, {
      phone: "9876543210",
      name: "Ravi",
      password: "4321",
      register: true,
    });
    assert.equal(created.name, "Ravi");

    await assert.rejects(() =>
      registerOrLoginCustomerPassword(db, {
        phone: "9876543210",
        password: "0000",
      }),
    );

    const signedIn = await registerOrLoginCustomerPassword(db, {
      phone: "9876543210",
      password: "4321",
    });
    assert.equal(signedIn.phone, "9876543210");

    // Weak passwords & weak sequential PINs are rejected under corporate policy
    assert.throws(() => assertStrongPassword("weakpass"));
    assert.throws(() => assertStrongPin("1234"));
    assert.throws(() => assertStrongPin("0000"));
    assertStrongPassword("MyPass@2026");
    assertStrongPin("2580");

    // Full account signup with Username + Email + Phone + Corporate Password + Quick PIN
    const fullAcc = await registerCustomerAccount(db, {
      username: "kiran_shopper",
      email: "kiran@example.com",
      phone: "9876543211",
      name: "Kiran",
      password: "MyPassword@9",
      pin: "2580",
    });
    assert.equal(fullAcc.phone, "9876543211");
    assert.equal(
      (
        await loginWithIdentifierPassword(db, {
          identifier: "kiran_shopper",
          password: "MyPassword@9",
        })
      ).phone,
      "9876543211",
    );
    assert.equal(
      (
        await loginWithIdentifierPassword(db, {
          identifier: "kiran@example.com",
          password: "MyPassword@9",
        })
      ).phone,
      "9876543211",
    );
    assert.equal(
      (
        await loginWithIdentifierPassword(db, {
          identifier: "9876543211",
          password: "MyPassword@9",
        })
      ).phone,
      "9876543211",
    );
    assert.equal(
      (
        await loginWithPhonePin(db, {
          phone: "9876543211",
          pin: "2580",
        })
      ).phone,
      "9876543211",
    );
    await assert.rejects(() =>
      loginWithPhonePin(db, { phone: "9876543211", pin: "0000" }),
    );

    // 5 consecutive failed logins trigger 15-minute DB account lockout
    for (let i = 0; i < 5; i++) {
      await recordAuthFailure(db, "cust:lock_test");
    }
    await assert.rejects(() => assertNotLocked(db, "cust:lock_test"));
    await clearAuthFailure(db, "cust:lock_test");
    await assertNotLocked(db, "cust:lock_test");

    // TOTP 2FA authenticator setup & code verification
    const secret = generateTotpSecret();
    assert.ok(secret.length >= 16);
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
    const validTotp = String(bin % 1000000).padStart(6, "0");
    assert.equal(verifyTotpCode(secret, validTotp), true);
    assert.equal(verifyTotpCode(secret, "000001"), false);

    // Direct 2FA login helpers for Merchant, Customer & Admin
    const beforeMfaAdmin = await authenticatePlatformAdminWithTotp(
      db,
      "vignesh",
      validTotp,
    );
    assert.equal(beforeMfaAdmin.status, "not_enabled");
    await db.query(
      "update platform_admins set totp_secret=$1 where id='adm_primary'",
      [secret],
    );
    const badMfaAdmin = await authenticatePlatformAdminWithTotp(
      db,
      "vignesh",
      "000001",
    );
    assert.equal(badMfaAdmin.status, "invalid");
    const okMfaAdmin = await authenticatePlatformAdminWithTotp(
      db,
      "vignesh",
      validTotp,
    );
    assert.equal(okMfaAdmin.status, "ok");
    await db.query(
      "update platform_admins set totp_secret=null where id='adm_primary'",
    );

    const beforeMfaStaff = await authenticateStaffWithTotp(
      db,
      "pooja",
      validTotp,
    );
    assert.equal(beforeMfaStaff.status, "not_enabled");
    await db.query(
      "update store_memberships set totp_secret=$1 where store_id='pooja' and role='Owner'",
      [secret],
    );
    const badMfaStaff = await authenticateStaffWithTotp(db, "pooja", "000001");
    assert.equal(badMfaStaff.status, "invalid");
    const okMfaStaff = await authenticateStaffWithTotp(db, "pooja", validTotp);
    assert.equal(okMfaStaff.status, "ok");

    await assert.rejects(
      () => loginCustomerWithTotp(db, { identifier: "unknown_2fa", code: validTotp }),
      (err) => err?.notRegistered === true,
    );
    await db.query(
      "update customer_accounts set totp_secret=$1 where phone='9876543211'",
      [secret],
    );
    assert.equal(await getCustomerTotpSecret(db, "9876543211"), secret);
    const directCust = await loginCustomerWithTotp(db, {
      identifier: "kiran_shopper",
      code: validTotp,
    });
    assert.equal(directCust.phone, "9876543211");
    await assert.rejects(() =>
      loginCustomerWithTotp(db, { identifier: "kiran_shopper", code: "000001" }),
    );
    // Customer with 2FA enabled can also reset password using Authenticator App
    const custTotpReset = await requestPasswordReset(db, {
      role: "customer",
      identifier: "kiran_shopper",
    });
    assert.equal(custTotpReset.method, "totp");
    await completePasswordReset(db, {
      role: "customer",
      resetId: "totp",
      identifier: "kiran_shopper",
      code: validTotp,
      newPassword: "ResetWith2fa@99",
    });
    await loginWithIdentifierPassword(db, {
      identifier: "kiran_shopper",
      password: "ResetWith2fa@99",
    });
    await db.query(
      "update customer_accounts set totp_secret=null where phone='9876543211'",
    );
    await db.query(
      "update store_memberships set totp_secret=null where store_id='pooja' and role='Owner'",
    );

    // Unregistered mobile, PIN, and username/email trigger NotRegisteredError before account creation
    await assert.rejects(
      () => issueMobileOtp(db, "9876599999"),
      (err) => err?.notRegistered === true,
    );
    await assert.rejects(
      () =>
        loginWithIdentifierPassword(db, {
          identifier: "unknown_user",
          password: "SomePassword@1",
        }),
      (err) => err?.notRegistered === true,
    );
    await assert.rejects(
      () => loginWithPhonePin(db, { phone: "9876599999", pin: "2580" }),
      (err) => err?.notRegistered === true,
    );

    // Direct Google OAuth pending completion token links to customer account cleanly
    await db.query(
      `insert into otp_challenges(id, target, channel, code_hash, tries, expires)
       values('goog_test123', $1, 'google_pending', 'ok', 0, $2)`,
      [
        JSON.stringify({
          uid: "google:sub_001",
          email: "google_buyer@example.com",
          name: "Google Buyer",
        }),
        Date.now() + 60000,
      ],
    );
    const pendingRes = await verifySupabaseJwt(db, "goog_test123");
    assert.equal(pendingRes.needsPhone, true);
    assert.equal(pendingRes.email, "google_buyer@example.com");
    const completedRes = await verifySupabaseJwt(
      db,
      "goog_test123",
      "9876511111",
      "Google Buyer",
    );
    assert.equal(completedRes.user?.phone, "9876511111");
    assert.equal(completedRes.user?.name, "Google Buyer");

    // Separate Admin vs Merchant (Pooja) vs Customer credentials
    const primaryAdmin = await authenticatePlatformAdmin(
      db,
      process.env.NEKI_ADMIN_ID || "vignesh",
      process.env.NEKI_ADMIN_PASSWORD || "neki-admin",
    );
    assert.equal(primaryAdmin?.role, "SuperAdmin");
    // Co-admin created by SuperAdmin works; regular Admin cannot create other Admins
    await upsertPlatformAdmin(db, primaryAdmin?.role, {
      username: "ops_helper",
      name: "Ops Helper",
      role: "Admin",
      password: "OpsPass@99",
    });
    const ops = await authenticatePlatformAdmin(db, "ops_helper", "OpsPass@99");
    assert.equal(ops?.role, "Admin");
    await assert.rejects(() =>
      upsertPlatformAdmin(db, ops?.role, {
        username: "rogue_admin",
        password: "BadPass@1",
      }),
    );
    assert.equal((await listPlatformAdmins(db)).length, 2);
    // Customer password cannot authenticate as Pooja Kiranam staff or Platform Admin
    assert.equal(await authenticateStaff(db, "pooja", "MyPassword@9"), undefined);
    assert.equal(await authenticatePlatformAdmin(db, "kiran_shopper", "MyPassword@9"), undefined);

    // Global session revocation ("Sign out all devices")
    await saveSession(db, "sess_a", {
      kind: "customer",
      subject: "customer:9876543211",
      user: fullAcc,
      expires: Date.now() + 60000,
    });
    await saveSession(db, "sess_b", {
      kind: "customer",
      subject: "customer:9876543211",
      user: fullAcc,
      expires: Date.now() + 60000,
    });
    assert.equal(await revokeSessionsBySubject(db, "customer:9876543211"), 2);
    assert.equal(await getSession(db, "sess_a"), undefined);

    // Idle timeout expiry (passive reads must NOT extend lastActive; active touch MUST extend it)
    const oldTs = Date.now() - 10 * 60 * 1000;
    await saveSession(db, "sess_idle_check", {
      kind: "customer",
      subject: "customer:9876543211",
      user: fullAcc,
      createdAt: oldTs,
      lastActive: oldTs,
      expires: Date.now() + 600000,
    });
    const passive = await getSession(db, "sess_idle_check");
    assert.equal(passive?.lastActive, oldTs);
    const touched = await getSession(db, "sess_idle_check", { touch: true });
    assert.ok((touched?.lastActive || 0) > oldTs);
    // Returning within 2 days (e.g. 36h) stays valid and rolls expiry forward another 2 days
    const returningTs = Date.now() - 36 * 60 * 60 * 1000;
    await saveSession(db, "sess_active_2d", {
      kind: "customer",
      subject: "customer:9876543211",
      user: fullAcc,
      createdAt: returningTs,
      lastActive: returningTs,
      expires: Date.now() + 12 * 60 * 60 * 1000,
    });
    const renewed = await getSession(db, "sess_active_2d", { touch: true });
    assert.ok(renewed && renewed.expires > Date.now() + 36 * 60 * 60 * 1000);

    // Expired idle token (> 2 days inactivity) returns undefined and deletes row from user_sessions
    await saveSession(db, "sess_idle", {
      kind: "customer",
      subject: "customer:9876543211",
      user: fullAcc,
      createdAt: Date.now() - 50 * 60 * 60 * 1000,
      lastActive: Date.now() - 49 * 60 * 60 * 1000,
      expires: Date.now() + 60000,
    });
    assert.equal(await getSession(db, "sess_idle"), undefined);

    const sessToken = "tok_" + Math.random().toString(36).slice(2);
    await saveSession(db, sessToken, {
      kind: "customer",
      user: signedIn,
      expires: Date.now() + 60000,
    });
    await db.close();

    // Reopen fresh DB instance to ensure session persisted to database
    const reopened = await initDatabase(dir);
    const restored = await getSession(reopened, sessToken);
    assert.equal(restored?.user?.phone, "9876543210");
    await deleteSession(reopened, sessToken);
    assert.equal(await getSession(reopened, sessToken), undefined);
    await reopened.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("password reset for customer, merchant, and admin + compliance alerts workflow", async () => {
  const dir = await mkdtemp(join(tmpdir(), "neki-reset-"));
  try {
    const db = await initDatabase(dir);

    // 1. Customer reset + PIN reset + lockout clearing + session revocation
    const cust = await registerCustomerAccount(db, {
      username: "reset_buyer",
      email: "buyer@example.com",
      phone: "9876500001",
      name: "Buyer",
      password: "OldPass@2025",
      pin: "2580",
    });
    await recordAuthFailure(db, "cust:9876500001");
    await saveSession(db, "cust_old_sess", {
      kind: "customer",
      subject: "customer:9876500001",
      user: cust,
      expires: Date.now() + 60000,
    });
    const custReq = await requestPasswordReset(db, {
      role: "customer",
      identifier: "reset_buyer",
    });
    assert.ok(custReq.code);
    const custDone = await completePasswordReset(db, {
      role: "customer",
      resetId: custReq.resetId,
      code: custReq.code,
      newPassword: "NewPass@2026",
      newPin: "7391",
    });
    assert.equal(custDone.revokedSessions, 1);
    assert.equal(await getSession(db, "cust_old_sess"), undefined);
    await assert.rejects(() =>
      loginWithIdentifierPassword(db, {
        identifier: "reset_buyer",
        password: "OldPass@2025",
      }),
    );
    assert.equal(
      (
        await loginWithIdentifierPassword(db, {
          identifier: "reset_buyer",
          password: "NewPass@2026",
        })
      ).phone,
      "9876500001",
    );
    assert.equal(
      (await loginWithPhonePin(db, { phone: "9876500001", pin: "7391" })).phone,
      "9876500001",
    );

    // 2. Merchant reset + Store Code check + authenticated change password
    const merchReq = await requestPasswordReset(db, {
      role: "merchant",
      storeId: "pooja",
    });
    assert.ok(merchReq.code);
    await assert.rejects(() =>
      completePasswordReset(db, {
        role: "merchant",
        resetId: merchReq.resetId,
        code: merchReq.code,
        newPassword: "ShopReset@2026",
        storeId: "pooja",
        storeCode: "WRONG1",
        expectedStoreCode: "PK1001",
      }),
    );
    await completePasswordReset(db, {
      role: "merchant",
      resetId: merchReq.resetId,
      code: merchReq.code,
      newPassword: "ShopReset@2026",
      storeId: "pooja",
      storeCode: "PK1001",
      expectedStoreCode: "PK1001",
    });
    assert.ok(await authenticateStaff(db, "pooja", "ShopReset@2026"));

    // 3. Platform Admin reset + persistence across DB reopen
    const admReq = await requestPasswordReset(db, {
      role: "admin",
      username: process.env.NEKI_ADMIN_ID || "vignesh",
    });
    assert.ok(admReq.code);
    await completePasswordReset(db, {
      role: "admin",
      resetId: admReq.resetId,
      code: admReq.code,
      newPassword: "AdminReset@2026",
      username: process.env.NEKI_ADMIN_ID || "vignesh",
    });
    assert.ok(
      await authenticatePlatformAdmin(
        db,
        process.env.NEKI_ADMIN_ID || "vignesh",
        "AdminReset@2026",
      ),
    );
    await changeAuthenticatedPassword(db, {
      role: "admin",
      subjectKey: process.env.NEKI_ADMIN_ID || "vignesh",
      currentPassword: "AdminReset@2026",
      newPassword: "AdminRotated@2026",
    });
    assert.ok(
      await authenticatePlatformAdmin(
        db,
        process.env.NEKI_ADMIN_ID || "vignesh",
        "AdminRotated@2026",
      ),
    );
    await db.close();

    // Ensure custom Admin & Merchant reset passwords survive server DB reopen
    const db2 = await initDatabase(dir);
    assert.ok(
      await authenticatePlatformAdmin(
        db2,
        process.env.NEKI_ADMIN_ID || "vignesh",
        "AdminRotated@2026",
      ),
    );
    assert.ok(await authenticateStaff(db2, "pooja", "ShopReset@2026"));

    // 4. Compliance Alerts + Active Lockout listing & resolution
    for (let i = 0; i < 5; i++) {
      await recordAuthFailure(db2, "cust:9988776655");
    }
    const lockouts = await listActiveLockouts(db2);
    assert.equal(lockouts.length, 1);
    assert.equal(lockouts[0].key, "cust:9988776655");

    const alertId = await writeCompliance(db2, {
      severity: "critical",
      category: "lockout",
      actorRole: "Customer",
      actorId: "cust:9988776655",
      title: "Customer Brute Force Lockout",
      detail: "5/5 failed logins",
      ip: "127.0.0.1",
    });
    const alertsBefore = await listComplianceAlerts(db2);
    assert.equal(alertsBefore.length, 1);
    assert.equal(alertsBefore[0].status, "Open");

    await resolveComplianceAlert(
      db2,
      alertId,
      "vignesh",
      "Resolved",
      "Verified caller",
    );
    const alertsAfter = await listComplianceAlerts(db2);
    assert.equal(alertsAfter[0].status, "Resolved");
    assert.equal(alertsAfter[0].resolvedBy, "vignesh");

    // 5. Cloudflare R2 SigV4 signing & storage mode detection + DB cleanup & order archival
    const signed = signR2Request({
      method: "PUT",
      accountId: "acc123",
      accessKeyId: "key123",
      secretAccessKey: "sec123",
      bucket: "neki-media",
      keyPath: "product-photos/pooja/1.webp",
      payload: Buffer.from("webpdata"),
      contentType: "image/webp",
      now: new Date("2026-12-26T00:00:00Z"),
    });
    assert.equal(
      signed.url,
      "https://acc123.r2.cloudflarestorage.com/neki-media/product-photos/pooja/1.webp",
    );
    assert.ok(signed.headers.Authorization.startsWith("AWS4-HMAC-SHA256 "));
    assert.equal(getStorageProvider(), "database");

    await db2.query(
      "insert into otp_challenges(id, target, channel, code_hash, tries, expires) values('expired_otp_1', '999', 'mobile', 'x', 0, $1)",
      [Date.now() - 60000],
    );
    await db2.query(
      "insert into user_sessions(token, kind, subject, data, expires, created_at) values('expired_sess_1', 'customer', 'customer:999', '{}'::jsonb, $1, $1)",
      [Date.now() - 60000],
    );
    await db2.query(
      "insert into operations(key, hash, action, response, created) values('old_op_1', 'h', 'test', '{}'::jsonb, $1)",
      [new Date(Date.now() - 10 * 86400000).toISOString()],
    );
    // Insert one old Collected order (40 days old) + one active order inside pooja store doc
    const stRes = await db2.query("select doc from stores where id='pooja'");
    const doc = stRes.rows[0].doc;
    doc.orders.push(
      {
        id: "ARC101",
        status: "Collected",
        created: Date.now() - 40 * 86400000,
        total: 5000,
        paid: 5000,
        lines: [],
        user: { phone: "9876543210", name: "Old Buyer" },
      },
      {
        id: "LIVE102",
        status: "Accepted",
        created: Date.now() - 40 * 86400000,
        total: 5000,
        paid: 5000,
        lines: [],
        user: { phone: "9876543210", name: "Active Buyer" },
      },
    );
    await db2.query("update stores set doc=$1::jsonb where id='pooja'", [
      JSON.stringify(doc),
    ]);

    const maint = await runDatabaseMaintenance(db2, {
      opTtlMs: 7 * 86400000,
      orderArchiveAgeMs: 30 * 86400000,
    });
    assert.equal(maint.expiredOtp >= 1, true);
    assert.equal(maint.expiredSessions >= 1, true);
    assert.equal(maint.prunedOperations >= 1, true);
    assert.equal(maint.archivedOrders, 1);

    // Migration marker must survive cleanup intact
    const migRow = await db2.query(
      "select id from otp_challenges where id='mig:corp_session_reset_v1'",
    );
    assert.equal(migRow.rows.length, 1);

    const statsAfter = await listMaintenanceStats(db2);
    assert.equal(statsAfter.archivedOrders, 1);
    const updatedStore = await db2.query("select doc from stores where id='pooja'");
    const remainingIds = updatedStore.rows[0].doc.orders.map((o) => o.id);
    assert.equal(remainingIds.includes("ARC101"), false);
    assert.equal(remainingIds.includes("LIVE102"), true);

    await db2.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("UPI QR/UTR checkout, merchant verification, and Razorpay HMAC signature validation", () => {
  const s = {
    products: stockSeed(),
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  const ledger = [];
  const { id } = command(
    s,
    {
      op: "checkout",
      lines: [{ id: 0, qty: 1, price: s.products[0].price }],
      total: s.products[0].price,
      slot: slots(s)[2],
      bag: "Own",
      method: "UPI",
    },
    false,
    user,
    { onLedger: (e) => ledger.push(e) },
  );
  const o = s.orders.find((x) => x.id === id);
  assert.equal(o.method, "UPI");
  assert.equal(o.paid, 0);

  const link = buildUpiLink({
    upiId: "pooja.kiranam@upi",
    storeName: "Pooja Kiranam",
    amountPaise: o.total,
    orderId: o.id,
  });
  assert.ok(link.startsWith("upi://pay?"));
  assert.ok(link.includes("pa=pooja.kiranam%40upi"));

  command(
    s,
    { op: "submit_upi", id: o.id, version: o.version, utr: "435612987654" },
    false,
    user,
    { onLedger: (e) => ledger.push(e) },
  );
  assert.equal(o.upiRef, "435612987654");
  assert.equal(ledger[0].status, "Pending");

  command(s, { op: "confirm_upi", id: o.id, version: o.version }, true, undefined, {
    onLedger: (e) => ledger.push(e),
  });
  assert.equal(o.paid, o.total);
  assert.equal(ledger[1].status, "Captured");

  // Cancelling a UPI-paid order tracks Pending UPI refund until customer shares UPI / shop marks sent
  command(
    s,
    {
      op: "cancel",
      id: o.id,
      version: o.version,
      reason: "Customer requested cancellation",
      defaultCustomerUpi: "savedbuyer@ybl",
    },
    false,
    user,
    { onLedger: (e) => ledger.push(e) },
  );
  assert.equal(o.refundDue, o.total || ledger[1].amount);
  assert.equal(o.refundStatus, "Pending");
  assert.equal(o.customerUpi, "savedbuyer@ybl");
  assert.equal(ledger[2].kind, "Refund");
  assert.equal(ledger[2].status, "Pending");
  command(
    s,
    { op: "set_refund_upi", id: o.id, customerUpi: "ravi@upi" },
    false,
    user,
  );
  assert.equal(o.customerUpi, "ravi@upi");
  command(s, { op: "mark_upi_refund", id: o.id }, true);
  assert.equal(o.refundStatus, "Refunded");

  // Merchant scanner QR version persisted & cleared cleanly in settings
  command(
    s,
    { op: "settings", settings: s.settings, paymentQrVersion: 1700000 },
    true,
  );
  assert.equal(s.settings.paymentQrVersion, 1700000);
  command(
    s,
    { op: "settings", settings: s.settings, removePaymentQr: true },
    true,
  );
  assert.equal(s.settings.paymentQrVersion, undefined);

  const prevSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_SECRET = "test_rzp_secret";
  try {
    const sig = createHmac("sha256", "test_rzp_secret")
      .update("order_1|pay_1")
      .digest("hex");
    assert.equal(
      verifyRazorpaySignature({
        razorpayOrderId: "order_1",
        razorpayPaymentId: "pay_1",
        razorpaySignature: sig,
      }),
      true,
    );
    assert.equal(
      verifyRazorpaySignature({
        razorpayOrderId: "order_1",
        razorpayPaymentId: "pay_1",
        razorpaySignature: "tampered",
      }),
      false,
    );

    const webhookBody = JSON.stringify({ event: "payment.captured" });
    const whSig = createHmac("sha256", "whsec_test_123")
      .update(webhookBody)
      .digest("hex");
    assert.equal(
      verifyRazorpayWebhookSignature(webhookBody, whSig, "whsec_test_123"),
      true,
    );
    assert.equal(
      verifyRazorpayWebhookSignature(webhookBody, "bad_sig", "whsec_test_123"),
      false,
    );
  } finally {
    if (prevSecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = prevSecret;
  }

  // Real-time Razorpay upgrade on unpaid order + cancel auto-refund ledger
  const s2 = {
    products: stockSeed(),
    orders: [],
    requests: [],
    settings: { address: "Main Road", open: 0, close: 24, capacity: 8, paused: false },
  };
  const rzpLedger = [];
  const co2 = command(
    s2,
    {
      op: "checkout",
      lines: [{ id: 0, qty: 1, price: s2.products[0].price }],
      total: s2.products[0].price,
      method: "UPI",
      bag: "Own",
      slot: slots(s2)[2],
    },
    false,
    user,
  );
  const o2 = s2.orders.find((x) => x.id === co2.id);
  command(
    s2,
    {
      op: "pay_razorpay",
      id: o2.id,
      version: o2.version,
      razorpayPaymentId: "pay_realtime_123",
    },
    false,
    user,
    { onLedger: (e) => rzpLedger.push(e) },
  );
  assert.equal(o2.method, "Razorpay");
  assert.equal(o2.paid, o2.total);
  assert.equal(o2.paymentId, "pay_realtime_123");
  assert.equal(rzpLedger[0].kind, "Capture");
  command(
    s2,
    { op: "cancel", id: o2.id, version: o2.version, reason: "Out of stock" },
    true,
    undefined,
    { onLedger: (e) => rzpLedger.push(e) },
  );
  assert.equal(o2.refundDue, o2.total);
  assert.equal(rzpLedger[1].kind, "Refund");
  assert.equal(rzpLedger[1].providerRef, "pay_realtime_123");
});

test("AI Shop Assistant, Merchant Restock Planner, and Ticket Triage agents bound outputs safely", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const products = stockSeed();
    products[0].stock = 5;
    products[1].stock = 0;

    const shopRes = await runShopAssistantAgent({
      message: "1 Fresh toned milk\nWhole wheat atta\nDragon fruit",
      products,
      storeName: "Pooja Kiranam",
    });
    assert.ok(shopRes.items.some((i) => i.id === products[0].id));
    assert.ok(!shopRes.items.some((i) => i.id === products[1].id));
    assert.ok(shopRes.unavailable.length >= 1);

    const restockRes = await runMerchantRestockAgent({
      products,
      orders: [],
      storeName: "Pooja Kiranam",
    });
    assert.ok(
      restockRes.restock.some(
        (r) => r.productId === products[1].id && r.priority === "High",
      ),
    );

    const triageRes = await runSupportTriageAgent({
      ticket: {
        id: "TKT999",
        storeId: "pooja",
        customerPhone: "9876543210",
        subject: "UPI check",
        message: "Refund status?",
        status: "Disputed",
        disputeReason: "Pending refund",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
      actorRole: "Admin",
      storeName: "Pooja Kiranam",
    });
    assert.ok(triageRes.draftReply.includes("TKT999"));
    assert.equal(triageRes.suggestedAction, "message_merchant");
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test("Web Push VAPID key persistence, subscriptions, and order lifecycle notification payloads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "neki-push-"));
  const db = await initDatabase(dir);
  try {
    const pub1 = await initPush(db);
    assert.ok(pub1.length > 40);
    const pub2 = await initPush(db);
    assert.equal(pub1, pub2);

    await savePushSubscription(db, {
      role: "customer",
      subject: "9876543210",
      subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/sample_device_1",
        keys: {
          p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
          auth: "tBHItJI5svbpez7KI4CCXg",
        },
      },
    });
    assert.equal(await hasPushSubscription(db, "customer", "9876543210"), true);
    await removePushSubscription(
      db,
      "https://fcm.googleapis.com/fcm/send/sample_device_1",
    );
    assert.equal(await hasPushSubscription(db, "customer", "9876543210"), false);

    const sampleOrder = {
      id: "PK1009",
      user: { phone: "9876543210", name: "Ravi" },
      lines: [
        { id: 0, name: "Milk", qty: 1, packed: true },
        { id: 1, name: "Atta", qty: 1, packed: true },
      ],
      total: 28000,
      paid: 0,
      method: "UPI",
      upiRef: "UTR445566778899",
      pin: "482910",
    };
    const doc = { orders: [sampleOrder], requests: [] };

    const checkoutEv = buildStorePushEvents({
      op: "checkout",
      actorIsStaff: false,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: {},
      result: { id: "PK1009" },
    });
    assert.equal(checkoutEv.length, 2);
    assert.match(checkoutEv[0].payload.title, /Order Kept/);
    assert.match(checkoutEv[0].payload.body, /482910/);
    assert.match(checkoutEv[1].payload.title, /New Order #PK1009/);

    const packedEv = buildStorePushEvents({
      op: "pack",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { id: "PK1009", pack: true },
      result: {},
    });
    assert.match(packedEv[0].payload.title, /Order Packed/);

    const readyEv = buildStorePushEvents({
      op: "ready",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { id: "PK1009" },
      result: {},
    });
    assert.match(readyEv[0].payload.title, /Order Ready/);
    assert.match(readyEv[0].payload.body, /482910/);

    const paidEv = buildStorePushEvents({
      op: "confirm_upi",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { id: "PK1009" },
      result: {},
    });
    assert.match(paidEv[0].payload.title, /Payment Confirmed/);

    const deliveredEv = buildStorePushEvents({
      op: "collect",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { id: "PK1009" },
      result: {},
    });
    assert.match(deliveredEv[0].payload.title, /Delivered/);

    const cancelledEv = buildStorePushEvents({
      op: "cancel",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { id: "PK1009" },
      result: {},
    });
    assert.match(cancelledEv[0].payload.title, /Cancelled/);

    const refundUpiEv = buildStorePushEvents({
      op: "set_refund_upi",
      actorIsStaff: false,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc: {
        orders: [{ ...sampleOrder, refundDue: 12000, customerUpi: "ravi@upi" }],
        requests: [],
      },
      actionPayload: { id: "PK1009" },
      result: {},
    });
    assert.equal(refundUpiEv[0].role, "merchant");
    assert.match(refundUpiEv[0].payload.title, /Refund UPI Received/);
    assert.match(refundUpiEv[0].payload.url || "", /^\/merchant\/\?tab=Queue&q=PK1009/);

    const customerApprovedEv = buildStorePushEvents({
      op: "resolve",
      actorIsStaff: false,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { id: "PK1009", approve: true },
      result: {},
    });
    assert.equal(customerApprovedEv[0].role, "merchant");
    assert.match(customerApprovedEv[0].payload.title, /Customer Approved Changes · #PK1009/);
    assert.match(customerApprovedEv[0].payload.url || "", /^\/merchant\/\?tab=Queue&q=PK1009/);

    const staffApprovedEv = buildStorePushEvents({
      op: "resolve",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { id: "PK1009", approve: true },
      result: {},
    });
    assert.equal(staffApprovedEv[0].role, "customer");
    assert.match(staffApprovedEv[0].payload.title, /Extra Items Approved · #PK1009/);
    assert.match(staffApprovedEv[0].payload.url || "", /^\/shop\/store\/PK1001\?order=PK1009/);

    const quoteDeclinedEv = buildStorePushEvents({
      op: "dismiss",
      actorIsStaff: false,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc,
      actionPayload: { request: "REQ1" },
      result: {},
    });
    assert.equal(quoteDeclinedEv[0].role, "merchant");
    assert.match(quoteDeclinedEv[0].payload.title, /Customer Declined Quote/);
    assert.equal(quoteDeclinedEv[0].payload.url, "/merchant/?tab=Lists");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("out-of-stock drop skips customer approval, syncs inventory, and refunds online excess ONLY on pickup completion", () => {
  const s = {
    products: stockSeed(),
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  const p0 = s.products[0];
  const p1 = s.products[1];
  const customer = { name: "Sita", phone: "9000000011" };
  const slot = slots(s)[2];
  const initialTotal = p0.price * 2 + p1.price;
  const packedTotal = p1.price;
  const excessRefund = p0.price * 2;

  // Online UPI prepaid order (2 items)
  const placed = command(
    s,
    {
      op: "checkout",
      defaultCustomerUpi: "sita@okaxis",
      lines: [
        { id: p0.id, qty: 2, price: p0.price },
        { id: p1.id, qty: 1, price: p1.price },
      ],
      total: initialTotal,
      slot,
      bag: "Bring my own bag",
      method: "UPI",
    },
    false,
    customer,
  );
  const oid = placed.id;
  const order = s.orders.find((o) => o.id === oid);
  assert.equal(order.total, initialTotal);

  // Customer pays full total upfront via UPI and merchant confirms
  command(
    s,
    {
      op: "submit_upi",
      id: oid,
      utr: "123456789012",
      customerUpi: "sita@okaxis",
      version: order.version,
    },
    false,
    customer,
  );
  command(s, { op: "confirm_upi", id: oid, version: order.version }, true);
  assert.equal(order.paid, initialTotal);

  // Accept order
  command(s, { op: "accept", id: oid, version: order.version }, true);
  assert.equal(order.status, "Accepted");

  // Merchant drops p0 as unavailable during packing (no approval gate!)
  command(
    s,
    { op: "mark_unavailable", id: oid, product: p0.id, version: order.version },
    true,
  );
  assert.equal(order.proposal, undefined);
  assert.equal(order.stockProposals, undefined);
  assert.equal(order.lines.length, 1);
  assert.equal(order.outOfStock.length, 1);
  assert.equal(order.outOfStock[0].id, p0.id);
  assert.equal(order.total, packedTotal);
  // Customer view conceals outOfStock and shows original total until Ready
  const packingCustView = view(s, false, customer).orders.find((o) => o.id === oid);
  assert.equal(packingCustView.outOfStock, undefined);
  assert.equal(packingCustView.total, initialTotal);
  // No push notification is emitted mid-packing on mark_unavailable
  assert.equal(
    buildStorePushEvents({
      op: "mark_unavailable",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc: s,
      actionPayload: { id: oid },
      result: {},
    }).length,
    0,
  );
  // Payment remains full amount and NO refund is triggered before pickup is completed
  assert.equal(order.paid, initialTotal);
  assert.equal(order.refundDue || 0, 0);
  // Store catalog auto-marks p0 stock = 0
  assert.equal(s.products.find((p) => p.id === p0.id).stock, 0);

  // If merchant gets stock back during packing, restore_unavailable brings item back cleanly with 0 customer notifications
  command(
    s,
    { op: "restore_unavailable", id: oid, product: p0.id, version: order.version },
    true,
  );
  assert.equal(order.lines.length, 2);
  assert.equal(order.outOfStock, undefined);
  assert.equal(order.total, initialTotal);
  assert.ok(s.products.find((p) => p.id === p0.id).stock >= 2);
  assert.equal(
    buildStorePushEvents({
      op: "restore_unavailable",
      actorIsStaff: true,
      storeId: "pooja",
      storeCode: "PK1001",
      storeName: "Pooja Kiranam",
      doc: s,
      actionPayload: { id: oid },
      result: {},
    }).length,
    0,
  );
  // Mark p0 out of stock again before ready
  command(
    s,
    { op: "mark_unavailable", id: oid, product: p0.id, version: order.version },
    true,
  );
  assert.equal(s.products.find((p) => p.id === p0.id).stock, 0);

  // Pack remaining item & mark Ready -> now customer sees final outOfStock & packed total in card,
  // while Ready push notification stays clean without out-of-stock alerts
  command(s, { op: "pack", id: oid, product: p1.id, version: order.version }, true);
  command(s, { op: "ready", id: oid, version: order.version }, true);
  assert.equal(order.status, "Ready");
  assert.equal(order.refundDue || 0, 0);
  const readyCustView = view(s, false, customer).orders.find((o) => o.id === oid);
  assert.equal(readyCustView.outOfStock.length, 1);
  assert.equal(readyCustView.total, packedTotal);
  const readyEv = buildStorePushEvents({
    op: "ready",
    actorIsStaff: true,
    storeId: "pooja",
    storeCode: "PK1001",
    storeName: "Pooja Kiranam",
    doc: s,
    actionPayload: { id: oid },
    result: {},
  });
  assert.doesNotMatch(readyEv[0].payload.body, /out of stock/i);

  // Complete pickup -> consolidated out-of-stock excess refund is issued now!
  command(
    s,
    {
      op: "collect",
      id: oid,
      proof: order.pass,
      version: order.version,
      defaultCustomerUpi: "sita@okaxis",
    },
    true,
  );
  assert.equal(order.status, "Collected");
  assert.equal(order.refundDue, excessRefund);
  assert.equal(order.refundStatus, "Pending");
  assert.equal(order.customerUpi, "sita@okaxis");
  assert.equal(order.paid, packedTotal);

  // Pre-pickup cancellation on another paid order still refunds full paid amount
  s.products.find((p) => p.id === p0.id).stock = 5;
  const fullCancelRes = command(
    s,
    {
      op: "checkout",
      lines: [
        { id: p0.id, qty: 1, price: p0.price },
        { id: p1.id, qty: 1, price: p1.price },
      ],
      total: p0.price + p1.price,
      slot,
      bag: "Bring my own bag",
      method: "Demo prepaid",
    },
    false,
    { name: "Gita", phone: "9000000012" },
  );
  const fo = s.orders.find((o) => o.id === fullCancelRes.id);
  command(s, { op: "accept", id: fo.id, version: fo.version }, true);
  command(
    s,
    { op: "mark_unavailable", id: fo.id, product: p0.id, version: fo.version },
    true,
  );
  command(
    s,
    {
      op: "cancel",
      id: fo.id,
      reason: "Customer changed mind",
      version: fo.version,
    },
    true,
  );
  assert.equal(fo.refundDue, p0.price + p1.price);

  // Offline Counter order: dropped item reduces bill so customer pays only packed total
  s.products.find((p) => p.id === p0.id).stock = 5;
  const offRes = command(
    s,
    {
      op: "checkout",
      lines: [
        { id: p0.id, qty: 1, price: p0.price },
        { id: p1.id, qty: 1, price: p1.price },
      ],
      total: p0.price + p1.price,
      slot,
      bag: "Bring my own bag",
      method: "Counter",
    },
    false,
    { name: "Ravi", phone: "9000000013" },
  );
  const offOrder = s.orders.find((o) => o.id === offRes.id);
  command(s, { op: "accept", id: offOrder.id, version: offOrder.version }, true);
  command(
    s,
    { op: "mark_unavailable", id: offOrder.id, product: p0.id, version: offOrder.version },
    true,
  );
  command(
    s,
    { op: "pack", id: offOrder.id, product: p1.id, version: offOrder.version },
    true,
  );
  command(s, { op: "ready", id: offOrder.id, version: offOrder.version }, true);
  assert.equal(offOrder.total, packedTotal);

  // Simple Inventory Mode preserves catalog stock on collect
  command(
    s,
    { op: "settings", settings: { ...s.settings, simpleInventory: true } },
    true,
  );
  const p1BeforeCollect = s.products.find((p) => p.id === p1.id).stock;
  command(
    s,
    { op: "collect", id: offOrder.id, proof: offOrder.pass, receipt: "Cash", version: offOrder.version },
    true,
  );
  assert.equal(offOrder.paid, packedTotal);
  assert.equal(offOrder.refundDue || 0, 0);
  assert.equal(s.products.find((p) => p.id === p1.id).stock, p1BeforeCollect);
});

test("dynamic pricing engine: Freedom Oil markup/margin, sticky floor on drop, hike, and MRP ceiling", () => {
  // Bought ₹168, Selling ₹175 -> 4.17% markup, 4.00% gross margin
  const markup = priceMarkupPercent(16800, 17500);
  const margin = grossMarginPercent(16800, 17500);
  assert.ok(Math.abs(markup - 4.1667) < 0.01);
  assert.ok(Math.abs(margin - 4.0) < 0.01);

  const stickyRule = {
    mode: "markup_pct",
    targetValue: 4.17,
    holdOnDrop: true,
    rounding: "nearest_1",
    minMarginPct: 3,
  };

  // Cost drops ₹168 -> ₹156: Sticky holds ₹175 (+₹19 profit), competitive would be ₹163
  const dropSticky = computeDynamicPrice({
    costPrice: 15600,
    currentPrice: 17500,
    mrpPrice: 18000,
    rule: stickyRule,
  });
  assert.equal(dropSticky.finalPrice, 17500);
  assert.equal(dropSticky.competitivePrice, 16300);
  assert.equal(dropSticky.heldByFloor, true);
  assert.equal(dropSticky.profitPaise, 1900);

  // Competitive mode drops to ₹163
  const dropComp = computeDynamicPrice({
    costPrice: 15600,
    currentPrice: 17500,
    mrpPrice: 18000,
    rule: { ...stickyRule, holdOnDrop: false },
  });
  assert.equal(dropComp.finalPrice, 16300);
  assert.equal(dropComp.heldByFloor, false);

  // Cost rises ₹168 -> ₹173: 173 * 1.0417 = 180.21 -> ₹180
  const hike = computeDynamicPrice({
    costPrice: 17300,
    currentPrice: 17500,
    mrpPrice: 18000,
    rule: stickyRule,
  });
  assert.equal(hike.finalPrice, 18000);
  assert.equal(hike.clampedByMrp, false);

  // Cost rises to ₹176 with MRP ₹180 -> clamped at ₹180 and flagged squeezed
  const squeeze = computeDynamicPrice({
    costPrice: 17600,
    currentPrice: 17500,
    mrpPrice: 18000,
    rule: stickyRule,
  });
  assert.equal(squeeze.finalPrice, 18000);
  assert.equal(squeeze.clampedByMrp, true);
  assert.equal(squeeze.mrpSqueezed, true);
  assert.equal(squeeze.profitPaise, 400);
});

test("bulk_reprice enforces MRP, RBAC, records priceHistory, and strips rules from customer view", () => {
  const s = {
    products: stockSeed(),
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  const oil = s.products[2]; // Sunflower oil

  // Packer cannot bulk_reprice
  assert.throws(() =>
    command(
      s,
      { op: "bulk_reprice", updates: [{ id: oil.id, price: 17500 }] },
      true,
      undefined,
      { role: "Packer" },
    ),
  );

  // Selling above MRP is rejected atomically
  assert.throws(() =>
    command(
      s,
      {
        op: "bulk_reprice",
        updates: [{ id: oil.id, costPrice: 16800, price: 18500, mrpPrice: 18000 }],
      },
      true,
      undefined,
      { role: "Manager" },
    ),
  );

  const res = command(
    s,
    {
      op: "bulk_reprice",
      updates: [
        {
          id: oil.id,
          costPrice: 16800,
          price: 17500,
          mrpPrice: 18000,
          pricingRule: {
            mode: "markup_pct",
            targetValue: 4.17,
            holdOnDrop: true,
            rounding: "nearest_1",
          },
          reason: "Morning dealer rate",
        },
      ],
    },
    true,
    undefined,
    { role: "Manager" },
  );
  assert.equal(res.updated, 1);
  assert.equal(oil.price, 17500);
  assert.equal(oil.costPrice, 16800);
  assert.equal(oil.mrpPrice, 18000);
  assert.equal(oil.pricingRule?.mode, "markup_pct");
  assert.equal(oil.priceHistory?.[0]?.reason, "Morning dealer rate");

  // Customer view must strip internal costPrice, mrpHistory, pricingRule, and priceHistory
  const custView = view(s, false, user);
  const custOil = custView.products.find((p) => p.id === oil.id);
  assert.equal(custOil.price, 17500);
  assert.equal(custOil.mrpPrice, 18000);
  assert.equal(custOil.costPrice, undefined);
  assert.equal(custOil.pricingRule, undefined);
  assert.equal(custOil.priceHistory, undefined);
});

test("batch WAC, auto-reprice on batch arrival, FIFO depletion, and AI Pricing Copilot", async () => {
  const dir = await mkdtemp(join(tmpdir(), "neki-pricing-"));
  const db = await initDatabase(dir);
  try {
    const store = await findStore(db, "pooja");
    assert.ok(store);
    const oil = store.doc.products[2];
    oil.stock = 0;
    oil.price = 17500;
    oil.mrpPrice = 18500;
    oil.pricingRule = {
      mode: "markup_pct",
      targetValue: 4.2,
      holdOnDrop: true,
      rounding: "nearest_1",
      costBasis: "wac",
    };

    // Batch 1: 10 units @ ₹168
    await addInventoryBatch(db, store, {
      productId: oil.id,
      batchCode: "B-168",
      supplier: "Freedom Depot",
      costPrice: 16800,
      qty: 10,
      expiryDate: "2027-06-01",
      autoReprice: false,
    });
    // Batch 2: 10 units @ ₹176 with autoReprice using WAC -> WAC = (10*16800 + 10*17600)/20 = 17200
    // 17200 * 1.042 = 17922.4 -> nearest ₹1 = 17900
    const b2 = await addInventoryBatch(db, store, {
      productId: oil.id,
      batchCode: "B-176",
      supplier: "Freedom Depot",
      costPrice: 17600,
      qty: 10,
      expiryDate: "2027-08-01",
      autoReprice: true,
    });
    assert.equal(b2.wacCost, 17200);
    assert.equal(b2.repriced?.newPrice, 17900);

    // FIFO consumption of 12 units drains B-168 (10) and takes 2 from B-176 (8 left)
    await db.transaction(async (tx) => {
      await consumeBatchesFifo(tx, store.id, [{ id: oil.id, qty: 12 }]);
    });
    const remainingBatches = await listBatches(db, store.id);
    const wacAfter = computeBatchWac(oil.id, remainingBatches);
    assert.equal(wacAfter.batchQty, 8);
    assert.equal(wacAfter.wacCost, 17600);

    // AI Pricing Copilot parses dealer message & flags sticky drop vs hike
    const copilot = await runPricingCopilotAgent({
      dealerMessage: "Sunflower oil 156\nWhite sugar 46",
      products: store.doc.products,
      batches: remainingBatches,
      orders: store.doc.orders,
      storeName: store.name,
    });
    assert.equal(copilot.proposals.length, 2);
    const oilProp = copilot.proposals.find((x) => x.productId === oil.id);
    assert.ok(oilProp);
    assert.equal(oilProp.proposedCost, 15600);
    assert.equal(oilProp.heldByFloor, true);
    assert.equal(oilProp.proposedPrice, 17900);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("bilingual Telugu-English search, phonetic typos, AI catalog indexing, and smart search", async () => {
  const products = stockSeed();
  const findMatches = (q) =>
    products
      .filter((p) => scoreProductSearch(q, p) >= 32)
      .sort((a, b) => scoreProductSearch(q, b) - scoreProductSearch(q, a))
      .map((p) => p.name);

  // Searching "pindi" must return ALL flours (Atta, Maida, Rice flour, Ragi flour, Besan), not just Atta
  const pindiHits = findMatches("pindi");
  assert.ok(pindiHits.includes("Whole wheat atta"));
  assert.ok(pindiHits.includes("Maida (All-purpose flour)"));
  assert.ok(pindiHits.includes("Rice flour"));
  assert.ok(pindiHits.includes("Ragi flour"));
  assert.ok(pindiHits.includes("Besan (Gram flour)"));

  // Specific Telugu & phonetic queries match accurately
  assert.equal(findMatches("godhuma")[0], "Whole wheat atta");
  assert.equal(findMatches("beeyam pindi")[0], "Rice flour");
  assert.equal(findMatches("ragi powder")[0], "Ragi flour");
  assert.equal(findMatches("aavulu")[0], "Mustard seeds");
  assert.equal(findMatches("mentlulu")[0], "Fenugreek seeds");
  assert.equal(findMatches("jelakara")[0], "Cumin seeds");
  assert.equal(findMatches("bellam")[0], "Jaggery");
  assert.equal(findMatches("మెంతులు")[0], "Fenugreek seeds");

  // Auto-enriching a newly added product like "Ragi powder" populates Telugu + Roman-Telugu aliases
  const enriched = autoEnrichProductAliases("Ragi powder");
  assert.equal(enriched.nameTe, "రాగి పిండి");
  assert.ok(enriched.aliases.includes("ragi pindi"));
  assert.ok(enriched.aliases.includes("రాగి పిండి"));

  const s = {
    products: [{ id: 0, name: "Organic Ragi Powder", unit: "500 g", price: 5000, stock: 10, cat: 1, aliases: "", active: true }],
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  const idxRes = await runCatalogIndexAgent({
    products: s.products,
    storeName: "Pooja Kiranam",
  });
  assert.equal(idxRes.items[0].nameTe, "రాగి పిండి");
  command(s, { op: "index_catalog", items: idxRes.items }, true, undefined, { role: "Manager" });
  assert.equal(productTeluguLabel(s.products[0]), "రాగి పిండి");

  const searchRes = await runSmartSearchAgent({
    query: "mentlulu",
    products,
    storeName: "Pooja Kiranam",
  });
  assert.ok(searchRes.productIds.includes(21)); // Fenugreek seeds

  // Coconut / Hair / Seed oils & broad kirana vocabulary must map accurately without false overlaps
  const cocoEnriched = autoEnrichProductAliases("Parachute Coconut Hair Oil", "freedom వంట నూనె", "వంట నూనె");
  assert.equal(cocoEnriched.nameTe, "కొబ్బరి నూనె");
  assert.ok(!cocoEnriched.aliases.includes("వంట నూనె"));
  assert.ok(cocoEnriched.aliases.includes("kobbari nune"));
  assert.equal(
    productTeluguLabel({ id: 99, name: "Parachute Coconut Hair Oil", unit: "200 ml", price: 9900, stock: 5, cat: 5, aliases: "oil", nameTe: "వంట నూనె", active: true }),
    "కొబ్బరి నూనె",
  );
  assert.equal(autoEnrichProductAliases("Parachute Coconut Hair Oil", "Parachute oil", "Hair oil").nameTe, "కొబ్బరి నూనె");
  assert.equal(autoEnrichProductAliases("Bajaj Almond Drops Hair Oil").nameTe, "తల నూనె");
  assert.equal(autoEnrichProductAliases("Groundnut Oil").nameTe, "వేరుశనగ నూనె");
  assert.equal(autoEnrichProductAliases("Mustard Oil").nameTe, "ఆవ నూనె");
  assert.equal(autoEnrichProductAliases("Sunflower oil").nameTe, "వంట నూనె");
  assert.equal(autoEnrichProductAliases("Cardamom").nameTe, "ఏలకులు");
  assert.equal(autoEnrichProductAliases("Cloves").nameTe, "లవంగాలు");
  assert.equal(autoEnrichProductAliases("Asafoetida Hing").nameTe, "ఇంగువ");
  assert.equal(autoEnrichProductAliases("Chana dal").nameTe, "శనగ పప్పు");
  assert.equal(autoEnrichProductAliases("Sago Sabudana").nameTe, "సగ్గుబియ్యం");
  assert.equal(autoEnrichProductAliases("Cashews").nameTe, "జీడిపప్పు");
  assert.equal(autoEnrichProductAliases("Agarbatti").nameTe, "అగరబత్తీలు");
  assert.equal(autoEnrichProductAliases("Camphor").nameTe, "కర్పూరం");
  assert.equal(autoEnrichProductAliases("Santoor Bath Soap").nameTe, "స్నానపు సబ్బు");
  assert.equal(autoEnrichProductAliases("Vim Dishwash Bar").nameTe, "గిన్నెల సబ్బు");
  assert.equal(autoEnrichProductAliases("Toilet Cleaner Harpic").nameTe, "ఫ్లోర్ / టాయిలెట్ క్లీనర్");
  assert.notEqual(autoEnrichProductAliases("Salted potato chips").nameTe, "ఉప్పు");

  // Brand-new products without any Telugu metadata get intelligent compositional + phonetic Telugu script
  const sabja = autoEnrichProductAliases("Sabja Seeds");
  assert.equal(sabja.nameTe, "సబ్జా గింజలు");
  assert.ok(sabja.aliases.includes("సబ్జా"));
  const soya = autoEnrichProductAliases("Soya Chunks");
  assert.equal(soya.nameTe, "సోయా చంక్స్");
  const dryGinger = autoEnrichProductAliases("Dry Ginger Powder");
  assert.equal(dryGinger.nameTe, "ఎండు అల్లం పొడి");
  const yogaMuesli = autoEnrichProductAliases("Yoga Bar Millet Muesli", "Yoga bar cereal");
  assert.equal(yogaMuesli.nameTe, "ముఎస్లీ / కార్న్‌ఫ్లేక్స్");
  assert.notEqual(yogaMuesli.nameTe, "వంట నూనె");
  assert.ok(!yogaMuesli.aliases.includes("సబ్బు"));
  const riceBran = autoEnrichProductAliases("Heartiva Rice Bran Oil");
  assert.equal(riceBran.nameTe, "వంట నూనె");
  assert.ok(!riceBran.aliases.includes("sona masoori"));
});

test("security hardening: input sanitization, scoped push unsubscribe, and cross-store ticket IDOR guard", async () => {
  assert.equal(str("  Rice\u0000\u0007 Flour  ", 40), "Rice Flour");
  assert.throws(() => str("\u0000\u0001\t  ", 20));

  const dir = await mkdtemp(join(tmpdir(), "neki-sec-"));
  const db = await initDatabase(dir);
  try {
    await initPush(db);
    await savePushSubscription(db, {
      role: "customer",
      subject: "9000000099",
      storeId: "platform",
      subscription: {
        endpoint: "https://push.example/ep-user1",
        keys: { p256dh: "p256dh-key-123456", auth: "auth-key-123456" },
      },
    });
    // Another user cannot unsubscribe ep-user1
    await removePushSubscription(db, "https://push.example/ep-user1", {
      role: "customer",
      subject: "9000000088",
      storeId: "platform",
    });
    assert.equal(await hasPushSubscription(db, "customer", "9000000099"), true);
    // Owner can unsubscribe cleanly
    await removePushSubscription(db, "https://push.example/ep-user1", {
      role: "customer",
      subject: "9000000099",
      storeId: "platform",
    });
    assert.equal(await hasPushSubscription(db, "customer", "9000000099"), false);

    // Cross-store ticket IDOR check
    const tkt = await createSupportTicket(
      db,
      "pooja",
      "9000000011",
      { subject: "Damaged pack", message: "Sealed torn" },
      "Customer",
    );
    await assert.rejects(
      () =>
        updateSupportTicket(
          db,
          tkt.id,
          { status: "Resolved" },
          "mem_other",
          "Owner",
          "other_store",
        ),
      /Wrong store/,
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("Agents 1-3: Smart Substitution, List-to-Quote Copilot, and Expiry Clearance", async () => {
  const products = stockSeed();
  // Mark Atta (id 1) out of stock; Rice flour / Maida (same Flour category) should rank top substitutes
  const origAtta = products.find((p) => p.id === 1);
  origAtta.stock = 0;

  const subRes = await runSubstitutionAgent({
    missingProductId: origAtta.id,
    missingName: origAtta.name,
    missingUnit: origAtta.unit,
    missingCat: origAtta.cat,
    desiredQty: 1,
    products,
    storeName: "Pooja Kiranam",
  });
  assert.ok(subRes.substitutes.length >= 2);
  assert.equal(
    products.find((p) => p.id === subRes.substitutes[0].productId)?.cat,
    origAtta.cat,
  );

  // List-to-Quote matches messy bilingual lines + offers swap for out-of-stock Atta
  const qbRes = await runQuoteBuilderAgent({
    note: "godhuma pindi 1\nhalf kg bellam\nmentlulu 250g\nunicorn powder 1",
    products,
    storeName: "Pooja Kiranam",
  });
  assert.ok(qbRes.lines.some((l) => l.name === "Jaggery" && l.qty === 500));
  assert.ok(qbRes.lines.some((l) => l.name === "Fenugreek seeds"));
  const attaMissing = qbRes.unmatched.find((u) => /godhuma/i.test(u.raw));
  assert.ok(attaMissing);
  assert.ok(attaMissing.substituteId !== undefined);

  // Expiry & Slow-Mover Clearance respects cost floor & MRP ceiling
  const now = Date.now();
  const expOil = products[2];
  expOil.costPrice = 12000; // ₹120 cost, ₹145 sell
  const clearance = await runExpiryClearanceAgent({
    products,
    batches: [
      {
        id: "bat_exp_1",
        storeId: "pooja",
        productId: expOil.id,
        batchCode: "EXP-5D",
        supplier: "Depot",
        costPrice: 12000,
        qty: 10,
        remainingQty: 10,
        expiryDate: new Date(now + 5 * 86400000).toISOString().slice(0, 10),
        createdAt: now - 10 * 86400000,
      },
    ],
    orders: [],
    storeName: "Pooja Kiranam",
    now,
  });
  const oilDeal = clearance.deals.find((d) => d.productId === expOil.id);
  assert.ok(oilDeal);
  assert.equal(oilDeal.urgency, "Critical");
  assert.ok(oilDeal.proposedPrice < expOil.price);
  assert.ok(oilDeal.proposedPrice >= expOil.costPrice);

  // Customer AI agents: Dish/Budget planner + Smart Reorder & MRP deals
  const mealRes = await runCustomerMealAgent({
    promptText: "Biryani & Pulao",
    budgetInr: 500,
    products: stockSeed(),
    storeName: "Pooja Kiranam",
  });
  assert.ok(mealRes.items.length >= 2);
  assert.ok(mealRes.totalPaise <= 50000);

  const productsMrp = stockSeed();
  productsMrp[2].mrpPrice = productsMrp[2].price + 1500;
  const reorderRes = await runCustomerReorderAgent({
    customerPhone: "9000000011",
    favouriteIds: [productsMrp[0].id],
    orders: [
      {
        id: "PK1001",
        user: { phone: "9000000011", name: "Aruna" },
        lines: [{ ...productsMrp[2], qty: 1 }],
        total: productsMrp[2].price,
        paid: productsMrp[2].price,
        method: "Counter",
        bag: "Own",
        slot: now,
        status: "Collected",
        history: [],
        created: now - 86400000,
        version: 1,
      },
    ],
    products: productsMrp,
    storeName: "Pooja Kiranam",
  });
  assert.ok(reorderRes.usualItems.length >= 2);
  assert.ok(reorderRes.dealsBelowMrp.some((d) => d.id === productsMrp[2].id && d.mrpSavings >= 1500));
});

test("fixed MRP lifecycle: launch_mrp_variant retires old MRP product and launches active new MRP SKU", () => {
  const s = {
    products: stockSeed(),
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  const oilIdx = s.products.findIndex((p) => p.name.toLowerCase().includes("oil"));
  assert.ok(oilIdx >= 0);

  // Set initial ₹60 MRP on oil SKU
  command(
    s,
    {
      op: "product",
      previous: s.products[oilIdx].stock,
      product: {
        id: oilIdx,
        name: "Parachute Coconut Oil",
        unit: "200 ml",
        cat: s.products[oilIdx].cat,
        price: 5800,
        costPrice: 5200,
        mrpPrice: 6000,
        stock: 4,
        aliases: "coconut oil",
        active: true,
      },
    },
    true,
    undefined,
    { role: "Owner" },
  );

  // Cashier / Packer cannot launch a new MRP variant
  assert.throws(() =>
    command(
      s,
      {
        op: "launch_mrp_variant",
        oldProductId: oilIdx,
        mrpPrice: 6500,
        price: 6300,
        costPrice: 5600,
        stock: 10,
      },
      true,
      undefined,
      { role: "Cashier" },
    ),
  );

  // Selling price above new MRP is rejected
  assert.throws(() =>
    command(
      s,
      {
        op: "launch_mrp_variant",
        oldProductId: oilIdx,
        mrpPrice: 6500,
        price: 6600,
        stock: 10,
      },
      true,
      undefined,
      { role: "Owner" },
    ),
  );

  // Launch ₹65 MRP product and retire old ₹60 MRP product
  const res = command(
    s,
    {
      op: "launch_mrp_variant",
      oldProductId: oilIdx,
      mrpPrice: 6500,
      price: 6300,
      costPrice: 5600,
      stock: 12,
      deactivateOld: true,
    },
    true,
    undefined,
    { role: "Owner" },
  );
  const newId = res.id;
  assert.ok(typeof newId === "number" && newId > oilIdx);

  const oldSku = s.products.find((p) => p.id === oilIdx);
  const newSku = s.products.find((p) => p.id === newId);
  assert.equal(oldSku.active, false);
  assert.equal(oldSku.supersededById, newId);
  assert.equal(oldSku.mrpPrice, 6000);

  assert.equal(newSku.active, true);
  assert.equal(newSku.name, "Parachute Coconut Oil");
  assert.equal(newSku.mrpPrice, 6500);
  assert.equal(newSku.price, 6300);
  assert.equal(newSku.costPrice, 5600);
  assert.equal(newSku.stock, 12);
  assert.equal(newSku.supersedesProductId, oilIdx);
  assert.equal(newSku.mediaId, oilIdx);
  assert.equal(newSku.mrpHistory?.[0]?.price, 6000);
});

test("Admin Control Tower AI Ops Copilot scores health, detects anomalies, and vets partner applications", async () => {
  const adminRes = await runAdminOpsAgent({
    question: "What disputes, lockouts, and payment exceptions exist?",
    stores: [
      {
        id: "pooja",
        code: "PK1001",
        name: "Pooja Kiranam",
        locality: "Madhapur",
        postalCode: "500081",
        address: "Main Road",
        settlementUpi: "pooja@okaxis",
        status: "Approved",
        open: 7,
        close: 22,
        paused: false,
      },
    ],
    applications: [
      {
        id: "app_test_1",
        shopName: "Sri Sai Kirana",
        ownerName: "Ramesh",
        phone: "9876543210",
        address: "Plot 12, KPHB",
        locality: "Kukatpally",
        postalCode: "500072",
        settlementUpi: "srisai@ybl",
        openHour: 7,
        closeHour: 22,
        capacity: 10,
        status: "Pending",
        createdAt: Date.now(),
      },
    ],
    tickets: [
      {
        id: "TKT901",
        storeId: "pooja",
        storeName: "Pooja Kiranam",
        customerPhone: "9000000011",
        subject: "Refund pending",
        message: "Payment debited twice",
        disputeReason: "UPI debit still pending",
        status: "Disputed",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ],
    compliance: [
      {
        id: "CMP901",
        severity: "critical",
        category: "lockout",
        actorRole: "Customer",
        actorId: "9000000011",
        storeId: "platform",
        title: "Customer Brute Force Lockout",
        detail: "5 failed attempts",
        ip: "127.0.0.1",
        status: "Open",
        createdAt: Date.now(),
      },
    ],
    lockouts: [
      {
        key: "cust:9000000011",
        fails: 5,
        lockedUntil: Date.now() + 600000,
        lastFail: Date.now(),
      },
    ],
    ledger: [
      {
        id: "led_1",
        storeId: "pooja",
        orderId: "PK1009",
        kind: "Capture",
        method: "UPI",
        amount: 42500,
        status: "Failed",
        providerRef: "pay_test_1",
        createdAt: Date.now(),
      },
    ],
    audits: [],
    admins: [{ username: "vignesh", name: "Vignesh", role: "SuperAdmin", active: true, hasTotp: false }],
  });

  assert.equal(adminRes.riskLevel, "Critical");
  assert.ok(adminRes.healthScore < 70);
  assert.ok(adminRes.priorities.some((p) => p.targetTab === "Support"));
  assert.ok(adminRes.priorities.some((p) => p.targetTab === "Compliance"));
  assert.ok(adminRes.priorities.some((p) => p.targetTab === "Settlements"));
  assert.ok(adminRes.anomalies.some((a) => a.kind.includes("Lockout")));
  assert.equal(adminRes.pendingVetting.length, 1);
  assert.equal(adminRes.pendingVetting[0].score, 100);
  assert.equal(adminRes.pendingVetting[0].recommendation, "Approve");
  assert.ok(adminRes.answer && adminRes.answer.includes("TKT901"));
});

test("promotions (BOGO, free gift, Buy 2 at ₹150), decimal prices, wholesale Case/Sheet hierarchy, and product type scanning", async () => {
  const { s } = setup();

  // 1. Soft Touch Fabric Liquid: ₹90 single, Buy 2 at ₹150 bundle pricing
  const softRes = command(
    s,
    {
      op: "product",
      previous: 0,
      product: {
        id: -1,
        name: "Soft Touch Fabric Liquid",
        productType: "Fabric Liquid",
        unit: "500 ml",
        price: 9000,
        costPrice: 6800,
        mrpPrice: 9500,
        stock: 20,
        cat: 5,
        aliases: "soft touch fabric conditioner",
        active: true,
        promo: { kind: "bundle_price", buyQty: 2, bundlePrice: 15000 },
      },
    },
    true,
  );
  const softProd = s.products[softRes.id];
  assert.equal(softProd.productType, "Fabric Liquid");
  assert.equal(formatPromoBadge(softProd.promo), "Buy 2 for ₹150");
  assert.equal(cost(softProd, 1), 9000);
  assert.equal(cost(softProd, 2), 15000);
  assert.equal(cost(softProd, 3), 24000);
  assert.equal(cost(softProd, 4), 30000);

  // Customer view sees promo & productType, never costPrice
  const custSoft = view(s, false, user).products.find((p) => p.id === softRes.id);
  assert.equal(custSoft.promo?.kind, "bundle_price");
  assert.equal(custSoft.productType, "Fabric Liquid");
  assert.equal(custSoft.costPrice, undefined);

  // 2. Almond oil with free small pack + Item X at ₹7.50 (1 Case = 20 pcs) + Jeera 4 sheets x 10 = 40 packets
  const almondRes = command(
    s,
    {
      op: "product",
      previous: 0,
      product: {
        id: -1,
        name: "Bajaj Almond Drops Hair Oil",
        productType: "Hair Oil",
        unit: "200 ml",
        price: 12000,
        stock: 15,
        cat: 5,
        aliases: "almond oil hair oil",
        active: true,
        promo: { kind: "free_gift", buyQty: 1, giftText: "Free small pack" },
      },
    },
    true,
  );
  assert.equal(formatPromoBadge(s.products[almondRes.id].promo), "Free small pack");

  const itemXRes = command(
    s,
    {
      op: "product",
      previous: 0,
      product: {
        id: -1,
        name: "Snack Bar X",
        productType: "Snacks & Biscuits",
        unit: "1 piece",
        price: 750,
        costPrice: 600,
        mrpPrice: 750,
        stock: 40,
        cat: 3,
        aliases: "item x",
        active: true,
        packSpec: { packName: "Case", packsPerCase: 20 },
      },
    },
    true,
  );
  assert.equal(s.products[itemXRes.id].price, 750);
  assert.equal(formatPackSpecLabel(s.products[itemXRes.id].packSpec), "1 Case = 20 pcs");

  const jeeraRes = command(
    s,
    {
      op: "product",
      previous: 0,
      product: {
        id: -1,
        name: "Jeera Pouch",
        productType: "Spices / Masala Pack",
        unit: "1 packet",
        price: 1000,
        costPrice: 800,
        stock: 40,
        cat: 2,
        aliases: "jeera jelakara",
        active: true,
        packSpec: { packName: "sheets", packsPerCase: 4, itemsPerPack: 10 },
      },
    },
    true,
  );
  assert.equal(
    formatPackSpecLabel(s.products[jeeraRes.id].packSpec),
    "4 sheets × 10 = 40 pcs",
  );

  // 3. Scanner productType differentiation + promo extraction
  const [bath, dishLiq, hairOil, fabric] = await Promise.all([
    scanProductInput({ text: "Lux Bath Soap 100 g MRP Rs 38" }, s.products),
    scanProductInput({ text: "Pril Dishwash Liquid 500 ml MRP Rs 110" }, s.products),
    scanProductInput({ text: "Bajaj Almond Oil 200 ml Free small pack MRP Rs 120" }, s.products),
    scanProductInput({ text: "Comfort Fabric Liquid 500 ml Buy 2 at Rs 150" }, s.products),
  ]);
  assert.equal(bath.productType, "Bath Soap");
  assert.equal(dishLiq.productType, "Dishwash Liquid");
  assert.equal(hairOil.productType, "Hair Oil");
  assert.match(hairOil.promoText || "", /free small pack/i);
  assert.equal(fabric.productType, "Fabric Liquid");
  assert.match(fabric.promoText || "", /buy 2 at rs 150/i);
});

test("multi-side 360° bottle scan fuses front+side angles and dealer receipt adds case extra stock", async () => {
  const { s } = setup();
  const frontPng = await sharp(
    Buffer.from(
      "<svg width='460' height='150' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' fill='#ffffff'/><text x='20' y='75' font-size='30' font-family='Arial' fill='#000'>PARACHUTE HAIR OIL</text></svg>",
    ),
  )
    .png()
    .toBuffer();
  const sideBackPng = await sharp(
    Buffer.from(
      "<svg width='460' height='150' xmlns='http://www.w3.org/2000/svg'><rect width='100%' height='100%' fill='#ffffff'/><text x='20' y='75' font-size='32' font-family='Arial' fill='#000'>600 ml   MRP Rs 210</text></svg>",
    ),
  )
    .png()
    .toBuffer();

  const fused = await scanProductInput(
    {
      images: [
        `data:image/png;base64,${frontPng.toString("base64")}`,
        `data:image/png;base64,${sideBackPng.toString("base64")}`,
      ],
    },
    s.products,
  );
  assert.equal(fused.productType, "Hair Oil");
  assert.equal(fused.price, 21000);
  assert.match(fused.unit, /600\s*ml/i);

  // Dealer receipt case expansion + extra stock addition on top of current inventory
  const para = command(
    s,
    {
      op: "product",
      previous: 0,
      product: {
        id: -1,
        name: "Parachute Hair Oil",
        productType: "Hair Oil",
        unit: "600 ml",
        price: 21000,
        costPrice: 17500,
        mrpPrice: 21000,
        stock: 4,
        cat: 5,
        aliases: "parachute coconut oil",
        active: true,
        packSpec: { packName: "Case", packsPerCase: 6 },
      },
    },
    true,
  );
  s.products[2].stock = 5; // Sunflower oil: already 5 in stock

  const copilot = await runPricingCopilotAgent({
    dealerMessage:
      "Sunflower oil 1 case (12 pcs) rate 165\nParachute Hair Oil 1 case",
    products: s.products,
    batches: [],
    orders: s.orders,
    storeName: "Pooja Kiranam",
  });
  const sunProp = copilot.proposals.find((p) => p.productId === 2);
  const paraProp = copilot.proposals.find((p) => p.productId === para.id);
  assert.equal(sunProp?.parsedQty, 12);
  assert.equal(sunProp?.currentStock, 5);
  assert.equal(paraProp?.parsedQty, 6);
  assert.equal(paraProp?.currentStock, 4);

  const applied = command(
    s,
    {
      op: "bulk_reprice",
      updates: [
        {
          id: 2,
          costPrice: 16500,
          price: sunProp.proposedPrice,
          addStockQty: 12,
        },
        {
          id: para.id,
          costPrice: paraProp.proposedCost,
          price: paraProp.proposedPrice,
          addStockQty: 6,
        },
      ],
    },
    true,
  );
  assert.equal(applied.stockAddedCount, 2);
  assert.equal(s.products[2].stock, 17); // 5 + 12 extra
  assert.equal(s.products[para.id].stock, 10); // 4 + 6 extra
});
