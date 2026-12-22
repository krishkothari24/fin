import { BadRequestException } from "@nestjs/common";
import type { CardStatement } from "@fin/shared";
import { Prisma } from "@prisma/client";
import { plusDays, today } from "../calendar";
import { parseImport, type ParsedRow } from "./parse";
import { validatePeriods } from "./statement-periods";

export const cardHeader = "Transaction Date,Posted Date,Description,Category,Debit,Credit";
type Posting = Extract<ParsedRow, { kind: "transactions" }>;
type Entry = { key: string; row: Posting };
type Stored = {
  plaidTransactionId: string;
  date: Date;
  amount: Prisma.Decimal;
  currency: string | null;
  pending: boolean;
};
const iso = (date: Date) => date.toISOString().slice(0, 10);
const included = (cycles: CardStatement[], date: string) =>
  cycles.some((c) => date >= c.start && date <= c.end);

/** Recheck every complete cycle from the exact normalized data about to be
 * inserted. A CSV can extend coverage but cannot attest to a statement. */
export function cardRows(csv: string, cycles: CardStatement[], now = today()) {
  if (csv.split("\n", 1)[0] !== cardHeader || Buffer.byteLength(csv) > 1_500_000)
    throw new BadRequestException("Choose the original card files again.");
  const rows =
    csv === cardHeader
      ? []
      : parseImport({ kind: "transactions", csv }, true).filter(
          (r): r is Posting => r.kind === "transactions",
        );
  const invalid = () => {
    throw new BadRequestException("Check the billing dates, amounts and statement totals.");
  };
  if (
    rows.some(
      (r) =>
        !r.authorizedDate ||
        r.authorizedDate > r.date ||
        r.amount === "0" ||
        new Prisma.Decimal(r.amount).decimalPlaces() > 2,
    )
  )
    invalid();
  // The issuer CSV alone permits conservative row matching but never
  // supplies statement coverage or historical balances.
  if (!cycles.length && rows.length) return rows;
  if (!cycles.length || cycles.length > 26 || cycles.some((c) => !c)) invalid();
  validatePeriods(
    cycles,
    rows.filter((r) => included(cycles, r.date)),
    now,
  );
  for (const [i, c] of cycles.entries()) {
    if (
      ![c.opening, c.closing].every((v) => Number.isSafeInteger(v) && Math.abs(v) < 1e15) ||
      (i && plusDays(cycles[i - 1].end, 1) === c.start && cycles[i - 1].closing !== c.opening)
    )
      invalid();
    const closing = rows
      .filter((r) => r.date >= c.start && r.date <= c.end)
      .reduce(
        (value, r) => value.plus(new Prisma.Decimal(r.amount).times(100)),
        new Prisma.Decimal(c.opening),
      );
    if (!closing.eq(c.closing)) invalid();
  }
  return rows;
}

/** Consume exact identities first, then match each remaining debit/credit
 * once within a verified cycle. Different exports can change merchant text.
 * Never match a pending authorization or merge a contradictory posted day. */
export function reconcileCard(cycles: CardStatement[], entries: Entry[], existing: Stored[]) {
  const byKey = new Map(existing.map((s) => [s.plaidTransactionId, s]));
  const matched = new Map<string, string>();
  const used = new Set<string>();
  const conflict = new Set<string>();
  const amountKey = (date: string, amount: string) => date + "|" + amount;
  const left = new Map<string, Entry[]>();
  for (const e of entries) {
    const { date, amount } = e.row;
    const s = byKey.get(e.key);
    if (s) {
      if (!s.pending && s.currency === "USD" && iso(s.date) === date && s.amount.eq(amount)) {
        matched.set(e.key, e.key);
        used.add(e.key);
      } else conflict.add(date);
    } else if (included(cycles, date)) {
      const k = amountKey(date, amount);
      if (!left.has(k)) left.set(k, []);
      left.get(k)!.push(e);
    }
  }
  const other = new Map<string, Stored[]>();
  for (const s of existing) {
    if (used.has(s.plaidTransactionId)) continue;
    const date = iso(s.date);
    if (s.pending || s.currency !== "USD" || !included(cycles, date)) {
      conflict.add(date);
      continue;
    }
    const k = amountKey(date, s.amount.toString());
    if (!other.has(k)) other.set(k, []);
    other.get(k)!.push(s);
  }
  for (const [k, saved] of other) {
    const batch = left.get(k) ?? [];
    // A partial match among different same-value merchants is ambiguous.
    if (
      saved.length > batch.length ||
      (saved.length < batch.length &&
        new Set(batch.map((e) => JSON.stringify([e.row.name, e.row.authorizedDate, e.row.category]))).size >
          1)
    ) {
      conflict.add(iso(saved[0].date));
      continue;
    }
    for (const [i, s] of saved.entries()) matched.set(batch[i].key, s.plaidTransactionId);
  }
  const covered = new Set(existing.map((s) => iso(s.date)));
  const missing = entries.filter((e) => !matched.has(e.key));
  const fresh = missing.filter(
    (e) => !conflict.has(e.row.date) && (included(cycles, e.row.date) || !covered.has(e.row.date)),
  );
  const resolved = entries.map((e) => ({ ...e, key: matched.get(e.key) ?? e.key }));
  return { missing, fresh, resolved };
}

/** Card PDFs can span Plaid's protected window. Count already-synced rows
 * separately from unverified rows. This never authorizes an insertion. */
export function protectedCounts(rows: Posting[], stored: Stored[]) {
  const available = new Map<string, number>();
  for (const r of stored) {
    if (r.pending || r.currency !== "USD") continue;
    const key = iso(r.date) + "|" + r.amount.toString();
    available.set(key, (available.get(key) ?? 0) + 1);
  }
  let protectedMatched = 0;
  for (const r of rows) {
    const key = r.date + "|" + r.amount;
    const count = available.get(key) ?? 0;
    if (count > 0) {
      available.set(key, count - 1);
      protectedMatched++;
    }
  }
  return { protectedMatched, protectedMissing: rows.length - protectedMatched };
}
