import { CategoryIcon } from "@/components/category-icon";
import { Link } from "react-router";
import { useRecentTransactions } from "@/lib/queries";
import { formatDate, signedTransactionAmount } from "@/lib/format";
import { EmptyRow, WidgetCard, WidgetEyebrow, WidgetSkeletonRows } from "./widget-card";

export function RecentTransactionsWidget() {
  const { data, isLoading } = useRecentTransactions(5);
  const transactions = data?.transactions ?? [];

  return (
    <WidgetCard>
      <div className="mb-2.5 flex items-center justify-between">
        <WidgetEyebrow>Recent transactions</WidgetEyebrow>
        <Link to="/transactions" className="text-link">
          View all
        </Link>
      </div>
      {isLoading ? (
        <WidgetSkeletonRows count={5} />
      ) : transactions.length === 0 ? (
        <EmptyRow>No transactions yet.</EmptyRow>
      ) : (
        <div className="flex flex-col">
          {transactions.map((tx) => {
            const { text, color } = signedTransactionAmount(tx.amount, tx.currency);
            return (
              <Link
                to={"/transactions?id=" + tx.id}
                key={tx.id}
                className="flex items-center justify-between gap-3 border-b py-2.5 last:border-b-0 hover:text-accent"
              >
                <CategoryIcon category={tx.category.primary ?? "UNCATEGORIZED"} />
                <div className="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-2">
                  <div className="truncate font-medium">{tx.name}</div>
                  <div className="text-xs text-text-secondary sm:mr-4 sm:shrink-0">
                    {formatDate(tx.date)}
                    {tx.pending && (
                      <>
                        {" · "}
                        <span className="text-alert">Pending</span>
                      </>
                    )}
                  </div>
                </div>
                <div
                  className={`shrink-0 text-right font-semibold sm:min-w-24 ${Number(tx.amount) < 0 ? color : "text-text-primary"}`}
                >
                  {text}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </WidgetCard>
  );
}
