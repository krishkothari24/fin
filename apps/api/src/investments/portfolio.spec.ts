import { Prisma, InvestmentTransaction } from "@prisma/client";
import { Holding } from "plaid";
import { analyzePortfolio, allocate, estimateSales, parseTargets, taxStatus, term } from "./portfolio";
import { mapPlaidHolding } from "./investment.mappers";

const D = Prisma.Decimal;
it("preserves cents across fractional targets, zero balances and lopsided portfolios", () => {
  const values = new Map([
    ["ONE", new D("99.9999")],
    ["TWO", new D("0.0001")],
  ]);
  const targets = parseTargets({ ONE: 33.33, TWO: 33.33, THREE: 33.34 });
  for (const dollars of ["0", "0.01", "0.02", "1", "10.55", "100", "500.05", "9999999999.99"]) {
    const cash = new D(dollars),
      rows = allocate(values, targets, cash);
    expect(rows.reduce((s, r) => s.add(r.contribution!), new D(0)).eq(cash)).toBe(true);
    expect(rows.every((r) => new D(r.contribution!).gte(0))).toBe(true);
    if (cash.lt(100)) expect(rows.find((r) => r.symbol === "ONE")?.contribution).toBe("0.00");
  }
  expect(allocate(new Map(), targets, new D("0.01")).find((r) => r.symbol === "THREE")?.contribution).toBe(
    "0.01",
  );
  expect(allocate(values, {}, new D("523"))[0].contribution).toBeNull();
});
it.each([{ BAD: 101 }, { ABC: 80, ZZZ: 10 }, { AAA: 0.001, BBB: 99.999 }, { "A/B": 100 }])(
  "rejects invalid weights %#",
  (target) => expect(() => parseTargets(target)).toThrow(),
);
it("keeps retirement accounts out of taxable calculations even if overridden", () => {
  expect(taxStatus({ subtype: "roth", taxStatus: "taxable" })).toBe("retirement");
  expect(taxStatus({ subtype: "other", taxStatus: null })).toBe("unknown");
  expect(taxStatus({ subtype: "brokerage", taxStatus: null })).toBe("taxable");
  expect(term("2024-09-12", "2025-09-12")).toBe("short");
  expect(term("2024-09-12", "2025-09-13")).toBe("long");
  expect(term(null, "2025-09-13")).toBe("unknown");
});
it("keeps supplied lot basis, dates and short flags and preserves missing basis", () => {
  const h = mapPlaidHolding("a", "s", {
    quantity: 1,
    cost_basis: null,
    tax_lots: [
      {
        quantity: 1,
        cost_basis: 12.55,
        original_purchase_datetime: "2024-03-31T14:00:00Z",
        position_type: "LONG",
      },
      { quantity: 2, position_type: "SHORT" },
    ],
  } as unknown as Holding);
  expect(h.costBasis).toBeNull();
  expect(h.taxLots[0]).toMatchObject({ quantity: "1", basis: "12.55", acquired: "2024-03-31", short: false });
  expect(h.taxLots[1]).toMatchObject({ basis: null, acquired: null, short: true });
});

it("respects exclusions, preserves target gaps and leaves unused cents in cash", () => {
  const values = new Map([
    ["A", new D("20")],
    ["B", new D("80")],
  ]);
  const targets = { A: 50, B: 50 };
  const rows = allocate(values, targets, new D("100.01"), new Set(["A"]));
  expect(rows.find((r) => r.symbol === "A")).toMatchObject({ contribution: "0.00", afterPercent: 10 });
  expect(rows.find((r) => r.symbol === "B")).toMatchObject({ contribution: "20.00", afterPercent: 50 });
  expect(
    allocate(values, targets, new D("5"), new Set(["A", "B"])).every((r) => r.contribution === "0.00"),
  ).toBe(true);
});

it("does not invent share counts or cash amounts from incomplete broker records", () => {
  expect(mapPlaidHolding("a", "s", { quantity: null } as unknown as Holding).quantity).toBeNull();
  const make = (type: string, amount: number | null) =>
    ({
      type,
      accountId: "broker",
      securityId: "stock",
      quantity: new D(1),
      currency: "USD",
      date: new Date("2025-02-10"),
      amount: amount === null ? null : new D(amount),
    }) as InvestmentTransaction;
  for (const trades of [
    [make("buy", null), make("sell", -10)],
    [make("buy", 5), make("sell", null)],
  ]) {
    expect(estimateSales(new Set(["broker"]), trades, "2025-01-01", "2025-12-31")).toMatchObject({
      matched: 0,
      unmatched: 1,
    });
  }
});

describe("recent taxable sale review", () => {
  type Trade = Parameters<typeof analyzePortfolio>[2][number];
  const saleAccount = "taxable";
  function trade(date: string, type: string, amount: number, qty = 1, accountId = saleAccount): Trade {
    return {
      id: type + date,
      accountId,
      securityId: "equity",
      security: { id: "equity", tickerSymbol: "ETF1", type: "etf" },
      type,
      quantity: new D(qty),
      amount: new D(amount),
      currency: "USD",
      date: new Date(date),
    } as Trade;
  }
  const accounts = [
    { id: saleAccount, name: "Brokerage", subtype: "brokerage", item: { institutionName: "Broker" } },
    {
      id: "roth",
      name: "Private account",
      subtype: "roth",
      isHidden: true,
      item: { institutionName: "Broker" },
    },
  ] as Parameters<typeof analyzePortfolio>[0];
  function review(trades: Trade[], date = "2026-01-01") {
    return analyzePortfolio(accounts, [], trades, { ETF1: 100 }, new D(100), date, "losses");
  }
  it("keeps a fully exited December sale and both inclusive endpoints, then expires it", () => {
    const trades = [
      trade("2025-01-01", "buy", 42.55),
      trade("2025-11-01", "buy", 40, 1, "roth"),
      trade("2025-11-02", "buy", 40, 1, "roth"),
      trade("2025-12-02", "sell", -18),
      trade("2026-01-01", "buy", 44, 1, "roth"),
      trade("2026-01-02", "buy", 42, 1, "roth"),
    ];
    const r = review(trades);
    expect(r.realized).toMatchObject({ estimated: "0.00", matched: 0, year: 2026 });
    expect(r.recentSales).toMatchObject([
      {
        grossLoss: "24.55",
        windowStart: "2025-11-02",
        windowEnd: "2026-01-01",
        purchases: [
          { date: "2026-01-01", account: "Hidden account", retirement: true },
          { date: "2025-11-02", account: "Hidden account", retirement: true },
        ],
      },
    ]);
    expect(r.skipSymbols).toEqual(["ETF1"]);
    expect(r.unassigned).toEqual("100.00");
    expect(review(trades, "2026-01-02").recentSales).toEqual([]);
  });
  it("flags a loss on one FIFO lot even when the combined order has a net gain", () => {
    const r = review([
      trade("2025-03-01", "buy", 120),
      trade("2025-03-02", "buy", 40),
      trade("2026-01-01", "sell", -200, 2),
    ]);
    expect(r.realized).toMatchObject({ estimated: "40.00", matched: 1 });
    expect(r.recentSales).toMatchObject([{ grossLoss: "20.00", purchases: [] }]);
  });
  it("labels missing inventory without treating it as a known loss", () => {
    const r = review([trade("2026-01-01", "sell", -80, 2)]);
    expect(r.realized.unmatched).toBe(1);
    expect(r.recentSales).toMatchObject([{ grossLoss: null }]);
    expect(r.skipSymbols).toEqual([]);
  });
  it("omits retirement sales, future sales and matched gains", () => {
    const r = review([
      trade("2025-03-01", "buy", 20),
      trade("2026-01-01", "sell", -22),
      trade("2026-01-01", "sell", -2, 1, "roth"),
      trade("2026-01-02", "sell", -1),
    ]);
    expect(r.recentSales).toEqual([]);
    expect(r.realized).toMatchObject({ estimated: "2.00", matched: 1, unmatched: 0 });
  });
});
