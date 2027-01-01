import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareAnswer, reportMonth, unverifiedFigures } from "../apps/web/src/ios/ask-context.ts";

// Deliberately fictional records. No network, phone, bank or account required.
const day = "2026-12-23";
const exampleAccount = {
  id: "hidden-id",
  name: "PRIVATE NAME",
  number: "555555555",
  currency: "USD",
  type: "depository",
  subtype: "checking",
  institutionName: "Wells Fargo",
  currentBalance: "1250",
  availableBalance: "1190",
  deviceSyncedAt: "2026-12-23T19:00:00.000Z",
  feedUpdatedAt: "2026-12-22T11:00:00.000Z",
};
const exampleReport = {
  current: { month: "2026-12", income: "5000", outflow: "2400", net: "2600" },
  previous: { month: "2026-11", income: "4900", outflow: "2100", net: "2800" },
  categories: [
    { category: "TRAVEL", amount: "500", previous: "100" },
    { category: "FOOD_AND_DRINK", amount: "400", previous: "500" },
    { category: "RENT_AND_UTILITIES", amount: "1500", previous: "1500" },
  ],
  merchants: [{ name: "Park Cafe", amount: "40", count: 2 }],
  start: "2026-12-01",
  end: "2026-12-23",
  prevStart: "2026-11-01",
  prevEnd: "2026-11-23",
  hasData: true,
  hasPrevious: true,
  excludedCurrency: 0,
  excludedTransfers: 1,
  pending: 1,
  rolling: { months: [] },
  budgets: [{ category: "TRAVEL", limit: "450", spent: "500", remaining: "-50" }],
  investments: {
    start: "2026-12-01",
    end: "2026-12-23",
    deposits: "500",
    withdrawals: "0",
    gain: "150",
    returnPercent: null,
    unknownCount: 0,
  },
};
const data = {
  "/aggregations/report": exampleReport,
  "/accounts": [
    exampleAccount,
    {
      ...exampleAccount,
      id: "card",
      type: "credit",
      subtype: "credit card",
      institutionName: "Capital One",
      currentBalance: "250",
      availableBalance: "750",
    },
    { ...exampleAccount, id: "excluded", currentBalance: "700000", isHidden: true },
  ],
  "/transactions": {
    total: 1,
    transactions: [
      {
        id: "private",
        accountId: "hidden-id",
        amount: "60",
        name: "PRIVATE PAYEE",
        currency: "USD",
        pending: true,
      },
    ],
  },
  "/investments/holdings": {
    holdings: [
      ["ABC", "2000"],
      ["ABC", "1000"],
      ["XYZ", "1500"],
      ["DEF", "500"],
    ].map(([tickerSymbol, value]) => ({
      security: { tickerSymbol },
      value,
      currency: "USD",
      priceDate: "2026-12-20",
      accountId: "hidden-id",
    })),
    totals: { value: "5000", gainLoss: "600", unknownBasis: 1, excluded: 0 },
  },
  "/recurring/payments": {
    today: day,
    remaining: { bill: "100", subscription: "15", unclassified: "0" },
    payments: [
      {
        name: "Example Internet",
        kind: "bill",
        nextDate: "2026-12-28",
        active: true,
        amount: "100",
        currency: "USD",
      },
    ],
  },
};
const lookup = (set = data) => ({
  async request(method, path) {
    assert.equal(method, "GET");
    const item = set[path.split("?")[0]];
    assert(item, path);
    return item;
  },
});
const form = (q, mode = "device", prev = undefined, scope = "finance") =>
  prepareAnswer(lookup(), q, scope, mode, prev, day);
const questions = [
  "What changed most in my spending compared to last month?",
  "Why is my Wells Fargo available cash different from my current balance?",
  "How concentrated is my portfolio?",
  "Which bills are coming up?",
  "How much did my investments gain, excluding deposits?",
];
test("Ask Fin uses matched periods, precise deltas and an explicit month on follow-ups", async () => {
  assert.equal(reportMonth("vs last month", day), "2026-12");
  assert.equal(reportMonth("last month", day), "2026-11");
  assert.equal(reportMonth("in September 2025", day), "2025-09");
  assert.equal(reportMonth("the month before", day, "2026-01"), "2025-12");
  const facts = (await form(questions[0])).reports.join("\n");
  assert.match(facts, /Spending up \$300\.00/);
  assert.match(facts, /travel \$500\.00 vs \$100\.00, up \$400\.00/);
  assert.match(facts, /food and drink \$400\.00 vs \$500\.00, down \$100\.00/);
  const f = await prepareAnswer(
    lookup({ ...data, "/aggregations/report": { ...exampleReport, hasPrevious: false } }),
    "What changed?",
    "finance",
    "device",
    undefined,
    day,
  );
  assert.doesNotMatch(f.reports.join("\n"), /up \$400|vs \$100|down \$100/);
});
test("visibility, balance and provenance survive selection without exposing raw rows", async () => {
  const facts = (await form(questions[1])).reports.join("\n");
  assert.match(facts, /available cash \$1190\.00/);
  assert.match(facts, /2026-12-22T11:00/);
  assert.match(facts, /charges total \$60\.00/);
  assert.doesNotMatch(facts, /PRIVATE|700000|55555|hidden-id|Capital One/);
  const p = await form("What about Capital One?", "device", {
    question: questions[1],
    answer: "Earlier answer",
    model: "device",
  });
  assert.match(p.previousExchange, /Earlier answer/);
  assert.doesNotMatch(p.reports.join("\n"), /Wells Fargo|1190/);
  assert.match(p.reports.join("\n"), /available credit/);
});
test("local summaries keep merchants local, opt-in context excludes other models and private fields", async () => {
  const local = await form(questions[0]);
  assert.match(local.reports.join("\n"), /Park Cafe/);
  const cloud = await form("What about last month?", "cloud", {
    question: questions[0],
    answer: "Park Cafe",
    model: "device",
  });
  assert.equal(cloud.previousExchange, undefined);
  assert.doesNotMatch(JSON.stringify(cloud), /Park Cafe/);
  for (const q of ["Which bills are due?", "Why is available cash lower?", "How much did I spend?"]) {
    const input = await form(q, "cloud");
    assert.doesNotMatch(
      JSON.stringify(input),
      /PRIVATE|hidden-id|Park Cafe|Wells Fargo|Capital One|Example Internet|55555/,
    );
  }
  let touched = false;
  await assert.rejects(
    prepareAnswer(
      {
        request() {
          touched = true;
        },
      },
      "my routing number is 123456789",
      "finance",
      "cloud",
      undefined,
      day,
    ),
    /private IDs/,
  );
  assert.equal(touched, false);
});
test("holdings combine tickers across accounts, disclose unknowns, and flag invented figures", async () => {
  const input = await form(questions[2], "device", undefined, "portfolio");
  const facts = input.reports.join("\n");
  assert.match(facts, /ABC \$3000\.00 \(60%\)/);
  assert.match(facts, /missing cost basis 1/);
  assert.doesNotMatch(facts, /Park Cafe|checking/);
  assert.deepEqual(unverifiedFigures("ABC is 60% ($3,000) of the $5,000.00 total.", input), []);
  assert.deepEqual(unverifiedFigures("ABC made $99.91 and returned 25%.", input), ["$99.91", "25%"]);
  const returns = await form(questions[4]);
  assert.match(returns.reports.join("\n"), /Period gain after removing external cash flows \$150\.00/);
  assert.doesNotMatch(returns.reports.join("\n"), /\$600|unrealized/);
  assert.deepEqual(unverifiedFigures("Your gain was $600.00.", returns), ["$600"]);
});
test(
  "original answers on Apple’s model with synthetic data only",
  { skip: process.env.FIN_ANSWER_CHECK !== "1" },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "fin-answer-"));
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    const probe = join(dir, "answers");
    execFileSync(
      "xcrun",
      [
        "swiftc",
        "-parse-as-library",
        "-swift-version",
        "5",
        "apps/web/ios/App/App/FinQuestionModel.swift",
        "tests/FinAnswerProbe.swift",
        "-o",
        probe,
      ],
      { stdio: "pipe" },
    );
    const prompts = await Promise.all(questions.map((q) => form(q)));
    const responses = execFileSync(probe, [], {
      encoding: "utf8",
      input: JSON.stringify(prompts),
      timeout: 120000,
    })
      .trim()
      .split("\n");
    assert.equal(responses.length, prompts.length);
    const answers = responses.map((line) => JSON.parse(line));
    for (const [i, answer] of answers.entries()) {
      t.diagnostic(questions[i] + " " + answer);
      assert.ok(answer.length > 10);
      const unknown = unverifiedFigures(answer, prompts[i]);
      assert.deepEqual(unknown, [], "unverified figures in sample " + i);
      const expected = [/travel/i, /\$60\b/, /60\s*%/, /100\b/, /\$150\b/];
      assert.match(answer, expected[i], "missing key fact for " + questions[i]);
    }
  },
);
