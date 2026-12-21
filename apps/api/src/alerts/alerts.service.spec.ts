import { Prisma } from "@prisma/client";
import { defaultAlerts, type BudgetDto, type RecurringStreamDto, type LiabilityDto } from "@fin/shared";
import { evaluateAlerts, alertSchema } from "./alerts.service";
const day = "2025-12-30";
const empty = { accounts: [], debts: [], bills: [], budgets: [], prices: [] };
describe("In-app financial alerts", () => {
  it("checks balances strictly below the threshold and avoids zero assumptions", () => {
    const account = (currentBalance: string | null) => ({
      id: "a",
      name: "Checking",
      currentBalance: currentBalance === null ? null : new Prisma.Decimal(currentBalance),
    });
    const data = { ...empty, accounts: [account(null), account("10.00"), account("9.99")] };
    expect(evaluateAlerts(day, { ...defaultAlerts, lowBalance: "10" }, data)).toMatchObject([
      { kind: "balance", value: "9.99" },
    ]);
    expect(evaluateAlerts(day, defaultAlerts, data)).toHaveLength(0);
  });
  it("includes the exact due window over a year boundary, without inferring delinquency", () => {
    const debt = (nextPaymentDueDate: string | null, isOverdue = false) =>
      ({
        currency: "USD",
        accountName: "Card",
        nextPaymentDueDate,
        minimumPaymentAmount: "10",
        isOverdue,
      }) as LiabilityDto;
    const bill = (date: string, currency = "USD") =>
      ({
        isActive: true,
        currency,
        merchantName: "Test",
        predictedNextDate: date,
        lastAmount: null,
        averageAmount: "5",
      }) as RecurringStreamDto;
    const data = {
      ...empty,
      debts: [debt("2025-12-01"), debt(null, true), debt(day), debt("2026-01-07")],
      bills: [bill("2025-12-29"), bill("2026-01-06"), bill(day, "EUR"), bill("2026-01-07")],
    };
    const result = evaluateAlerts(day, defaultAlerts, data);
    expect(result).toMatchObject([
      { kind: "payment", date: day },
      { kind: "payment", date: null },
      { kind: "recurring", date: "2026-01-06", value: "5" },
    ]);
    expect(evaluateAlerts(day, { ...defaultAlerts, dueDays: 0 }, data)).toHaveLength(2);
    expect(evaluateAlerts(day, { ...defaultAlerts, dueDays: null }, data)).toHaveLength(0);
  });
  it("groups undated and stale positions per account and compares exact budget thresholds", () => {
    const position = (date: string | null, tickerSymbol: string) => ({
      accountId: "a",
      account: { name: "Broker" },
      security: { name: null, tickerSymbol },
      institutionPriceAsOf: date ? new Date(date) : null,
    });
    const budget = (spent: string) =>
      ({
        category: "TRAVEL",
        currency: "USD",
        spent,
        monthlyLimit: "100",
        remaining: String(100 - Number(spent)),
        percentUsed: Number(spent),
      }) as BudgetDto;
    const data = {
      ...empty,
      prices: [position(null, "DEF"), position("2025-12-22", "ABC"), position("2025-12-23", "GHI")],
      budgets: [budget("89.9999"), budget("90")],
    };
    const result = evaluateAlerts(day, defaultAlerts, data);
    expect(result).toHaveLength(2);
    expect(result.find((a) => a.kind === "price")?.note).toContain("ABC, DEF");
    expect(result.find((a) => a.kind === "budget")?.value).toBe("90");
  });
  it("rejects stray fields, negative thresholds, fractions of a day and non-finite numbers", () => {
    for (const input of [
      { lowBalance: "-1" },
      { dueDays: 1.1 },
      { dueDays: 365 },
      { budgetPercent: Infinity },
      { priceDays: 366 },
      { userId: "other" },
    ])
      expect(alertSchema.safeParse({ ...defaultAlerts, ...input }).success).toBe(false);
  });
});
