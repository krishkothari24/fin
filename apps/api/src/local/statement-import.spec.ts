import { Prisma } from "@prisma/client";
import { cardExceptions, comparePosted, protectedCardAudit } from "./statement-import";

describe("offline statement audit", () => {
  const date = "2025-03-12";
  const charge = { date, amount: "4.5" };
  const saved = {
    date: new Date(date),
    amount: new Prisma.Decimal("4.5000"),
    plaidTransactionId: "from-provider",
    currency: "USD",
  };

  it("counts repeated purchases one at a time across previous imports and provider rows", () => {
    const prior = { ...saved, plaidTransactionId: "history:existing:0" };
    expect(comparePosted([charge, charge], [saved, prior])).toEqual({
      plaid: 1,
      imported: 1,
      missing: 0,
      extra: 0,
      months: [],
    });
    expect(comparePosted([charge, charge], [saved])).toMatchObject({
      missing: 1,
      extra: 0,
      months: ["2025-03"],
    });
    expect(comparePosted([charge], [saved, prior])).toMatchObject({ missing: 0, extra: 1 });
  });

  it("does not net a credit against a debit or match the wrong date or currency", () => {
    for (const other of [
      { ...saved, amount: saved.amount.negated() },
      { ...saved, date: new Date("2025-03-13") },
      { ...saved, currency: "CAD" },
      { ...saved, currency: null },
    ]) {
      expect(comparePosted([charge], [other])).toMatchObject({ missing: 1, extra: 1, plaid: 0 });
    }
  });

  it("reports joint date, amount and merchant evidence without exposing posting details", () => {
    const purchaseDate = "2025-03-11";
    const first = { ...charge, authorizedDate: purchaseDate, name: "Sample Café" };
    const provider = {
      ...saved,
      date: new Date(purchaseDate),
      authorizedDate: new Date(purchaseDate),
      name: "SAMPLE CAFE",
      merchantName: null,
    };
    const result = cardExceptions(
      [first, { ...first, name: "Second merchant" }, { ...first, amount: "-4.5" }],
      [provider],
    );
    expect(result).toEqual([
      {
        sameAmount: 2,
        sameAmountAndPurchaseDate: 2,
        sameAmountAndMerchant: 1,
        sameAmountPurchaseDateAndMerchant: 1,
        sameDateAndMerchant: 0,
      },
    ]);
  });
  it("isolates equal-amount provider dates without equating or merging repeated purchases", () => {
    const row = { ...charge, authorizedDate: date, name: "Test" };
    const stored = { ...saved, authorizedDate: null, name: "Test", merchantName: null };
    const shift = { ...stored, date: new Date("2025-03-13"), plaidTransactionId: "another" };
    const check = (input: (typeof stored)[]) => protectedCardAudit([row, row], input, "2025-03-01");
    expect(check([shift, stored])).toEqual({ rows: 2, exact: 1, differentDates: 1, maxDays: 1 });
    expect(check([stored])).toBeNull();
    for (const change of [
      { currency: "CAD" },
      { amount: shift.amount.negated() },
      { plaidTransactionId: "history:x" },
      { date: new Date("2025-03-21") },
      { date: new Date("2025-02-28") },
    ])
      expect(check([stored, { ...shift, ...change }])).toBeNull();
  });
});
