import { Link, useSearchParams } from "react-router";
import { categoryLabel } from "@/lib/schemas/budget";
import { PLAID_PRIMARY_CATEGORIES, transactionReports } from "@fin/shared";
import { useEffect, useId, useState } from "react";
import { useAccounts, useSpending, useTransactions } from "@/lib/queries";
import { currentDay, formatDate, money, signedTransactionAmount } from "@/lib/format";
import { TransactionRowDetail } from "@/components/transactions/transaction-row-detail";
import { MerchantRules } from "@/components/transactions/merchant-rules";
import { Search, SlidersHorizontal, X } from "lucide-react";

const PAGE_SIZE = 25;
export function TransactionsRoute() {
  const [params] = useSearchParams();
  const id = params.get("id") ?? undefined;
  const reportParam = params.get("report");
  const report = transactionReports.find((r) => r === reportParam);
  const isFinancial = report === "income" || report === "expense";
  const reportName = {
    income: "Income",
    expense: "Net spending",
    uncategorized: "Uncategorized entries",
    transfer: "Transfers and credit card payments",
    currency: "Other or missing currencies",
    pending: "Pending entries",
    duplicate: "Approved duplicates excluded from totals",
  };
  const merchant = params.get("merchant") ?? undefined;
  const [search, setSearch] = useState(params.get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [account, setAccount] = useState(params.get("account") ?? "");
  const [category, setCategory] = useState(params.get("category") ?? "");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState(params.get("start") ?? "");
  const [to, setTo] = useState(params.get("end") ?? "");
  const [filtersOpen, setFiltersOpen] = useState(Boolean(category || from || to));
  const filtersId = useId();
  const advancedFilterCount =
    Number(Boolean(category)) + Number(Boolean(status)) + Number(Boolean(from || to));
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(id ?? null);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  const { data: accounts } = useAccounts();
  const spending = useSpending(from || undefined, to || undefined, !id && (!from || !to || from <= to));
  const { data, isLoading, isError, isPlaceholderData } = useTransactions({
    id,
    report,
    merchant,
    search: debouncedSearch || undefined,
    accountId: account || undefined,
    category: category || undefined,
    pending: status ? status === "pending" : undefined,
    startDate: from || undefined,
    endDate: to || undefined,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  // A removal can empty the current page. Only use the new response's count.
  if (data && !isPlaceholderData && page >= pages) setPage(pages - 1);
  const categories = [
    ...new Set([
      ...PLAID_PRIMARY_CATEGORIES,
      "UNCATEGORIZED",
      ...(spending.data ?? []).map((c) => c.category),
      ...(category ? [category] : []),
    ]),
  ];
  const byId = new Map((accounts ?? []).map((a) => [a.id, a]));
  const today = currentDay();
  const lockStatus = !!report;
  function reset() {
    setPage(0);
    setSearch("");
    setDebouncedSearch("");
    setAccount("");
    setCategory("");
    setFrom("");
    setTo("");
    setStatus("");
    setExpanded(null);
  }
  return (
    <div>
      <div className="heading">
        <div>
          <h1>Transactions</h1>
          <p className="muted mt-1">
            {isLoading
              ? "Loading…"
              : isError
                ? "Couldn’t load activity"
                : total + " transaction" + (total === 1 ? "" : "s")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MerchantRules />
          {params.size > 0 ? (
            <Link className="text-link" to="/transactions">
              View all transactions →
            </Link>
          ) : (
            <Link className="btn" to="/import">
              Add activity
            </Link>
          )}
        </div>
      </div>
      {report && (
        <div className="panel row mb-4 flex-wrap px-5 py-4">
          <div className="min-w-0">
            <div className="font-semibold break-words">
              {reportName[report]}
              {merchant ? " · " + merchant : ""}
              {category ? " · " + categoryLabel(category) : ""}
            </div>
            <p className="muted">
              {isFinancial ? "Posted USD only. " : "Visible accounts only. "}Amounts reflect the matching
              parts of split purchases.
            </p>
          </div>
          {isFinancial && (
            <strong className="text-xl">{data?.reportTotal != null ? money(data.reportTotal) : "—"}</strong>
          )}
        </div>
      )}
      {!id && (
        <div className="mb-4 grid gap-3" onChange={() => setPage(0)}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(130px,230px)_auto]">
            <label className="relative col-span-2 sm:col-span-1">
              <Search className="absolute top-3 left-3 text-text-muted" size={15} />
              <input
                className="input w-full !pl-9"
                aria-label="Search transactions"
                placeholder="Search by name, merchant, note or tag"
                maxLength={500}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <select
              aria-label="Filter account"
              className="input min-w-0"
              value={account}
              onChange={(e) => setAccount(e.target.value)}
            >
              <option value="">All accounts</option>
              {accounts
                ?.filter((a) => !report || (!a.isHidden && a.type !== "investment"))
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              aria-controls={filtersId}
              aria-expanded={filtersOpen}
              className="btn"
              onClick={() => setFiltersOpen(!filtersOpen)}
            >
              <SlidersHorizontal size={15} />
              Filters{advancedFilterCount ? " (" + advancedFilterCount + ")" : ""}
            </button>
          </div>
          <div
            id={filtersId}
            hidden={!filtersOpen}
            className={filtersOpen ? "panel grid gap-3 p-3 sm:p-4" : undefined}
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <select
                aria-label="Filter category"
                className="input min-w-0"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {categoryLabel(c)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter status"
                disabled={lockStatus}
                className="input min-w-0"
                value={lockStatus ? (report === "pending" ? "pending" : "posted") : status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">All statuses</option>
                <option value="pending">Pending only</option>
                <option value="posted">Posted only</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex min-w-0 items-center gap-2 text-text-muted">
                From
                <input
                  className="input"
                  type="date"
                  value={from}
                  max={to || undefined}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label className="inline-flex min-w-0 items-center gap-2 text-text-muted">
                To
                <input
                  className="input"
                  type="date"
                  value={to}
                  min={from || undefined}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
              <button
                className="btn"
                onClick={() => {
                  setPage(0);
                  setFrom(today.slice(0, 8) + "01");
                  setTo(today);
                }}
              >
                This month
              </button>
            </div>
          </div>
          {(search || category || account || status || from || to) && (
            <button type="button" className="text-link justify-self-start" onClick={reset}>
              <X size={14} />
              Clear filters
            </button>
          )}
        </div>
      )}
      <div className="panel overflow-hidden" aria-busy={isPlaceholderData || isLoading}>
        <div className="hidden grid-cols-[110px_1fr_18%_20%_110px] gap-3 border-b px-5 py-3 text-[11px] font-semibold tracking-wide text-text-muted uppercase md:grid">
          <div>Date</div>
          <div>Description</div>
          <div>Account</div>
          <div>Category</div>
          <div className="text-right">Amount</div>
        </div>
        {isLoading ? (
          <div className="m-4 h-[280px] animate-pulse rounded bg-white/5" />
        ) : isError ? (
          <p role="alert" className="p-6 text-danger">
            {from && to && from > to
              ? "Choose an end date on or after the start date."
              : "Couldn’t load transactions. Check the filters or retry."}
          </p>
        ) : !total ? (
          <div className="px-5 py-14 text-center">
            <h2>No transactions match your filters</h2>
            <p className="muted mt-1">Try widening the date range or clearing a filter.</p>
          </div>
        ) : (
          data?.transactions.map((tx) => {
            const amount = tx.matchedAmount ?? tx.amount;
            const { text, color } = signedTransactionAmount(amount, tx.currency);
            const partial = Number(amount) !== Number(tx.amount);
            const isExpanded = expanded === tx.id;
            const name = byId.get(tx.accountId)?.name ?? "—";
            const label = categoryLabel((report && category) || tx.category.primary || "Uncategorized");
            const date = formatDate(tx.date);
            return (
              <div key={tx.id} className="border-b last:border-b-0">
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => setExpanded(isExpanded ? null : tx.id)}
                  className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3.5 text-left hover:bg-white/[0.02] aria-expanded:bg-white/[0.02] md:grid-cols-[110px_1fr_18%_20%_110px] md:px-5"
                >
                  <span className="hidden text-text-muted md:block">
                    {date}
                    {tx.purchaseTime && <span className="block text-xs">{tx.purchaseTime}</span>}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{tx.name}</span>
                    <span className="mt-1 block truncate text-xs text-text-muted md:hidden">
                      {date} {tx.purchaseTime} · {name}
                    </span>
                    <span className="block truncate text-xs text-text-muted md:hidden">{label}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                      {tx.pending && <span className="text-alert">Pending</span>}
                      {tx.ruleCategory && !tx.categoryOverride && <span>Merchant rule</span>}
                      {tx.note && <span className="truncate">{tx.note}</span>}
                      {!!tx.splits.length && <span>Split ×{tx.splits.length}</span>}
                      {tx.tags.map((t, i) => (
                        <span key={i} className="truncate rounded-full bg-white/5 px-2">
                          {t}
                        </span>
                      ))}
                    </span>
                  </span>
                  <span className="hidden truncate text-text-secondary md:block">{name}</span>
                  <span className="hidden truncate text-text-secondary md:block">{label}</span>
                  <span className={"text-right font-semibold " + color}>
                    {text}
                    {partial && (
                      <span className="block text-[11px] font-normal text-text-muted">
                        of {money(Math.abs(Number(tx.amount)))}
                      </span>
                    )}
                  </span>
                </button>
                {isExpanded && <TransactionRowDetail tx={tx} onClose={() => setExpanded(null)} />}
              </div>
            );
          })
        )}
      </div>
      {total > PAGE_SIZE && (
        <div className="row mt-4 flex-wrap">
          <span className="muted">
            Showing {page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total}
          </span>
          <div className="flex gap-2">
            <button className="btn" disabled={page === 0} onClick={() => setPage((i) => i - 1)}>
              Prev
            </button>
            <button className="btn" disabled={page + 1 >= pages} onClick={() => setPage((i) => i + 1)}>
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
