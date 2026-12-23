import { createHash } from "node:crypto";
import type { TransferPair, TransferSide } from "@fin/shared";
import { plusDays } from "../calendar";

export type TransferEntry = TransferSide & {
  dismissedTransfer?: string | null;
  reviewedUnmatched?: string | null;
  blocked?: boolean;
};

const unrelated =
  /\b(?:refund(?:ed)?|return(?:s|ed)?|revers(?:al|ed)|chargeback|rewards?|statement credit|cash\s*back|payroll|salary|direct dep(?:osit)?|dividend|interest|mortgage|student loan|auto loan|fees?|rebate|reimbursement)\b/i;
const card =
  /\b(?:credit card|card(?:member)? (?:pmt|payment|serv)|autopay|auto pay|(?:online|mobile) (?:pmt|pymt|payment)|e-?payment|payment (?:received|thank you))\b/i;
const movement = /\b(?:transfer(?:red)?|xfer|xfr|funds movement|brokerage deposit|brokerage withdrawal)\b/i;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Only the non-investment side can hold a local decision about brokerage funding.
export const reviewSide = (pair: Pick<TransferPair, "out" | "incoming">) =>
  pair.out.accountType === "investment" ? pair.incoming : pair.out;

export function dismissalKey({ out, incoming }: Pick<TransferPair, "out" | "incoming">) {
  // A rename should not undo a decision. Corrections to dates, amounts,
  // descriptions, categories or either transaction ID warrant another look.
  return hash([out, incoming].map(({ account: _label, ...side }) => side));
}

function lane(row: TransferSide) {
  if (unrelated.test(row.description)) return;
  if (row.accountType === "investment") return "investment";
  if (row.accountType === "credit" && !row.amount.startsWith("-")) return;
  if (row.kind === "transfer" || ["OTHER", "UNCATEGORIZED"].includes(row.category)) {
    if (row.accountType === "credit") return "credit";
    return row.category === "CREDIT_CARD_PAYMENT" ? "payment" : "bank";
  }
  // A general loan payment could be a mortgage. Require both an explicit
  // card payment signal and a corresponding card credit.
  if (row.category === "LOAN_PAYMENTS" && card.test(row.description))
    return row.accountType === "credit" ? "credit" : "payment";
}

const compatible = {
  bank: ["bank", "credit", "investment"],
  payment: ["credit"],
  credit: ["bank", "payment"],
  investment: ["bank"],
} as const;

function evidence(out: TransferSide, incoming: TransferSide): TransferPair["evidence"] {
  if (out.accountType === "investment" || incoming.accountType === "investment") return "funding";
  if (out.kind === "transfer" || incoming.kind === "transfer") return "category";
  if (
    [out, incoming].some(
      (r) => movement.test(r.description) || (incoming.accountType === "credit" && card.test(r.description)),
    )
  )
    return "description";
  return "amount";
}

/** Exact signed decimals, no floating point or tolerance. A pair must be
 * unique in both directions, even across the edges of the selected period. */
export function matchTransfers(sides: TransferEntry[], start: string, end: string, includeClassified = false): TransferPair[] {
  type Entry = {
    row: TransferSide;
    lane: keyof typeof compatible;
    key: string;
    dismissed?: string | null;
    blocked?: boolean;
  };
  const buckets = new Map<string, Map<string, Entry[]>>();
  const outgoing: Entry[] = [];
  for (const { dismissedTransfer, reviewedUnmatched: _reviewed, blocked, ...row } of sides) {
    const type = lane(row);
    if (!type || !/^-?\d+(?:\.\d{1,4})?$/.test(row.amount) || !/[1-9]/.test(row.amount)) continue;
    const [units, decimals = ""] = row.amount.split(".");
    const key = units + "." + decimals.padEnd(4, "0");
    const entry: Entry = { row, lane: type, key, dismissed: dismissedTransfer, blocked };
    const group = key + type + row.date;
    const accounts = buckets.get(group) ?? new Map<string, Entry[]>();
    const bucket = accounts.get(row.accountId) ?? [];
    // Two rows are enough to prove ambiguity. Skip entire same-account
    // buckets in constant time, even with many identical receipts.
    if (bucket.length < 2) bucket.push(entry);
    accounts.set(row.accountId, bucket);
    buckets.set(group, accounts);
    if (!key.startsWith("-")) outgoing.push(entry);
  }
  function counterpart({ row, lane, key }: Entry) {
    const opposite = key.startsWith("-") ? key.slice(1) : "-" + key;
    let match: Entry | undefined;
    for (let delta = -3; delta <= 3; delta++) {
      const date = plusDays(row.date, delta);
      for (const type of compatible[lane]) {
        const group = buckets.get(opposite + type + date);
        if (!group) continue;
        for (const [accountId, candidates] of group) {
          if (accountId === row.accountId) continue;
          if (match || candidates.length !== 1) return;
          match = candidates[0];
        }
      }
    }
    return match;
  }
  const inPeriod = (s: TransferSide) => s.date >= start && s.date <= end;
  const output: TransferPair[] = [];
  for (const origin of outgoing) {
    const destination = counterpart(origin);
    // Keep already confirmed sides in the pool to prevent reusing the
    // untouched bank-labeled half with a different payment after a refresh.
    if (!destination || counterpart(destination) !== origin) continue;
    const out = origin.row,
      incoming = destination.row;
    const classified = out.kind === "transfer" && incoming.kind === "transfer";
    if (classified ? !includeClassified : origin.blocked || destination.blocked) continue;
    if (!inPeriod(out) && !inPeriod(incoming)) continue;
    const pair = { out, incoming };
    const saved = reviewSide(pair) === out ? origin.dismissed : destination.dismissed;
    const dismissed = !!saved && saved === dismissalKey(pair);
    output.push({
      ...pair,
      evidence: evidence(out, incoming),
      dismissed,
      confirmation: hash([out, incoming, dismissed]),
    });
  }
  // Surface matches with independent evidence before amount-only coincidences.
  return output.sort(
    (a, b) =>
      Number(a.evidence === "amount") - Number(b.evidence === "amount") ||
      b.out.date.localeCompare(a.out.date) ||
      a.out.id.localeCompare(b.out.id),
  );
}
