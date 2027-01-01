import { accountIdentity, accountLabel } from "@/lib/account-label";
import { Fragment, useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import * as Dialog from "@radix-ui/react-dialog";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  PLAID_PRIMARY_CATEGORIES,
  transactionReports,
  type TransactionReport,
} from "@fin/shared";
import { MerchantRuleList } from "@/components/transactions/merchant-rules";
import { categoryLabel } from "@/lib/categories";
import { currentDay, formatDate, formatMoney, money } from "@/lib/format";
import {
  useAccounts,
  useItems,
  useSpending,
  useTransactions,
} from "@/lib/queries";
import { activityDate } from "./activity-date";
import { ActivityRow } from "./activity-row";
import { PhoneSheet } from "./sheet";
import { TabHeading } from "./tab-heading";
import { LastSaved } from "./bank-sync";
import { DeviceContext } from "./context";
import type { AccountDto } from "@fin/shared";

function AccountDetails({
  account,
  dismiss,
}: {
  account: AccountDto;
  dismiss: () => void;
}) {
  const credit = account.type === "credit";
  const capitalOne = /\bcapital\s*one\b/i.test(account.institutionName ?? "");
  const available =
    account.deviceSyncedAt &&
    account.availableBalance != null &&
    (credit || account.currentBalance !== account.availableBalance);
  return (
    <PhoneSheet
      title="Account details"
      closeLabel="Close account details"
      dismiss={dismiss}
    >
      <div className="panel space-y-3 p-4 text-sm">
        <p className="font-semibold">
          {accountLabel(account.name, account.mask)}
        </p>
        <dl className="activity-account-facts">
          <dt>{credit ? "Card balance" : "Current balance"}</dt>
          <dd>
            {account.currentBalance == null
              ? "—"
              : formatMoney(account.currentBalance, account.currency)}
          </dd>
          {available && (
            <>
              <dt>{credit ? "Available credit" : "Available cash"}</dt>
              <dd>
                {formatMoney(account.availableBalance!, account.currency)}
              </dd>
            </>
          )}
          <dt>Bank feed</dt>
          <dd>
            <LastSaved value={account.feedUpdatedAt ?? null} />
          </dd>
          <dt>Saved on iPhone</dt>
          <dd>
            <LastSaved value={account.deviceSyncedAt ?? null} />
          </dd>
        </dl>
        {capitalOne && (
          <p className="text-text-muted">
            Capital One purchases appear after they post and the bank feed
            updates.
          </p>
        )}
        {!capitalOne && available && !credit && (
          <p className="text-text-muted">
            Holds can change available cash before a purchase appears here.
          </p>
        )}
        <Link
          className="text-link"
          to="/settings?tab=connected"
          onClick={dismiss}
        >
          Bank connections
        </Link>
      </div>
    </PhoneSheet>
  );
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
  today,
}: {
  applied: Filters;
  apply: (next: Filters) => void;
  dismiss: () => void;
  report?: TransactionReport;
  today: string;
}) {
  const [draft, setDraft] = useState(applied);
  const [showRules, setShowRules] = useState(false);
  const { data } = useSpending(
    applied.start || undefined,
    applied.end || undefined,
  );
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
  const firstDay = today.slice(0, 8) + "01";
  const thisMonth = draft.start === firstDay && draft.end === today;
  return (
    <PhoneSheet
      title="Filters"
      closeLabel="Close filters"
      dismiss={dismiss}
      footer={
        <button
          type="button"
          className="fin-key"
          disabled={invalid}
          onClick={() => apply(draft)}
        >
          Apply filters
        </button>
      }
    >
      <div className="panel activity-filters">
        <button
          type="button"
          className="btn justify-self-start"
          aria-pressed={thisMonth}
          onClick={() =>
            setDraft({
              ...draft,
              start: thisMonth ? "" : firstDay,
              end: thisMonth ? "" : today,
            })
          }
        >
          <CalendarDays size={15} aria-hidden /> This month
        </button>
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
        <button
          type="button"
          className="text-link justify-self-start"
          onClick={() => setDraft(empty)}
        >
          Reset filters
        </button>
      </div>
      <details
        className="panel mt-3 p-4"
        onToggle={(event) => setShowRules(event.currentTarget.open)}
      >
        <summary className="cursor-pointer font-semibold">
          Merchant rules
        </summary>
        {showRules && (
          <div className="mt-3">
            <MerchantRuleList />
          </div>
        )}
      </details>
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
  const [details, setDetails] = useState(false);
  const [adding, setAdding] = useState(false);
  const [page, setPage] = useState(0);
  const { start, end, status, category } = filters;
  const today = currentDay();
  const firstDay = today.slice(0, 8) + "01";
  const monthly = start === firstDay && end === today;
  const { data: accounts } = useAccounts();
  const { data: items } = useItems();
  const { bank } = useContext(DeviceContext)!;
  const selectedAccount = accounts?.find((a) => a.id === account);
  const selected =
    selectedAccount &&
    accountIdentity(selectedAccount.name, selectedAccount.mask);
  const linked =
    selectedAccount?.source === "plaid" &&
    ["depository", "credit"].includes(selectedAccount.type)
      ? selectedAccount
      : undefined;
  const bankIssue =
    linked &&
    (bank.needsRestore ||
      bank.error ||
      items?.some(
        (item) => item.id === linked.itemId && item.status !== "good",
      ) ||
      bank.outcomes?.some(
        (outcome) =>
          outcome.name === linked.name &&
          (outcome.state === "error" || outcome.state === "reconnect"),
      ));
  const bankAccounts = accounts?.filter(
    (a) =>
      a.source === "import" && (a.type === "depository" || a.type === "credit"),
  );
  const manualAccount =
    bankAccounts?.find((a) => a.id === account) ?? bankAccounts?.[0];
  const addUrl = manualAccount
    ? "/import?" +
      new URLSearchParams({ account: manualAccount.id, edit: "transaction" })
    : "/import";
  const { data, isLoading, isError, isPlaceholderData, refetch } =
    useTransactions({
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
  const dateText = [start ? formatDate(start) : "", end ? formatDate(end) : ""]
    .filter(Boolean)
    .join(" – ");
  const active = [
    {
      label: (!report || merchant) && category ? categoryLabel(category) : "",
      reset: { category: "" },
    },
    {
      label: status === "pending" ? "Pending" : status ? "Posted" : "",
      reset: { status: "" },
    },
    {
      label:
        !report && dateText
          ? monthly
            ? "This month"
            : (!start ? "Until " : !end ? "From " : "") + dateText
          : "",
      reset: { start: "", end: "" },
    },
  ].filter(({ label }) => label);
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
  const clearSearch = () => {
    setSearch("");
    setTerm("");
    setPage(0);
  };

  return (
    <div className="phone-activity">
      <TabHeading
        title={report ? reports[report] : "Activity"}
        back={params.size > 0}
      >
        {report || merchant || id ? (
          <Link
            className="tab-add"
            aria-label="View all transactions"
            to="/transactions"
          >
            View all
          </Link>
        ) : (
          <Dialog.Root open={adding} onOpenChange={setAdding}>
            <Dialog.Trigger className="tab-add" aria-label="Add activity">
              <Plus aria-hidden /> Add
            </Dialog.Trigger>
            {adding && (
              <PhoneSheet
                title="Add activity"
                closeLabel="Close add activity"
                dismiss={() => setAdding(false)}
              >
                <div className="activity-add-options panel">
                  <Link to={addUrl} onClick={() => setAdding(false)}>
                    Add transaction <ChevronRight size={17} aria-hidden />
                  </Link>
                  <Link to="/import" onClick={() => setAdding(false)}>
                    Import statement <ChevronRight size={17} aria-hidden />
                  </Link>
                </div>
              </PhoneSheet>
            )}
          </Dialog.Root>
        )}
      </TabHeading>
      {report && (
        <div className="panel activity-report">
          <span>
            <strong>
              {merchant ||
                (category && categoryLabel(category)) ||
                "All categories"}
            </strong>
            <small>
              {dateText
                ? (!start ? "Until " : !end ? "From " : "") + dateText
                : "All dates"}
            </small>
          </span>
          {data?.reportTotal != null &&
            (report === "expense" || report === "income") && (
              <b>{money(data.reportTotal)}</b>
            )}
        </div>
      )}
      {!id && (
        <>
          <div className="activity-account">
            <label>
              <span className="activity-account-name">
                {selected?.name ?? "All accounts"}
                {selected?.mask && <small> ····{selected.mask}</small>}
              </span>
              {!report && selectedAccount?.currentBalance != null && (
                <strong>
                  <span className="sr-only">
                    {selectedAccount.type === "credit"
                      ? "Card balance "
                      : "Current balance "}
                  </span>
                  {formatMoney(
                    selectedAccount.currentBalance,
                    selectedAccount.currency,
                  )}
                </strong>
              )}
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
                  ?.filter(
                    (a) => !report || (!a.isHidden && a.type !== "investment"),
                  )
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a.name, a.mask)}
                    </option>
                  ))}
              </select>
            </label>
            {!report && linked && (
              <Dialog.Root open={details} onOpenChange={setDetails}>
                <Dialog.Trigger
                  className="activity-filter-btn"
                  aria-label="Account details"
                >
                  <Info size={19} aria-hidden />
                </Dialog.Trigger>
                {details && (
                  <AccountDetails
                    account={linked}
                    dismiss={() => setDetails(false)}
                  />
                )}
              </Dialog.Root>
            )}
          </div>
          {!report && bankIssue && (
            <Link
              className="activity-bank-issue text-link"
              to="/settings?tab=connected"
            >
              {bank.needsRestore
                ? "Restore to resume sync"
                : "Check bank connection"}
            </Link>
          )}
          <div className="activity-search">
            <div className="activity-search-field">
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
              {search && (
                <button
                  type="button"
                  onClick={clearSearch}
                  aria-label="Clear search"
                >
                  <X size={17} aria-hidden />
                </button>
              )}
            </div>
            <Dialog.Root open={open} onOpenChange={setOpen}>
              <Dialog.Trigger
                className="activity-filter-btn"
                aria-label="Filters"
                data-applied={active.length > 0}
              >
                <SlidersHorizontal size={19} aria-hidden />
              </Dialog.Trigger>
              {open && (
                <FiltersSheet
                  applied={filters}
                  apply={apply}
                  dismiss={() => setOpen(false)}
                  report={report}
                  today={today}
                />
              )}
            </Dialog.Root>
          </div>
          {(active.length > 0 || search) && (
            <div className="activity-applied">
              <span aria-live="polite">
                {waiting
                  ? "Searching…"
                  : total + (total === 1 ? " result" : " results")}
              </span>
              {active.map(({ label, reset }) => (
                <button
                  type="button"
                  key={Object.keys(reset)[0]}
                  aria-label={"Remove " + label + " filter"}
                  onClick={() => apply({ ...filters, ...reset })}
                >
                  {label} <X size={14} aria-hidden />
                </button>
              ))}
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
            {!params.size &&
              !search &&
              !account &&
              !active.length &&
              !monthly && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setAdding(true)}
                >
                  Add a transaction or statement
                </button>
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
              <ActivityRow
                tx={tx}
                category={report ? category : undefined}
                initialOpen={id === tx.id}
              />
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
