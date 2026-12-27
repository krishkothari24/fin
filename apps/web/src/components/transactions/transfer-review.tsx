import { accountLabel } from "@/lib/account-label";
import { useState } from "react";
import { Link } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, ArrowUpRight } from "lucide-react";
import type { AccountDto, TransferAction, TransferPair, TransferReview, TransferSide } from "@fin/shared";
import { api } from "@/lib/api";
import { formatDate, monthName } from "@/lib/format";
import { useAccounts } from "@/lib/queries";
import { categoryLabel } from "@/lib/schemas/budget";
import { Modal } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const amountFormat = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
});
const evidence = {
  category: "One entry is already labeled as a transfer or card payment.",
  description: "A description mentions a transfer or card payment.",
  funding: "The brokerage recorded a cash deposit, contribution or withdrawal.",
  amount: "Only the amount and dates match. Check the descriptions carefully.",
};
const feedback = {
  confirm: "Excluded from spending and income. Balances are unchanged.",
  dismiss: "Kept separate. The categories and totals are unchanged.",
  restore: "Moved back to review. The categories and totals are unchanged.",
};

function Side({ row, heading, account }: { row: TransferSide; heading: string; account?: AccountDto }) {
  const investment = row.accountType === "investment";
  const state = investment
    ? "Brokerage cash activity"
    : row.kind === "transfer"
      ? "Already excluded"
      : row.kind === "income"
        ? "Counts as income"
        : row.amount.startsWith("-")
          ? "Reduces spending"
          : "Counts as spending";
  return (
    <Link
      className="block min-w-0 break-words py-2 hover:text-accent"
      to={(investment ? "/investments?tab=activity&id=" : "/transactions?id=") + row.id}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="min-w-0 font-medium">
          {heading} {accountLabel(row.account, account?.mask)} <ArrowUpRight size={13} className="inline" />
        </span>
        <span className="muted">{formatDate(row.date)}</span>
      </div>
      <p className="text-[13px] text-text-secondary-strong">
        {account?.institutionName && <span className="text-text-muted">{account.institutionName} · </span>}
        {row.description}
      </p>
      <p className="muted">
        {state}
        {!investment && " · " + categoryLabel(row.category)}
      </p>
    </Link>
  );
}

export function TransferReviewButton({ month }: { month?: string }) {
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState(!month);
  const [view, setView] = useState<"pending" | "dismissed">("pending");
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const { data: accounts } = useAccounts();
  const period = history ? undefined : month;
  const review = useQuery({
    queryKey: ["transactions", "transfer-review", period ?? "history", view, page],
    queryFn: () => api.get<TransferReview>("/transactions/transfer-review", { month: period, view, page }),
    // Only load the broad review on request. Discard details when it closes.
    enabled: open || !!period,
    subscribed: open || !!period,
    gcTime: 0,
    staleTime: 0,
  });
  const data = review.data;
  const decide = useMutation({
    gcTime: 0,
    mutationFn: ({ pair, action }: { pair: TransferPair; action: TransferAction }) =>
      api.put("/transactions/transfer-candidates", {
        month: period ?? pair.out.date.slice(0, 7),
        out: pair.out.id,
        incoming: pair.incoming.id,
        confirmation: pair.confirmation,
        action,
      }),
    onSuccess: async (_, { action }) => {
      if (action === "confirm") await client.invalidateQueries();
      else await client.invalidateQueries({ queryKey: ["transactions", "transfer-review"] });
    },
    onError: () => void review.refetch(),
  });
  function reset() {
    setPage(1);
    decide.reset();
  }
  function changeScope(next: boolean) {
    setHistory(next);
    setView("pending");
    reset();
  }
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        <ArrowRightLeft size={15} /> Review transfers
        {!!period && !!data?.pending && (
          <span className="rounded bg-accent/15 px-1.5 text-accent">{data.pending}</span>
        )}
      </button>
      {open && (
        <Modal
          open
          onOpenChange={(value) => {
            setOpen(value);
            if (!value) changeScope(!month);
          }}
          title={period ? "Transfers · " + monthName(period) : "Transfers · Last 24 months"}
          description="These amounts match within three days. Confirm only if both entries are yours and represent the same transfer. Fin changes categories only. No money moves."
        >
          <div className="grid min-w-0 gap-3 text-[13px]">
            {month && (
              <div className="segmented flex-wrap justify-self-start">
                <button
                  aria-pressed={!history}
                  disabled={decide.isPending}
                  onClick={() => changeScope(false)}
                >
                  {monthName(month)}
                </button>
                <button aria-pressed={history} disabled={decide.isPending} onClick={() => changeScope(true)}>
                  Last 24 months
                </button>
              </div>
            )}
            {review.isPending ? (
              <p role="status">Checking your saved activity…</p>
            ) : review.isError ? (
              <div role="alert">
                Couldn’t load transfer matches.{" "}
                <button className="text-link" onClick={() => review.refetch()}>
                  Retry
                </button>
              </div>
            ) : (
              data && (
                <>
                  <div>
                    <p className="muted mb-2">
                      {formatDate(data.start)} – {formatDate(data.end)}
                    </p>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 border-b">
                      {(["pending", "dismissed"] as const).map((v) => (
                        <button
                          key={v}
                          aria-pressed={view === v}
                          disabled={decide.isPending}
                          onClick={() => {
                            setView(v);
                            reset();
                          }}
                          className={cn(
                            "border-b-2 pb-2 font-medium",
                            view === v ? "border-accent text-accent" : "border-transparent text-text-muted",
                          )}
                        >
                          {v === "pending" ? "To review" : "Kept separate"} · {data[v]}
                        </button>
                      ))}
                    </div>
                  </div>
                  {decide.isSuccess && (
                    <p role="status" className="text-success">
                      {feedback[decide.variables.action]}
                      {decide.variables.action === "confirm" && (
                        <span className="mt-1 block text-text-secondary">
                          To undo, choose Automatic on each updated entry.{" "}
                          {[decide.variables.pair.out, decide.variables.pair.incoming]
                            .filter((r) => r.kind !== "transfer")
                            .map((r) => (
                              <Link className="text-link mr-2" key={r.id} to={"/transactions?id=" + r.id}>
                                {r.account} ↗
                              </Link>
                            ))}
                        </span>
                      )}
                    </p>
                  )}
                  {decide.isError && (
                    <p role="alert" className="text-danger">
                      {decide.error.message}
                    </p>
                  )}
                  {!data.matches.length && (
                    <p className="py-3 text-text-secondary">
                      {view === "pending"
                        ? "No unambiguous matches to review. You can still categorize an entry in Transactions."
                        : "No matches kept separate for these dates."}
                    </p>
                  )}
                  {data.matches.map((pair) => (
                    <section key={pair.confirmation} className="min-w-0 rounded-xl border bg-bg/40 p-3.5">
                      <div className="row mb-1 flex-wrap gap-y-1">
                        <h2>
                          {pair.incoming.accountType === "credit"
                            ? "Possible card payment"
                            : pair.evidence === "funding"
                              ? "Possible brokerage transfer"
                              : "Possible transfer"}
                        </h2>
                        <strong className="tabular-nums text-[15px]">
                          {amountFormat.format(Number(pair.out.amount))}
                        </strong>
                      </div>
                      <p className={cn("muted mb-1", pair.evidence === "amount" && "text-alert")}>
                        {evidence[pair.evidence]}
                      </p>
                      <div className="divide-y divide-border-subtle">
                        <Side
                          row={pair.out}
                          heading="From"
                          account={accounts?.find((a) => a.id === pair.out.accountId)}
                        />
                        <Side
                          row={pair.incoming}
                          heading="To"
                          account={accounts?.find((a) => a.id === pair.incoming.accountId)}
                        />
                      </div>
                      <div className="mt-2 grid gap-2 min-[440px]:flex min-[440px]:flex-wrap min-[440px]:justify-end">
                        {pair.dismissed ? (
                          <button
                            className="btn"
                            disabled={decide.isPending || review.isFetching}
                            onClick={() => decide.mutate({ pair, action: "restore" })}
                          >
                            Return to review
                          </button>
                        ) : (
                          <>
                            <button
                              className="btn"
                              disabled={decide.isPending || review.isFetching}
                              onClick={() => decide.mutate({ pair, action: "dismiss" })}
                            >
                              Keep separate
                            </button>
                            <button
                              className="primary"
                              disabled={decide.isPending || review.isFetching}
                              onClick={() => decide.mutate({ pair, action: "confirm" })}
                            >
                              Confirm and exclude
                            </button>
                          </>
                        )}
                      </div>
                    </section>
                  ))}
                  {data.pages > 1 && (
                    <div className="row flex-wrap">
                      <button
                        className="btn"
                        disabled={decide.isPending || data.page <= 1}
                        onClick={() => {
                          decide.reset();
                          setPage(data.page - 1);
                        }}
                      >
                        Previous
                      </button>
                      <span>
                        {data.page} / {data.pages}
                      </span>
                      <button
                        className="btn"
                        disabled={decide.isPending || data.page >= data.pages}
                        onClick={() => {
                          decide.reset();
                          setPage(data.page + 1);
                        }}
                      >
                        Next
                      </button>
                    </div>
                  )}
                  <p className="muted">
                    Fin checks posted USD activity in visible accounts. It skips splits, category edits and
                    ambiguous matches. Confirming updates bank or card categories only. No money moves.
                  </p>
                </>
              )
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
