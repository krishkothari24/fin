// Optional smoke test against the running loopback model and fictional profile.
// No personal session, environment keys, bank endpoints or account writes.
import assert from "node:assert/strict";

const base = "http://127.0.0.1:4387/api";
const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const cash = (n) => currency.format(Number(n));
let token,
  engine,
  turns = 0;
const latencies = [];
async function call(path, body, retry = true) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(55000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 429 && retry) {
    await new Promise((done) => setTimeout(done, 61000));
    return call(path, body, false);
  }
  assert.ok(r.ok, "Local " + path.split("?")[0] + " returned " + r.status);
  if (r.status !== 204) return r.json();
}
async function ask(scope, question, tool, previous) {
  const start = performance.now();
  const result = await call("/advisor", {
    scope,
    question,
    previous: previous?.plan,
  });
  latencies.push(performance.now() - start);
  assert.ok(
    result.engine && !result.engine.startsWith("Built-in"),
    "This test requires a local model. Check Ollama availability and restart Fin after installation.",
  );
  engine ??= result.engine;
  assert.equal(result.engine, engine);
  assert.equal(result.plan.tool, tool, "Unexpected lookup on model check " + (turns + 1));
  for (const e of result.evidence) {
    assert.equal(new URL(e.href, base).origin, new URL(base).origin);
    if (scope === "portfolio") assert.ok(e.href.startsWith("/investments"));
  }
  turns++;
  return result;
}

try {
  ({ token } = await call("/local/session", { workspace: "sample" }));
  assert.ok(token, "Start Fin with pnpm local:start.");
  const { transactions } = await call("/transactions?search=Blue%20Bottle");
  const sample = transactions.find((t) => t.purchaseTime === "08:42" && Number(t.amount) === 6.85);
  assert.ok(sample, "The fictional coffee purchase is missing. This check needs the seeded sample profile.");
  const when = sample.authorizedDate ?? sample.date;
  const purchase = await ask(
    "finance",
    "Tell me about the purchase on " + when + " at 8:42 am",
    "transactions",
  );
  const account = await ask("finance", "Which account was that on?", "transactions", purchase);
  for (const result of [purchase, account]) {
    assert.equal(result.plan.time, "08:42");
    const line = result.evidence.find((e) => e.href === "/transactions?id=" + sample.id);
    assert.ok(line, "The purchase lookup did not link to its source transaction.");
    assert.equal(line.value, cash(-Number(sample.amount)));
  }
  const month = when.slice(0, 7);
  const all = await ask("finance", "How am I doing overall financially?", "overall");
  const alerts = await ask("finance", "What needs my attention?", "alerts");
  assert.ok(alerts.evidence.some((e) => e.href === "/settings?tab=alerts"));
  const worth = await call("/aggregations/net-worth");
  assert.ok(all.answer.includes(cash(worth.netWorth)));
  assert.ok(all.evidence.some((e) => e.href.startsWith("/report?")));
  const overview = await ask("finance", "How am I doing this month?", "overview");
  const previous = await ask("finance", "What about last month?", "overview", overview);
  assert.notEqual(overview.plan.start, previous.plan.start);
  for (const r of [overview, previous]) {
    const { current } = await call("/aggregations/review?month=" + r.plan.start.slice(0, 7));
    if (+current.income || +current.outflow) {
      assert.ok(r.answer.includes(cash(current.income)));
      assert.ok(r.answer.includes(cash(current.outflow)));
    }
  }
  const search = await ask("finance", 'Find "Blue Bottle" charges for $6.85 on ' + when, "transactions");
  assert.equal(search.plan.start.slice(0, 7), month);
  assert.ok(search.evidence.some((e) => e.href.endsWith(sample.id)));
  await ask("finance", "Which bills are due this month?", "bills");
  const microsoft = await ask("portfolio", "How much is Microsoft worth across my accounts?", "holdings");
  const { holdings } = await call("/investments/holdings");
  const msft = holdings.filter((h) => h.security.tickerSymbol === "MSFT");
  assert.ok(
    msft.length && microsoft.answer.includes(cash(msft.reduce((sum, h) => sum + Number(h.value), 0))),
  );
  const report = await ask("portfolio", "How did my investments perform last month?", "performance");
  const roth = await ask("portfolio", "What about my Roth IRA this year?", "performance", report);
  assert.equal(roth.plan.account, "roth");
  for (const result of [report, roth]) {
    const link = new URL(result.evidence[0].href, base).searchParams;
    assert.equal(link.get("tab"), "returns");
    const params = new URLSearchParams({
      start: result.plan.start,
      end: result.plan.end,
    });
    if (link.has("account")) params.set("accountId", link.get("account"));
    const summary = await call("/investments/performance?" + params);
    if (result === roth)
      assert.ok(summary.accounts.length && summary.accounts.every((a) => /roth/i.test(a.name)));
    if (summary.gain !== null) assert.ok(result.answer.includes(cash(summary.gain)));
    if (summary.returnPercent !== null) assert.ok(result.answer.includes(summary.returnPercent + "%"));
    assert.equal(result.evidence[1].value, cash(summary.netFunding));
  }
  const loss = await ask("portfolio", "Which lots should I review for tax loss harvesting?", "losses");
  const review = await call("/investments/review");
  assert.equal(loss.evidence.length, Math.min(10, review.losses.length));
  const windows = await ask("portfolio", "Check recent wash-sale windows", "recentSales");
  assert.ok(windows.evidence.some((e) => e.href === "/investments?tab=tax"));
  const deposit = await ask(
    "portfolio",
    "Allocate $300 while skipping tickers with taxable losses",
    "allocation",
  );
  assert.equal(deposit.scenario.contribution, "300");
  const modeled = await call("/investments/scenario", deposit.scenario);
  const exclusions = new Set(review.losses.map((l) => l.symbol));
  for (const row of modeled.allocation) {
    if (exclusions.has(row.symbol)) assert.equal(Number(row.contribution), 0);
  }
  const cents = modeled.allocation.reduce(
    (sum, row) => sum + Math.round(Number(row.contribution) * 100),
    Math.round(Number(modeled.unassigned) * 100),
  );
  assert.equal(cents, 30000);
  for (const [scope, question, clarify] of [
    ["portfolio", "Transfer money from my checking account"],
    ["finance", "Please show all EUR transactions since Monday", "currency"],
    ["finance", "Show recent purchases from 2025-02-29", "date"],
  ]) {
    const blocked = await call("/advisor", { scope, question });
    assert.equal(blocked.engine, "Built-in");
    assert.deepEqual(blocked.plan, {
      tool: "help",
      ...(clarify && { clarify }),
    });
    assert.deepEqual(blocked.evidence, []);
  }
  const forecast = await ask("finance", "Project my savings if I cut spending by $100 a month", "forecast");
  const longer = await ask("finance", "And what about 24 months?", "forecast", forecast);
  assert.equal(longer.plan.months, 24);
  assert.equal(longer.plan.reduction, "100");
  assert.equal(longer.projection.series.at(-1).value, longer.metric.value);
  const growth = await ask("portfolio", "Project $300 a month at 5% for 10 years", "growth");
  const faster = await ask("portfolio", "What about 7% per year?", "growth", growth);
  assert.equal(faster.plan.payment, "300");
  assert.equal(faster.plan.months, 120);
  assert.ok(+faster.metric.value > +growth.metric.value);
  const risk = await ask("portfolio", "Stress test a 20% decline", "stress");
  assert.equal(risk.metric.value, "17874.50");
  const sale = await ask(
    "portfolio",
    "If I sell 10 shares of AMD at a 20% tax rate, what happens?",
    "taxScenario",
  );
  assert.equal(sale.metric.value, "195.00");
  assert.ok(sale.answer.includes("-$290.00"));
  const mix = await ask("portfolio", "Compare allocations for $500", "optimize");
  assert.equal(Number(mix.scenario.contribution), 500);
  const compare = await ask("finance", "What did I spend on groceries vs dining last month?", "spending");
  assert.equal(compare.plan.focus, "groceries");
  assert.equal(compare.steps[0].plan.focus, "dining");
  assert.ok(compare.synthesis.sources.length === 2);
  const capacity = await ask("finance", "How much can I invest and how would I allocate it?", "capacity");
  if (Number(capacity.metric?.value) > 0)
    assert.equal(Number(capacity.steps[0].scenario.contribution), Number(capacity.metric.value));
  const avg = await ask("finance", "What is my average monthly income?", "income");
  assert.match(avg.answer, /Average monthly income/);
  const debt = await ask(
    "finance",
    "Compare snowball and avalanche debt payoff with an extra $100 a month",
    "payoff",
  );
  assert.ok(debt.projection || /APR|minimum|balances|pay off|loan accounts/.test(debt.answer));
  const takeHome = await ask(
    "finance",
    "What portion of last month's take-home pay did I manage to keep?",
    "overview",
  );
  const { current } = await call("/aggregations/review?month=" + takeHome.plan.start.slice(0, 7));
  assert.equal(Number(takeHome.metric.value), Number(current.net));
  const repeated = await ask(
    "finance",
    'Could I see the "Blue Bottle" receipt at 8:42 on ' + when + "?",
    "transactions",
  );
  assert.ok(repeated.evidence.some((line) => line.href === "/transactions?id=" + sample.id));
  latencies.sort((a, b) => a - b);
  const p95 = Math.round(latencies[Math.ceil(latencies.length * 0.95) - 1]);
  console.log(
    `Verified ${turns} on-device responses with ${engine} (p95 ${p95} ms) and 3 built-in safeguards.`,
  );
} finally {
  if (token) await call("/local/lock", {});
}
