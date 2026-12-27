import { today, monthOf } from "../src/calendar";

export function parityPaths() {
  const month = monthOf(today(), -1);
  const start = month + "-01";
  const end = today();
  return [
    "/accounts",
    "/dashboard/config",
    "/alerts",
    "/transactions/merchant-rules",
    "/manual-assets",
    "/goals",
    "/aggregations/net-worth?series=true",
    "/aggregations/report?month=" + month,
    "/aggregations/review?month=" + month,
    "/transactions/monthly-close?month=" + month,
    "/transactions/statement?month=" + month,
    "/transactions/transfer-review?month=" + month,
    "/aggregations/spending?startDate=" + start + "&endDate=" + end,
    "/aggregations/cash-flow?startDate=" + start + "&endDate=" + end,
    "/budgets?month=" + month,
    "/liabilities",
    "/recurring",
    "/recurring/payments",
    "/recurring/cash-forecast",
    "/investments/transactions",
    "/investments/holdings",
    "/investments/review",
    "/investments/performance?start=" + start + "&end=" + end,
    "/advisor/memory",
    "/advisor/review",
  ];
}
