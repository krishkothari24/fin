import { BadRequestException } from "@nestjs/common";
import type { HistoryRange, StatementPeriod } from "@fin/shared";
import { plusDays } from "../calendar";
import { isoDate } from "./parse";

export function intersect(a: HistoryRange, b: HistoryRange): HistoryRange | null {
  const start = a.start > b.start ? a.start : b.start;
  const end = a.end < b.end ? a.end : b.end;
  return start <= end ? { start, end } : null;
}

export function lengthInDays(range: HistoryRange) {
  return (Date.parse(range.end) - Date.parse(range.start)) / 86400000 + 1;
}

function merge(ranges: HistoryRange[]) {
  const result: HistoryRange[] = [];
  for (const r of ranges.slice().sort((a, b) => a.start.localeCompare(b.start))) {
    const last = result.at(-1);
    if (!last || plusDays(last.end, 1) < r.start) result.push({ start: r.start, end: r.end });
    else if (last.end < r.end) last.end = r.end;
  }
  return result;
}

export function within(periods: HistoryRange[], range: HistoryRange) {
  return periods.flatMap((p) => intersect(p, range) ?? []);
}

/** Stored evidence is a union of calendar dates, never a whole PDF or its account number. */
export function readPeriods(value: unknown, range: HistoryRange) {
  if (!Array.isArray(value)) return [];
  return merge(
    within(
      value.filter((p) => {
        if (!p || typeof p.start !== "string" || typeof p.end !== "string") return false;
        try {
          return isoDate(p.start) === p.start && isoDate(p.end) === p.end && p.start <= p.end;
        } catch {
          return false;
        }
      }),
      range,
    ),
  );
}

/** Subtract sorted, disjoint periods from the reporting window. */
export function gaps(range: HistoryRange, periods: HistoryRange[]) {
  const result: HistoryRange[] = [];
  let start = range.start;
  for (const p of within(periods, range)) {
    if (p.start > start) result.push({ start, end: plusDays(p.start, -1) });
    start = plusDays(p.end, 1);
  }
  if (start <= range.end) result.push({ start, end: range.end });
  return result;
}

/** The browser checks the printed totals. Independently bind the declared
 * periods to exactly the selected rows before clipping to the import window. */
export function validatePeriods(periods: StatementPeriod[], rows: { date: string }[], now: string) {
  const reject = () => {
    throw new BadRequestException("Check the statement dates and row counts.");
  };
  if (!periods.length || periods.length > 26) reject();
  let previous = "",
    total = 0;
  for (const p of periods) {
    if (
      !p ||
      typeof p.start !== "string" ||
      typeof p.end !== "string" ||
      isoDate(p.start) !== p.start ||
      isoDate(p.end) !== p.end ||
      p.start <= previous ||
      p.end < p.start ||
      p.end > now ||
      lengthInDays(p) > 46 ||
      !Number.isInteger(p.entries) ||
      p.entries !== rows.filter((r) => p.start <= r.date && r.date <= p.end).length
    )
      reject();
    previous = p.end;
    total += p.entries;
  }
  if (total !== rows.length) reject();
}

type KeyedEntry = { key: string; row: { date: string } };
type SavedEntry = { plaidTransactionId: string; date: Date };

/** A single skipped, conflicting or extra row makes a period inconclusive.
 * A later CSV with new activity invalidates evidence for that day. */
export function updatePeriods(
  range: HistoryRange,
  prior: unknown,
  periods: HistoryRange[],
  entries: KeyedEntry[],
  existing: SavedEntry[],
  fresh: KeyedEntry[],
) {
  const previous = readPeriods(prior, range);
  const days = merge(fresh.map(({ row }) => ({ start: row.date, end: row.date })));
  const retained = previous.flatMap((p) => gaps(p, days));
  const saved = new Map(existing.map((r) => [r.plaidTransactionId, r.date.toISOString().slice(0, 10)]));
  const inserted = new Set(fresh.map((e) => e.key));
  const valid = periods.filter((p) => {
    const inPeriod = (date: string) => p.start <= date && date <= p.end;
    const selected = entries.filter((e) => inPeriod(e.row.date));
    const expected = new Set(selected.map((e) => e.key));
    return (
      selected.every((e) => inserted.has(e.key) || saved.get(e.key) === e.row.date) &&
      [...saved].every(([key, date]) => !inPeriod(date) || expected.has(key))
    );
  });
  const next = merge([...retained, ...valid]);
  const addedDays = next.flatMap((p) => gaps(p, previous)).reduce((sum, p) => sum + lengthInDays(p), 0);
  return { next, addedDays, conflictingPeriods: periods.length - valid.length };
}
