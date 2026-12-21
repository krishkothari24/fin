/** Calendar days in the household's reporting zone. Stored dates use UTC midnight. */
const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function today(now = new Date()) {
  return calendar.format(now);
}
export function plusDays(iso: string, days: number) {
  return new Date(Date.parse(iso) + days * 86400000).toISOString().slice(0, 10);
}
export function monthOf(iso: string, offset = 0) {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
}
export function lastDay(month: string) {
  return plusDays(monthOf(month, 1) + "-01", -1);
}

/** Inclusive calendar anniversary in the reporting zone. Clamp February 29. */
export function historyWindow(end = today()) {
  const month = monthOf(end, -24);
  const anniversary = month + end.slice(7);
  const last = lastDay(month);
  return { start: anniversary > last ? last : anniversary, end };
}
export function monthPeriod(month: string, now = today()) {
  const prev = monthOf(month, -1);
  const partial = now.startsWith(month) && now !== lastDay(month);
  const through = partial ? prev + now.slice(7) : lastDay(prev);
  return {
    start: month + "-01",
    end: partial ? now : lastDay(month),
    prevStart: prev + "-01",
    prevEnd: through < lastDay(prev) ? through : lastDay(prev),
  };
}
