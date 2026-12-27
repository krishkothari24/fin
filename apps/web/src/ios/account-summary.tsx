import { useContext } from "react";
import { DeviceContext } from "./context";
import { ChevronRight, Landmark, RefreshCw } from "lucide-react";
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
  const issue = outcomes?.find((o) => o.state !== "ready");
  const status = busy
    ? "Refreshing…"
    : needsRestore
      ? "Restore to sync"
      : error || issue?.state === "error"
        ? "Sync failed · Saved balances"
        : issue?.state === "reconnect"
          ? "Check bank access"
          : issue
            ? "History loading"
            : outcomes?.length && linked
              ? "Up to date"
              : "Bank connections";
  return (
    <div className="phone-bank-row">
      <Link
        to={needsRestore ? "/settings?tab=restore&action=open" : "/settings?tab=connected"}
        className="phone-sync-link"
        aria-label={needsRestore ? "Restore a backup" : "Bank sync and connections"}
      >
        <Landmark size={19} aria-hidden />
        <span role="status" className={!busy && (error || issue || needsRestore) ? "text-alert" : undefined}>
          {status}
        </span>
        <ChevronRight size={17} aria-hidden />
      </Link>
      {!needsRestore && (linked || !account) && (
        <button type="button" className="refresh-bank" disabled={busy} onClick={() => void bank.sync()}>
          <RefreshCw size={17} className={busy ? "fin-spin" : undefined} aria-hidden />
          {error || issue?.state === "error" ? "Retry" : "Refresh"}
        </button>
      )}
    </div>
  );
}

export function SyncTime({ value }: { value: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <span>Awaiting first sync</span>;
  const date = new Date(value);

  return (
    <time dateTime={value} title={date.toLocaleString()}>
      Synced{" "}
      {date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      })}
    </time>
  );
}
