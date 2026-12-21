import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, ChevronDown, Check } from "lucide-react";
import type { AccountDto, AccountHistory, HistoryCoverage, HistoryMonth, HistoryRange } from "@fin/shared";
import { api } from "@/lib/api";
import { formatDate, monthName } from "@/lib/format";
import type { ItemSummary } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { TransferReviewButton } from "./transactions/transfer-review";

type OpenFile = (account: string, balances: boolean) => void;
const dateRange = (r: HistoryRange) => formatDate(r.start) + " – " + formatDate(r.end);
const days = (r: HistoryRange) => (Date.parse(r.end) - Date.parse(r.start)) / 86400000 + 1;
const name = (m: HistoryMonth) => monthName(m.start.slice(0, 7));
const completeMonth = (m: HistoryMonth) =>
  m.start.endsWith("-01") && new Date(Date.parse(m.end) + 86400000).getUTCDate() === 1;
const quantity = (m: HistoryMonth, balances: boolean) => (balances ? m.balances : m.posted);
function level(m: HistoryMonth, balances: boolean) {
  if (!balances && m.statementDays === days(m)) return "checked";
  if (!balances && m.statementDays > 0) return "partial";
  return quantity(m, balances) ? "seen" : "empty";
}
const blank = (m: HistoryMonth, balances: boolean) => completeMonth(m) && level(m, balances) === "empty";

function blankRanges(months: HistoryMonth[], balances: boolean) {
  const ranges: HistoryRange[] = [];
  for (const m of months) {
    if (!blank(m, balances)) continue;
    const previous = ranges.at(-1);
    if (previous && Date.parse(m.start) - Date.parse(previous.end) === 86400000) previous.end = m.end;
    else ranges.push({ start: m.start, end: m.end });
  }
  return ranges;
}
const tint = {
  checked: "bg-success/20 text-success",
  seen: "bg-accent/15 text-accent",
  partial: "bg-alert/15 text-alert",
  empty: "bg-white/5 text-text-faint",
};
const marker = { checked: "bg-success", seen: "bg-accent", partial: "bg-alert", empty: "bg-white/15" };
function savedDates(first: string | null, last: string | null) {
  if (!first || !last) return "No recorded dates";
  return first === last ? formatDate(first) : dateRange({ start: first, end: last });
}

function MonthDetails({
  account,
  month,
  balances,
}: {
  account: AccountDto;
  month: HistoryMonth;
  balances: boolean;
}) {
  const investment = account.type === "investment";
  const link =
    (investment ? "/investments?tab=activity&" : "/transactions?") +
    new URLSearchParams({ account: account.id, start: month.start, end: month.end }).toString();
  return (
    <div aria-live="polite" className="row flex-wrap rounded-lg border bg-bg/50 px-3.5 py-3">
      <div className="space-y-1 text-[13px]">
        <p className="font-medium">
          {dateRange(month)}
          {!completeMonth(month) && " · Partial month"}
        </p>
        {balances ? (
          <>
            <p className="text-text-secondary-strong">
              {month.balances} {month.balances === 1 ? "saved balance" : "saved balances"} ·{" "}
              {savedDates(month.firstBalance, month.lastBalance)}
            </p>
            <p className="muted">
              {month.lastBalance === month.end
                ? "A balance is recorded for the last day shown."
                : "No balance recorded on the last day shown."}
            </p>
          </>
        ) : (
          <>
            <p className="text-text-secondary-strong">
              {month.posted} {investment ? "investment entries" : "posted"} · {month.imported} from files
              {month.pending > 0 && " · " + month.pending + " pending, excluded"}
            </p>
            {month.first && <p className="muted">Activity dates · {savedDates(month.first, month.last)}</p>}
            {month.statementDays > 0 ? (
              <p className="text-success">
                Statements cover {month.statementDays} of {days(month)} days.
              </p>
            ) : (
              !month.posted && (
                <p className="muted">
                  No recorded activity. This month may have been quiet or outside the account’s history.
                </p>
              )
            )}
          </>
        )}
      </div>
      {!balances && !!month.posted && !(investment && account.isHidden) && (
        <Link className="text-link" to={link}>
          View {investment ? "activity" : "transactions"} →
        </Link>
      )}
    </div>
  );
}

function HistoryActions({
  account,
  report,
  balances,
  onImport,
  trial,
}: {
  account: AccountDto;
  report: AccountHistory;
  balances: boolean;
  onImport: OpenFile;
  trial: boolean;
}) {
  if (account.source === "import")
    return (
      <Link className="text-link" to={"/import?account=" + account.id + (balances ? "&kind=balances" : "")}>
        Open import →
      </Link>
    );
  if (!trial || account.source !== "plaid" || account.currency !== "USD") return null;
  const info = report.statements;
  const pdf =
    account.type === "depository" &&
    /\bwells\s+fargo\b/i.test(account.institutionName ?? "") &&
    /^\d{4}$/.test(account.mask ?? "");
  if (!balances && !info)
    return account.type === "investment" ? (
      <p className="muted">
        Investment activity comes from your brokerage. Choose Balances to add historical closing values.
      </p>
    ) : null;
  const canAdd = balances
    ? ["investment", "credit", "depository"].includes(account.type)
    : info?.eligible && info.ready;
  return (
    <div className="row flex-wrap">
      <div className="min-w-0 flex-1 basis-64 text-[12px] leading-relaxed text-text-secondary">
        {balances ? (
          <p>Add actual closing balances through yesterday. Existing observations stay unchanged.</p>
        ) : (
          info && (
            <>
              <p>
                Plaid initially requested up to {info.requestedDays} days.{" "}
                {info.eligible ? (
                  <>
                    Earlier postings eligible for import ·{" "}
                    <strong className="text-text-primary">{dateRange(info.eligible)}</strong>
                  </>
                ) : (
                  "No dates in this window are eligible for an earlier transaction import."
                )}
              </p>
              {!info.ready && (
                <p className="text-alert">
                  Check the connection and finish syncing transactions before importing activity.
                </p>
              )}
              {pdf &&
                !!info.eligible &&
                (info.unchecked.length ? (
                  <details className="mt-1">
                    <summary className="cursor-pointer text-accent">
                      Dates without checked statements ({info.unchecked.length})
                    </summary>
                    <ul className="mt-1">
                      {info.unchecked.map((range) => (
                        <li key={range.start}>{dateRange(range)}</li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  <p className="mt-1 text-success">Statements cover every eligible date.</p>
                ))}
            </>
          )
        )}
      </div>
      {canAdd && (
        <button type="button" className="btn" onClick={() => onImport(account.id, balances)}>
          {balances ? "Add balances" : "Add transactions"}
        </button>
      )}
    </div>
  );
}

function AccountCalendar({
  account,
  report,
  balances,
  onImport,
  trial,
  item,
}: {
  account: AccountDto;
  report: AccountHistory;
  balances: boolean;
  onImport: OpenFile;
  trial: boolean;
  item?: ItemSummary;
}) {
  const [selected, setSelected] = useState("");
  const { months } = report;
  const blanks = blankRanges(months, balances);
  const active = months.find((m) => selected === m.start) ?? months.at(-1)!;
  const first = months.find((m) => quantity(m, balances));
  const last = months.findLast((m) => quantity(m, balances));
  const count = months.reduce((sum, m) => sum + quantity(m, balances), 0);
  const progress = item?.progress.find(
    (p) => p.product === (account.type === "investment" ? "investments" : "transactions"),
  );
  const syncDate = progress?.checkedAt ?? item?.lastSyncedAt;
  return (
    <div className="grid min-w-0 gap-3.5 pb-5">
      <div className="row flex-wrap text-[12px] text-text-secondary-strong">
        <span>
          {count.toLocaleString()} {balances ? "balance observations" : "activity records"} ·{" "}
          {savedDates(
            balances ? (first?.firstBalance ?? null) : (first?.first ?? null),
            balances ? (last?.lastBalance ?? null) : (last?.last ?? null),
          )}
        </span>
        {item?.source === "plaid" && (
          <span
            className={
              item.status !== "good" || progress?.state !== "current" ? "text-alert" : "text-text-muted"
            }
          >
            {item.status === "login_required"
              ? "Sign-in required"
              : item.status === "error"
                ? "Connection error"
                : progress?.state === "current"
                  ? "Synced"
                  : progress
                    ? "Sync status · " + progress.state
                    : "Sync unconfirmed"}
            {syncDate && " · " + formatDate(syncDate)}
          </span>
        )}
      </div>
      <div
        className="grid grid-cols-4 gap-1.5 min-[460px]:grid-cols-6 md:grid-cols-7 xl:grid-cols-13"
        role="group"
        aria-label="Choose a month"
      >
        {months.map((m) => {
          const status = level(m, balances);
          const label =
            name(m) +
            " · " +
            quantity(m, balances) +
            (balances ? " balances" : " activity records") +
            (!balances && m.statementDays ? " · " + m.statementDays + " days checked" : "");
          return (
            <button
              key={m.start}
              type="button"
              aria-pressed={active === m}
              aria-label={label}
              title={label}
              onClick={() => setSelected(m.start)}
              className={cn(
                "min-w-0 rounded-md py-2 text-center text-[11px] transition hover:brightness-125",
                tint[status],
                active === m && "ring-1 ring-accent ring-offset-1 ring-offset-surface",
              )}
            >
              <span className="block whitespace-nowrap">
                {monthName(m.start.slice(0, 7), true)} ’{m.start.slice(2, 4)}
              </span>
              <span className="mt-1 flex items-center justify-center gap-0.5 text-[13px] font-semibold tabular-nums">
                {status === "checked" && <Check size={12} />}
                {quantity(m, balances) || (status === "checked" ? "0" : "–")}
              </span>
            </button>
          );
        })}
      </div>
      <MonthDetails account={account} month={active} balances={balances} />
      {!!blanks.length && (
        <details className="muted">
          <summary className="cursor-pointer text-accent">
            {balances ? "Months without saved balances" : "Months without recorded activity or statements"}
          </summary>
          <ul className="mt-1.5 grid gap-1">
            {blanks.map((range) => (
              <li key={range.start}>
                <button type="button" className="hover:text-accent" onClick={() => setSelected(range.start)}>
                  {dateRange(range)} →
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <HistoryActions
        account={account}
        report={report}
        balances={balances}
        onImport={onImport}
        trial={trial}
      />
    </div>
  );
}

export function HistoryCoveragePanel({
  accounts,
  items,
  trial,
  onImport,
}: {
  accounts: AccountDto[];
  items: ItemSummary[];
  trial: boolean;
  onImport: OpenFile;
}) {
  const [params] = useSearchParams();
  const [open, setOpen] = useState(params.get("history") === "1");
  const [selected, setSelected] = useState<string>();
  const [balances, setBalances] = useState(false);
  const query = useQuery({
    queryKey: ["accounts", "history-coverage"],
    queryFn: () => api.get<HistoryCoverage>("/accounts/history-coverage"),
    staleTime: 0,
    gcTime: 0,
  });
  const data = query.data;
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const missingCount = (r: AccountHistory) => r.months.filter((m) => blank(m, balances)).length;
  const gaps = data?.accounts.filter((r) => missingCount(r) > 0).length ?? 0;
  const checked = data?.accounts.some((r) => r.months.some((m) => m.statementDays));
  return (
    <section className="panel mb-5 scroll-mt-20 px-4 sm:px-5" aria-label="Data completeness">
      <div className="row flex-wrap py-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="shrink-0 rounded-lg bg-accent/10 p-2 text-accent">
            <CalendarDays size={18} />
          </div>
          <div>
            <h2>Data completeness</h2>
            <p className="muted">
              Last 24 months
              {data && (
                <span className="block sm:inline">
                  <span className="hidden sm:inline"> · </span>
                  {dateRange(data)}
                </span>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
          <TransferReviewButton />
          <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide history" : "Check history"}{" "}
            <ChevronDown size={15} className={cn(open && "rotate-180")} />
          </button>
        </div>
      </div>
      {query.isError ? (
        <p role="alert" className="pb-4 text-danger">
          Couldn’t check account history.{" "}
          <button className="text-link" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      ) : !data ? (
        <p role="status" className="muted pb-4">
          Checking saved records…
        </p>
      ) : (
        <>
          <div className="row flex-wrap gap-y-2 pb-4">
            <p className="text-[13px] text-text-secondary-strong">
              {gaps === 0
                ? "No blank calendar months to check."
                : (balances ? "Check balance history for " : "Check activity history for ") +
                  gaps +
                  " of " +
                  data.accounts.length +
                  (data.accounts.length === 1 ? " account." : " accounts.")}
            </p>
            {open && (
              <div className="segmented">
                <button aria-pressed={!balances} onClick={() => setBalances(false)}>
                  Activity
                </button>
                <button aria-pressed={balances} onClick={() => setBalances(true)}>
                  Balances
                </button>
              </div>
            )}
          </div>
          {open && (
            <>
              <div className="border-t py-3">
                <div className="mb-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-text-secondary-strong">
                  <span>
                    <i className="dot mr-1 bg-accent" />
                    {balances ? "Saved balance" : "Activity recorded"}
                  </span>
                  {!balances && checked && (
                    <span>
                      <i className="dot mr-1 bg-success" />
                      Full statement coverage
                    </span>
                  )}
                  {!balances && checked && (
                    <span>
                      <i className="dot mr-1 bg-alert" />
                      Partial statement coverage
                    </span>
                  )}
                  <span>
                    <i className="dot mr-1 bg-white/15" />
                    No records
                  </span>
                </div>
                <p className="muted">
                  {balances
                    ? "Only saved balances count. Estimates and carried-forward values are excluded."
                    : "Blank months can be quiet or missing data. A single entry can’t verify a whole month."}{" "}
                  Select an account to see dates. Only full calendar months count toward blanks.
                </p>
              </div>
              {data.accounts.map((report) => {
                const account = byId.get(report.accountId);
                if (!account) return null;
                const expanded = selected === account.id;
                const missing = missingCount(report);
                return (
                  <div key={account.id} className="border-t">
                    <button
                      type="button"
                      className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 py-3.5 text-left hover:text-accent"
                      aria-expanded={expanded}
                      aria-label={
                        "Check history for " +
                        account.name +
                        (account.mask ? " ending in " + account.mask : "")
                      }
                      onClick={() => setSelected(expanded ? undefined : account.id)}
                    >
                      <span className="min-w-0 flex-1 basis-36 sm:basis-52">
                        <span className="block truncate font-medium">
                          {account.name} {account.mask && " · ••" + account.mask}
                        </span>
                        <span className="muted block truncate">
                          {account.institutionName}
                          {account.isHidden && " · Excluded from totals"}
                        </span>
                      </span>
                      <span
                        className="order-last flex w-full gap-1 sm:order-none sm:w-auto sm:flex-1 sm:basis-40"
                        aria-hidden="true"
                      >
                        {report.months.map((m) => (
                          <span
                            key={m.start}
                            className={cn("h-4 min-w-0 flex-1 rounded-[3px]", marker[level(m, balances)])}
                          />
                        ))}
                      </span>
                      <span className="flex items-center justify-end gap-2 text-[12px] text-text-secondary-strong sm:w-36">
                        {missing
                          ? missing + (missing === 1 ? " month" : " months") + " to check"
                          : "No blank months"}
                        <ChevronDown size={15} className={cn(expanded && "rotate-180")} />
                      </span>
                    </button>
                    {expanded && (
                      <AccountCalendar
                        account={account}
                        report={report}
                        balances={balances}
                        trial={trial}
                        onImport={onImport}
                        item={items.find((i) => i.id === account.itemId)}
                      />
                    )}
                  </div>
                );
              })}
            </>
          )}
        </>
      )}
    </section>
  );
}
