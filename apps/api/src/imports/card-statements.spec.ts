import { Prisma } from "@prisma/client";
import { cardHeader, cardRows, protectedCounts, reconcileCard } from "./card-statements";
const date = "2025-01-02";
const cycle = { start: "2024-12-15", end: "2025-01-14", entries: 2, opening: 1000, closing: 2000 };
const line = "2024-12-31,2025-01-02,Meal,Dining,5.00,";
const csv = [cardHeader, line, line].join("\n");
const rows = cardRows(csv, [cycle], "2025-02-01");
const entries = rows.map((row, i) => ({ row, key: "history:meal:" + i }));
const saved = {
  plaidTransactionId: "history:from-another-export:0",
  date: new Date(date),
  currency: "USD",
  amount: new Prisma.Decimal("5.0000"),
  pending: false,
};

describe("complete card statements", () => {
  it("uses posting dates, exact signed cents and validates the cycle independently of the uploader", () => {
    expect(rows[0]).toMatchObject({ date, authorizedDate: "2024-12-31", amount: "5" });
    for (const input of [
      csv.replace("5.00,", "5.01,"),
      csv.replace("5.00,", ",5.00"),
      csv.replace("5.00,", "5.001,"),
      csv.replace("2024-12-31", "2025-01-05"),
      csv.replace("2025-01-02", "2025-01-16"),
    ])
      expect(() => cardRows(input, [cycle])).toThrow();
    for (const bad of [{ closing: 2001 }, { entries: 3 }, { start: "2025-02-01" }, { opening: NaN }])
      expect(() => cardRows(csv, [{ ...cycle, ...bad }])).toThrow();
    const quiet = { start: "2025-01-15", end: "2025-02-14", entries: 0, opening: 2000, closing: 2000 };
    expect(cardRows(cardHeader, [quiet])).toHaveLength(0);
    expect(cardRows(csv, [cycle, quiet])).toEqual(rows);
    expect(() => cardRows(csv, [cycle, { ...quiet, opening: 3000, closing: 3000 }])).toThrow();
    expect(() => cardRows(csv, [cycle, cycle])).toThrow();
    expect(cardRows(csv + "\n2025-03-23,2025-03-24,Bakery,Dining,1.00,", [cycle])).toHaveLength(3);
  });
  it("preserves duplicate purchases and gives priority to exact matches before fallback", () => {
    expect(reconcileCard([cycle], entries, [saved]).fresh).toHaveLength(1);
    const exact = { ...saved, plaidTransactionId: entries[1].key };
    const both = reconcileCard([cycle], entries, [saved, exact]);
    expect(both.fresh).toHaveLength(0);
    expect(both.resolved.map((e) => e.key)).toEqual([saved.plaidTransactionId, exact.plaidTransactionId]);
    const other = { ...entries[0], row: { ...entries[0].row, name: "Taxi" } };
    expect(reconcileCard([cycle], [other, entries[1]], [saved]).fresh).toHaveLength(0);
    expect(reconcileCard([cycle], [other, entries[1]], [exact]).fresh).toEqual([other]);
  });
  it("holds partial or contradictory days without granting permission to fill provider dates", () => {
    for (const record of [
      { ...saved, pending: true },
      { ...saved, currency: "CAD" },
      { ...saved, amount: new Prisma.Decimal(-5) },
    ]) {
      expect(reconcileCard([cycle], entries, [record]).fresh).toHaveLength(0);
      expect(protectedCounts(rows, [record])).toEqual({ protectedMatched: 0, protectedMissing: 2 });
    }
    expect(reconcileCard([], entries, [saved]).fresh).toHaveLength(0);
    expect(protectedCounts(rows, [saved])).toEqual({ protectedMatched: 1, protectedMissing: 1 });
  });
});
