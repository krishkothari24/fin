import { useContext } from "react";
import { DeviceContext } from "./context";
import { ChevronRight, CircleAlert, Landmark, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { money } from "@/lib/format";
import { useNetWorth } from "@/lib/queries";

export function AccountSummary() {
  const { data } = useNetWorth(true);
  return (
    <Link to="/net-worth" className="phone-account-summary">
      <span>
        Net worth
        <ChevronRight size={16} />
      </span>
      <strong>{data ? money(data.netWorth) : "—"}</strong>
      <span className="phone-account-pair">
        <span>
          Assets<b>{data ? money(data.assets) : "—"}</b>
        </span>
        <span>
          Liabilities<b>{data ? money(data.liabilities) : "—"}</b>
        </span>
      </span>
    </Link>
  );
}

export function ConnectBankRow() {
  const { bank } = useContext(DeviceContext)!;
  const { account, busy, outcomes, error, needsRestore } = bank;
  const linked = account?.connections.some((c) => !("removing" in c && c.removing));
  const failed = !!error || outcomes?.some((o) => o.state === "error");
  const issue = needsRestore
    ? "Restore to sync"
    : failed
      ? "Using saved balances"
      : outcomes?.some((o) => o.state === "reconnect")
        ? "Check bank access"
        : outcomes?.some((o) => o.state !== "ready")
          ? "History loading"
          : null;
  const Icon = issue && !busy ? CircleAlert : Landmark;
  return (
    <div className="phone-bank-row">
      <Link
        to={needsRestore ? "/settings?tab=restore&action=open" : "/settings?tab=connected"}
        className="phone-sync-link"
        aria-label={
          needsRestore ? "Restore a backup" : issue && !busy ? undefined : "Bank sync and connections"
        }
        data-warning={!!issue && !busy}
      >
        <Icon size={18} aria-hidden />
        <span role="status">{(!busy && issue) || "Bank connections"}</span>
        <ChevronRight size={16} aria-hidden />
      </Link>
      {!needsRestore && (linked || !account) && (
        <button type="button" className="refresh-bank" disabled={busy} onClick={() => void bank.sync()}>
          <RefreshCw size={16} className={busy ? "fin-spin" : undefined} aria-hidden />
          {busy ? (bank.progress ? `Checking ${bank.progress.done}/${bank.progress.total}` : "Refreshing…") : failed ? "Retry" : "Refresh"}
        </button>
      )}
    </div>
  );
}
