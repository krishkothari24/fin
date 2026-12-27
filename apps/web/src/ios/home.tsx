import { useContext } from "react";
import { Link } from "react-router";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileText,
  FileUp,
  FolderLock,
  HousePlus,
  Plus,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import type { WidgetId } from "@fin/shared";
import { currentMonth, money, monthName } from "@/lib/format";
import { flowLink } from "@/lib/cash-flow";
import { useMonth } from "@/hooks/use-month";
import { useDashboardConfig, useItems, useManualAssets, useReview } from "@/lib/queries";
import { AccountsWidget } from "@/components/dashboard/accounts-widget";
import { SpendingWidget } from "@/components/dashboard/spending-widget";
import { RecentTransactionsWidget } from "@/components/dashboard/recent-transactions-widget";
import { LiabilitiesWidget } from "@/components/dashboard/liabilities-widget";
import { HoldingsWidget } from "@/components/dashboard/holdings-widget";
import { RecurringWidget } from "@/components/dashboard/recurring-widget";
import { ManualAssetsWidget } from "@/components/dashboard/manual-assets-widget";
import { BudgetsWidget } from "@/components/dashboard/budgets-widget";
import { GoalsWidget } from "@/components/dashboard/goals-widget";
import { AdvisorReviewStrip } from "@/components/advisor-review";
import { DeviceContext } from "./context";
import { Worth } from "./worth";
import cards from "./assets/first-account.svg";

const startOptions = [
  [FileUp, "Add or import", "Enter balances or upload a statement", "/import"],
  [FolderLock, "Restore a backup", "Use an encrypted Fin file", "/settings?tab=restore"],
  [HousePlus, "Add an asset or debt", "Include property, loans, or other assets", "/manual-assets"],
] as const;

function FirstAccount() {
  const { bank } = useContext(DeviceContext)!;
  const linked = !!bank.account?.connections.length;
  const ready = bank.account?.realm === "sandbox" && !linked;
  const live = bank.account?.realm === "production";
  if (live)
    return (
      <section className="panel first-bank">
        <img src={cards} width="210" height="130" alt="" />
        <h1>Restore your Fin backup</h1>
        <p>
          Your {bank.account?.connections.length} bank connections are saved. Open your encrypted .finphone
          file to bring your history and edits to this iPhone. You won’t need to link again.
        </p>
        <Link to="/settings?tab=restore" className="fin-key">
          Restore a backup <ArrowRight size={19} />
        </Link>
      </section>
    );
  return (
    <div className="first-day">
      <section className="panel first-bank">
        <img src={cards} width="210" height="130" alt="" />
        <h1>{linked ? "Your bank is connected" : "Add your first account"}</h1>
        <p>
          {linked
            ? "Check your sync status to bring in your balances and transactions."
            : ready
              ? "Try Fin with a test bank in Plaid Sandbox. No real bank details needed."
              : "Check your bank connections or restore an encrypted backup."}
        </p>
        {ready || (bank.busy && !linked) ? (
          <button className="fin-key" disabled={bank.busy} onClick={() => void bank.connect("demo")}>
            {bank.busy ? "Checking connections…" : "Connect test bank"} <ArrowRight size={19} />
          </button>
        ) : (
          <Link to="/settings?tab=connected" className="fin-key">
            Bank sync and connections <ArrowRight size={19} />
          </Link>
        )}
        {ready && (
          <Link className="first-link" to="/settings?tab=connected">
            Plaid Link options
          </Link>
        )}
        {bank.error && (
          <p className="first-error" role="alert">
            {bank.error}
          </p>
        )}
      </section>
      <h2>Other ways to start</h2>
      <div className="panel first-options">
        {startOptions.map(([Icon, label, description, to]) => (
          <Link key={to} to={to}>
            <span>
              <Icon size={20} aria-hidden />
            </span>
            <span>
              <b>{label}</b>
              <small>{description}</small>
            </span>
            <ChevronRight size={17} aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  );
}

function MonthSelect() {
  const { month, select } = useMonth();
  return (
    <label className="phone-month">
      {monthName(month)}
      <ChevronDown size={15} />
      <input
        type="month"
        min="1900-01"
        max={currentMonth()}
        aria-label="Select month"
        value={month}
        onChange={(e) => select(e.target.value)}
        onClick={(e) => {
          try {
            e.currentTarget.showPicker?.();
          } catch {
            /* iOS opens the picker directly. */
          }
        }}
      />
    </label>
  );
}

function MonthFlow({ month }: { month: string }) {
  const { data } = useReview(month);
  const values = data?.hasData ? data.current : null;
  const scale = values ? Math.max(Math.abs(+values.income), Math.abs(+values.outflow), 0.01) : 1;
  const summary = [
    ["Income", ArrowDownLeft, values?.income, data ? flowLink(data, { kind: "income" }) : "/cash-flow"],
    ["Spending", ArrowUpRight, values?.outflow, "/spending?month=" + month],
  ] as const;
  return (
    <section className="panel phone-flow">
      <div className="flow-header">
        <h2>
          <Link to={"/cash-flow?month=" + month}>
            Cash flow <ChevronRight size={16} />
          </Link>
        </h2>
        <MonthSelect />
      </div>
      {values ? (
        <>
          {summary.map(([title, Icon, amount, to]) => (
            <Link key={title} to={to} className="flow-amount">
              <span className="flow-glyph">
                <Icon size={18} />
              </span>
              <span className="flow-label">{title}</span>
              <span className="flow-track" aria-hidden>
                <i style={{ width: (Math.abs(Number(amount)) / scale) * 100 + "%" }} />
              </span>
              <strong>{money(amount!)}</strong>
            </Link>
          ))}
          <Link to={"/report?month=" + month} className="flow-bottom">
            <span>
              <span>Net cash flow</span>{" "}
              <b className={Number(values.net) < 0 ? "text-danger" : "text-success"}>
                {Number(values.net) > 0 ? "+" : ""}
                {money(values.net)}
              </b>
            </span>
            {data?.savingsRate != null && (
              <span>
                Savings rate <b>{data.savingsRate}%</b>
              </span>
            )}
          </Link>
        </>
      ) : (
        <div className="flow-quiet">
          <span>Net cash flow</span>
          <p>{data ? "No posted activity this month." : "Loading…"}</p>
        </div>
      )}
      {!!data?.excludedCurrency && (
        <Link
          className="text-link text-alert"
          to={"/transactions?report=currency&start=" + data.start + "&end=" + data.end}
        >
          {data.excludedCurrency} excluded for other or unknown currencies
        </Link>
      )}
    </section>
  );
}

const widgets: Record<WidgetId, React.ComponentType<{ month: string; defaultRangeDays: number }>> = {
  net_worth: Worth,
  cash_flow: MonthFlow,
  accounts: AccountsWidget,
  recent_transactions: RecentTransactionsWidget,
  spending_by_category: SpendingWidget,
  holdings: HoldingsWidget,
  liabilities: LiabilitiesWidget,
  recurring: RecurringWidget,
  manual_assets: ManualAssetsWidget,
  budgets: BudgetsWidget,
  goals: GoalsWidget,
};

export default function PhoneHome() {
  const { data: config } = useDashboardConfig();
  const { data: items } = useItems();
  const { data: manual } = useManualAssets();
  const { month } = useMonth();
  const { personal } = useContext(DeviceContext)!;
  if (!config || !items || !manual)
    return (
      <div className="home-skeleton" role="status">
        <span className="sr-only">Loading overview…</span>
        <div />
        <div />
        <div />
      </div>
    );
  const assetsOnly = !items.some((i) => i.accounts);
  if (assetsOnly && !manual.assets.length && !manual.liabilities.length && personal) return <FirstAccount />;
  const visible = config.widgets
    .filter(
      (w) => w.enabled && (!assetsOnly || ["manual_assets", "net_worth", "goals", "budgets"].includes(w.id)),
    )
    .sort((a, b) => a.order - b.order);
  return (
    <div className="fin-home">
      <h1 className="sr-only">Overview</h1>
      {!visible.some((w) => w.id === "cash_flow") && !assetsOnly && (
        <div className="panel home-month">
          <Link to={"/report?month=" + month} className="text-link">
            Monthly report
          </Link>
          <MonthSelect />
        </div>
      )}
      {visible.map(({ id }) => {
        const Widget = widgets[id];
        return (
          <div key={id} className="fin-widget" data-widget={id}>
            <Widget month={month} defaultRangeDays={config.defaultRangeDays} />
          </div>
        );
      })}
      {assetsOnly && (
        <Link className="primary" to="/import">
          <Plus size={17} />
          Add an account
        </Link>
      )}
      <div className="panel home-tools">
        <Link to="/ask">
          <Sparkles />
          Ask Fin
        </Link>
        <Link to={"/report?month=" + month}>
          <FileText />
          Monthly report
        </Link>
        {personal && (
          <Link to="/import">
            <Plus />
            Add data
          </Link>
        )}
        <Link to="/settings?tab=dashboard">
          <SlidersHorizontal />
          Customize overview
        </Link>
      </div>
      {month === currentMonth() && !assetsOnly && <AdvisorReviewStrip />}
    </div>
  );
}
