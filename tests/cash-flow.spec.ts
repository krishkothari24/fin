import { expect, test } from "@playwright/test";
import { cashFlowNodes, flowLink, layoutFlow, type FlowNode } from "../apps/web/src/lib/cash-flow";
import type { MonthReview } from "../packages/shared/src/index";

function month(income: number, expenses: number[]): MonthReview {
  const outflow = expenses.reduce((total, value) => total + Math.round(value * 100), 0) / 100;
  const point = {
    month: "2026-09",
    income: String(income),
    outflow: String(outflow),
    net: (income - outflow).toFixed(2),
  };
  return {
    start: "2026-09-01",
    end: "2026-09-30",
    prevStart: "2026-08-01",
    prevEnd: "2026-08-31",
    current: point,
    previous: { ...point, month: "2026-08", income: "0", outflow: "0", net: "0" },
    categories: expenses.map((amount, i) => ({
      category: "CAT_" + i,
      amount: String(amount),
      previous: "0",
    })),
    merchants: [],
    flows: [
      { kind: "income", name: "Payroll & Bonus", amount: String(income) },
      ...expenses.map((amount, i) => ({
        kind: "expense" as const,
        name: "Store " + i,
        amount: String(amount),
      })),
    ],
    savingsRate: null,
    hasData: true,
    hasPrevious: false,
    excludedCurrency: 0,
    excludedTransfers: 0,
  };
}
const total = (nodes: FlowNode[]) => nodes.reduce((sum, node) => sum + node.value, 0);

test("cash flow distinguishes refunds and income reversals from earned income and spending", () => {
  for (const grouping of ["merchant", "category"] as const) {
    const { sources, targets } = cashFlowNodes(month(-20, [100, -5]), grouping);
    expect(sources).toMatchObject([
      { kind: "expense", credit: true, value: 5 },
      { kind: "shortfall", value: 115 },
    ]);
    expect(targets).toMatchObject([
      { kind: "expense", value: 100 },
      { kind: "income", credit: true, value: 20 },
    ]);
    expect(total(sources)).toBe(total(targets));
  }
});

test("zero, income-only and expense-only months balance without phantom transactions", () => {
  expect(cashFlowNodes(month(0, [0]), "category")).toEqual({ sources: [], targets: [] });
  expect(cashFlowNodes(month(110, []), "merchant").targets).toMatchObject([{ kind: "savings", value: 110 }]);
  expect(cashFlowNodes(month(0, [60]), "category").sources).toMatchObject([{ kind: "shortfall", value: 60 }]);
  const equal = cashFlowNodes(month(12.34, [12.34]), "category");
  expect(equal.sources).toHaveLength(1);
  expect(equal.targets).toHaveLength(1);
});

test("grouped flows preserve cents, proportional widths, and links to individual merchants", () => {
  const review = month(1500, [1000, 100, 40, 34, 10, 0.55, 0.2, 0.01]);
  const { sources, targets } = cashFlowNodes(review, "merchant");
  const group = targets.find((node) => node.kind === "group")!;
  expect(group.children?.map((child) => child.merchant)).toEqual(["Store 5", "Store 6", "Store 7"]);
  expect(group.value).toBe(0.76);
  expect(total(targets)).toBeCloseTo(total(sources), 6);
  expect(cashFlowNodes(review, "merchant", true).targets).toHaveLength(9);
  for (const mobile of [true, false]) {
    const { left, right, height } = layoutFlow(sources, targets, mobile, false);
    expect(right.reduce((sum, band) => sum + band.thickness, 0)).toBeCloseTo(left[0].thickness, 6);
    for (const [index, band] of right.entries()) {
      expect(band.thickness / band.node.value).toBeCloseTo(left[0].thickness / left[0].node.value, 6);
      expect(band.edge).toBeLessThanOrEqual(height - 20);
      if (index) expect(band.edge - right[index - 1].edge).toBeGreaterThanOrEqual(40);
    }
  }
  const params = new URL(flowLink(review, sources[0]), "http://localhost").searchParams;
  expect(Object.fromEntries(params)).toEqual({
    start: review.start,
    end: review.end,
    report: "income",
    merchant: "Payroll & Bonus",
  });
});
