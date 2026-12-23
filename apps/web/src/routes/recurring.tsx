import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";
import {
  CalendarDays,
  ChevronRight,
  ReceiptText,
  Repeat,
  Wallet,
} from "lucide-react";
import type { PaymentsResponse, UpcomingPayment } from "@fin/shared";
import { PaymentDetails } from "@/components/recurring/payment-details";
import { api } from "@/lib/api";
import {
  formatDate,
  formatMoney,
  frequencyName,
  initials,
  monthName,
} from "@/lib/format";

function dueLabel(date: string | null, now: string) {
  if (!date) return "Date unknown";
  const days = Math.round((Date.parse(date) - Date.parse(now)) / 86400000);
  if (days < 0) return "Date passed";
  if (!days) return "Due today";
  if (days === 1) return "Due tomorrow";
  if (days < 32) return `In ${days} days`;
  return formatDate(date);
}

function PaymentRows({
  items,
  now,
  onSelect,
}: {
  items: UpcomingPayment[];
  now: string;
  onSelect: (item: UpcomingPayment) => void;
}) {
  return (
    <ul className="divide-y divide-border-subtle">
      {items.map((item) => (
        <li key={item.accountId + item.key}>
          <button
            type="button"
            onClick={() => onSelect(item)}
            className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2.5 px-4 py-3 text-left transition-colors hover:bg-surface-hover sm:gap-3.5 sm:px-5"
          >
            <span
              aria-hidden="true"
              className="grid size-9 place-items-center rounded-xl border border-border-subtle bg-bg text-[11px] font-semibold text-text-secondary"
            >
              {initials(item.name)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold">
                {item.name}
              </span>
              <span className="block truncate text-[11.5px] text-text-muted">
                {item.accountName}
                {item.frequency !== "UNKNOWN" &&
                  ` · ${frequencyName[item.frequency]}`}
                {item.correction?.hidden
                  ? " · Hidden"
                  : !item.active
                    ? " · Inactive"
                    : ""}
              </span>
            </span>
            <span className="text-right">
              <span className="block text-[13px] font-semibold tabular-nums">
                {item.amount === null
                  ? "—"
                  : formatMoney(item.amount, item.currency)}
              </span>
              <span className="block text-[11.5px] text-text-muted">
                {item.nextDate ? (
                  <time
                    dateTime={item.nextDate}
                    title={formatDate(item.nextDate)}
                  >
                    {dueLabel(item.nextDate, now)}
                  </time>
                ) : item.correction?.paidDate ? (
                  "Marked paid"
                ) : (
                  "Date unknown"
                )}
              </span>
            </span>
            <ChevronRight size={15} className="text-text-faint" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

function PaymentGroup({
  kind,
  data,
  onSelect,
}: {
  kind: "bill" | "subscription";
  data: PaymentsResponse;
  onSelect: (item: UpcomingPayment) => void;
}) {
  const bills = kind === "bill";
  const label = bills ? "Bills" : "Subscriptions";
  const Icon = bills ? ReceiptText : Repeat;
  const payments = data.payments.filter(
    (item) => item.active && item.kind === kind,
  );
  const upcoming = payments.filter(
    (item) => item.nextDate && item.nextDate >= data.today,
  );
  const needsDate = payments.filter(
    (item) => !item.nextDate || item.nextDate < data.today,
  );
  return (
    <section className="panel overflow-hidden p-0" aria-label={label}>
      <div className="px-4 pb-4 pt-5 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold">
            <Icon size={17} className="text-accent" aria-hidden />
            {label}
          </h2>
          <span className="text-[12px] text-text-muted">
            Left in {monthName(data.today.slice(0, 7), true)}
          </span>
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">
          {formatMoney(data.remaining[kind], "USD")}
        </p>
      </div>
      <h3 className="border-y border-border-subtle px-4 py-2 text-[12px] font-medium text-text-muted sm:px-5">
        Due next
      </h3>
      {upcoming.length ? (
        <PaymentRows items={upcoming} now={data.today} onSelect={onSelect} />
      ) : (
        <p className="px-4 py-4 text-[13px] text-text-muted sm:px-5">
          No upcoming dates.
        </p>
      )}
      {needsDate.length > 0 && (
        <>
          <h3 className="border-y border-border-subtle px-4 py-2 text-[12px] font-medium text-text-muted sm:px-5">
            Check date
          </h3>
          <PaymentRows items={needsDate} now={data.today} onSelect={onSelect} />
        </>
      )}
    </section>
  );
}

export function RecurringRoute() {
  const { hash } = useLocation();
  const result = useQuery({
    queryKey: ["recurring", "payments"],
    queryFn: () => api.get<PaymentsResponse>("/recurring/payments"),
  });
  const [selected, setSelected] = useState<UpcomingPayment | null>(null);
  const data = result.data;
  const unclassified =
    data?.payments.filter(
      (item) => item.active && item.kind === "unclassified",
    ) ?? [];
  const inactive = data?.payments.filter((item) => !item.active) ?? [];

  return (
    <div className="mx-auto max-w-6xl animate-[fadeIn_0.15s_ease]">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[23px] font-bold tracking-tight">
            Bills &amp; subscriptions
          </h1>
          <p className="mt-1 text-[13px] text-text-muted">
            Open a payment to see past charges or correct its schedule.
          </p>
        </div>
        <Link to="/cash-forecast" className="btn">
          30-day cash forecast
        </Link>
      </header>
      {result.isPending ? (
        <p role="status" className="panel text-sm text-text-muted">
          Loading recurring payments…
        </p>
      ) : !data ? (
        <div role="alert" className="panel text-sm">
          Couldn’t load recurring payments.{" "}
          <button
            type="button"
            className="text-link"
            onClick={() => void result.refetch()}
          >
            Try again
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <PaymentGroup kind="bill" data={data} onSelect={setSelected} />
            <PaymentGroup
              kind="subscription"
              data={data}
              onSelect={setSelected}
            />
          </div>
          <p className="flex gap-2 text-[12px] text-text-muted">
            <CalendarDays size={15} className="mt-0.5 shrink-0" aria-hidden />
            Totals use dated USD estimates through month-end. Credit card and
            loan bills use reported minimums when available.
          </p>
          {unclassified.length > 0 && (
            <section
              className="panel overflow-hidden p-0"
              aria-label="Needs classification"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-1 border-b border-border-subtle px-4 py-3 sm:px-5">
                <h2 className="text-sm font-semibold">Needs classification</h2>
                <p className="text-[12px] text-text-muted">
                  {formatMoney(data.remaining.unclassified, "USD")} dated this
                  month
                </p>
              </div>
              <PaymentRows
                items={unclassified}
                now={data.today}
                onSelect={setSelected}
              />
            </section>
          )}
          {!!inactive.length && (
            <details className="panel overflow-hidden p-0">
              <summary className="cursor-pointer px-4 py-3 text-sm font-medium sm:px-5">
                Hidden, inactive &amp; paid ({inactive.length})
              </summary>
              <div className="border-t border-border-subtle">
                <PaymentRows
                  items={inactive}
                  now={data.today}
                  onSelect={setSelected}
                />
              </div>
            </details>
          )}
          {!!data.inflows.length && (
            <details
              id="recurring-income"
              open={hash === "#recurring-income" || undefined}
              className="panel overflow-hidden p-0"
            >
              <summary className="cursor-pointer px-4 py-3 text-sm font-medium sm:px-5">
                Recurring income ({data.inflows.length})
              </summary>
              <ul className="divide-y divide-border-subtle border-t border-border-subtle">
                {data.inflows.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-[13px] sm:px-5"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Wallet
                        size={15}
                        className="shrink-0 text-text-muted"
                        aria-hidden
                      />
                      <span className="truncate">{item.description}</span>
                    </span>
                    <span className="shrink-0 text-text-muted">
                      {item.predictedNextDate
                        ? formatDate(item.predictedNextDate)
                        : "Date unknown"}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {selected && (
        <PaymentDetails payment={selected} onClose={() => setSelected(null)} />
      )}
    </div>
  );
}
