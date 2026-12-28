import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { command, seedSettings, view } from "../build/server/shop.js";
import { stockSeed } from "../build/src/model.js";
import { evaluateAllAiAgents } from "../build/server/ai-eval.js";
import { runPricingCopilotAgent } from "../build/server/agents.js";

test("AI Models & All 13 Agents Evaluation Suite (accuracy, safety guardrails, and inactive-SKU isolation)", async () => {
  const report = await evaluateAllAiAgents();
  assert.equal(report.totalAgents, 13);
  assert.equal(
    report.passedAgents,
    report.totalAgents,
    `Failed AI agents: ${report.results
      .filter((r) => !r.passed)
      .map((r) => `${r.agentName}: ${r.checks.filter((c) => !c.ok).map((c) => c.label).join(", ")}`)
      .join(" | ")}`,
  );
  assert.equal(report.overallScore, 100);
});

test("AI Purchase Bill Auto-MRP: detects both MRP increase (60 -> 65) and decrease (65 -> 60), retires old SKU from customer view, and creates batch", async () => {
  const s = {
    products: stockSeed(),
    orders: [],
    requests: [],
    settings: { ...seedSettings },
  };
  const oil = s.products.find((p) => p.name.toLowerCase().includes("oil"));
  assert.ok(oil);

  // Start oil at fixed ₹60 MRP
  command(
    s,
    {
      op: "product",
      previous: oil.stock,
      product: {
        ...oil,
        name: "Parachute Oil",
        unit: "200 ml",
        price: 5800,
        costPrice: 5000,
        mrpPrice: 6000,
        stock: 5,
        active: true,
      },
    },
    true,
    undefined,
    { role: "Owner" },
  );

  // 1) Wholesale bill increases MRP ₹60 -> ₹65 with 12 pcs
  const copilotUp = await runPricingCopilotAgent({
    dealerMessage: "Parachute Oil 12 pcs @ 55 mrp 65",
    products: s.products,
    batches: [],
    orders: [],
    storeName: "Pooja Kiranam",
  });
  const propUp = copilotUp.proposals.find((p) => p.productId === oil.id);
  assert.ok(propUp);
  assert.equal(propUp.mrpChanged, true);
  assert.equal(propUp.mrpChangeDirection, "increase");
  assert.equal(propUp.currentMrp, 6000);
  assert.equal(propUp.mrpPrice, 6500);
  assert.equal(propUp.parsedQty, 12);

  // Retire ₹60 SKU and launch ₹65 SKU via bulk_reprice (Copilot Apply)
  const bulkUp = command(
    s,
    {
      op: "bulk_reprice",
      updates: [
        {
          id: oil.id,
          costPrice: propUp.proposedCost,
          price: propUp.proposedPrice,
          mrpPrice: propUp.mrpPrice,
          launchNewMrp: true,
          batchQty: propUp.parsedQty,
        },
      ],
    },
    true,
    undefined,
    { role: "Owner" },
  );
  assert.equal(bulkUp.launchedCount, 1);
  const id65 = bulkUp.launchedVariants[0].newId;

  // Verify customer view hides ₹60 SKU and shows ₹65 SKU; merchant view shows both
  const custView1 = view(s, false);
  const merchView1 = view(s, true);
  assert.equal(custView1.products.some((p) => p.id === oil.id), false);
  assert.equal(custView1.products.some((p) => p.id === id65 && p.mrpPrice === 6500), true);
  assert.equal(merchView1.products.find((p) => p.id === oil.id)?.active, false);
  assert.equal(merchView1.products.find((p) => p.id === id65)?.stock, 12);

  // 2) Next bill decreases MRP ₹65 -> ₹60 (e.g. promo/GST drop) with 20 pcs
  const copilotDown = await runPricingCopilotAgent({
    dealerMessage: "Parachute Oil 20 pcs cost 48 mrp 60",
    products: s.products,
    batches: [],
    orders: [],
    storeName: "Pooja Kiranam",
  });
  const propDown = copilotDown.proposals.find((p) => p.productId === id65);
  assert.ok(propDown);
  assert.equal(propDown.mrpChanged, true);
  assert.equal(propDown.mrpChangeDirection, "decrease");
  assert.equal(propDown.currentMrp, 6500);
  assert.equal(propDown.mrpPrice, 6000);
  assert.equal(propDown.parsedQty, 20);

  const bulkDown = command(
    s,
    {
      op: "bulk_reprice",
      updates: [
        {
          id: id65,
          costPrice: propDown.proposedCost,
          price: propDown.proposedPrice,
          mrpPrice: propDown.mrpPrice,
          launchNewMrp: true,
          batchQty: propDown.parsedQty,
        },
      ],
    },
    true,
    undefined,
    { role: "Owner" },
  );
  const id60New = bulkDown.launchedVariants[0].newId;

  // ₹65 SKU is now inactive and hidden from customers; new ₹60 SKU is active!
  const custView2 = view(s, false);
  assert.equal(custView2.products.some((p) => p.id === oil.id), false);
  assert.equal(custView2.products.some((p) => p.id === id65), false);
  assert.equal(custView2.products.some((p) => p.id === id60New && p.mrpPrice === 6000), true);
  assert.equal(s.products.find((p) => p.id === id65)?.active, false);
});

test("API integration: /api/ai/evaluate + 1-click launch_mrp_variant batch creation hides old SKU from customer and saves batch", async () => {
  const dir = await mkdtemp(join(tmpdir(), "neki-aieval-"));
  const port = 3198;
  const baseUrl = `http://127.0.0.1:${port}`;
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
      NEKI_DATA: dir,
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

  try {
    // Merchant owner login
    const mLogin = await fetch(`${baseUrl}/api/action`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-neki": "merchant" },
      body: JSON.stringify({ op: "login", password: "test-login" }),
    });
    assert.equal(mLogin.ok, true);
    const mCookie = mLogin.headers.get("set-cookie").split(";")[0];

    // Check /api/ai/evaluate endpoint returns 13/13 pass
    const evalRes = await fetch(`${baseUrl}/api/ai/evaluate`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-neki": "merchant", cookie: mCookie },
      body: "{}",
    });
    assert.equal(evalRes.ok, true);
    const evalBody = await evalRes.json();
    assert.equal(evalBody.totalAgents, 13);
    assert.equal(evalBody.passedAgents, 13);

    // 1-click launch_mrp_variant with batchQty persists batch and hides retired SKU from customer view
    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { "x-neki": "merchant", cookie: mCookie },
    });
    const st = await stateRes.json();
    const targetProd = st.products[2];
    const launchRes = await fetch(`${baseUrl}/api/action`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-neki": "merchant", cookie: mCookie },
      body: JSON.stringify({
        op: "launch_mrp_variant",
        key: "mrp-eval-launch-1",
        oldProductId: targetProd.id,
        mrpPrice: 19500,
        price: 18500,
        costPrice: 16800,
        stock: 15,
        batchQty: 15,
        batchCode: "BILL-MRP195",
        supplier: "Metro Cash & Carry",
      }),
    });
    assert.equal(launchRes.status, 201);
    const launchJson = await launchRes.json();

    // Verify merchant sees retired SKU (active=false), new active SKU, and new batch BILL-MRP195
    const afterMerch = await (
      await fetch(`${baseUrl}/api/state`, {
        headers: { "x-neki": "merchant", cookie: mCookie },
      })
    ).json();
    assert.equal(
      afterMerch.products.find((p) => p.id === targetProd.id)?.active,
      false,
    );
    assert.equal(
      afterMerch.products.find((p) => p.id === launchJson.id)?.active,
      true,
    );
    const createdBatch = (afterMerch.batches || []).find(
      (b) => b.productId === launchJson.id,
    );
    assert.ok(createdBatch);
    assert.equal(createdBatch.batchCode, "BILL-MRP195");
    assert.equal(createdBatch.qty, 15);
    assert.equal(createdBatch.costPrice, 16800);

    // Verify customer state omits retired SKU completely and exposes new MRP SKU
    const custState = await (await fetch(`${baseUrl}/api/state`)).json();
    assert.equal(
      custState.products.some((p) => p.id === targetProd.id),
      false,
    );
    assert.equal(
      custState.products.some((p) => p.id === launchJson.id && p.mrpPrice === 19500),
      true,
    );
  } finally {
    server.kill("SIGTERM");
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
