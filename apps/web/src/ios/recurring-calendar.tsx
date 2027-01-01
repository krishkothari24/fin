import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PaymentsResponse, UpcomingPayment } from "@fin/shared";
import { formatDate, formatMoney, monthName, shiftMonth } from "@/lib/format";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
type CalendarStatus = "Expected" | "Recorded" | "Marked paid";

function paymentDates(payment: UpcomingPayment, today: string) {
  const dates = new Map<string, CalendarStatus>();
  if (payment.nextDate && payment.nextDate >= today)
    dates.set(payment.nextDate, "Expected");
  for (const date of payment.remainingDates) dates.set(date, "Expected");
  if (payment.lastChargeDate) dates.set(payment.lastChargeDate, "Recorded");
  if (payment.correction?.paidDate)
    dates.set(payment.correction.paidDate, "Marked paid");
  return dates;
}

export function RecurringCalendar({
  data,
  payments,
  onSelect,
}: {
  data: PaymentsResponse;
  payments: UpcomingPayment[];
  onSelect: (payment: UpcomingPayment) => void;
}) {
  const [month, setMonth] = useState(data.today.slice(0, 7));
  const [selected, setSelected] = useState("");
  const events = new Map<
    string,
    { payment: UpcomingPayment; status: CalendarStatus }[]
  >();
  for (const payment of payments) {
    for (const [date, status] of paymentDates(payment, data.today)) {
      const items = events.get(date) ?? [];
      items.push({ payment, status });
      events.set(date, items);
    }
  }
  const months = [...events.keys(), data.today]
    .map((date) => date.slice(0, 7))
    .sort();
  const offset = new Date(month + "-01T12:00:00Z").getUTCDay();
  const length = new Date(
    Date.parse(shiftMonth(month, 1) + "-01") - 86400000,
  ).getUTCDate();
  const picked = events.get(selected) ?? [];

  function move(amount: number) {
    setMonth(shiftMonth(month, amount));
    setSelected("");
  }

  return (
    <section
      className="panel recurring-calendar"
      aria-label="Recurring calendar"
    >
      <header>
        <button
          type="button"
          aria-label="Previous calendar month"
          disabled={month <= months[0]}
          onClick={() => move(-1)}
        >
          <ChevronLeft size={20} aria-hidden />
        </button>
        <h2 aria-live="polite">{monthName(month)}</h2>
        <button
          type="button"
          aria-label="Next calendar month"
          disabled={month >= months[months.length - 1]}
          onClick={() => move(1)}
        >
          <ChevronRight size={20} aria-hidden />
        </button>
      </header>
      <div className="recurring-days">
        {weekdays.map((day) => (
          <span key={day} className="recurring-weekday">
            {day}
          </span>
        ))}
        {Array.from({ length: offset }, (_, index) => (
          <span key={"padding-" + index} aria-hidden />
        ))}
        {Array.from({ length }, (_, index) => {
          const day = index + 1;
          const date = month + "-" + String(day).padStart(2, "0");
          const items = events.get(date);
          const today = date === data.today;
          return items ? (
            <button
              key={date}
              type="button"
              aria-current={today ? "date" : undefined}
              aria-pressed={date === selected}
              aria-label={
                formatDate(date) +
                ", " +
                items.length +
                (items.length === 1 ? " payment" : " payments")
              }
              onClick={() => setSelected(date)}
            >
              {day}
              <span className="recurring-day-dot" aria-hidden />
            </button>
          ) : (
            <span key={date} aria-current={today ? "date" : undefined}>
              {day}
            </span>
          );
        })}
      </div>
      {picked.length > 0 && (
        <div className="recurring-calendar-selection">
          <h3>{formatDate(selected)}</h3>
          {picked.map(({ payment, status }) => (
            <button
              key={payment.accountId + payment.key}
              type="button"
              onClick={() => onSelect(payment)}
            >
              <span>
                {payment.name}
                <small>{status}</small>
              </span>
              {status === "Expected" &&
                payment.amount !== null &&
                formatMoney(payment.amount, payment.currency)}
              <ChevronRight size={16} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
