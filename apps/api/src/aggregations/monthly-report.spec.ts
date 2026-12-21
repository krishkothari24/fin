import { reconcile, rollingCashFlow } from "./monthly-report";

describe("Monthly account comparison", () => {
  const cash = {
    start: "2024-03-01",
    current: { income: "1800", outflow: "600", net: "1200", month: "2024-03" },
    hasData: true,
    excludedCurrency: 0,
  };
  const account = {
    source: "import",
    name: "Test",
    institution: null,
    type: "depository",
    id: "one",
    opening: "1000",
    closing: "2250",
    change: "1250",
  };
  it("separates net cash flow, investment earnings and other changes after subtracting debt", () => {
    const card = { ...account, id: "two", type: "credit", opening: "-600", closing: "-650", change: "-50" };
    expect(reconcile([account, card], cash, { gain: "125.25" })).toMatchObject({
      openingDate: "2024-02-29",
      opening: "400.00",
      closing: "1600.00",
      change: "1200.00",
      otherChange: "-125.25",
    });
    expect(reconcile([account], cash, null).otherChange).toBe("50.00");
  });
  it("does not attribute differences when either side of the comparison is incomplete", () => {
    expect(reconcile([], cash, null).change).toBeNull();
    expect(reconcile([account, { ...account, opening: null }], cash, null).change).toBeNull();
    expect(reconcile([account], cash, { gain: null }).otherChange).toBeNull();
    expect(reconcile([account], { ...cash, hasData: false }, null).otherChange).toBeNull();
    expect(reconcile([account], { ...cash, excludedCurrency: 1 }, null).otherChange).toBeNull();
  });
  it("calculates the aggregate savings rate on total income, including deficits and partial months", () => {
    const rows = [cash.current, { month: "2024-04", income: "200", outflow: "400.12", net: "-200.12" }];
    expect(rollingCashFlow("2024-04-20", rows)).toMatchObject({
      start: "2023-05-01",
      net: "999.88",
      income: "2000.00",
      outflow: "1000.12",
      savingsRate: 50,
    });
    expect(rollingCashFlow("2024-04-20", []).savingsRate).toBeNull();
  });
});
