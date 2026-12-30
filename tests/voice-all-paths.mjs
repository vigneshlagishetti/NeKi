import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { formatInrWithLakhs, parseIndianSpokenNumber } from "../build/server/voice-agent.js";

const slots = (d) => {
  const b = new Date();
  b.setMinutes(0, 0, 0);
  const out = [];
  for (let i = 1; i <= 8; i++) {
    const t = b.getTime() + i * 3600000;
    const h = new Date(t).getHours();
    if (h >= d.settings.open && h < d.settings.close) out.push(t);
  }
  return out;
};

test("Voice AI All-Possibilities & All-Paths Matrix (14 tools, RBAC, multi-turn, Telugu, Lakhs, orders, settings, team, AI insights & tenant isolation)", async () => {
  // 1. Indian Numbering, Telugu spoken digits, and Lakhs/Crores unit checks
  assert.equal(parseIndianSpokenNumber("1.5 lakhs"), 150000);
  assert.equal(parseIndianSpokenNumber("2 crores"), 20000000);
  assert.equal(parseIndianSpokenNumber("25k"), 25000);
  assert.equal(parseIndianSpokenNumber("2.5 లక్షలు"), 250000);
  assert.equal(parseIndianSpokenNumber("5 వేలు"), 5000);
  assert.match(formatInrWithLakhs(14500000), /1\.45 lakhs/);
  assert.doesNotMatch(formatInrWithLakhs(450000), /lakh/);

  const dataDir = await mkdtemp(join(tmpdir(), "neki-voice-all-"));
  const port = 3201;
  const baseUrl = `http://127.0.0.1:${port}`;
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
      GEMINI_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const makeClient = (role = "customer", store = "pooja") => {
    let cookie = "";
    const req = async (path, method = "POST", body) => {
      const res = await fetch(baseUrl + path, {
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
        const k = nv.split("=")[0];
        cookie = [...cookie.split("; ").filter((x) => x && !x.startsWith(k + "=")), nv].join("; ");
      }
      const text = await res.text();
      let json = {};
      try {
        json = text ? JSON.parse(text) : {};
      } catch {
        json = { raw: text };
      }
      return { status: res.status, ok: res.ok, json, text };
    };
    return {
      get: (p) => req(p, "GET"),
      call: (p, b) => req(p, "POST", b),
    };
  };

  try {
    for (let i = 0; i < 40; i++) {
      const r = await fetch(`${baseUrl}/api/health`).catch(() => null);
      if (r && r.ok) break;
      await new Promise((r2) => setTimeout(r2, 150));
    }

    const owner = makeClient("merchant", "pooja");
    assert.equal(
      (await owner.call("/api/action", { key: randomUUID(), op: "login", password: "test-login", store: "pooja" })).ok,
      true,
    );

    const admin = makeClient("admin");
    assert.equal(
      (await admin.call("/api/action", { key: randomUUID(), op: "login", username: "vignesh", password: "test-admin" })).ok,
      true,
    );

    const customer = makeClient("customer", "pooja");
    assert.equal(
      (
        await customer.call("/api/action", {
          key: randomUUID(),
          op: "login",
          authType: "register",
          username: "voice_buyer",
          phone: "9888888801",
          name: "Voice Buyer",
          password: "BuyerPass@2026",
        })
      ).ok,
      true,
    );

    // 2. Security & Auth Boundary Checks
    const unauth = await makeClient("merchant", "pooja").call("/api/ai/voice-copilot", { message: "give store report" });
    assert.equal(unauth.ok, false, "Unauthenticated voice requests must fail");

    const custDenied = await customer.call("/api/ai/voice-copilot", { message: "give store report" });
    assert.equal(custDenied.ok, false, "Customer cannot invoke merchant voice copilot");

    // 3. Multi-Turn Interactive Slot-Filling + Validation Error Recovery + Cancellation Path
    const cancelTurn1 = await owner.call("/api/ai/voice-copilot", { message: "Add new product Draft Cancel Item" });
    assert.equal(cancelTurn1.ok, true);
    assert.equal(cancelTurn1.json.pendingDraft?.kind, "create_product");
    const cancelTurn2 = await owner.call("/api/ai/voice-copilot", {
      message: "cancel",
      pendingDraft: cancelTurn1.json.pendingDraft,
    });
    assert.equal(cancelTurn2.ok, true);
    assert.equal(cancelTurn2.json.pendingDraft, undefined);
    assert.equal(cancelTurn2.json.mutatedStore, false);

    // 3-turn incremental creation: name -> unit+cases -> MRP error recovery -> valid completion
    const m1 = await owner.call("/api/ai/voice-copilot", { message: "Add new product Santoor Sandalwood Soap" });
    assert.equal(m1.ok, true);
    assert.equal(m1.json.pendingDraft?.kind, "create_product");

    const m2 = await owner.call("/api/ai/voice-copilot", {
      message: "100 g, 2 cases of 12 pcs",
      pendingDraft: m1.json.pendingDraft,
    });
    assert.equal(m2.ok, true);
    assert.equal(m2.json.pendingDraft?.kind, "create_product");
    assert.equal(m2.json.pendingDraft?.data?.unit, "100 g");
    assert.equal(m2.json.pendingDraft?.data?.casesToAdd, 2);
    assert.equal(m2.json.pendingDraft?.data?.packsPerCase, 12);

    const m3BadMrp = await owner.call("/api/ai/voice-copilot", {
      message: "buying 26, MRP 35, sell 40",
      pendingDraft: m2.json.pendingDraft,
    });
    assert.equal(m3BadMrp.ok, true);
    assert.match(m3BadMrp.json.reply, /cannot exceed printed MRP/i);
    assert.equal(m3BadMrp.json.mutatedStore, false);

    const m4Fixed = await owner.call("/api/ai/voice-copilot", {
      message: "buying 26, MRP 35, sell 34",
      pendingDraft: m3BadMrp.json.pendingDraft,
    });
    assert.equal(m4Fixed.ok, true);
    assert.equal(m4Fixed.json.mutatedStore, true);
    assert.equal(m4Fixed.json.pendingDraft, undefined);

    const afterCreate = await owner.get("/api/state");
    const santoor = afterCreate.json.products.find((p) => /Santoor Sandalwood Soap/i.test(p.name));
    assert.ok(santoor);
    assert.equal(santoor.stock, 24);
    assert.equal(santoor.price, 3400);
    assert.equal(santoor.mrpPrice, 3500);
    assert.equal(santoor.costPrice, 2600);
    assert.match(santoor.nameTe || "", /సబ్బు/);

    // 4. Single-turn product creation + Promos (Bundle & BOGO) + Pricing Rules + Filters
    const s1 = await owner.call("/api/ai/voice-copilot", {
      message: "Create product Bru Instant Coffee 50 g, 12 pcs stock, buying 85, MRP 110, sell 105",
    });
    assert.equal(s1.ok, true);
    assert.equal(s1.json.mutatedStore, true);

    const promoBundle = await owner.call("/api/ai/voice-copilot", {
      message: "Buy 2 at 45 offer on Butter biscuits",
    });
    assert.equal(promoBundle.ok, true);

    const promoBogo = await owner.call("/api/ai/voice-copilot", {
      message: "Buy 1 Get 1 offer on Rose handwash",
    });
    assert.equal(promoBogo.ok, true);

    const ruleSet = await owner.call("/api/ai/voice-copilot", {
      message: "set 8% markup sticky rule on Sunflower oil",
    });
    assert.equal(ruleSet.ok, true);

    const filterPromo = await owner.call("/api/ai/voice-copilot", { message: "show promo offers list" });
    assert.equal(filterPromo.ok, true);
    assert.match(filterPromo.json.reply, /Butter biscuits|Rose handwash/i);

    // 5. Stock cases addition, deduction, supplier batch, Telugu search & out-of-stock/deactivate
    const addCase = await owner.call("/api/ai/voice-copilot", { message: "add 2 cases to Santoor Sandalwood Soap" });
    assert.equal(addCase.ok, true);
    const ded = await owner.call("/api/ai/voice-copilot", { message: "deduct 4 from Santoor Sandalwood Soap" });
    assert.equal(ded.ok, true);
    const batchVoice = await owner.call("/api/ai/voice-copilot", {
      message: "record batch 30 pcs Toor dal cost 135 supplier Sri Sai expiry 2027-06-30",
    });
    assert.equal(batchVoice.ok, true);

    const teSearch = await owner.call("/api/ai/voice-copilot", { message: "pindi entha stock undi" });
    assert.equal(teSearch.ok, true);
    assert.match(teSearch.json.reply, /atta|పిండి/i);

    const oosCmd = await owner.call("/api/ai/voice-copilot", { message: "mark Fresh tomatoes out of stock" });
    assert.equal(oosCmd.ok, true);
    const deactCmd = await owner.call("/api/ai/voice-copilot", { message: "deactivate Fresh tomatoes" });
    assert.equal(deactCmd.ok, true);

    const stMid = await owner.get("/api/state");
    assert.equal(stMid.json.products.find((p) => /Santoor Sandalwood Soap/i.test(p.name))?.stock, 44);
    assert.equal(stMid.json.products.find((p) => /Fresh tomatoes/i.test(p.name))?.active, false);

    // 6. Fixed MRP Lifecycle via Voice (Interactive + Direct MRP decrease)
    const mrpAsk = await owner.call("/api/ai/voice-copilot", { message: "MRP changed for Santoor Sandalwood Soap" });
    assert.equal(mrpAsk.ok, true);
    assert.equal(mrpAsk.json.pendingDraft?.kind, "launch_mrp");

    const mrpDone = await owner.call("/api/ai/voice-copilot", {
      message: "new MRP 40 batch 18 pcs buying 29",
      pendingDraft: mrpAsk.json.pendingDraft,
    });
    assert.equal(mrpDone.ok, true);

    const custMid = await customer.get("/api/state");
    const custSantoor = custMid.json.products.filter((p) => /Santoor Sandalwood Soap/i.test(p.name));
    assert.equal(custSantoor.length, 1, "Customer sees strictly the new active ₹40 MRP SKU");
    assert.equal(custSantoor[0].mrpPrice, 4000);

    const mrpDown = await owner.call("/api/ai/voice-copilot", {
      message: "Fresh toned milk MRP change from 34 to 30",
    });
    assert.equal(mrpDown.ok, true);

    // 7. Daily rate update
    const dailyRate = await owner.call("/api/ai/voice-copilot", {
      message: "Sunflower oil buying 128 sell 142",
    });
    assert.equal(dailyRate.ok, true);
    assert.match(dailyRate.json.reply, /gross margin/i);

    // 8. Complete Order Pipeline via Voice (Submit 3 orders -> accept all -> ready auto-pack -> verify PIN -> collect -> propose replacement -> cancel)
    const custStateForOrder = await customer.get("/api/state");
    const slot = slots(custStateForOrder.json)[1] || Date.now() + 3600000;
    const atta = custStateForOrder.json.products.find((p) => /Whole wheat atta/i.test(p.name));
    const oil = custStateForOrder.json.products.find((p) => /Sunflower oil/i.test(p.name));
    const sugar = custStateForOrder.json.products.find((p) => /White sugar/i.test(p.name));

    const ord1 = await customer.call("/api/action", {
      key: randomUUID(),
      op: "checkout",
      lines: [{ id: atta.id, qty: 1, price: atta.price }],
      total: atta.price,
      slot,
      bag: "Own",
      method: "Counter",
    });
    const ord2 = await customer.call("/api/action", {
      key: randomUUID(),
      op: "checkout",
      lines: [{ id: oil.id, qty: 1, price: oil.price }],
      total: oil.price,
      slot,
      bag: "Own",
      method: "Counter",
    });
    const ord3 = await customer.call("/api/action", {
      key: randomUUID(),
      op: "checkout",
      lines: [{ id: sugar.id, qty: 1000, price: sugar.price }],
      total: sugar.price,
      slot,
      bag: "Own",
      method: "Counter",
    });
    assert.equal(ord1.ok && ord2.ok && ord3.ok, true);

    const accAll = await owner.call("/api/ai/voice-copilot", { message: "accept all submitted orders" });
    assert.equal(accAll.ok, true);

    // Ready auto-packs unpacked lines in Accepted state and moves directly to Ready!
    const ready1 = await owner.call("/api/ai/voice-copilot", { message: `mark ${ord1.json.id} ready` });
    assert.equal(ready1.ok, true);

    const mOrdersState = await owner.get("/api/state");
    const pk1 = mOrdersState.json.orders.find((o) => o.id === ord1.json.id);
    assert.equal(pk1.status, "Ready");
    const cOrdersState = await customer.get("/api/state");
    const cPk1 = cOrdersState.json.orders.find((o) => o.id === ord1.json.id);
    assert.ok(cPk1?.pin, "Customer receives 6-digit pickup PIN when order is Ready");

    const verify1 = await owner.call("/api/ai/voice-copilot", {
      message: `verify pin ${cPk1.pin} on ${ord1.json.id}`,
    });
    assert.equal(verify1.ok, true);
    assert.match(verify1.json.reply, /verified/i);

    const collect1 = await owner.call("/api/ai/voice-copilot", {
      message: `collect ${ord1.json.id} pin ${cPk1.pin} cash`,
    });
    assert.equal(collect1.ok, true);

    const replace2 = await owner.call("/api/ai/voice-copilot", {
      message: `replace Sunflower oil with Besan on ${ord2.json.id}`,
    });
    assert.equal(replace2.ok, true);

    const cancel3 = await owner.call("/api/ai/voice-copilot", {
      message: `cancel ${ord3.json.id} because out of shelf stock`,
    });
    assert.equal(cancel3.ok, true);

    const postOrderState = await owner.get("/api/state");
    assert.equal(postOrderState.json.orders.find((o) => o.id === ord1.json.id)?.status, "Collected");
    assert.ok(postOrderState.json.orders.find((o) => o.id === ord2.json.id)?.stockProposals?.length);
    assert.equal(postOrderState.json.orders.find((o) => o.id === ord3.json.id)?.status, "Cancelled");

    // 9. Shopping Lists (List -> Auto-Quote -> Dismiss) & Tickets (List -> Reply -> Escalate -> Resolve -> Create Admin Ticket)
    const lr1 = await customer.call("/api/action", { key: randomUUID(), op: "list", note: "Whole wheat atta\nJaggery" });
    const lr2 = await customer.call("/api/action", { key: randomUUID(), op: "list", note: "Unlisted exotic item" });
    assert.equal(lr1.ok && lr2.ok, true);

    const listCheck = await owner.call("/api/ai/voice-copilot", { message: "show shopping lists" });
    assert.equal(listCheck.ok, true);
    const quoteList = await owner.call("/api/ai/voice-copilot", { message: "auto quote shopping list" });
    assert.equal(quoteList.ok, true);
    const dismissList = await owner.call("/api/ai/voice-copilot", { message: `dismiss shopping list #${lr2.json.id}` });
    assert.equal(dismissList.ok, true);

    const tktCreate = await customer.call("/api/action", {
      key: randomUUID(),
      op: "create_ticket",
      subject: "Damaged pack check",
      message: "Need replacement check",
    });
    assert.equal(tktCreate.ok, true);

    assert.equal((await owner.call("/api/ai/voice-copilot", { message: "list tickets" })).ok, true);
    const tktReply = await owner.call("/api/ai/voice-copilot", {
      message: `reply ticket ${tktCreate.json.id} saying Bringing fresh pack right now`,
    });
    assert.equal(tktReply.ok, true);
    const tktEsc = await owner.call("/api/ai/voice-copilot", {
      message: `escalate ticket ${tktCreate.json.id} to admin`,
    });
    assert.equal(tktEsc.ok, true);
    const tktRes = await owner.call("/api/ai/voice-copilot", {
      message: `resolve ticket ${tktCreate.json.id}`,
    });
    assert.equal(tktRes.ok, true);
    const adminTkt = await owner.call("/api/ai/voice-copilot", {
      message: "raise admin ticket about Settlement delay check",
    });
    assert.equal(adminTkt.ok, true);

    // 10. Store Settings & Team Staff RBAC (Packer blocked from Owner tools, Owner can pause/open & manage staff)
    assert.equal((await owner.call("/api/ai/voice-copilot", { message: "pause the store" })).ok, true);
    assert.equal((await owner.get("/api/state")).json.settings.paused, true);
    assert.equal((await owner.call("/api/ai/voice-copilot", { message: "resume open store hours 7 to 22 capacity 18" })).ok, true);
    const afterSettings = await owner.get("/api/state");
    assert.equal(afterSettings.json.settings.paused, false);
    assert.equal(afterSettings.json.settings.capacity, 18);

    // Add Packer + Manager via Voice, test RBAC restrictions inside Voice!
    const hirePacker = await owner.call("/api/ai/voice-copilot", {
      message: "add packer Kiran 9888888811",
    });
    assert.equal(hirePacker.ok, true);
    const hireMgr = await owner.call("/api/ai/voice-copilot", {
      message: "add manager Ravi 9888888812",
    });
    assert.equal(hireMgr.ok, true);
    const listTeam = await owner.call("/api/ai/voice-copilot", { message: "show team members" });
    assert.equal(listTeam.ok, true);
    assert.match(listTeam.json.reply, /Kiran.*Packer/);

    // Log in as Packer -> Voice allows stock deduct/search, blocks create/settings/staff
    const packerClient = makeClient("merchant", "pooja");
    assert.equal(
      (await packerClient.call("/api/action", { key: randomUUID(), op: "login", phone: "9888888811", password: "test-login", store: "pooja" })).ok,
      true,
    );
    const packerSearch = await packerClient.call("/api/ai/voice-copilot", { message: "Jaggery stock" });
    assert.equal(packerSearch.ok, true);
    assert.match(packerSearch.json.reply, /Jaggery/i);

    const packerDeniedCreate = await packerClient.call("/api/ai/voice-copilot", {
      message: "Create product Unauthorized Bar 50 g, 10 pcs stock, sell 20",
    });
    assert.equal(packerDeniedCreate.ok, true);
    assert.match(packerDeniedCreate.json.reply, /cannot create/i);
    assert.equal(packerDeniedCreate.json.mutatedStore, false);

    const packerDeniedSettings = await packerClient.call("/api/ai/voice-copilot", { message: "pause the store" });
    assert.equal(packerDeniedSettings.ok, true);
    assert.match(packerDeniedSettings.json.reply, /cannot update store settings/i);

    const packerDeniedStaff = await packerClient.call("/api/ai/voice-copilot", { message: "add manager Hacker 9888888899" });
    assert.equal(packerDeniedStaff.ok, true);
    assert.match(packerDeniedStaff.json.reply, /Only the Store Owner/i);

    // Log in as Manager -> allowed settings & restock, still blocked from Owner-only staff mutation
    const mgrClient = makeClient("merchant", "pooja");
    assert.equal(
      (await mgrClient.call("/api/action", { key: randomUUID(), op: "login", phone: "9888888812", password: "test-login", store: "pooja" })).ok,
      true,
    );
    const mgrDeniedStaff = await mgrClient.call("/api/ai/voice-copilot", { message: "deactivate 9888888811" });
    assert.equal(mgrDeniedStaff.ok, true);
    assert.match(mgrDeniedStaff.json.reply, /Only the Store Owner/i);

    assert.equal((await owner.call("/api/ai/voice-copilot", { message: "deactivate 9888888811" })).ok, true);

    // 11. All AI Insights Modes via Voice (Restock, Expiry, Pricing Advice, Telugu Catalog Indexing, Substitutes)
    for (const q of [
      "AI restock plan",
      "expiry clearance",
      "pricing advice",
      "index telugu catalog",
      "substitute for Sunflower oil",
    ]) {
      const r = await owner.call("/api/ai/voice-copilot", { message: q });
      assert.equal(r.ok, true, `AI insight failed for: ${q}`);
      assert.ok(r.json.reply.length > 10);
    }

    // 12. Indian Lakhs Report Validation (add high-value item > ₹1,00,000 so Lakhs appears in live store valuation)
    const highVal = await owner.call("/api/ai/voice-copilot", {
      message: "Create product Bulk Basmati Sack 25 kg, 100 pcs stock, buying 1350, MRP 1600, sell 1500",
    });
    assert.equal(highVal.ok, true);
    const fullRep = await owner.call("/api/ai/voice-copilot", { message: "give today's sales and stock report" });
    assert.equal(fullRep.ok, true);
    assert.match(fullRep.json.reply, /lakh/i, "Report must automatically express >= ₹1,00,000 stock valuation in Indian lakhs");
    assert.match(fullRep.json.reply, /Pooja Kiranam/);

    // 13. Strict Single-Tenant Isolation (Sai Stores PK1002 cannot see/touch Pooja Kiranam PK1001)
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
    const approvedSai = await admin.call("/api/action", {
      key: randomUUID(),
      op: "approve_application",
      id: appSai.json.id,
      password: "SaiStore@2026",
    });
    assert.equal(approvedSai.ok, true);

    const saiOwner = makeClient("merchant", approvedSai.json.storeId);
    assert.equal(
      (await saiOwner.call("/api/action", { key: randomUUID(), op: "login", password: "SaiStore@2026", store: approvedSai.json.storeId })).ok,
      true,
    );

    const saiCross = await saiOwner.call("/api/ai/voice-copilot", {
      store: "pooja",
      message: "give today's sales and stock report",
    });
    assert.equal(saiCross.ok, false, "Cross-store voice probe must be denied");

    const saiIsoSearch = await saiOwner.call("/api/ai/voice-copilot", { message: "Santoor Sandalwood Soap" });
    assert.equal(saiIsoSearch.ok, true);
    assert.doesNotMatch(saiIsoSearch.json.reply, /Santoor Sandalwood Soap/i);
    assert.match(saiIsoSearch.json.storeName, /Sai Stores/);

    const saiOwnOrders = await saiOwner.call("/api/ai/voice-copilot", { message: `collect ${ord1.json.id} pin 111111` });
    assert.equal(saiOwnOrders.ok, true);
    assert.doesNotMatch(saiOwnOrders.json.reply, /Collected order PK/i);

    // 14. Additional Edge Paths: Telugu Unicode, Dozens/Half-Kg, Cashier RBAC, UPI Confirm, Mark Unavailable, Missed, Last-Owner Guard, Empty Reject
    assert.equal((await owner.call("/api/ai/voice-copilot", { message: "" })).ok, false, "Empty speech/text must reject");

    const teUnicode = await owner.call("/api/ai/voice-copilot", { message: "పాలు స్టాక్ ఎంత" });
    assert.equal(teUnicode.ok, true);
    assert.match(teUnicode.json.reply, /milk|పాలు/i);

    const teJaggery = await owner.call("/api/ai/voice-copilot", { message: "bellam" });
    assert.equal(teJaggery.ok, true);
    assert.match(teJaggery.json.reply, /Jaggery/i);

    const teMustard = await owner.call("/api/ai/voice-copilot", { message: "aavalu" });
    assert.equal(teMustard.ok, true);
    assert.match(teMustard.json.reply, /Mustard/i);

    const dozenItem = await owner.call("/api/ai/voice-copilot", {
      message: "Create product Desi Eggs Dozen half kg, 2 dozens stock, buying 120, MRP 160, sell 150",
    });
    assert.equal(dozenItem.ok, true);
    assert.equal((await owner.get("/api/state")).json.products.find((p) => /Desi Eggs Dozen/i.test(p.name))?.stock, 24);

    // Cashier RBAC + UPI confirmation + Mark Unavailable
    assert.equal((await owner.call("/api/ai/voice-copilot", { message: "add cashier Priya 9888888813" })).ok, true);
    const cashier = makeClient("merchant", "pooja");
    assert.equal(
      (await cashier.call("/api/action", { key: randomUUID(), op: "login", phone: "9888888813", password: "test-login", store: "pooja" })).ok,
      true,
    );
    const cashSearch = await cashier.call("/api/ai/voice-copilot", { message: "Jaggery" });
    assert.equal(cashSearch.ok, true);
    const cashDenyPack = await cashier.call("/api/ai/voice-copilot", { message: `pack ${ord2.json.id}` });
    assert.equal(cashDenyPack.ok, true);
    assert.match(cashDenyPack.json.reply, /cannot perform pack|cannot pack|role/i);

    // Create 2-item UPI order to test confirm_upi + mark_unavailable via voice
    const pre4 = await customer.get("/api/state");
    const slot4 = slots(pre4.json)[1] || Date.now() + 3600000;
    const bis = pre4.json.products.find((p) => /Butter biscuits/i.test(p.name));
    const jag = pre4.json.products.find((p) => /Jaggery/i.test(p.name));
    const ord4 = await customer.call("/api/action", {
      key: randomUUID(),
      op: "checkout",
      lines: [
        { id: bis.id, qty: 1, price: bis.price },
        { id: jag.id, qty: 1000, price: jag.price },
      ],
      total: bis.price + jag.price,
      slot: slot4,
      bag: "Own",
      method: "UPI",
    });
    assert.equal(ord4.ok, true);
    const confirmUpiRes = await cashier.call("/api/ai/voice-copilot", { message: `confirm upi on ${ord4.json.id}` });
    assert.equal(confirmUpiRes.ok, true);
    assert.match(confirmUpiRes.json.reply, /Verified UPI/i);

    const dropOneRes = await owner.call("/api/ai/voice-copilot", {
      message: `mark Jaggery out of stock on ${ord4.json.id}`,
    });
    assert.equal(dropOneRes.ok, true);

    const packAndReady4 = await owner.call("/api/ai/voice-copilot", { message: `mark ${ord4.json.id} ready` });
    assert.equal(packAndReady4.ok, true);

    // No-show ("missed") is safely blocked until the customer's pickup window has actually closed
    const miss4TooEarly = await owner.call("/api/ai/voice-copilot", { message: `mark ${ord4.json.id} as missed` });
    assert.equal(miss4TooEarly.ok, false);
    assert.equal((await owner.get("/api/state")).json.orders.find((o) => o.id === ord4.json.id)?.status, "Ready");

    // Store must retain at least one active Owner (last owner deactivation rejected cleanly)
    const lastOwnerGuard = await saiOwner.call("/api/ai/voice-copilot", { message: "deactivate 9888888802" });
    assert.equal(lastOwnerGuard.ok, false);
  } finally {
    srv.kill();
    await once(srv, "exit").catch(() => {});
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
});
