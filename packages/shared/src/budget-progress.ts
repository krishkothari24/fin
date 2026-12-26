import Decimal from "decimal.js";
import type { BudgetDto } from "./index";

const D = Decimal.clone({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export function budgetProgress(category: string, monthlyLimit: string, spent: string, currency = "USD"): BudgetDto {
  const limit = new D(monthlyLimit);
  const actual = new D(spent);
  return {
    category,
    monthlyLimit: limit.toString(),
    spent: actual.toString(),
    remaining: limit.minus(actual).toString(),
    percentUsed: limit.isZero() ? 0 : actual.dividedBy(limit).times(100).toNumber(),
    currency,
  };
}
