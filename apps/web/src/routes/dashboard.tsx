import { AdvisorReviewStrip } from "@/components/advisor-review";
import { MonthPicker } from "@/components/month-picker";
import { useMonth } from "@/hooks/use-month";
import { Link } from "react-router";
import { ArrowUpRight, Bell, Plus, Sparkles } from "lucide-react";
import { currentMonth, money, monthName, shiftMonth } from "@/lib/format";
import { useAlerts, useReview, useItems } from "@/lib/queries";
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
  const { data: review, isError } = useReview(month);
  const alerts = useAlerts();
  const { session, signOut } = useAuth();
  const demo = isLocal && session?.user.email === "Sample data";
  const widgets = (config?.widgets ?? []).filter((w) => w.enabled).sort((a, b) => a.order - b.order);
  const amounts = review?.current,
    old = review?.previous;
  const stats = [
    {
      label: "Income",
      value: amounts?.income,
      last: old?.income,
      path: "/cash-flow",
    },
    {
      label: "Spending",
      value: amounts?.outflow,
      last: old?.outflow,
      path: "/spending",
    },
    {
      label: "Net cash flow",
      value: amounts?.net,
      last: old?.net,
      path: "/cash-flow",
    },
    {
      label: "Savings rate",
      value: review?.savingsRate,
      path: "/report",
    },
  ];
  return (
    <div>
      <div className="heading">
        <div>
          <h1>Overview</h1>
          {demo && <p className="muted">Sample data</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/settings?tab=alerts" className="btn" aria-label="Current alerts" title="Current alerts">
            <Bell size={15} />
            {alerts.data && alerts.data.alerts.length > 0 && (
              <span className="rounded-full bg-alert/15 px-1.5 text-xs text-alert">
                {alerts.data.alerts.length}
              </span>
            )}
          </Link>
          <Link
            className="btn"
            to={demo ? "/sign-in" : "/import"}
            onClick={demo ? () => void signOut() : undefined}
          >
            <Plus size={16} />
            {demo ? "Use my data" : "Add data"}
          </Link>
          <Link className="btn" to="/ask">
            <Sparkles size={15} />
            Ask Fin
          </Link>
        </div>
      </div>
      {items?.length === 0 && (
        <div className="panel mb-5 p-6">
          <h2>{session?.user.localTrial ? "Connect your accounts" : "Start with one account"}</h2>
          <p className="muted my-2">
            Add a balance, then bring in transactions or a full brokerage snapshot. You can also track assets
            by hand.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link to="/import" className="primary">
              Add an account
            </Link>
            {((!isLocal && import.meta.env.VITE_BANK_SYNC !== "off") || session?.user.localPlaid) && (
              <Link className="btn" to="/accounts">
                Link with Plaid
              </Link>
            )}
            <Link to="/manual-assets" className="btn">
              Manual assets
            </Link>
          </div>
        </div>
      )}
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <MonthPicker month={month} select={select} />
          <Link className="text-link" to={"/report?month=" + month}>
            Monthly report <ArrowUpRight size={13} />
          </Link>
        </div>
        <span className="muted">
          {review?.hasData
            ? month === currentMonth()
              ? "Month to date"
              : "Full month"
            : isError
              ? "Couldn’t load this month"
              : review
                ? "No posted activity"
                : ""}
          {review?.hasPrevious
            ? " · vs. " + monthName(shiftMonth(month, -1), true) + " 1–" + Number(review.prevEnd.slice(8))
            : ""}
        </span>
      </div>
      <section
        aria-label="Monthly summary"
        className="panel mb-5 grid grid-cols-2 overflow-hidden md:grid-cols-4"
      >
        {stats.map(({ label, value, last, path }, i) => {
          const diff = Number(value) - Number(last);
          const good = label === "Spending" ? diff <= 0 : diff >= 0;
          const rate = label === "Savings rate";
          return (
            <Link
              key={label}
              to={path + "?month=" + month}
              className={
                "min-w-0 px-3.5 py-4 hover:bg-surface-hover focus-visible:outline-offset-[-3px] even:border-l sm:px-5 md:not-first:border-l" +
                (i >= 2 ? " max-md:border-t" : "")
              }
            >
              <div className="text-[12.5px] font-medium text-text-secondary-strong">{label}</div>
              <div className="mt-1 break-words text-[clamp(19px,2vw,28px)] font-semibold tracking-[-.035em]">
                {!review?.hasData || value == null ? "—" : rate ? value + "%" : money(value)}
              </div>
              {!rate && review?.hasData && review.hasPrevious && (
                <div className="mt-1 text-[11.5px] text-text-muted">
                  {diff === 0 ? (
                    "No change"
                  ) : (
                    <span className={good ? "text-success" : "text-danger"}>
                      {diff > 0 ? "+" : ""}
                      {money(diff)}
                    </span>
                  )}
                  {" vs. " + monthName(shiftMonth(month, -1), true)}
                </div>
              )}
            </Link>
          );
        })}
      </section>
      {month === currentMonth() && !!items?.length && <AdvisorReviewStrip />}
      {review && review.excludedCurrency > 0 && (
        <p className="mb-3 text-alert">
          {review.excludedCurrency} non-USD or unknown currency entries excluded.
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {isLoading && <div className="panel h-[320px] animate-pulse xl:col-span-2" />}
        {widgets.map(({ id }, i) => {
          const Widget = WIDGET_COMPONENTS[id];
          const span = widgets.length % 2 && i === widgets.length - 1 ? " xl:col-span-2" : "";
          return (
            <div key={id} className={"min-w-0" + span}>
              {id === "spending_by_category" ? (
                <SpendingWidget month={month} />
              ) : id === "cash_flow" ? (
                <CashFlowWidget month={month} />
              ) : (
                <Widget />
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="muted">
          Monthly totals exclude marked transfers and card payments. Balances show the latest records.
        </p>
        <Link className="text-link" to="/settings?tab=dashboard">
          Customize overview
        </Link>
      </div>
    </div>
  );
}
