import { Prisma } from "@prisma/client";
import { calculatePeriod, externalAmount } from "./performance";
const D = Prisma.Decimal;
const funding = (date: string, amount: string | null) => ({
  date,
  amount,
  id: "only",
  account: "Broker",
  name: "Movement",
});
describe("Portfolio performance", () => {
  it("reproduces the end-of-day Modified Dietz June example in the CFA Institute GIPS handbook", () => {
    const r = calculatePeriod("2025-06-01", "2025-06-30", new D(100000), new D(135000), [
      funding("2025-06-06", "-2000"),
      funding("2025-06-11", "20000"),
    ]);
    expect(r).toMatchObject({
      openingDate: "2025-05-31",
      gain: "17000.00",
      deposits: "20000.00",
      withdrawals: "2000.00",
      netFunding: "18000.00",
      returnPercent: 15.31,
    });
  });
  it("counts a last-day contribution as cash without earning a return for that day", () => {
    expect(
      calculatePeriod("2024-02-01", "2024-02-29", new D(500), new D(950), [
        funding("2024-01-31", "90"),
        funding("2024-02-29", "500"),
      ]),
    ).toMatchObject({ gain: "-50.00", returnPercent: -10 });
  });
  it("leaves absent observations, unknown cash events and zero denominators unresolved", () => {
    const start = "2025-03-01",
      end = "2025-03-31";
    expect(calculatePeriod(start, end, null, new D(1000), [])).toMatchObject({
      gain: null,
      returnPercent: null,
      change: null,
    });
    expect(calculatePeriod(start, end, new D(100), new D(200), [funding(start, null)])).toMatchObject({
      gain: null,
      returnPercent: null,
      change: "100.00",
      unknownCount: 1,
    });
    expect(calculatePeriod(start, end, new D(0), new D(50), [funding(end, "50")])).toMatchObject({
      gain: "0.00",
      returnPercent: null,
    });
  });
  it("treats dividends, buys, sales and fees as internal, and withholds ambiguous flows", () => {
    const row = { type: "cash", subtype: "deposit", currency: "USD", amount: new D(-30), securityId: null };
    expect(externalAmount(row)?.toString()).toBe("30");
    expect(externalAmount({ ...row, subtype: "withdrawal", amount: new D(10) })?.toString()).toBe("-10");
    for (const variant of [
      { subtype: "dividend" },
      { subtype: "interest" },
      { type: "buy", subtype: "buy" },
      { type: "sell", subtype: "sell" },
      { type: "fee", subtype: "fee" },
    ])
      expect(externalAmount({ ...row, ...variant })).toBeUndefined();
    for (const variant of [
      { currency: "EUR" },
      { securityId: "X" },
      { type: "transfer" },
      { subtype: "adjustment" },
      { subtype: "withdrawal" },
      { type: "buy", subtype: "contribution" },
    ])
      expect(externalAmount({ ...row, ...variant })).toBeNull();
  });
});
