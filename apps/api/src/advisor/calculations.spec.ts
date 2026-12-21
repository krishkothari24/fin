import {
  defaultAdvisorPreferences as prefs,
  type ChatPlan,
  type RecurringStreamDto,
  type LiabilityDto,
  type GoalDto,
  type HoldingDto,
  type PortfolioReview,
} from "@fin/shared";
import { allocate } from "../investments/portfolio";
import { allocationImpact } from "./allocation-impact";
import { D, liquidity, optimize, simulate, sum } from "./calculations";
import { sale } from "./sale";
import { interpret } from "./planner";
const day = "2026-12-18";
const history = ["09", "10", "11"].map((m) => ({
  month: "2026-" + m,
  income: "3500",
  outflow: "1500",
  net: "2000",
}));
const accounts = [
  { type: "depository", currentBalance: new D(7000) },
  { type: "credit", currentBalance: new D(1000) },
];
const flow = (balance = accounts, months = history, plan: ChatPlan = { tool: "capacity" }) =>
  liquidity(
    day,
    months,
    balance,
    [
      { isActive: true, currency: "USD", predictedNextDate: day, lastAmount: "200" },
      { isActive: true, currency: "USD", predictedNextDate: "2027-01-17", lastAmount: "500" },
      { isActive: true, currency: "EUR", predictedNextDate: day, lastAmount: "1000" },
    ] as RecurringStreamDto[],
    [
      { kind: "credit", currency: "USD", nextPaymentDueDate: day, minimumPaymentAmount: "750" },
      { kind: "student", currency: "USD", nextPaymentDueDate: "2027-01-16", minimumPaymentAmount: "80" },
    ] as LiabilityDto[],
    [
      {
        kind: "savings",
        currency: "USD",
        linkedAccountId: "a",
        currentAmount: "2200",
        targetAmount: "10000",
        monthlyPace: "350",
      },
    ] as GoalDto[],
    { ...prefs, monthlySavings: "275" },
    plan,
  );

describe("Liquidity constraints", () => {
  it("protects goals, savings pace, cards and dated liabilities without adding overlapping reserve requirements", () => {
    const r = flow();
    expect(r.bills.toNumber()).toBe(280);
    expect(r.retained.toNumber()).toBe(4500);
    expect(r.recurringRoom.toNumber()).toBe(1650);
    expect(r.capacity?.toNumber()).toBe(870);
    const smaller = flow(accounts, history, { tool: "capacity", reserve: 1 });
    expect(smaller.retained.toNumber()).toBe(2200);
    expect(smaller.capacity?.toNumber()).toBe(1650);
  });
  it("refuses estimates from a missing month, absent balances or half a cash flow", () => {
    expect(flow([], history).capacity).toBeNull();
    expect(flow(accounts, [history[0], history[0], history[2]]).capacity).toBeNull();
    expect(flow(accounts, [history[0], history[1], { ...history[2], income: "0" }]).capacity).toBeNull();
    expect(
      liquidity(day, history, [{ type: "depository", currentBalance: null }], [], [], [], prefs, {
        tool: "capacity",
      }).capacity,
    ).toBeNull();
  });
  it("never turns negative headroom or a deficit into positive spending power", () => {
    expect(flow(accounts, history, { tool: "capacity", reserve: 6 }).capacity?.toNumber()).toBe(0);
    expect(
      flow(
        accounts,
        history.map((h) => ({ ...h, income: "1200", net: "-300" })),
      ).capacity?.toNumber(),
    ).toBe(0);
  });
});
describe("Projections", () => {
  it.each([1, 12, 13, 24, 48, 120, 600])(
    "matches the closed-form month-end annuity at %d months",
    (months) => {
      for (const annual of [-10, 0, 4.5, 8]) {
        const r = annual / 1200,
          compound = Math.pow(1 + r, months);
        const expected = 5000 * compound + 200 * (r ? (compound - 1) / r : months);
        const projection = simulate(5000, 200, annual, months, day);
        expect(projection.total.toNumber()).toBeCloseTo(expected, 3);
        expect(projection.baseline.toNumber()).toBe(5000 + 200 * months);
        expect(projection.series.length).toBeLessThanOrEqual(25);
        expect(projection.series[0].period).toBe("2026-12");
        expect(projection.series.at(-1)!.value).toBe(projection.total.toFixed(2));
      }
    },
  );
  it("shows the baseline, including a deficit, across calendar boundaries", () => {
    const p = simulate(1000, -110, 0, 12, day, -140);
    expect(p.series.at(-1)).toEqual({ period: "2027-12", baseline: "-680.00", value: "-320.00" });
    expect(() => simulate(0, 0, 100, 12, day)).toThrow();
    expect(() => simulate(0, 0, 0, 601, day)).toThrow();
  });
});
describe("Constrained cash allocation", () => {
  it.each(["0", "0.01", "0.03", "5.60", "88.99", "100", "130.37", "140500.87", "9999999999.99"])(
    "conserves the %s deposit and applies every constraint in cents",
    (amount) => {
      const cash = new D(amount);
      const rows = allocate(
        new Map([
          ["ETF", new D(37)],
          ["ABC", new D(3)],
          ["OTHER", new D("42.1038")],
        ]),
        { ETF: 44.44, ABC: 35.56, SKIP: 20 },
        cash,
        new Set(["SKIP"]),
      );
      const r = optimize(rows, cash, ["SKIP"], new Set(["ABC"]), 15);
      expect(
        sum(r.items.map((i) => i.assigned))
          .plus(r.unassigned)
          .eq(cash),
      ).toBe(true);
      for (const item of r.items) {
        expect(item.assigned.isNeg()).toBe(false);
        expect(item.assigned.dp()).toBeLessThanOrEqual(2);
        expect(item.assigned.mul(100).lte(item.available)).toBe(true);
        if (item.symbol === "SKIP" || item.symbol === "OTHER") expect(item.assigned.toNumber()).toBe(0);
        if (item.symbol === "ABC") expect(item.assigned.plus(item.value).lte(r.after.mul(".15"))).toBe(true);
      }
    },
  );
  it("reaches the minimum by exhaustive comparison on small cash budgets", () => {
    for (let cents = 1; cents <= 16; cents++) {
      const cash = new D(cents).div(100);
      const rows = allocate(
        new Map([
          ["A", new D(1)],
          ["B", new D(".98")],
          ["C", new D("1.17")],
        ]),
        { A: 35, B: 35, C: 30 },
        cash,
      );
      const r = optimize(rows, cash, [], new Set(), 100);
      let best = Infinity;
      for (let x = 0; x <= cents; x++) {
        const candidate = rows.map(({ symbol }) => (symbol === "A" ? x : symbol === "B" ? cents - x : 0));
        if (r.items.some((i, k) => i.available.lt(candidate[k]))) continue;
        const error = rows.reduce(
          (acc, row, k) =>
            acc +
            Math.pow(
              Number(row.value) + candidate[k] / 100 - ((3.15 + cents / 100) * Number(row.target)) / 100,
              2,
            ),
          0,
        );
        best = Math.min(best, error);
      }
      expect(r.optimizedError.toNumber()).toBeCloseTo(Math.sqrt(best), 7);
    }
  });
  it("measures incremental downside, direct stocks and overlap without guessing fund constituents", () => {
    const rows = allocate(
      new Map([
        ["FUND", new D(70)],
        ["ABC", new D(5)],
        ["CASH", new D(25)],
      ]),
      { FUND: 60, ABC: 35, CASH: 5 },
      new D(50),
    );
    const r = optimize(rows, new D(50), [], new Set(["ABC"]), 15);
    const review = { recentSales: [], losses: [{ symbol: "ABC" }] } as unknown as PortfolioReview;
    const holdings = [
      ["ABC", "equity"],
      ["CASH", "cash"],
      ["FUND", "etf"],
    ].map(([tickerSymbol, type]) => ({ security: { tickerSymbol, type } })) as HoldingDto[];
    const result = allocationImpact(r, review, holdings);
    expect(result.optimized.largest?.percentage).toBe("15.00");
    expect(result.optimized.overlap.toString()).toBe("17.5");
    expect(result.optimized.addedRisk.toString()).toBe("37.5");
    expect(r.unassigned.toString()).toBe("12.5");
  });
});

type Position = Parameters<typeof sale>[1][number];
const position = {
  accountId: "a",
  security: { tickerSymbol: "ABC", type: "equity", isCashEquivalent: false },
  currency: "USD",
  quantity: new D(20),
  institutionValue: new D(400),
  costBasis: new D(410),
  taxLots: [
    { acquired: "2024-01-04", quantity: "10", basis: "110", short: false, value: "200" },
    { acquired: "2026-11-20", quantity: "10", basis: "300", short: false, value: "200" },
  ],
} as unknown as Position;
const review = {
  accounts: [{ id: "a", name: "Taxable", status: "taxable" }],
  asOf: day,
  windowStart: "2026-11-18",
  windowEnd: "2027-01-17",
  losses: [{ symbol: "ABC", purchases: [{ retirement: true }] }],
} as unknown as PortfolioReview;
function model(q: string, positions = [position]) {
  return sale(interpret(q, "portfolio", undefined, day), positions, review, prefs);
}
describe("Hypothetical taxable sale", () => {
  it.each([
    "If I sell 10 shares of ABC at a 20% rate",
    "If I sold half of ABC at 20%",
    "If I sold 50% of ABC at a 20% rate",
    "If I sold $200 of ABC at a 20% rate",
    "If I sell ten shares of ABC at twenty percent",
  ])("compares lots for %s", (q) => {
    const result = model(q);
    expect(result.answer).toContain("10 ABC");
    expect(result.answer).toContain("$90.00");
    expect(result.answer).toContain("-$100.00");
    expect(result.answer).toContain("$18.00");
    expect(result.detail).toContain("retirement account");
  });
  it.each([
    "If I sell ABC",
    "If I sell some ABC",
    "If I sell all ABC at $50",
    "If I sell $40 of ABC and 2 shares",
    "If I sell -4 shares of ABC",
    "If I sell 101% of ABC",
    "If I sell 1/3 of ABC",
  ])("never silently substitutes a full sale for %s", (q) => {
    expect(model(q).answer).toContain("How much should I model");
  });
  it("checks maximum size, position eligibility, lots and holding periods", () => {
    expect(model("If I sold 21 shares of ABC").answer).toContain("positive share count");
    expect(model("If I sold all ABC in my Roth IRA").answer).toContain("excludes retirement");
    expect(model("If I sold 2 ABC", [{ ...position, taxLots: [] }]).answer).toContain(
      "complete purchase lots",
    );
    expect(model("If I sold all ABC", [{ ...position, taxLots: [] }]).answer).toContain("-$10.00");
    expect(model("If I sold 2 ABC", [position, position]).answer).toContain("several taxable accounts");
    expect(model("If I sold $401 of ABC").answer).toContain("exceed");
    expect(model("If I sold all ABC").answer).toContain("20 ABC");
    expect(model("If I sold 3 ABC").evidence[1].value).toBe("Check rates / dates");
    expect(model("If I sold 3 ABC at 0%").evidence[1].value).toBe("$0.00");
    expect(model("If I sold 3 ABC at -10%").answer).toContain("one illustrative tax rate");
  });
});
