import { AdvisorReviewStrip } from "@/components/advisor-review";
import { MonthPicker } from "@/components/month-picker";
import { useMonth } from "@/hooks/use-month";
import { Link } from "react-router";
import { ArrowUpRight, FileText, Plus, SlidersHorizontal, Sparkles } from "lucide-react";
import { currentMonth } from "@/lib/format";
import { MonthlySummary } from "@/components/cash-flow/summary";
import { useItems } from "@/lib/queries";
import { useAuth } from "@/hooks/use-auth";
import { isLocal } from "@/lib/local";
import type { ComponentType } from "react";
import type { WidgetId } from "@fin/shared";
import { useDashboardConfig } from "@/lib/queries";
import { NetWorthWidget } from "@/components/dashboard/net-worth-widget";
import { AccountsWidget } from "@/components/dashboard/accounts-widget";
import { SpendingWidget } from "@/components/dashboard/spending-widget";
import { RecentTransactionsWidget } from "@/components/dashboard/recent-transactions-widget";
import { CashFlowWidget } from "@/components/dashboard/cash-flow-widget";
import { LiabilitiesWidget } from "@/components/dashboard/liabilities-widget";
import { HoldingsWidget } from "@/components/dashboard/holdings-widget";
import { RecurringWidget } from "@/components/dashboard/recurring-widget";
import { ManualAssetsWidget } from "@/components/dashboard/manual-assets-widget";
import { BudgetsWidget } from "@/components/dashboard/budgets-widget";
import { GoalsWidget } from "@/components/dashboard/goals-widget";

const WIDGET_COMPONENTS: Record<WidgetId, ComponentType> = {
  net_worth: NetWorthWidget,
  accounts: AccountsWidget,
  spending_by_category: SpendingWidget,
  recent_transactions: RecentTransactionsWidget,
  cash_flow: CashFlowWidget,
  liabilities: LiabilitiesWidget,
  holdings: HoldingsWidget,
  recurring: RecurringWidget,
  manual_assets: ManualAssetsWidget,
  budgets: BudgetsWidget,
  goals: GoalsWidget,
};

export function DashboardRoute() {
  const { month, select } = useMonth();
  const { data: config, isLoading } = useDashboardConfig();
  const { data: items } = useItems();
  const { session } = useAuth();
  const sample = isLocal && session?.user.email === "Sample data";
  const widgets = (config?.widgets ?? [])
    .filter((w) => w.enabled && (items?.length !== 0 || w.id === "manual_assets"))
    .sort((a, b) => a.order - b.order);
  return (
    <div>
      <div className="heading">
        <h1>Overview</h1>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker month={month} select={select} />
          <Link to={"/report?month=" + month} className="btn max-md:hidden" aria-label="Monthly report">
            <FileText size={16} />
            Monthly report
          </Link>
          <Link className="primary max-lg:hidden" to="/ask">
            <Sparkles size={16} />
            Ask Fin
          </Link>
        </div>
      </div>
      {items?.length === 0 && (
        <div className="panel mb-5 p-6">
          <h2>{session?.user.localTrial ? "Connect your accounts" : "Start with one account"}</h2>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to="/import" className="primary">
              <Plus size={16} />
              Add an account
            </Link>
            {((!isLocal && import.meta.env.VITE_BANK_SYNC !== "off") || session?.user.localPlaid) && (
              <Link className="btn" to="/accounts">
                Link with Plaid
              </Link>
            )}
            {import.meta.env.MODE === "ios" && <Link className="btn" to="/settings?tab=profile">Transfer or restore</Link>}
            {import.meta.env.MODE === "ios" && <Link className="btn" to="/settings?tab=connected">Bank sync</Link>}
            <Link to="/manual-assets" className="btn">
              Manual assets
            </Link>
          </div>
        </div>
      )}
      {items?.length !== 0 && <MonthlySummary month={month} />}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {isLoading && <div className="panel h-[420px] animate-pulse xl:col-span-2" />}
        {widgets.map(({ id }, i) => {
          const Widget = WIDGET_COMPONENTS[id];
          if (id === "cash_flow") {
            if (!items?.length) return null;
            return (
              <div key={id} className="min-w-0 xl:col-span-2">
                <CashFlowWidget key={month} month={month} />
              </div>
            );
          }
          const last = !widgets[i + 1] || widgets[i + 1].id === "cash_flow";
          const previousFlow = widgets.slice(0, i).findLastIndex((w) => w.id === "cash_flow");
          const full = last && (i - previousFlow) % 2 === 1;
          return (
            <div key={id} className={full ? "min-w-0 xl:col-span-2" : "min-w-0"}>
              {id === "spending_by_category" ? (
                <SpendingWidget month={month} />
              ) : id === "budgets" ? (
                <BudgetsWidget month={month} />
              ) : (
                <Widget />
              )}
            </div>
          );
        })}
      </div>
      <div className="row my-5 flex-wrap">
        <Link className="text-link md:hidden" to={"/report?month=" + month}>
          Monthly report <ArrowUpRight size={14} />
        </Link>
        {!sample && (
          <Link className="text-link" to="/import">
            <Plus size={15} /> Add data
          </Link>
        )}
        <Link className="text-link ml-auto" to="/settings?tab=dashboard">
          <SlidersHorizontal size={14} /> Customize overview
        </Link>
      </div>
      {month === currentMonth() && !!items?.length && <AdvisorReviewStrip />}
    </div>
  );
}
