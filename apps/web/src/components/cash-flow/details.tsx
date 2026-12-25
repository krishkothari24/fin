import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "react-router";
import { ArrowLeft, ArrowUpRight, ChevronRight, X } from "lucide-react";
import type { MonthReview } from "@fin/shared";
import { flowLink, type FlowNode } from "@/lib/cash-flow";
import { useTransactions } from "@/lib/queries";
import { formatDate, money, signedTransactionAmount } from "@/lib/format";
import { nodeLabel, nodeStyle } from "./style";

interface DetailProps {
  node: FlowNode;
  review: MonthReview;
}

function Entries({ review, node }: DetailProps) {
  const { data, isError, isPending, refetch } = useTransactions({
    report: node.kind === "income" ? "income" : "expense",
    category: node.category,
    merchant: node.merchant,
    startDate: review.start,
    endDate: review.end,
    limit: 10,
    offset: 0,
  });
  if (isPending) return <div className="h-40 animate-pulse rounded-xl bg-track" />;
  if (isError)
    return (
      <button className="btn" onClick={() => refetch()}>
        Retry transactions
      </button>
    );
  return (
    <>
      <div className="row mb-3">
        <h3 className="font-semibold">Transactions</h3>
        <Link to={flowLink(review, node)} className="text-link">
          View all ({data.total}) <ArrowUpRight size={14} />
        </Link>
      </div>
      <div className="divide-y border-t">
        {data.transactions.map((tx) => {
          const amount = tx.matchedAmount ?? tx.amount;
          const { text } = signedTransactionAmount(amount, tx.currency);
          return (
            <Link key={tx.id} className="row py-3.5 hover:text-accent" to={"/transactions?id=" + tx.id}>
              <div className="min-w-0">
                <div className="truncate font-medium">{tx.name}</div>
                <div className="text-xs text-text-secondary">
                  {formatDate(tx.date)}
                  {Number(amount) !== Number(tx.amount) && " · Split"}
                </div>
              </div>
              <span className={"font-semibold " + (Number(amount) < 0 ? "text-success" : "")}>{text}</span>
            </Link>
          );
        })}
      </div>
    </>
  );
}

function Balance({ review }: { review: MonthReview }) {
  return (
    <div>
      {(["income", "expense"] as const).map((kind) => (
        <Link key={kind} to={flowLink(review, { kind })} className="row border-b py-4 hover:text-accent">
          {kind === "income" ? "Income" : "Spending"}
          <span className="inline-flex items-center gap-2 font-semibold">
            {money(kind === "income" ? review.current.income : review.current.outflow)}
            <ChevronRight size={15} />
          </span>
        </Link>
      ))}
      <div className="row py-4 font-semibold">
        Net cash flow<span>{money(review.current.net)}</span>
      </div>
      <Link to={"/report?month=" + review.current.month} className="text-link mt-4">
        Monthly report <ArrowUpRight size={14} />
      </Link>
    </div>
  );
}

export function FlowDetails({ review, node, close }: DetailProps & { close: () => void }) {
  const [child, select] = useState<FlowNode>();
  const current = child ?? node;
  const { Icon, color } = nodeStyle(current);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-[#10252c]/30" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-[61] max-h-[86dvh] overflow-y-auto rounded-t-3xl bg-surface p-5 shadow-xl outline-none sm:inset-y-0 sm:left-auto sm:w-[425px] sm:max-w-full sm:max-h-none sm:rounded-none sm:p-7">
          <div className="row mb-4">
            {child ? (
              <button className="text-link min-h-9" onClick={() => select(undefined)}>
                <ArrowLeft size={16} /> {nodeLabel(node)}
              </button>
            ) : (
              <Icon size={24} style={{ color }} />
            )}
            <Dialog.Close aria-label="Close details" className="icon-btn">
              <X size={19} />
            </Dialog.Close>
          </div>
          <Dialog.Title className="text-xl font-semibold tracking-tight [overflow-wrap:anywhere]">
            {nodeLabel(current)}
          </Dialog.Title>
          <div className="my-1.5 text-3xl font-semibold tracking-tight">{money(current.value)}</div>
          <Dialog.Description className="mb-6 text-[13px] text-text-secondary">
            {formatDate(review.start)} – {formatDate(review.end)}
          </Dialog.Description>
          {current.children ? (
            <div className="divide-y">
              {current.children.map((item) => (
                <button
                  className="row w-full py-3.5 text-left hover:text-accent"
                  key={item.id}
                  onClick={() => select(item)}
                >
                  <span className="min-w-0 flex-1 break-words">{nodeLabel(item)}</span>
                  <strong className="font-semibold">{money(item.value)}</strong>
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
          ) : current.kind === "savings" || current.kind === "shortfall" ? (
            <Balance review={review} />
          ) : (
            <Entries key={current.id} review={review} node={current} />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
