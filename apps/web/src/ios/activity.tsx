import { accountIdentity, accountLabel } from "@/lib/account-label";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { PLAID_PRIMARY_CATEGORIES, transactionReports, type TransactionReport } from "@fin/shared";
import { MerchantRules } from "@/components/transactions/merchant-rules";
import { categoryLabel } from "@/lib/categories";
import { currentDay, formatDate, formatMoney, money } from "@/lib/format";
import { useAccounts, useSpending, useTransactions } from "@/lib/queries";
import { activityDate } from "./activity-date";
import { ActivityRow } from "./activity-row";
import { PhoneSheet } from "./sheet";
import { TabHeading } from "./tab-heading";
import { LastSaved } from "./bank-sync";
import type { AccountDto } from "@fin/shared";

function AccountActivity({ account }: { account: AccountDto }) {
  const credit = account.type === "credit";
  const capitalOne = /\bcapital\s*one\b/i.test(account.institutionName ?? "");
  const available = account.deviceSyncedAt && account.availableBalance != null &&
    (credit || account.currentBalance !== account.availableBalance);
  return <section className="panel grid gap-2 p-3.5 text-sm" aria-label="Bank activity details">
    <div className="flex flex-wrap justify-between gap-3">
      <div>{credit ? "Card balance" : "Current balance"}
        <strong className="block text-lg">{account.currentBalance == null ? "—" : formatMoney(account.currentBalance, account.currency)}</strong>
      </div>
      {available && <div className="text-right">{credit ? "Available credit" : "Available"}
        <strong className="block text-lg text-accent">{formatMoney(account.availableBalance!,account.currency)}</strong>
      </div>}
    </div>
    {account.feedUpdatedAt && <p>Bank feed · <LastSaved value={account.feedUpdatedAt}/></p>}
    {account.deviceSyncedAt && <p>Saved on iPhone · <LastSaved value={account.deviceSyncedAt}/></p>}
    {capitalOne && <p>Capital One shares purchases with Plaid after they post.</p>}
    {!capitalOne && available && !credit && <p>Holds can change available cash before a purchase appears here.</p>}
  </section>;
}

const pageSize = 25;
const reports: Record<TransactionReport, string> = {
  income: "Income",
  expense: "Net spending",
  uncategorized: "Uncategorized",
  transfer: "Transfers & card payments",
  currency: "Other or missing currency",
  pending: "Pending",
  duplicate: "Duplicates excluded from totals",
};
const empty = { category: "", status: "", start: "", end: "" };
type Filters = typeof empty;

function FiltersSheet({
  applied,
  apply,
  dismiss,
  report,
}: {
  applied: Filters;
  apply: (next: Filters) => void;
  dismiss: () => void;
  report?: TransactionReport;
}) {
  const [draft, setDraft] = useState(applied);
  const { data } = useSpending(applied.start || undefined, applied.end || undefined);
  const categories = [
    ...new Set([
      ...PLAID_PRIMARY_CATEGORIES,
      "UNCATEGORIZED",
      ...(data ?? []).map((c) => c.category),
      applied.category,
    ]),
  ]
    .filter(Boolean)
    .sort((a, b) => categoryLabel(a).localeCompare(categoryLabel(b)));
  const invalid = !!draft.start && !!draft.end && draft.start > draft.end;
  return (
    <PhoneSheet
      title="Filters"
      closeLabel="Close filters"
      dismiss={dismiss}
      footer={
        <button type="button" className="fin-key" disabled={invalid} onClick={() => apply(draft)}>
          Apply filters
        </button>
      }
    >
      <div className="panel activity-filters">
        <label>
          Category
          <select
            className="input"
            value={draft.category}
            onChange={(e) => setDraft({ ...draft, category: e.target.value })}
          >
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </label>
        {!report && (
          <label>
            Status
            <select
              className="input"
              value={draft.status}
              onChange={(e) => setDraft({ ...draft, status: e.target.value })}
            >
              <option value="">All statuses</option>
              <option value="pending">Pending only</option>
              <option value="posted">Posted only</option>
            </select>
          </label>
        )}
        <label>
          From
          <input
            className="input"
            type="date"
            value={draft.start}
            max={draft.end || undefined}
            onChange={(e) => setDraft({ ...draft, start: e.target.value })}
          />
        </label>
        <label>
          To
          <input
            className="input"
            type="date"
            value={draft.end}
            min={draft.start || undefined}
            onChange={(e) => setDraft({ ...draft, end: e.target.value })}
          />
        </label>
        {invalid && (
          <p role="alert" className="text-danger">
            Choose an end date on or after the start date.
          </p>
        )}
        <button className="text-link" onClick={() => setDraft(empty)}>
          Reset filters
        </button>
      </div>
    </PhoneSheet>
  );
}

export default function Activity() {
  const [params] = useSearchParams();
  const location = useLocation();
  const report = transactionReports.find((r) => r === params.get("report"));
  const merchant = params.get("merchant") ?? undefined;
  const id = params.get("id") ?? undefined;
  const searchBox = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [term, setTerm] = useState(search);
  const [account, setAccount] = useState(params.get("account") ?? "");
  const [filters, setFilters] = useState<Filters>({
    ...empty,
    category: params.get("category") ?? "",
    start: params.get("start") ?? "",
    end: params.get("end") ?? "",
  });
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const { start, end, status, category } = filters;
  const today = currentDay();
  const firstDay = today.slice(0, 8) + "01";
  const monthly = start === firstDay && end === today;
  const { data: accounts } = useAccounts();
  const selectedAccount = accounts?.find((a) => a.id === account);
  const selected = selectedAccount && accountIdentity(selectedAccount.name, selectedAccount.mask);
  const { data, isLoading, isError, isPlaceholderData, refetch } = useTransactions({
    id,
    report,
    merchant,
    search: term || undefined,
    accountId: account || undefined,
    category: category || undefined,
    pending: status ? status === "pending" : undefined,
    startDate: start || undefined,
    endDate: end || undefined,
    limit: pageSize,
    offset: page * pageSize,
  });
  useEffect(() => {
    if (location.state?.find) searchBox.current?.focus({ preventScroll: true });
  }, [location.key, location.state]);
  useEffect(() => {
    if (search === term) return;
    const timer = setTimeout(() => {
      setTerm(search);
      setPage(0);
    }, 200);
    return () => clearTimeout(timer);
  }, [search, term]);
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (data && !isPlaceholderData && page >= pages) setPage(pages - 1);
  const dateText = [start ? formatDate(start) : "", end ? formatDate(end) : ""].filter(Boolean).join(" – ");
  const active = [
    (!report || merchant) && category && categoryLabel(category),
    status === "pending" ? "Pending" : status && "Posted",
    !report && !monthly && dateText ? (!start ? "Until " : !end ? "From " : "") + dateText : "",
  ].filter(Boolean);
  function apply(next: Filters) {
    setPage(0);
    setFilters(next);
    setOpen(false);
  }
  function changePage(to: number) {
    setPage(to);
    document.querySelector(".phone-scroll")?.scrollTo({ top: 0 });
  }
  const waiting = isPlaceholderData || search !== term;
  const reset = () => {
    setAccount("");
    setSearch("");
    setTerm("");
    apply(empty);
  };

  return (
    <div className="phone-activity">
      {params.size > 0 ? (
        <div className="heading">
          <h1>{report ? reports[report] : "Activity"}</h1>
          {(report || merchant || id) && (
            <Link className="text-link" aria-label="View all transactions" to="/transactions">
              View all
            </Link>
          )}
        </div>
      ) : (
        <TabHeading title="Activity">
          <Link className="tab-add" aria-label="Add activity" to="/import">
            <Plus aria-hidden />
            Add
          </Link>
        </TabHeading>
      )}
      {!report && !id && selectedAccount?.source==="plaid" && ["depository","credit"].includes(selectedAccount.type) &&
        <AccountActivity account={selectedAccount} />}
      {report && (
        <div className="panel activity-report">
          <span>
            <strong>{merchant || (category && categoryLabel(category)) || "All categories"}</strong>
            <small>{dateText ? (!start ? "Until " : !end ? "From " : "") + dateText : "All dates"}</small>
          </span>
          {data?.reportTotal != null && (report === "expense" || report === "income") && (
            <b>{money(data.reportTotal)}</b>
          )}
        </div>
      )}
      {!id && (
        <>
          <div className="activity-search">
            <label>
              <Search size={19} aria-hidden />
              <input
                ref={searchBox}
                aria-label="Search transactions"
                type="search"
                enterKeyHint="search"
                maxLength={500}
                placeholder="Search by name"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </label>
            <Dialog.Root open={open} onOpenChange={setOpen}>
              <Dialog.Trigger
                className="activity-filter-btn"
                aria-label="Filters"
                data-applied={!!(active.length || category || (dateText && !monthly))}
              >
                <SlidersHorizontal size={19} aria-hidden />
              </Dialog.Trigger>
              {open && (
                <FiltersSheet
                  applied={filters}
                  apply={apply}
                  dismiss={() => setOpen(false)}
                  report={report}
                />
              )}
            </Dialog.Root>
          </div>
          <div className="activity-quick">
            <label data-applied={!!account}>
              <span>{selected?.name ?? "All accounts"}</span>
              {selected?.mask && <b>{selected.mask}</b>}
              <ChevronDown size={15} aria-hidden />
              <select
                aria-label="Filter account"
                value={account}
                onChange={(e) => {
                  setPage(0);
                  setAccount(e.target.value);
                }}
              >
                <option value="">All accounts</option>
                {accounts
                  ?.filter((a) => !report || (!a.isHidden && a.type !== "investment"))
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a.name, a.mask)}
                    </option>
                  ))}
              </select>
            </label>
            <button
              type="button"
              aria-pressed={monthly}
              onClick={() =>
                apply({
                  ...filters,
                  start: monthly ? "" : firstDay,
                  end: monthly ? "" : today,
                })
              }
            >
              <CalendarDays size={15} aria-hidden />
              This month
            </button>
            <MerchantRules />
          </div>
          {(active.length > 0 || search || account || (!report && monthly)) && (
            <div className="activity-applied">
              <span aria-live="polite">
                {waiting ? "Searching…" : total + (total === 1 ? " result" : " results")}
                {active.length > 0 && " · " + active.join(" · ")}
              </span>
              <button className="text-link" onClick={reset} aria-label="Clear filters">
                <X size={14} aria-hidden />
                Clear
              </button>
            </div>
          )}
        </>
      )}
      <div className="activity-list" aria-busy={isLoading || waiting}>
        {isLoading ? (
          <div className="h-48 animate-pulse rounded-xl bg-track" />
        ) : isError ? (
          <p role="alert">
            <button className="btn" onClick={() => void refetch()}>
              Couldn’t load activity · Retry
            </button>
          </p>
        ) : !total ? (
          <section className="panel p-5">
            <h2>
              {params.size || search || account || active.length || monthly
                ? "No matching transactions"
                : "No transactions yet"}
            </h2>
            {!params.size && !search && !account && !active.length && !monthly && (
              <Link to="/import" className="text-link">
                Add activity
              </Link>
            )}
          </section>
        ) : (
          data?.transactions.map((tx, index, rows) => (
            <Fragment key={tx.id}>
              {rows[index - 1]?.date !== tx.date && (
                <h2>
                  <time dateTime={tx.date}>{activityDate(tx.date)}</time>
                </h2>
              )}
              <ActivityRow tx={tx} category={report ? category : undefined} initialOpen={id === tx.id} />
            </Fragment>
          ))
        )}
      </div>
      {pages > 1 && (
        <nav className="activity-pages" aria-label="Transaction pages">
          <button
            className="btn"
            aria-label="Previous page"
            disabled={page === 0 || waiting}
            onClick={() => changePage(page - 1)}
          >
            <ChevronLeft size={19} />
          </button>
          <span>
            Page {page + 1} of {pages}
          </span>
          <button
            className="btn"
            aria-label="Next page"
            disabled={page + 1 >= pages || waiting}
            onClick={() => changePage(page + 1)}
          >
            <ChevronRight size={19} />
          </button>
        </nav>
      )}
    </div>
  );
}
