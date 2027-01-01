import { accountLabel } from "@/lib/account-label";
import { lazy, Suspense, useState } from "react";
import { Link } from "react-router";
import { FileUp } from "lucide-react";
import { useNetWorth, useAccounts, useManualAssets } from "@/lib/queries";
import { NetWorthWidget } from "@/components/dashboard/net-worth-widget";
import { formatDate, money, monthName } from "@/lib/format";

const BalanceMonths = lazy(() => import("@/ios/balance-months"));
const PhoneWorth=lazy(()=>import("@/ios/worth").then(m=>({default:m.Worth})));

export function NetWorthRoute() {
  const { data, isError, refetch } = useNetWorth(true);
  const { data: accounts } = useAccounts();
  const { data: manual } = useManualAssets();
  const [showAll, setShowAll] = useState(false);
  const [debt, setDebt] = useState(false);
  const visible = (accounts ?? []).filter((a) => !a.isHidden);
  const tracked = visible.filter(
    (a) =>
      a.currency === "USD" &&
      a.currentBalance !== null &&
      ["depository", "investment", "credit", "loan"].includes(a.type),
  );
  const other = [...(manual?.assets ?? []), ...(manual?.liabilities ?? [])];
  const excluded = visible.length - tracked.length + other.filter((m) => m.currency !== "USD").length;
  const rows = [
    ...tracked.map((a) => ({
      name: accountLabel(a.name, a.mask),
      balance: Number(a.currentBalance),
      subtitle: a.institutionName,
      href: import.meta.env.MODE === "ios"
        ? (a.type === "investment" ? "/investments?account=" : "/transactions?account=") + a.id
        : a.type === "investment" ? "/investments" : "/accounts",
      id: a.id,
      debt: ["credit", "loan"].includes(a.type),
    })),
    ...other
      .filter((a) => a.currency === "USD")
      .map((a) => ({
        name: a.name,
        balance: Number(a.currentValue),
        subtitle: "Manual entry",
        href: "/manual-assets",
        id: a.id,
        debt: a.kind === "liability",
      })),
  ]
    .filter((a) => a.debt === debt)
    .sort((a, b) => b.balance - a.balance);
  const series = data?.series ?? [];
  const closes = [...new Map(series.map((s) => [s.date.slice(0, 7), s])).values()].reverse();
  return (
    <div>
      <div className="heading">
        <h1>Net worth</h1>
        <Link className="btn" to="/import">
          <FileUp size={15} />
          Import data
        </Link>
      </div>
      {isError ? (
        <button className="btn" onClick={() => refetch()}>
          Couldn’t load net worth · Retry
        </button>
      ) : !data ? (
        <div className="panel h-96 animate-pulse" />
      ) : (
        <>
          <div className="grid min-w-0 gap-4 xl:grid-cols-[1.5fr_1fr]">
            <div className={import.meta.env.MODE==="ios" ? "min-w-0" : "min-h-[355px] min-w-0"}>
              {import.meta.env.MODE==="ios" ? <Suspense><PhoneWorth expanded/></Suspense> : <NetWorthWidget expanded />}
            </div>
            <section className="panel p-5">
              <h2>Current balances</h2>
              <div className="mt-4 grid grid-cols-2 gap-2 max-[360px]:grid-cols-1">
                {[false, true].map((d) => (
                  <button
                    key={String(d)}
                    type="button"
                    aria-pressed={debt === d}
                    onClick={() => setDebt(d)}
                    className="min-w-0 rounded-xl border p-3 text-left hover:border-accent/30 aria-pressed:border-accent/50 aria-pressed:bg-accent/5"
                  >
                    <div className="text-xs text-text-secondary-strong">{d ? "Liabilities" : "Assets"}</div>
                    <div
                      className={
                        "mt-1 text-base font-semibold tracking-tight tabular-nums sm:text-lg " +
                        (d ? "text-alert" : "text-success")
                      }
                    >
                      {money(d ? data.liabilities : data.assets)}
                    </div>
                  </button>
                ))}
              </div>
              <div className="mt-3 max-h-[330px] divide-y overflow-auto">
                {rows.map((r) => (
                  <Link key={r.id} to={r.href} className="row py-3 hover:text-accent">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{r.name}</div>
                      <div className="muted truncate">{r.subtitle}</div>
                    </div>
                    <span>{money(r.balance)}</span>
                  </Link>
                ))}
                {!rows.length && (
                  <p className="muted py-3">{debt ? "No liabilities recorded." : "No assets recorded."}</p>
                )}
              </div>
              {excluded > 0 && (
                <p className="mt-2 text-xs text-alert">
                  {excluded} entries excluded due to currency, missing balance or unsupported type.
                </p>
              )}
            </section>
          </div>
          <section className="panel mt-5">
            <div className="p-5">
              <div className="row flex-wrap">
                <h2>Monthly account history</h2>
                {closes.length > 12 && (
                  <button className="text-link" onClick={() => setShowAll(!showAll)}>
                    {showAll ? "Latest 12" : "Show all months"}
                  </button>
                )}
              </div>
              <details className="mt-1.5 text-[13px]">
                <summary className="cursor-pointer text-accent">How balances are calculated</summary>
                <p className="mt-2">
                  Each month uses the last recorded balance and carries earlier values forward. History
                  excludes manual assets and liabilities. New accounts, deposits and withdrawals affect the
                  change.
                </p>
              </details>
            </div>
            {closes.length && import.meta.env.MODE === "ios" ? (
              <Suspense><BalanceMonths closes={closes} showAll={showAll} /></Suspense>
            ) : closes.length ? (
              <div className="overflow-auto">
                <table className="fin-table">
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Accounts</th>
                      <th>Assets</th>
                      <th>Liabilities</th>
                      <th>Net balance</th>
                      <th>Since prior entry</th>
                    </tr>
                  </thead>
                  <tbody>
                    {closes.slice(0, showAll ? undefined : 12).map((s, i) => {
                      const previous = closes[i + 1];
                      const change = previous ? Number(s.netWorth) - Number(previous.netWorth) : null;
                      return (
                        <tr key={s.date}>
                          <td>
                            <Link
                              title={formatDate(s.date)}
                              className="text-link"
                              to={"/?month=" + s.date.slice(0, 7)}
                            >
                              {monthName(s.date.slice(0, 7))} →
                            </Link>
                          </td>
                          <td>{s.accounts}</td>
                          <td>{money(s.assets)}</td>
                          <td>{money(s.liabilities)}</td>
                          <td className="font-semibold">{money(s.netWorth)}</td>
                          <td className={change ? (change > 0 ? "text-success" : "text-danger") : ""}>
                            {change === null ? "—" : (change > 0 ? "+" : "") + money(change)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted px-5 pb-6">
                Import historical balances or update an account to start tracking.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
