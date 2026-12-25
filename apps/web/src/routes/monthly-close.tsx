import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Info, Sparkles } from "lucide-react";
import { Link, useLocation } from "react-router";
import type {
  CloseReceipt,
  MonthlyClose,
  MonthlyCloseDecision,
  TransferPair,
  TransferSide,
} from "@fin/shared";
import { MonthPicker } from "@/components/month-picker";
import { Modal } from "@/components/ui/dialog";
import { useMonth } from "@/hooks/use-month";
import { useToast } from "@/hooks/use-toast";
import { api } from "@/lib/api";
import {
  currentMonth,
  formatDate,
  monthName,
  shiftMonth,
  signedTransactionAmount,
} from "@/lib/format";

type Decision = Omit<MonthlyCloseDecision, "month">;
type Action = Decision | { pair: TransferPair; action: "confirm" | "dismiss" };
type Approval =
  | { pair: TransferPair }
  | { group: MonthlyClose["duplicates"][number]; row: CloseReceipt };

const transactionLink = (id: string) => "/transactions?id=" + id;
const sourceLabels = {
  bank: "Bank sync",
  import: "Imported",
  sample: "Sample data",
};
const evidence = {
  amount:
    "The amounts and dates match. Check that the descriptions refer to the same transfer.",
  category: "One entry is already labeled as a transfer or card payment.",
  description: "A description mentions a transfer or card payment.",
  funding: "The brokerage recorded a matching cash movement.",
};

export function MonthlyCloseRoute() {
  const { month, select } = useMonth(shiftMonth(currentMonth(), -1));
  const query = useQuery({
    queryKey: ["transactions", "monthly-close", month],
    queryFn: () =>
      api.get<MonthlyClose>("/transactions/monthly-close", { month }),
  });
  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="heading">
        <h1>Monthly close</h1>
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker month={month} select={select} />
          <Link
            className="btn"
            to={
              "/ask?q=" +
              encodeURIComponent(
                "Review the monthly close for " + monthName(month),
              )
            }
          >
            <Sparkles size={15} /> Ask Fin
          </Link>
        </div>
      </header>
      {query.isPending ? (
        <p role="status" className="panel p-5 text-sm text-text-muted">
          Checking saved records…
        </p>
      ) : query.isError ? (
        <p role="alert" className="panel p-5 text-sm text-danger">
          {query.error.message}{" "}
          <button className="text-link" onClick={() => void query.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <CloseReview key={month} data={query.data} month={month} />
      )}
    </div>
  );
}

function CloseReview({ data, month }: { data: MonthlyClose; month: string }) {
  const client = useQueryClient();
  const { showToast } = useToast();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [hash]);
  const [approval, setApproval] = useState<Approval>();
  const [keeper, setKeeper] = useState("");
  const decide = useMutation({
    mutationFn: (input: Action) =>
      "pair" in input
        ? api.put("/transactions/transfer-candidates", {
            month,
            action: input.action,
            out: input.pair.out.id,
            incoming: input.pair.incoming.id,
            confirmation: input.pair.confirmation,
          })
        : api.put("/transactions/monthly-close", { ...input, month }),
    onSuccess: async (_, input) => {
      setApproval(undefined);
      await client.invalidateQueries();
      const messages: Record<Action["action"], string> = {
        confirm: "Transfer approved",
        dismiss: "Kept the entries separate",
        exclude: "Duplicate excluded from totals",
        restore: "Duplicate decision cleared",
        "keep-all": "Kept all entries",
        "reopen-group": "Duplicate group reopened",
        "review-unmatched": "Transfer marked reviewed",
        "reopen-unmatched": "Transfer reopened",
      };
      showToast(messages[input.action]);
    },
    onError: () =>
      void client.invalidateQueries({
        queryKey: ["transactions", "monthly-close", month],
      }),
  });
  const statementGaps = data.statements.filter(
    (account) => account.missingDays,
  );
  const openTransfers = data.unmatched.filter((entry) => !entry.reviewed);
  const reviewedTransfers = data.unmatched.filter((entry) => entry.reviewed);
  const openDuplicates = data.duplicates.filter((group) => !group.reviewed);
  const keptGroups = data.duplicates.filter((group) => group.reviewed);
  const complete =
    data.statements.length > 0 &&
    !statementGaps.length &&
    !data.pairs.length &&
    !openTransfers.length &&
    !openDuplicates.length;
  const error = decide.isError ? decide.error.message : null;

  function showApproval(next: Approval) {
    decide.reset();
    setApproval(next);
    setKeeper(
      "group" in next && next.group.rows.length === 2
        ? next.group.rows.find((row) => row.id !== next.row.id)!.id
        : "",
    );
  }

  return (
    <div className="space-y-4">
      <section className="panel p-4 sm:p-5" aria-label="Review summary">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="text-sm font-semibold">
            {complete ? "All available checks reviewed" : "Review checklist"}
          </p>
          <Link className="text-link" to={"/report?month=" + month}>
            View monthly report <ArrowUpRight size={13} />
          </Link>
        </div>
        <div className="mt-3 grid gap-2 text-[13px] sm:grid-cols-3 sm:gap-3">
          {(
            [
              [
                "#statements",
                statementGaps.length,
                statementGaps.length === 1
                  ? "Account with statement gaps"
                  : "Accounts with statement gaps",
              ],
              [
                "#transfers",
                data.pairs.length + openTransfers.length,
                data.pairs.length + openTransfers.length === 1
                  ? "Transfer to review"
                  : "Transfers to review",
              ],
              [
                "#duplicates",
                openDuplicates.length,
                openDuplicates.length === 1
                  ? "Possible duplicate group"
                  : "Possible duplicate groups",
              ],
            ] as const
          ).map(([href, count, label]) => (
            <a
              key={href}
              href={href}
              className="flex items-center gap-2 rounded-lg border bg-bg/50 px-3 py-2 hover:text-accent"
            >
              <span className="text-base font-semibold tabular-nums">
                {count}
              </span>
              {label}
            </a>
          ))}
        </div>
      </section>

      {error && !approval && (
        <p role="alert" className="panel p-3 text-sm text-danger">
          {error}
        </p>
      )}

      <ReviewSection
        id="statements"
        title="Statement coverage"
        note="These dates aren’t yet verified by a reconciled statement. A date with no activity can still be covered."
      >
        {data.statements.length === 0 && (
          <Empty>No visible USD bank or credit card accounts to check.</Empty>
        )}
        {statementGaps.map((account) => (
          <div
            key={account.accountId}
            className="space-y-2 rounded-lg border bg-bg/40 p-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <h3 className="text-sm font-semibold">{account.account}</h3>
              <span className="text-[12px] text-alert">
                {account.missingDays} unverified{" "}
                {account.missingDays === 1 ? "day" : "days"}
              </span>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
              {account.uncovered.map(({ start, end }) => (
                <li key={start}>
                  <Link
                    className="text-link"
                    to={`/transactions?account=${account.accountId}&start=${start}&end=${end}`}
                  >
                    {formatDate(start)}
                    {end !== start && " – " + formatDate(end)}{" "}
                    <ArrowUpRight size={12} />
                  </Link>
                </li>
              ))}
            </ul>
            {account.source !== "sample" && (
              <Link
                className="text-link"
                to={
                  account.source === "import"
                    ? "/import?account=" + account.accountId
                    : `/accounts?history=1&account=${account.accountId}&month=${month}`
                }
              >
                {account.source === "import"
                  ? "Open statement import"
                  : "Check account history"}{" "}
                <ArrowUpRight size={12} />
              </Link>
            )}
          </div>
        ))}
        {!!(data.statements.length - statementGaps.length) && (
          <details>
            <summary className="cursor-pointer text-sm">
              {data.statements.length - statementGaps.length} fully covered
            </summary>
            <ul className="mt-2 space-y-1 pl-4 text-[13px] text-text-muted">
              {data.statements
                .filter((account) => !account.missingDays)
                .map((account) => (
                  <li key={account.accountId}>{account.account}</li>
                ))}
            </ul>
          </details>
        )}
      </ReviewSection>

      <ReviewSection
        id="transfers"
        title="Transfers"
        note="Review both sides of a match. For a single entry, check the source before keeping its current category."
      >
        {!data.pairs.length && !openTransfers.length && (
          <Empty>No transfer issues to review.</Empty>
        )}
        {data.pairs.map((pair) => (
          <div
            key={pair.confirmation}
            className="space-y-2 rounded-lg border bg-bg/40 p-3"
          >
            <h3 className="text-sm font-semibold">Possible transfer match</h3>
            <p className="muted">{evidence[pair.evidence]}</p>
            <ReceiptLink row={pair.out} />
            <ReceiptLink row={pair.incoming} />
            <div className="flex flex-wrap justify-end gap-2 border-t pt-2">
              <button
                className="btn"
                disabled={decide.isPending}
                onClick={() => decide.mutate({ action: "dismiss", pair })}
              >
                Keep separate
              </button>
              <button
                className="primary"
                disabled={decide.isPending}
                onClick={() => showApproval({ pair })}
              >
                Review match
              </button>
            </div>
          </div>
        ))}
        {openTransfers.map((entry) => (
          <div
            key={entry.row.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-bg/40 p-3"
          >
            <div className="min-w-0 flex-1">
              <ReceiptLink row={entry.row} />
              <p className="muted">
                No unique counterpart in the visible accounts.
              </p>
            </div>
            <button
              className="btn"
              disabled={decide.isPending}
              onClick={() =>
                decide.mutate({
                  action: "review-unmatched",
                  id: entry.row.id,
                  confirmation: entry.confirmation,
                })
              }
            >
              Keep current category
            </button>
          </div>
        ))}
        {!!reviewedTransfers.length && (
          <details>
            <summary className="cursor-pointer text-sm">
              Reviewed unmatched transfers ({reviewedTransfers.length})
            </summary>
            {reviewedTransfers.map((entry) => (
              <div
                key={entry.row.id}
                className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"
              >
                <ReceiptLink row={entry.row} />
                <button
                  className="text-link"
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({
                      action: "reopen-unmatched",
                      id: entry.row.id,
                      confirmation: entry.confirmation,
                    })
                  }
                >
                  Reopen
                </button>
              </div>
            ))}
          </details>
        )}
      </ReviewSection>

      <ReviewSection
        id="duplicates"
        title="Possible duplicates"
        note="These posted transactions share an account, merchant, date, and amount. Separate purchases can look identical."
      >
        {!openDuplicates.length && (
          <Empty>No possible duplicates to review.</Empty>
        )}
        {openDuplicates.map((group) => (
          <div
            key={group.confirmation}
            className="space-y-2 rounded-lg border bg-bg/40 p-3"
          >
            {group.rows.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center gap-2 [&>a]:flex-1"
              >
                <ReceiptLink row={row} />
                {row.supportsDuplicate ? (
                  <span className="muted">Already designated as kept</span>
                ) : (
                  <button
                    className="btn"
                    disabled={decide.isPending}
                    onClick={() => showApproval({ group, row })}
                  >
                    Review this copy
                  </button>
                )}
              </div>
            ))}
            <div className="flex justify-end border-t pt-2">
              <button
                className="btn"
                disabled={decide.isPending}
                onClick={() =>
                  decide.mutate({
                    action: "keep-all",
                    id: group.rows[0].id,
                    confirmation: group.confirmation,
                  })
                }
              >
                Keep all entries
              </button>
            </div>
          </div>
        ))}
        {!!keptGroups.length && (
          <details>
            <summary className="cursor-pointer text-sm">
              Groups kept as separate entries ({keptGroups.length})
            </summary>
            {keptGroups.map((group) => (
              <div
                key={group.confirmation}
                className="mt-2 space-y-1 rounded-lg border p-2"
              >
                {group.rows.map((row) => (
                  <ReceiptLink key={row.id} row={row} />
                ))}
                <button
                  className="text-link"
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({
                      action: "reopen-group",
                      id: group.rows[0].id,
                      confirmation: group.confirmation,
                    })
                  }
                >
                  Reopen group
                </button>
              </div>
            ))}
          </details>
        )}
        {!!data.excluded.length && (
          <details open={hash === "#approved" || undefined} id="approved">
            <summary className="cursor-pointer text-sm">
              Approved duplicate decisions ({data.excluded.length})
            </summary>
            {data.excluded.map((entry) => (
              <div
                key={entry.row.id}
                className="mt-2 space-y-1 rounded-lg border p-2"
              >
                <ReceiptLink row={entry.row} />
                <p className="muted">
                  {entry.active
                    ? "Excluded from totals. "
                    : "Included again because the records changed. "}
                  <Link
                    className="text-link"
                    to={transactionLink(entry.keptId)}
                  >
                    Open kept record
                  </Link>
                </p>
                <button
                  className="text-link"
                  disabled={decide.isPending}
                  onClick={() =>
                    decide.mutate({
                      action: "restore",
                      id: entry.row.id,
                      confirmation: entry.confirmation,
                    })
                  }
                >
                  {entry.active ? "Restore to totals" : "Clear old decision"}
                </button>
              </div>
            ))}
          </details>
        )}
      </ReviewSection>

      {approval && (
        <Modal
          open
          title={
            "pair" in approval
              ? "Approve this transfer?"
              : "Exclude this duplicate?"
          }
          onOpenChange={(open) => {
            if (!open && !decide.isPending) {
              setApproval(undefined);
              decide.reset();
            }
          }}
        >
          <div className="space-y-3 text-[13px]">
            {"pair" in approval ? (
              <>
                <p className="text-text-muted">
                  Fin will categorize the matching entries as a transfer or card
                  payment so they’re excluded from spending and income.
                </p>
                <ReceiptLink row={approval.pair.out} />
                <ReceiptLink row={approval.pair.incoming} />
              </>
            ) : (
              <>
                <p className="text-text-muted">
                  Fin will keep both records and exclude only this copy from
                  spending and income.
                </p>
                <ReceiptLink row={approval.row} />
                <label className="grid gap-1.5">
                  Keep this matching record
                  <select
                    className="input min-w-0"
                    value={keeper}
                    onChange={(event) => setKeeper(event.target.value)}
                  >
                    <option value="">Select a record</option>
                    {approval.group.rows
                      .filter((row) => row.id !== approval.row.id)
                      .map((row, index) => (
                        <option key={row.id} value={row.id}>
                          {index + 1}. {row.description} ·{" "}
                          {sourceLabels[row.source]}
                          {row.time ? " · " + row.time : ""}
                        </option>
                      ))}
                  </select>
                </label>
                {keeper && (
                  <Link className="text-link" to={transactionLink(keeper)}>
                    Open the record to keep <ArrowUpRight size={12} />
                  </Link>
                )}
              </>
            )}
            <Link className="text-link" to={"/report?month=" + month}>
              Open monthly report
            </Link>
            {error && (
              <p className="text-danger" role="alert">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                className="btn"
                type="button"
                disabled={decide.isPending}
                onClick={() => {
                  setApproval(undefined);
                  decide.reset();
                }}
              >
                Cancel
              </button>
              <button
                className="primary"
                type="button"
                disabled={
                  decide.isPending || (!("pair" in approval) && !keeper)
                }
                onClick={() =>
                  decide.mutate(
                    "pair" in approval
                      ? { action: "confirm", pair: approval.pair }
                      : {
                          action: "exclude",
                          id: approval.row.id,
                          keptId: keeper,
                          confirmation: approval.group.confirmation,
                        },
                  )
                }
              >
                {"pair" in approval ? "Approve transfer" : "Approve exclusion"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ReviewSection({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note: string;
  children: ReactNode;
}) {
  const [showNote, setShowNote] = useState(false);
  return (
    <section
      id={id}
      className="panel scroll-mt-18 space-y-3 p-4 sm:p-5"
      aria-labelledby={id + "-title"}
    >
      <header>
        <div className="row">
          <h2 id={id + "-title"}>{title}</h2>
          <button
            type="button"
            className="icon-btn size-8 min-h-8"
            onClick={() => setShowNote(!showNote)}
            aria-controls={id + "-note"}
            aria-expanded={showNote}
            aria-label={"About " + title.toLowerCase()}
          >
            <Info size={16} />
          </button>
        </div>
        <p
          id={id + "-note"}
          hidden={!showNote}
          className="mt-2 rounded-lg bg-bg p-3 text-[13px]"
        >
          {note}
        </p>
      </header>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-[13px] text-text-muted">{children}</p>;
}

function ReceiptLink({ row }: { row: CloseReceipt | TransferSide }) {
  const href =
    "accountType" in row && row.accountType === "investment"
      ? "/investments?tab=activity&id=" + row.id
      : transactionLink(row.id);
  const amount = signedTransactionAmount(row.amount, "USD");
  return (
    <Link
      className="flex min-w-0 items-start justify-between gap-3 rounded-md px-1 py-1.5 hover:bg-surface-hover"
      to={href}
    >
      <span className="min-w-0 break-words">
        <span className="block text-[13px] font-medium">
          {row.description} <ArrowUpRight className="inline" size={12} />
        </span>
        <span className="muted">
          {row.account} · {formatDate(row.date)}
          {"source" in row && " · " + sourceLabels[row.source]}
          {"time" in row && row.time && " · " + row.time}
        </span>
      </span>
      <span className={"shrink-0 text-[13px] tabular-nums " + amount.color}>
        {amount.text}
      </span>
    </Link>
  );
}
