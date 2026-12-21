import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { ImportInput, ImportResult } from "@fin/shared";
import { historyWindow, plusDays, today } from "../calendar";
import { PrismaService } from "../prisma/prisma.service";
import { publicProgress } from "../sync/product-status";
import { fingerprint, parseImport, type ParsedRow } from "./parse";
import { updatePeriods, validatePeriods, within } from "./statement-periods";

type Entry = Extract<ParsedRow, { kind: "transactions" }>;
type Close = Extract<ParsedRow, { kind: "balances" }>;
const iso = (date: Date) => date.toISOString().slice(0, 10);

export function historyReady(item: { status: string; lastSyncedAt: Date | null; syncProgress: unknown }) {
  return (
    item.status === "good" &&
    !!item.lastSyncedAt &&
    publicProgress(item.syncProgress).some((p) => p.product === "transactions" && p.state === "current")
  );
}

export function statementRange(created: Date, requested: number | null, first: Date | null, now = today()) {
  // Older versions always requested 30 days in the guided trial. Protect
  // that entire interval even if the account had few or no transactions.
  const floor = plusDays(today(created), -(requested ?? 30));
  const protectedFrom = first && iso(first) < floor ? iso(first) : floor;
  return { start: historyWindow(now).start, end: plusDays(protectedFrom, -1) };
}

function identifyStatement(rows: Entry[], id: string) {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const key = fingerprint([id, row.externalId || [row.date, row.amount, row.name, row.time]]);
    const index = seen.get(key) ?? 0;
    if (row.externalId && index) throw new BadRequestException("Duplicate statement transaction ID.");
    seen.set(key, index + 1);
    return { row, key: "history:" + key + ":" + index };
  });
}

/** Only actual historical closes can fill a gap. A conflicting value cannot
 * replace an observation made by Fin, even on explicit file confirmation. */
async function linkedBalances(
  db: PrismaService,
  id: string,
  rows: Close[],
  version: number,
  commit?: string,
): Promise<ImportResult> {
  const { start, end: now } = historyWindow();
  const end = plusDays(now, -1);
  const eligible = rows.filter((r) => r.date >= start && r.date <= end);
  if (new Set(eligible.map((r) => r.date)).size !== eligible.length)
    throw new BadRequestException("Use one closing balance per date.");
  const existing = await db.balanceSnapshot.findMany({
    where: { accountId: id, date: { in: eligible.map((r) => new Date(r.date)) } },
    select: { date: true, current: true },
    orderBy: { date: "asc" },
  });
  const stored = new Map(existing.map((r) => [iso(r.date), r.current?.toString()]));
  const fresh = eligible.filter((r) => !stored.has(r.date));
  const duplicates = eligible.filter((r) => stored.get(r.date) === r.amount).length;
  const history = { start, end, outside: rows.length - eligible.length, overlap: stored.size - duplicates };
  const confirmation = fingerprint(["linked-closes", id, version, history, rows, [...stored]]);
  const result: ImportResult = {
    rows: rows.length,
    changes: fresh.length,
    duplicates,
    replaced: 0,
    total: "0",
    history,
    confirmation,
    applied: false,
    preview: fresh.slice(0, 8).map((r) => ({
      date: r.date,
      name: "Historical close",
      amount: r.amount,
      description: "Add balance",
    })),
  };
  if (!commit) return result;
  if (commit !== confirmation || !fresh.length)
    throw new ConflictException("Account, history or file changed. Preview again.");
  await db.balanceSnapshot.createMany({
    data: fresh.map((r) => ({ accountId: id, date: new Date(r.date), current: r.amount })),
  });
  return { ...result, applied: true };
}

/** Inside the request's user-scoped transaction. No new accounts, current
 * balance updates, connection changes or worker access. */
export async function linkedHistory(
  db: PrismaService,
  userId: string,
  id: string,
  input: ImportInput,
): Promise<ImportResult> {
  const balances = input.kind === "balances";
  if (
    (!balances && input.kind !== "transactions") ||
    input.adjustBalance !== undefined ||
    input.revision !== undefined
  )
    throw new BadRequestException("Choose posted transactions or historical closing balances.");
  if (
    input.periods &&
    (balances || input.expensesPositive || !/^Date,Description,Amount(?:\n|$)/.test(input.csv))
  )
    throw new BadRequestException("Only deposit statement transactions can include statement periods.");
  // A reconciled statement may explicitly have zero activity.
  const rows = input.periods && input.csv === "Date,Description,Amount" ? [] : parseImport(input, !balances);
  if (input.confirmation) {
    await db.$queryRaw`SELECT i.id FROM plaid_items i JOIN accounts a ON i.id=a.item_id
      WHERE i.user_id=${userId}::uuid AND i.source='plaid' AND a.id=${id}::uuid FOR UPDATE OF i, a`;
  }
  const account = await db.account.findFirst({
    where: {
      id,
      currency: "USD",
      type: { in: balances ? ["credit", "depository", "investment"] : ["credit", "depository"] },
      item: { userId, source: "plaid" },
    },
    select: {
      type: true,
      statementPeriods: true,
      updatedAt: true,
      itemId: true,
      item: {
        select: {
          status: true,
          institutionName: true,
          createdAt: true,
          transactionsDaysRequested: true,
          syncProgress: true,
          investmentSyncVersion: true,
          lastSyncedAt: true,
        },
      },
    },
  });
  if (!account) throw new NotFoundException("Eligible linked account not found.");
  const { item } = account;
  if (balances)
    return linkedBalances(
      db,
      id,
      rows.filter((r): r is Close => r.kind === "balances"),
      item.investmentSyncVersion,
      input.confirmation,
    );
  const parsed = rows.filter((r): r is Entry => r.kind === "transactions");
  if (input.periods) {
    if (account.type !== "depository" || !/\bwells\s+fargo\b/i.test(item.institutionName ?? ""))
      throw new BadRequestException("Statement periods require a Wells Fargo deposit account.");
    validatePeriods(input.periods, parsed, today());
  }
  if (!historyReady(item))
    throw new ConflictException("Refresh this connection and wait for Transactions to finish first.");
  const first = await db.transaction.aggregate({
    where: { accountId: id, NOT: { plaidTransactionId: { startsWith: "history:" } } },
    _min: { date: true, authorizedDate: true },
  });
  const earliest = [first._min.date, first._min.authorizedDate]
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const range = statementRange(item.createdAt, item.transactionsDaysRequested, earliest ?? null);
  const eligible = parsed.filter((r) => r.date >= range.start && r.date <= range.end);
  const entries = identifyStatement(eligible, id);
  const periods = within(input.periods ?? [], range);
  const existing =
    entries.length || periods.length
      ? await db.transaction.findMany({
          where: {
            accountId: id,
            OR: [
              { plaidTransactionId: { in: entries.map((e) => e.key) } },
              { date: { in: [...new Set(eligible.map((r) => r.date))].map((d) => new Date(d)) } },
              ...periods.map((p) => ({ date: { gte: new Date(p.start), lte: new Date(p.end) } })),
            ],
          },
          select: { plaidTransactionId: true, date: true },
        })
      : [];
  const stored = new Set(existing.map((r) => r.plaidTransactionId));
  const covered = new Set(existing.map((r) => iso(r.date)));
  // A new export can omit transaction IDs or change merchant names. Hold
  // ambiguous dates for review instead of merging overlapping statements.
  const missing = entries.filter(({ key }) => !stored.has(key));
  const fresh = missing.filter(({ row }) => !covered.has(row.date));
  const evidence = updatePeriods(range, account.statementPeriods, periods, entries, existing, fresh);
  const total = fresh.reduce((sum, { row }) => sum.plus(row.amount), new Prisma.Decimal(0));
  if (total.abs().gte("1000000000000000"))
    throw new BadRequestException("Total exceeds the reporting limit.");
  const history = {
    ...range,
    outside: parsed.length - eligible.length,
    overlap: missing.length - fresh.length,
    ...(input.periods
      ? { addedDays: evidence.addedDays, conflictingPeriods: evidence.conflictingPeriods }
      : {}),
  };
  const confirmation = fingerprint([
    "linked-history",
    id,
    account.itemId,
    account.updatedAt,
    item.investmentSyncVersion,
    history,
    input.periods,
    evidence.next,
    parsed,
    fresh.map(({ key }) => key),
  ]);
  const result: ImportResult = {
    rows: parsed.length,
    changes: fresh.length,
    duplicates: entries.length - missing.length,
    replaced: 0,
    total: total.toString(),
    history,
    confirmation,
    applied: false,
    preview: fresh.slice(0, 8).map(({ row }) => ({
      date: row.date,
      name: row.name,
      amount: row.amount,
      description: row.category ?? "Uncategorized",
    })),
  };
  if (!input.confirmation) return result;
  if (input.confirmation !== confirmation || (!fresh.length && !evidence.addedDays))
    throw new ConflictException("Account, history or file changed. Preview again.");
  if (fresh.length)
    await db.transaction.createMany({
      data: fresh.map(({ row, key }) => ({
        accountId: id,
        plaidTransactionId: key,
        date: new Date(row.date),
        authorizedDate: row.authorizedDate ? new Date(row.authorizedDate) : null,
        name: row.name,
        merchantName: row.name,
        amount: row.amount,
        currency: "USD",
        purchaseTime: row.time,
        pfcPrimary: row.category,
      })),
    });
  if (JSON.stringify(account.statementPeriods) !== JSON.stringify(evidence.next)) {
    // Do not move the balance timestamp for a history-only change.
    await db.$executeRaw`UPDATE accounts SET statement_periods=${JSON.stringify(evidence.next)}::jsonb
      WHERE id=${id}::uuid AND item_id=${account.itemId}::uuid`;
  }
  return { ...result, applied: true };
}
