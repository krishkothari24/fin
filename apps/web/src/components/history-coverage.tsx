import { accountLabel } from "@/lib/account-label";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import type { AccountDto, AccountHistory, HistoryCoverage, HistoryMonth, HistoryRange } from "@fin/shared";
import { api } from "@/lib/api";
import { formatDate, formatMoney, monthName } from "@/lib/format";
import { cn } from "@/lib/utils";
import { TransferReviewButton } from "./transactions/transfer-review";

const phone = import.meta.env.MODE === "ios";
type OpenFile = (account: string, balances: boolean) => void;
const dateRange = (r: HistoryRange) => formatDate(r.start) + " – " + formatDate(r.end);
const days = (r: HistoryRange) => (Date.parse(r.end) - Date.parse(r.start)) / 86_400_000;
const columns = "grid gap-x-5 gap-y-3 sm:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.3fr)]";

function MonthBalance({ account, month }: { account: AccountDto; month: HistoryMonth }) {
  const { balance } = month;
  if (!balance) return <p className="muted">Balance missing</p>;
  return (
    <div className="min-w-0">
      <p className="break-words font-medium tabular-nums">{formatMoney(balance.value, account.currency)}</p>
      <p className="muted">
        <time dateTime={balance.date}>{formatDate(balance.date)}</time>
        {" · "}
        {balance.carriedForward ? "Carried forward" : "Saved balance"}
      </p>
    </div>
  );
}

function MonthActivity({ account, month }: { account: AccountDto; month: HistoryMonth }) {
  const daysShown = days(month) + 1;
  const verified = month.statementDays === daysShown;
  const breakdown = [
    ...(account.source === "plaid" ? [month.posted - month.imported + " Plaid"] : []),
    ...(account.source === "sample" ? [month.posted - month.imported + " sample"] : []),
    month.imported + " from files",
    ...(month.pending ? [month.pending + " pending"] : []),
  ];
  return (
    <div className="min-w-0">
      <p className="text-[13px] font-medium tabular-nums">{breakdown.join(" · ")}</p>
      {month.statementDays ? (
        <p className={cn("text-[12px]", verified ? "text-success" : "text-alert")}>
          {verified ? "Statement verified" : month.statementDays + " of " + daysShown + " days verified"}
        </p>
      ) : (
        <p className="muted">{month.posted ? "Activity recorded" : "No posted records"}</p>
      )}
    </div>
  );
}

function HistoryActions({
  account,
  report,
  month,
  onImport,
  trial,
}: {
  account: AccountDto;
  report: AccountHistory;
  month: HistoryMonth;
  onImport: OpenFile;
  trial: boolean;
}) {
  const investment = account.type === "investment";
  const activityLink =
    (investment ? "/investments?tab=activity&" : "/transactions?") +
    new URLSearchParams({
      account: account.id,
      start: month.start,
      end: month.end,
    }).toString();
  const linked = trial && account.source === "plaid" && account.currency === "USD";
  const info = report.statements;
  const pdf =
    ((account.type === "depository" && /\bwells\s+fargo\b/i.test(account.institutionName ?? "")) ||
      (account.type === "credit" && /\bcapital\s*one\b/i.test(account.institutionName ?? ""))) &&
    /^\d{4}$/.test(account.mask ?? "");
  return (
    <div className="grid gap-2 rounded-lg border bg-bg/50 px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-2">
        {!!month.posted && !(investment && account.isHidden) && (
          <Link className="btn" to={activityLink}>
            View {investment ? "activity" : "transactions"}
          </Link>
        )}
        {linked && info?.eligible && info.ready && (
          <button type="button" className="btn" onClick={() => onImport(account.id, false)}>
            Add transactions
          </button>
        )}
        {linked && ["investment", "credit", "depository"].includes(account.type) && (
          <button type="button" className="btn" onClick={() => onImport(account.id, true)}>
            Add balances
          </button>
        )}
        {account.source === "import" && (
          <>
            <Link className="btn" to={"/import?account=" + account.id}>
              Open import
            </Link>
            <Link className="btn" to={"/import?account=" + account.id + "&kind=balances"}>
              Add balances
            </Link>
          </>
        )}
      </div>
      {linked && info && (
        <div className="muted">
          <p>
            Plaid initially requested up to {info.requestedDays} days.
            {info.eligible && " Earlier import dates · " + dateRange(info.eligible)}
          </p>
          {!info.ready && (
            <p className="text-alert">Finish syncing transactions before importing activity.</p>
          )}
          {pdf && info.eligible && info.unchecked.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-accent">Dates without checked statements</summary>
              <ul className="mt-1">
                {info.unchecked.map((range) => (
                  <li key={range.start}>{dateRange(range)}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

export function HistoryCoveragePanel({
  accounts,
  trial,
  onImport,
}: {
  accounts: AccountDto[];
  trial: boolean;
  onImport: OpenFile;
}) {
  const [params] = useSearchParams();
  const [open, setOpen] = useState(params.get("history") === "1");
  const [selected, setSelected] = useState(params.get("account") ?? undefined);
  const [monthStart, setMonthStart] = useState((params.get("month") ?? "") + "-01");
  const query = useQuery({
    queryKey: ["accounts", "history-coverage"],
    queryFn: () => api.get<HistoryCoverage>("/accounts/history-coverage"),
    enabled: open,
    gcTime: 0,
  });
  const months = query.data?.accounts[0]?.months ?? [];
  const index = months.findIndex((month) => month.start.slice(0, 7) === monthStart.slice(0, 7));
  const activeIndex = index < 0 ? months.length - 1 : index;
  const active = months[activeIndex];
  const byId = new Map(accounts.map((a) => [a.id, a]));

  return (
    <section
      className={open ? "panel mb-4 scroll-mt-20 px-4 sm:px-5" : "mb-4"}
      aria-label="Data completeness"
    >
      <div className={cn("row flex-wrap", open && "py-4")}>
        {open && <h2>Account history</h2>}
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
          <TransferReviewButton />
          <button className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide history" : "Check history"}
            <ChevronDown size={15} className={cn(open && "rotate-180")} />
          </button>
        </div>
      </div>
      {open &&
        (query.isError ? (
          <p role="alert" className="pb-4 text-danger">
            Couldn’t check account history.{" "}
            <button className="text-link" onClick={() => query.refetch()}>
              Retry
            </button>
          </p>
        ) : !query.data ? (
          <p role="status" className="muted pb-4">
            Checking saved records…
          </p>
        ) : !active ? (
          <p className="muted pb-4">No account history to show.</p>
        ) : (
          <>
            <div className="row flex-wrap border-t py-3">
              <label className="flex items-center gap-2 text-[13px]">
                <span className="sr-only">History month</span>
                <select
                  className="input"
                  value={active.start}
                  onChange={(event) => setMonthStart(event.target.value)}
                >
                  {months
                    .slice()
                    .reverse()
                    .map((month) => (
                      <option key={month.start} value={month.start}>
                        {monthName(month.start.slice(0, 7))}
                      </option>
                    ))}
                </select>
              </label>
              <p className="muted">{dateRange(active)}</p>
            </div>
            <div className={cn(columns, "muted hidden border-b pb-2 sm:grid")} aria-hidden="true">
              <span>Account</span>
              <span>Latest balance</span>
              <span>Posted activity</span>
            </div>
            <ul>
              {query.data.accounts.map((report) => {
                const account = byId.get(report.accountId);
                const month = report.months[activeIndex];
                if (!account || !month) return null;
                const expanded = selected === account.id;
                const label = accountLabel(account.name, account.mask);
                return (
                  <li key={account.id} className="border-b py-3 last:border-0">
                    <div className={columns}>
                      <button
                        type="button"
                        className={
                          phone
                            ? "history-account"
                            : "flex min-w-0 items-start gap-2 self-start text-left hover:text-accent"
                        }
                        aria-expanded={expanded}
                        aria-label={phone ? undefined : "Check history for " + label}
                        onClick={() => setSelected(expanded ? undefined : account.id)}
                      >
                        <span className="min-w-0">
                          <span className="block font-medium">
                            {phone && <span className="sr-only">Check history for </span>}
                            {label}
                          </span>
                          <span className="muted block">
                            {phone && !expanded
                              ? month.posted +
                                " posted" +
                                (month.pending ? " · " + month.pending + " pending" : "")
                              : account.institutionName}
                            {account.isHidden && " · Excluded from totals"}
                            {phone && !expanded && month.statementDays > 0 && (
                              <span
                                className={
                                  month.statementDays === days(month) + 1 ? "text-success" : "text-alert"
                                }
                              >
                                {month.statementDays === days(month) + 1
                                  ? " · Verified"
                                  : " · Partly verified"}
                              </span>
                            )}
                          </span>
                        </span>
                        {phone && !expanded && (
                          <strong>
                            {month.balance
                              ? formatMoney(month.balance.value, account.currency)
                              : "No balance"}
                            {month.balance?.carriedForward && <small>Carried forward</small>}
                          </strong>
                        )}
                        <ChevronDown size={15} className={cn("mt-0.5 shrink-0", expanded && "rotate-180")} />
                      </button>
                      {(!phone || expanded) && (
                        <>
                          <MonthBalance account={account} month={month} />
                          <MonthActivity account={account} month={month} />
                        </>
                      )}
                    </div>
                    {expanded && (
                      <div className="mt-3">
                        <HistoryActions
                          account={account}
                          report={report}
                          month={month}
                          onImport={onImport}
                          trial={trial}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ))}
    </section>
  );
}
