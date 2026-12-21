import { bankReference, securityReference } from "./references";
import { ConfigService } from "@nestjs/config";
import { interpret, Planner, planSchema } from "./planner";

const day = "2026-12-16";
describe("Question interpretation", () => {
  it.each([
    [
      "Show Blue Bottle purchases at 8:42 am last month",
      { term: "Blue Bottle", start: "2026-11-01", end: "2026-11-30", time: "08:42", purchasesOnly: true },
    ],
    [
      "Tell me about my purchase on December 13 at 8:42 am",
      { start: "2026-12-13", end: "2026-12-13", time: "08:42", term: undefined },
    ],
    ["Show my latest purchases", { purchasesOnly: true, term: undefined }],
    ["Any charges last Tuesday at 12:07 pm?", { start: "2026-12-15", time: "12:07" }],
    [
      "What was my $12.50 charge at 12 am yesterday?",
      { amount: "12.50", time: "00:00", start: "2026-12-15" },
    ],
    [
      "How much did I spend at Whole Foods last quarter?",
      { term: "Whole Foods", start: "2026-07-01", end: "2026-09-30" },
    ],
    ['Find "Food Town" on 11/30/2026', { term: "Food Town", start: "2026-11-30", category: undefined }],
  ])("resolves %s", (q, expected) => {
    expect(interpret(q as string, "finance", undefined, day)).toMatchObject({
      tool: "transactions",
      ...(expected as object),
    });
  });
  it("keeps a merchant but replaces the date on follow-ups", () => {
    const prior = interpret('Show "Union Cafe" purchases yesterday', "finance", undefined, day);
    expect(interpret("What about last month?", "finance", prior, day)).toMatchObject({
      tool: "transactions",
      start: "2026-11-01",
      term: "Union Cafe",
    });
    expect(interpret("What about Blue Bottle?", "finance", prior, day)).toMatchObject({
      term: "Blue Bottle",
    });
  });
  it("does not treat 'every' as all-time or override requested periods", () => {
    expect(interpret("Show every purchase this month", "finance", undefined, day).start).toBe("2026-12-01");
    expect(interpret("What did I spend on groceries last month?", "finance", undefined, day)).toMatchObject({
      tool: "spending",
      category: "FOOD_AND_DRINK",
      start: "2026-11-01",
    });
  });
  it("separates asset symbols from retirement accounts", () => {
    expect(interpret("Show my Roth IRA holdings", "portfolio", undefined, day)).toMatchObject({
      tool: "holdings",
      account: "roth",
      term: undefined,
    });
    expect(interpret("What about AMD?", "portfolio", { tool: "allocation" }, day)).toEqual({
      tool: "allocation",
      term: "AMD",
    });
    expect(interpret("Which tax losses could I harvest?", "portfolio", undefined, day).tool).toBe("losses");
    expect(interpret("What if I contribute $1,020.39?", "portfolio", undefined, day)).toMatchObject({
      tool: "allocation",
      amount: "1020.39",
    });
  });
  it("restricts reads to the selected scope and declines actions", () => {
    expect(interpret("Show bank purchases", "portfolio").tool).toBe("help");
    expect(interpret("Can you please sell AMD?", "portfolio").tool).toBe("help");
    expect(planSchema.safeParse({ tool: "transactions", userId: "another" }).success).toBe(false);
    expect(planSchema.safeParse({ tool: "sql" }).success).toBe(false);
    expect(planSchema.safeParse({ tool: "transactions", time: "27:99" }).success).toBe(false);
    expect(interpret("Show transactions 2026-02-30", "finance")).toEqual({ tool: "help", clarify: "date" });
  });
  afterEach(() => jest.restoreAllMocks());
  it("accepts only schema-valid plans from loopback, without allowing redirects", async () => {
    const config = new ConfigService({ OLLAMA_MODEL: "example", OLLAMA_PORT: 11434 });
    const planner = new Planner(config);
    const request = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ message: { content: '{"tool":"execute"}' } })));
    const answer = await planner.route("What is my net worth?", "finance");
    expect(request).toHaveBeenCalledWith(
      "http://127.0.0.1:11434/api/chat",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(answer.plan.tool).toBe("worth");
    expect(answer.engine).toContain("Built-in");
  });
  it("works offline without invoking a model", async () => {
    const request = jest.spyOn(globalThis, "fetch");
    const planner = new Planner(new ConfigService({ OLLAMA_MODEL: "" }));
    expect((await planner.route("How am I doing this month?", "finance")).plan.tool).toBe("overview");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("Everyday follow-ups and account references", () => {
  it("compares this month to last and preserves the requested category", () => {
    expect(
      interpret("Compare my dining out this month to last month.", "finance", undefined, day),
    ).toMatchObject({ tool: "spending", category: "FOOD_AND_DRINK", start: "2026-12-01", end: day });
    expect(
      interpret("How much of my income did I save last quarter?", "finance", undefined, day),
    ).toMatchObject({ tool: "overview", start: "2026-07-01", end: "2026-09-30" });
  });
  it("distinguishes dated payments, decimal charges and contribution amounts from years", () => {
    expect(interpret("Bills due this month", "finance", undefined, day)).toMatchObject({
      tool: "bills",
      start: day,
      end: "2026-12-31",
    });
    expect(interpret("Bills due in the next 5 days", "finance", undefined, day)).toMatchObject({
      tool: "bills",
      start: day,
      end: "2026-12-20",
    });
    expect(interpret("What was my $10.5 charge?", "finance", undefined, day).amount).toBe("10.5");
    expect(interpret("What was my $2025 charge?", "finance", undefined, day).start).toBeUndefined();
  });
  it("resolves a card as an account instead of a merchant", () => {
    const q = "How much did I spend on my Amex card last month?";
    const plan = interpret(q, "finance", undefined, day);
    bankReference(q, plan, [{ id: "card", name: "Blue Cash", institutionName: "American Express" }]);
    expect(plan.account).toBe("American Express");
    expect(plan.term).toBeUndefined();
  });
  it("recognizes company names and skips ambiguous security names", () => {
    const q = "How much is Microsoft worth across my accounts?";
    const example = { tickerSymbol: "MSFT", name: "Microsoft Corp" };
    expect(interpret(q, "portfolio", undefined, day).tool).toBe("holdings");
    expect(securityReference(q, [example])).toBe("MSFT");
    expect(securityReference(q, [example, { ...example, tickerSymbol: "OTHER" }])).toBeUndefined();
    expect(interpret("What is my cost basis in VTI?", "portfolio", undefined, day)).toMatchObject({
      tool: "holdings",
      term: "VTI",
    });
  });
  it("keeps the activity type when switching time ranges", () => {
    const plan = interpret("Which dividends did I receive this year?", "portfolio", undefined, day);
    expect(interpret("What about last year?", "portfolio", plan, day)).toMatchObject({
      tool: "activity",
      activityType: "dividends",
      start: "2025-01-01",
    });
    expect(interpret("Realized losses on ABC", "portfolio", undefined, day)).toMatchObject({
      tool: "activity",
      term: "ABC",
      activityType: "realized",
    });
  });
});

it("uses the last modeled deposit when excluding loss tickers and keeps ordinary loss review separate", () => {
  const first = interpret("What if I contribute $1,000.01?", "portfolio", undefined, day);
  const filtered = interpret("Skip tickers with taxable losses", "portfolio", first, day);
  expect(filtered).toMatchObject({ tool: "allocation", avoidLosses: true, amount: "1000.01" });
  expect(
    interpret("Allocate $300 while skipping tickers with taxable losses", "portfolio", undefined, day),
  ).toMatchObject({ tool: "allocation", avoidLosses: true, amount: "300" });
  expect(interpret("Review tax losses", "portfolio", filtered, day).tool).toBe("losses");
});

it("uses recorded portfolio funding for performance questions and keeps date follow-ups", () => {
  const last = interpret("How did my investments perform last month?", "finance", undefined, day);
  expect(last).toMatchObject({ tool: "performance", start: "2026-11-01", end: "2026-11-30" });
  const roth = interpret("Show my Roth IRA return this year", "portfolio", last, day);
  expect(roth).toMatchObject({ tool: "performance", account: "roth", start: "2026-01-01", end: day });
  expect(roth.term).toBeUndefined();
  expect(interpret("What about my Roth IRA this year?", "portfolio", last, day)).toMatchObject({
    tool: "performance",
    account: "roth",
    start: "2026-01-01",
    end: day,
  });
  expect(interpret("What about all accounts?", "portfolio", roth, day).account).toBeUndefined();
  expect(interpret("What about last year?", "portfolio", roth, day)).toMatchObject({
    tool: "performance",
    account: "roth",
    start: "2025-01-01",
    end: "2025-12-31",
  });
  expect(interpret("How much have I contributed to my Roth IRA?", "finance", undefined, day)).toMatchObject({
    tool: "performance",
    account: "roth",
  });
  expect(interpret("How can I allocate my $500 contribution?", "portfolio", undefined, day).tool).toBe(
    "allocation",
  );
});

it("distinguishes a broad financial checkup from a single month or portfolio", () => {
  const plan = interpret("How am I doing overall financially?", "finance", undefined, day);
  expect(plan.tool).toBe("overall");
  expect(interpret("How am I doing financially this month?", "finance", undefined, day).tool).toBe(
    "overview",
  );
  expect(interpret("What about last month?", "finance", plan, day)).toMatchObject({
    tool: "overview",
    start: "2026-11-01",
  });
  expect(interpret("How is my overall investment portfolio performing?", "finance", plan, day).tool).toBe(
    "performance",
  );
  expect(interpret("How am I doing overall financially?", "portfolio", plan, day).tool).toBe("help");
});

it("distinguishes a recorded sale window from a hypothetical sale or trading request", () => {
  expect(interpret("Check recent wash-sale windows", "portfolio", undefined, day).tool).toBe("recentSales");
  expect(interpret("Can I buy ABC again?", "portfolio", undefined, day)).toMatchObject({
    tool: "recentSales",
    term: "ABC",
  });
  expect(interpret("Check wash sales if I sell ABC", "portfolio", undefined, day).tool).toBe("losses");
  expect(interpret("Buy ABC again", "portfolio", undefined, day).tool).toBe("help");
});
