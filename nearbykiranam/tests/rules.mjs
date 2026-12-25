import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  backfillPasses,
  command,
  held,
  quoted,
  seedSettings,
  view,
  slots,
} from "../build/server/shop.js";
import {
  deleteSession,
  getSession,
  hashPassword,
  registerOrLoginCustomerPassword,
  saveSession,
  verifyPassword,
} from "../build/server/auth.js";
import { initDatabase } from "../build/server/db.js";
import { stockSeed } from "../build/src/model.js";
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
