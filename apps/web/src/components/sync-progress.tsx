import type { ProductSyncState, SyncProduct } from "@fin/shared";
import type { ItemSummary } from "@/lib/queries";

const timestamp = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

/** Only a saved data update moves this clock. A check can also fail or be pending. */
export function LastUpdated({ value }: { value: string | null }) {
  if (!value || !Number.isFinite(Date.parse(value))) return <span>Awaiting first sync</span>;
  const date = new Date(value);
  return (
    <span>
      Last Fin sync{" "}
      <time dateTime={value} title={date.toLocaleString()} className="tabular-nums">
        {timestamp.format(date)}
      </time>
    </span>
  );
}

const label: Record<SyncProduct, string> = {
  transactions: "Transactions",
  investments: "Investments",
  recurring: "Recurring payments",
  liabilities: "Debt details",
};
const message: Record<ProductSyncState, string> = {
  current: "Synced",
  syncing: "Syncing…",
  waiting: "History is still loading",
  partial: "History may be incomplete. Refresh later.",
  unavailable: "Unavailable at this institution",
  error: "Couldn’t sync. Check the connection.",
};
export function SyncProgress({
  item,
  details = false,
  offline = false,
}: {
  item: ItemSummary;
  details?: boolean;
  offline?: boolean;
}) {
  if (item.source !== "plaid") return null;
  const rows = item.progress.filter(
    (entry) => entry.state !== "current" || (details && item.status === "good"),
  );
  if (!rows.length) return null;
  return (
    <ul className={details ? "mt-3 grid gap-1.5" : "grid gap-1.5 border-b border-border-subtle px-5 py-2.5"}>
      {rows.map((entry) => {
        const paused = offline && (entry.state === "syncing" || entry.state === "waiting");
        return (
          <li
            key={entry.product}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs leading-5"
          >
            <span
              className={
                entry.state === "current"
                  ? "text-text-muted"
                  : entry.state === "syncing" && !paused
                    ? "text-accent"
                    : "text-alert"
              }
            >
              {label[entry.product]} · {paused ? "Paused while offline" : message[entry.state]}
            </span>
            {details && (entry.state !== "current" || item.progress.length > 1) && (
              <time dateTime={entry.checkedAt} className="text-text-muted">
                Checked {timestamp.format(new Date(entry.checkedAt))}
              </time>
            )}
          </li>
        );
      })}
    </ul>
  );
}
