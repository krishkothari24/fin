import { Prisma, Transaction } from "@prisma/client";
import { plusDays, today, monthOf, lastDay } from "../calendar";
import { PrismaService } from "../prisma/prisma.service";
import { ledger } from "../aggregations/ledger";
import { fingerprint } from "./parse";

type Entry = Pick<Transaction, "name" | "date" | "amount" | "pfcPrimary"> & { plaidTransactionId?: string };
const iso = (t: Entry) => t.date.toISOString().slice(0, 10);

/** Conservative repeating-payment heuristic for files that have no Plaid streams. */
export function inferRecurring(accountId: string, rows: Entry[]): Prisma.RecurringStreamCreateManyInput[] {
  const sets = new Map<string, Entry[]>();
  for (const row of rows) {
    if (
      !row.amount.abs().gt(0) ||
      ["TRANSFER_IN", "TRANSFER_OUT", "CREDIT_CARD_PAYMENT"].includes(row.pfcPrimary ?? "")
    )
      continue;
    const key = fingerprint([accountId, row.name.trim().toLowerCase(), row.amount.isNegative()]);
    sets.set(key, [...(sets.get(key) ?? []).slice(-5), row]);
  }
  const streams: Prisma.RecurringStreamCreateManyInput[] = [];
  for (const [key, series] of sets) {
    if (series.length < 3) continue;
    const last = series[series.length - 1];
    const intervals = series
      .slice(1)
      .map((row, i) => (row.date.getTime() - series[i].date.getTime()) / 86400000);
    const cadence = (
      [
        ["WEEKLY", 7, 1],
        ["BIWEEKLY", 14, 2],
        ["MONTHLY", 30, 4],
        ["ANNUALLY", 365, 6],
      ] as const
    ).find(([, days, margin]) => intervals.every((gap) => Math.abs(gap - days) <= margin));
    if (!cadence) continue;
    const avg = series.reduce((s, r) => s.plus(r.amount.abs()), new Prisma.Decimal(0)).div(series.length);
    if (series.some((r) => r.amount.abs().minus(avg).abs().gt(avg.times("0.15")))) continue;
    let next = plusDays(iso(last), cadence[1]);
    if (cadence[0] === "MONTHLY") {
      const month = monthOf(iso(last), 1);
      next = [month + iso(last).slice(7), lastDay(month)].sort()[0];
    }
    streams.push({
      accountId,
      plaidStreamId: "import:" + key,
      transactionIds: series.flatMap((row) => row.plaidTransactionId ? [row.plaidTransactionId] : []),
      direction: last.amount.gt(0) ? "outflow" : "inflow",
      description: last.name,
      category: last.pfcPrimary,
      frequency: cadence[0],
      averageAmount: avg,
      lastAmount: last.amount.abs(),
      status: "ESTIMATED",
      firstDate: series[0].date,
      lastDate: last.date,
      predictedNextDate: new Date(next),
      isActive: plusDays(next, 5) >= today(),
    });
  }
  return streams;
}

/** Rebuild only streams derived from imported statements. Serialize refreshes
 * for a single account and respect the same overrides and splits as spending.
 * Hidden accounts still need current estimates if later made visible. */
export async function refreshImportedRecurring(db: PrismaService, userId: string, accountId: string) {
  const owned = await db.$queryRaw<{ id: string }[]>`
    SELECT a.id FROM accounts a JOIN plaid_items i ON i.id=a.item_id
    WHERE a.id=${accountId}::uuid AND i.user_id=${userId}::uuid AND i.source='import'
    FOR NO KEY UPDATE OF a`;
  if (!owned.length) return;
  const rows = await db.$queryRaw<Entry[]>`
    ${ledger(userId, undefined, undefined, accountId, { includeHidden: true })}
    SELECT l.name,l.date,sum(l.amount) amount,t.plaid_transaction_id AS "plaidTransactionId",
      CASE WHEN count(DISTINCT l.category)=1 THEN min(l.category) END AS "pfcPrimary"
    FROM ledger l JOIN transactions t ON t.id=l.id
    WHERE (l.kind='income' AND l.amount<0) OR (l.kind='expense' AND l.amount>0)
    GROUP BY l.id,l.name,l.date,t.plaid_transaction_id ORDER BY l.date,l.id`;
  await db.recurringStream.deleteMany({ where: { accountId, plaidStreamId: { startsWith: "import:" } } });
  const data = inferRecurring(accountId, rows);
  if (data.length) await db.recurringStream.createMany({ data });
}
