export function initials(name: string) {
  return name
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function formatMoney(amount: string | number, currency: string | null) {
  if (!currency || !/^[a-z]{3}$/i.test(currency))
    return Number(amount).toLocaleString(navigator.language) + " " + (currency ?? "· currency unknown");
  return new Intl.NumberFormat(navigator.language, {
    style: "currency",
    currency,
  }).format(Number(amount));
}

export function formatDate(iso: string) {
  return new Intl.DateTimeFormat(navigator.language, {
    ...(iso.length === 10 ? { timeZone: "UTC" } : {}),
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));
}

/**
 * TransactionDto/InvestmentTransactionDto amounts are positive = money OUT (Plaid convention).
 * Returns the display-flipped signed amount plus a semantic color for the UI.
 */
export function signedTransactionAmount(amount: string, currency: string | null) {
  const value = Number(amount);
  const isOutflow = value > 0;
  const formatted = formatMoney(Math.abs(value), currency);
  return {
    text: `${isOutflow ? "−" : "+"}${formatted}`,
    color: isOutflow ? "text-danger" : "text-success",
  };
}

/** RecurringStreamDto amounts are unsigned magnitudes; direction carries the sign. */
export function directionalAmount(amount: string, currency: string | null, direction: "inflow" | "outflow") {
  const formatted = formatMoney(Math.abs(Number(amount)), currency);
  return {
    text: `${direction === "outflow" ? "−" : "+"}${formatted}`,
    color: direction === "outflow" ? "text-danger" : "text-success",
  };
}

export const money = (v: string | number) => formatMoney(v, "USD");
export const currentDay = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const currentMonth = () => currentDay().slice(0, 7);
export const shiftMonth = (month: string, n: number) =>
  new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + n, 1)).toISOString().slice(0, 7);
export const monthName = (month: string, short = false) =>
  new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: short ? "short" : "long",
    year: short ? undefined : "numeric",
  });

export const frequencyName = {
  WEEKLY: "Weekly",
  BIWEEKLY: "Every two weeks",
  SEMI_MONTHLY: "Twice a month",
  MONTHLY: "Monthly",
  ANNUALLY: "Yearly",
  UNKNOWN: "Frequency unknown",
};
