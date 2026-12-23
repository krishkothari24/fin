import {
  PAYMENT_FREQUENCIES,
  PaymentCorrection,
  PaymentKind,
  RecurringFrequency,
  RecurringStreamDto,
} from "@fin/shared";
import { lastDay, monthOf, plusDays } from "../calendar";

export function paymentKind(
  name: string,
  category: string | null,
): PaymentKind {
  if (
    category === "RENT_AND_UTILITIES" ||
    category === "LOAN_PAYMENTS" ||
    /\b(rent|mortgage|apartments|electric|water utility|insurance)\b/i.test(
      name,
    )
  )
    return "bill";
  if (
    /\b(netflix|spotify|disney plus|hulu|apple music|icloud|youtube premium|equinox|subscription|membership)\b/i.test(
      name,
    ) ||
    /\b(?:disney|paramount)\+/i.test(name)
  )
    return "subscription";
  return "unclassified";
}

export function paymentFrequency(frequency: string): RecurringFrequency {
  return PAYMENT_FREQUENCIES.find((value) => value === frequency) ?? "UNKNOWN";
}

export function detectedPaymentDates(
  stream: RecurringStreamDto,
  correction: PaymentCorrection | null,
  now: string,
) {
  const frequency = correction?.frequency ?? paymentFrequency(stream.frequency);
  const anchor = correction?.nextDate ?? stream.predictedNextDate;
  const cleared =
    [correction?.paidDate, correction?.nextDate ? stream.lastDate : null]
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
  const nextDate = nextPaymentDate(anchor, frequency, cleared);
  const stale =
    stream.status === "ESTIMATED" &&
    stream.predictedNextDate &&
    stream.predictedNextDate < plusDays(now, -5);
  const active =
    !correction?.hidden &&
    !(correction?.paidDate && !nextDate) &&
    ((stream.isActive && !stale) ||
      Boolean(correction?.nextDate && nextDate && nextDate >= now));
  return { frequency, nextDate, active };
}

function occurrence(
  anchor: string,
  frequency: RecurringFrequency,
  offset: number,
): string | null {
  if (!offset) return anchor;
  if (frequency === "WEEKLY" || frequency === "BIWEEKLY") {
    return plusDays(anchor, offset * (frequency === "WEEKLY" ? 7 : 14));
  }
  if (frequency === "MONTHLY" || frequency === "ANNUALLY") {
    const month = monthOf(anchor, offset * (frequency === "MONTHLY" ? 1 : 12));
    return inMonth(month, Number(anchor.slice(8)));
  }
  // With only a single known date, we cannot assume the other semi-monthly date.
  return null;
}

export function inMonth(month: string, dueDay: number) {
  const day = Math.min(dueDay, Number(lastDay(month).slice(8)));
  return month + "-" + String(day).padStart(2, "0");
}

export function billingDay(date: string) {
  return date === lastDay(date.slice(0, 7)) ? 31 : Number(date.slice(8));
}

export function forecastDates(
  next: string | null,
  frequency: RecurringFrequency,
  start: string,
  end: string,
  last: string | null = null,
  anchor = next,
) {
  if (next && last && next <= last)
    next = nextPaymentDate(anchor, frequency, last);
  if (!next || next < start || next > end) return [];
  if (frequency === "SEMI_MONTHLY" && last && last < next) {
    const days = [billingDay(last), billingDay(next)];
    const gap = Math.abs(days[0] - days[1]);
    if (gap >= 8 && gap <= 22) {
      return [...new Set([monthOf(next), monthOf(next, 1), monthOf(end)])]
        .flatMap((month) => days.map((day) => inMonth(month, day)))
        .filter((date) => date >= next && date <= end)
        .sort();
    }
  }
  const dates = [next];
  let date = nextPaymentDate(anchor, frequency, next);
  while (date && date <= end) {
    dates.push(date);
    date = nextPaymentDate(anchor, frequency, date);
  }
  return dates;
}

export function nextPaymentDate(
  anchor: string | null,
  frequency: RecurringFrequency,
  cleared: string | null,
) {
  if (!anchor || !cleared || anchor > cleared) return anchor;
  const elapsedDays = (Date.parse(cleared) - Date.parse(anchor)) / 86400000;
  const offset =
    frequency === "WEEKLY"
      ? Math.floor(elapsedDays / 7)
      : frequency === "BIWEEKLY"
        ? Math.floor(elapsedDays / 14)
        : frequency === "MONTHLY"
          ? Math.floor(elapsedDays / 31)
          : frequency === "ANNUALLY"
            ? Math.floor(elapsedDays / 366)
            : 0;
  for (let step = offset; ; step++) {
    const date = occurrence(anchor, frequency, step);
    if (!date || date > cleared) return date;
  }
}

export function paymentsLeft(
  nextDate: string | null,
  frequency: RecurringFrequency,
  now: string,
) {
  const end = lastDay(now.slice(0, 7));
  if (!nextDate || nextDate < now || nextDate > end) return [];
  if (frequency !== "WEEKLY" && frequency !== "BIWEEKLY") return [nextDate];
  const dates: string[] = [];
  for (
    let date = nextDate;
    date <= end;
    date = plusDays(date, frequency === "WEEKLY" ? 7 : 14)
  ) {
    dates.push(date);
  }
  return dates;
}
