import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type {
  AccountDto,
  AlertsResponse,
  ProductSync,
  NetWorthDto,
  CategorySpendDto,
  CashFlowPointDto,
  TransactionsPage,
  TransactionReport,
  LiabilitiesResponse,
  DashboardConfig,
  HoldingsResponse,
  RecurringResponse,
  InvestmentTransactionsPage,
  ManualAssetsResponse,
  BudgetsResponse,
  GoalDto,
} from "@fin/shared";
import { api } from "./api";

export interface ItemSummary {
  source: string;
  id: string;
  institutionName: string | null;
  status: "good" | "login_required" | "error";
  lastSyncedAt: string | null;
  progress: ProductSync[];
  accounts: number;
}

export function useItems(watch = false) {
  return useQuery({
    queryKey: ["items"],
    queryFn: () => api.get<ItemSummary[]>("/items"),
    refetchInterval: (query) => {
      const linked = watch && query.state.data?.filter((item) => item.source === "plaid");
      if (!linked || !linked.length) return false;
      return linked.some(
        (item) =>
          (item.status === "good" && !item.lastSyncedAt && !item.progress.length) ||
            item.progress.some((p) => p.state === "syncing" || p.state === "waiting"),
      )
        ? 3000
        : 30_000;
    },
  });
}

export function useAccounts() {
  return useQuery({
    queryKey: ["accounts"],
    queryFn: () => api.get<AccountDto[]>("/accounts"),
  });
}

export function useNetWorth(series = false) {
  return useQuery({
    queryKey: ["net-worth", series],
    queryFn: () => api.get<NetWorthDto>("/aggregations/net-worth", { series }),
  });
}

export function useSpending(startDate?: string, endDate?: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["spending", startDate, endDate],
    queryFn: () => api.get<CategorySpendDto[]>("/aggregations/spending", { startDate, endDate }),
  });
}

export function useCashFlow(startDate?: string, endDate?: string) {
  return useQuery({
    queryKey: ["cash-flow", startDate, endDate],
    queryFn: () => api.get<CashFlowPointDto[]>("/aggregations/cash-flow", { startDate, endDate }),
  });
}

export function useRecentTransactions(limit = 5) {
  return useQuery({
    queryKey: ["transactions", "recent", limit],
    queryFn: () => api.get<TransactionsPage>("/transactions", { limit, offset: 0 }),
  });
}

export interface TransactionsFilters {
  report?: TransactionReport;
  merchant?: string;
  id?: string;
  search?: string;
  accountId?: string;
  category?: string;
  pending?: boolean;
  startDate?: string;
  endDate?: string;
  limit: number;
  offset: number;
}

export function useTransactions(filters: TransactionsFilters) {
  return useQuery({
    queryKey: ["transactions", "list", filters],
    queryFn: () => api.get<TransactionsPage>("/transactions", { ...filters }),
    placeholderData: keepPreviousData,
  });
}

export function useLiabilities() {
  return useQuery({
    queryKey: ["liabilities"],
    queryFn: () => api.get<LiabilitiesResponse>("/liabilities"),
  });
}

export function useHoldings() {
  return useQuery({
    queryKey: ["holdings"],
    queryFn: () => api.get<HoldingsResponse>("/investments/holdings"),
  });
}

export interface InvestmentTransactionsFilters {
  ticker?: string;
  id?: string;
  startDate?: string;
  endDate?: string;
  accountId?: string;
  type?: string;
  limit: number;
  offset: number;
}

export function useInvestmentTransactions(filters: InvestmentTransactionsFilters) {
  return useQuery({
    queryKey: ["investment-transactions", filters],
    queryFn: () => api.get<InvestmentTransactionsPage>("/investments/transactions", { ...filters }),
    placeholderData: keepPreviousData,
  });
}

export function useRecurring(activeOnly = true) {
  return useQuery({
    queryKey: ["recurring", activeOnly],
    queryFn: () => api.get<RecurringResponse>("/recurring", { activeOnly }),
  });
}

export function useManualAssets() {
  return useQuery({
    queryKey: ["manual-assets"],
    queryFn: () => api.get<ManualAssetsResponse>("/manual-assets"),
  });
}

export function useBudgets(month?: string) {
  return useQuery({
    queryKey: ["budgets", month],
    queryFn: () => api.get<BudgetsResponse>("/budgets", { month }),
  });
}

export function useGoals() {
  return useQuery({
    queryKey: ["goals"],
    queryFn: () => api.get<GoalDto[]>("/goals"),
  });
}

export function useDashboardConfig() {
  return useQuery({
    queryKey: ["dashboard-config"],
    queryFn: () => api.get<DashboardConfig>("/dashboard/config"),
  });
}

import type { MonthReview, PortfolioReview } from "@fin/shared";
export function useReview(month: string) {
  return useQuery({
    queryKey: ["review", month],
    queryFn: () => api.get<MonthReview>("/aggregations/review", { month }),
  });
}
export function usePortfolio(contribution = "0", skipSymbols: string[] = []) {
  return useQuery({
    queryKey: ["portfolio", contribution, skipSymbols],
    queryFn: () =>
      skipSymbols.length || Number(contribution) > 0
        ? api.post<PortfolioReview>("/investments/scenario", { contribution, skipSymbols })
        : api.get<PortfolioReview>("/investments/review"),
  });
}

export function useAlerts() {
  return useQuery({ queryKey: ["alerts"], queryFn: () => api.get<AlertsResponse>("/alerts"), staleTime: 0 });
}
