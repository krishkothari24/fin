import { forecastDates, nextPaymentDate, paymentKind, paymentsLeft } from "./payment-schedule";

describe("recurring payment dates", () => {
  it("counts every dated weekly payment through month-end, including today", () => {
    expect(paymentsLeft("2026-12-03", "WEEKLY", "2026-12-03")).toEqual([
      "2026-12-03",
      "2026-12-10",
      "2026-12-17",
      "2026-12-24",
      "2026-12-31",
    ]);
  });

  it("skips marked occurrences and keeps a monthly due date anchored at month-end", () => {
    expect(nextPaymentDate("2027-01-31", "MONTHLY", "2027-01-31")).toBe(
      "2027-02-28",
    );
    expect(nextPaymentDate("2027-01-31", "MONTHLY", "2027-02-28")).toBe(
      "2027-03-31",
    );
    expect(nextPaymentDate("2026-12-20", "UNKNOWN", "2026-12-20")).toBeNull();
  });

  it("does not add past, undated or next-month payments to the remainder", () => {
    expect(paymentsLeft("2026-12-01", "MONTHLY", "2026-12-20")).toEqual([]);
    expect(paymentsLeft(null, "MONTHLY", "2026-12-20")).toEqual([]);
    expect(paymentsLeft("2027-01-01", "MONTHLY", "2026-12-20")).toEqual([]);
    expect(paymentsLeft("2026-12-22", "SEMI_MONTHLY", "2026-12-20")).toEqual([
      "2026-12-22",
    ]);
  });

  it("leaves ambiguous merchants available for classification", () => {
    expect(paymentKind("Con Edison", "RENT_AND_UTILITIES")).toBe("bill");
    expect(paymentKind("Disney+", null)).toBe("subscription");
    expect(paymentKind("Neighborhood Market", "GENERAL_MERCHANDISE")).toBe(
      "unclassified",
    );
  });

  it("projects both semi-monthly paydays across a short month without losing month-end", () => {
    expect(forecastDates("2027-02-15", "SEMI_MONTHLY", "2027-02-13", "2027-03-14", "2027-01-31"))
      .toEqual(["2027-02-15", "2027-02-28"]);
    expect(forecastDates("2027-01-31", "SEMI_MONTHLY", "2027-01-31", "2027-03-01", "2027-01-15"))
      .toEqual(["2027-01-31", "2027-02-15", "2027-02-28"]);
  });

  it("counts the next weekly installment after an occurrence already posted today", () => {
    expect(forecastDates("2027-01-31", "WEEKLY", "2027-01-31", "2027-02-21", "2027-01-31"))
      .toEqual(["2027-02-07", "2027-02-14", "2027-02-21"]);
  });
});
