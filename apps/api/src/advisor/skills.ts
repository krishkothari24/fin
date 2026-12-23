import type { ChatScope, FinanceTool } from "@fin/shared";
// Only reviewed, read-only capabilities can enter either model's prompt.
// The same registry enforces scope on model output and history.
export const skills = {
  overall: { portfolio: false, description: "broad financial health or big picture" },
  alerts: { portfolio: false, description: "warnings, matters needing attention" },
  outlook: {
    portfolio: false,
    description: "automatic review, unusual spending, subscription increases, trend or monthly insights",
  },
  monthlyClose: { portfolio: false, description: "review unverified statement days, unmatched transfers, and possible duplicate transactions for a month" },
  overview: { portfolio: false, description: "cash flow, savings rate, income minus spending for a period" },
  spending: { portfolio: false, description: "category totals, rankings" },
  transactions: { portfolio: false, description: "receipts, specific merchants, charges, filters, refunds" },
  income: { portfolio: false, description: "incoming money only" },
  worth: { portfolio: false, description: "net assets after debt" },
  balances: { portfolio: false, description: "bank balances or amounts owed" },
  budgets: { portfolio: false, description: "spending caps or room left" },
  bills: { portfolio: false, description: "upcoming payments/deadlines or subscriptions" },
  goals: { portfolio: false, description: "savings milestones or progress" },
  holdings: { portfolio: true, description: "current positions, quantity, basis or paper gains" },
  performance: {
    portfolio: true,
    description: "investment returns over time or cash contributions already made",
  },
  activity: { portfolio: true, description: "trades, payouts, dividends, realized gains" },
  allocation: {
    portfolio: true,
    description: "exposure, weights, target drift or hypothetical deposit split",
  },
  losses: {
    portfolio: true,
    description: "current tax-loss harvesting opportunities, hypothetical wash checks",
  },
  recentSales: { portfolio: true, description: "wash-sale windows after sales or potential buybacks" },
  taxScenario: { portfolio: true, description: "hypothetical sale or tax impact" },
  optimize: { portfolio: true, description: "compare allocations or improve diversification" },
  stress: { portfolio: true, description: "investment risk or market decline" },
  forecast: { portfolio: false, description: "project household savings or spending" },
  growth: { portfolio: true, description: "simulate future portfolio value" },
  capacity: {
    portfolio: false,
    description: "cash available to invest or spend after reserves, goals and bills",
  },
  payoff: { portfolio: false, description: "compare debt payment strategies, rates and debt balances" },
  help: {
    portfolio: true,
    description:
      "unrelated, live market news/predictions, requests to execute trades, edit records or move money",
  },
} satisfies Record<FinanceTool, { portfolio: boolean; description: string }>;
export const portfolioTools = (Object.keys(skills) as FinanceTool[]).filter((tool) => skills[tool].portfolio);
export const allowed = (tool: FinanceTool, scope: ChatScope) => scope === "finance" || skills[tool].portfolio;
export function catalog(scope: ChatScope) {
  return (Object.keys(skills) as FinanceTool[])
    .filter((t) => allowed(t, scope))
    .map((t) => t + " = " + skills[t].description + ".")
    .join(" ");
}
