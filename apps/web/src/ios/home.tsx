import { Fragment, useContext } from "react";
import { Link } from "react-router";
import {
  CalendarDays,
  ChartNoAxesCombined,
  Search,
  Wallet,
  ArrowRight,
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
import { currentMonth } from "@/lib/format";
import { MonthFlow, MonthSelect } from "./month-flow";
import { useMonth } from "@/hooks/use-month";
import { useDashboardConfig, useItems, useManualAssets } from "@/lib/queries";
import { AccountsWidget } from "@/components/dashboard/accounts-widget";
import { SpendingWidget } from "@/components/dashboard/spending-widget";
import { RecentActivity } from "./activity-row";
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
  [FileUp, "Enter balances or import a file", "/import"],
  [FolderLock, "Restore a backup", "/settings?tab=restore&action=open"],
  [HousePlus, "Add an asset or debt", "/manual-assets"],
] as const;

function Shortcuts() {
  return (
    <nav className="home-quick" aria-label="Shortcuts">
      <Link to="/transactions" state={{ find: true }} aria-label="Find a transaction">
        <span>
          <Search />
        </span>
        Find
      </Link>
      <Link to="/recurring">
        <span>
          <CalendarDays />
        </span>
        Bills
      </Link>
      <Link to="/budgets">
        <span>
          <Wallet />
        </span>
        Budgets
      </Link>
      <Link to="/investments">
        <span>
          <ChartNoAxesCombined />
        </span>
        Investments
      </Link>
    </nav>
  );
}

function FirstAccount() {
  const { bank } = useContext(DeviceContext)!;
  const linked = !!bank.account?.connections.length;
  const ready = bank.account?.realm === "sandbox" && !linked;
  if (bank.account?.realm === "production" && linked)
    return (
      <section className="panel first-bank">
        <img src={cards} width="210" height="130" alt="" />
        <h1>Bring your history to this iPhone</h1>
        <p>
          Your banks are already connected. Open your encrypted Fin backup to restore your accounts and edits.
        </p>
        <Link to="/settings?tab=restore&action=open" className="fin-key">
          Restore a backup <ArrowRight size={19} />
        </Link>
      </section>
    );
  return (
    <div className="first-day">
      <section className="panel first-bank">
        <img src={cards} width="210" height="130" alt="" />
        <h1>{linked ? "Your bank is connected" : "Add your first account"}</h1>
        {ready ? (
          <>
            <p>Try a test bank in Plaid Sandbox. No real bank details needed.</p>
            <button className="fin-key" disabled={bank.busy} onClick={() => void bank.connect("demo")}>
              {bank.busy ? "Connecting…" : "Connect test bank"} <ArrowRight size={19} />
            </button>
          </>
        ) : bank.busy ? (
          <p role="status">Checking your accounts…</p>
        ) : linked || bank.error ? (
          <button className="fin-key" onClick={() => void bank.sync()}>
            Retry sync <ArrowRight size={19} />
          </button>
        ) : (
          <Link className="fin-key" to="/import">
            Add an account <ArrowRight size={19} />
          </Link>
        )}
        {(linked || bank.error) && (
          <Link className="first-link" to="/settings?tab=connected">
            View connections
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
        {startOptions
          .filter(([, , to]) => to !== "/import" || ready || linked || bank.error)
          .map(([Icon, label, to]) => (
            <Link key={to} to={to}>
              <span>
                <Icon size={20} aria-hidden />
              </span>
              <span>
                <b>{label}</b>
              </span>
              <ChevronRight size={17} aria-hidden />
            </Link>
          ))}
      </div>
    </div>
  );
}

const widgets: Record<WidgetId, React.ComponentType<{ month: string; defaultRangeDays: number }>> = {
  net_worth: Worth,
  cash_flow: MonthFlow,
  accounts: AccountsWidget,
  recent_transactions: RecentActivity,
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
      {visible.map(({ id }, index) => {
        const Widget = widgets[id];
        return (
          <Fragment key={id}>
            <div className="fin-widget" data-widget={id}>
              <Widget month={month} defaultRangeDays={config.defaultRangeDays} />
            </div>
            {index === 0 && !assetsOnly && <Shortcuts />}
          </Fragment>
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
          Customize home
        </Link>
      </div>
      {month === currentMonth() && !assetsOnly && <AdvisorReviewStrip />}
    </div>
  );
}
