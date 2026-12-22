import type { AccountHistory, HistoryCoverage, HistoryMonth, HistoryRange } from "@fin/shared";
import { historyWindow, lastDay, monthOf } from "../calendar";
import { historyReady, statementRange } from "../imports/linked-history";
import { gaps, intersect, lengthInDays, readPeriods, within } from "../imports/statement-periods";
import type { PrismaService } from "../prisma/prisma.service";

type Observation = Omit<HistoryMonth, "start" | "end" | "statementDays" | "balance"> & {
  month: string;
  accountId: string;
  lastBalanceValue: string | null;
};
type Balance = { date: string; value: string };

/** Use the exact same rolling dates as backfill. At most 25 calendar labels,
 * since the two anniversary months each contribute only their visible days. */
export function monthCoverage(
  window: HistoryRange,
  observations: Observation[],
  periods: HistoryRange[],
  openingBalance: Balance | null = null,
): HistoryMonth[] {
  const months = new Map(observations.map((r) => [r.month, r]));
  const result: HistoryMonth[] = [];
  let latestBalance = openingBalance;
  for (let month = monthOf(window.start); month <= monthOf(window.end); month = monthOf(month, 1)) {
    const range = intersect({ start: month + "-01", end: lastDay(month) }, window)!;
    const data = months.get(month);
    if (data?.lastBalance && data.lastBalanceValue != null)
      latestBalance = { date: data.lastBalance, value: data.lastBalanceValue };
    result.push({
      ...range,
      posted: data?.posted ?? 0,
      imported: data?.imported ?? 0,
      pending: data?.pending ?? 0,
      first: data?.first ?? null,
      last: data?.last ?? null,
      balances: data?.balances ?? 0,
      firstBalance: data?.firstBalance ?? null,
      lastBalance: data?.lastBalance ?? null,
      balance: latestBalance && {
        ...latestBalance,
        carriedForward: latestBalance.date < range.start,
      },
      statementDays: within(periods, range).reduce((sum, p) => sum + lengthInDays(p), 0),
    });
  }
  return result;
}

/** A sync or an isolated posting never certifies the days around it.
 * Read balances and posting counts without individual transaction details. */
export async function historyCoverage(
  db: PrismaService,
  userId: string,
  trial: boolean,
): Promise<HistoryCoverage> {
  const window = historyWindow();
  const accounts = await db.account.findMany({
    where: { item: { userId } },
    select: {
      id: true,
      type: true,
      currency: true,
      statementPeriods: true,
      snapshots: {
        where: { date: { lt: new Date(window.start) }, current: { not: null } },
        orderBy: { date: "desc" },
        take: 1,
        select: { date: true, current: true },
      },
      item: {
        select: {
          source: true,
          createdAt: true,
          status: true,
          lastSyncedAt: true,
          syncProgress: true,
          transactionsDaysRequested: true,
        },
      },
    },
    orderBy: [{ item: { institutionName: "asc" } }, { name: "asc" }, { id: "asc" }],
  });
  if (!accounts.length) return { ...window, accounts: [] };
  const firstDates = trial
    ? await db.transaction.groupBy({
        by: ["accountId"],
        where: {
          account: {
            item: { userId, source: "plaid" },
            type: { in: ["depository", "credit"] },
          },
          NOT: { plaidTransactionId: { startsWith: "history:" } },
        },
        _min: { date: true, authorizedDate: true },
      })
    : [];
  const firstByAccount = new Map(
    firstDates.map(({ accountId, _min }) => [
      accountId,
      [_min.date, _min.authorizedDate]
        .filter((d): d is Date => d !== null)
        .sort((a, b) => a.getTime() - b.getTime())[0] ?? null,
    ]),
  );
  const rows = await db.$queryRaw<Observation[]>`
    WITH owned AS (
      SELECT a.id, a.type, i.source FROM accounts a JOIN plaid_items i ON i.id=a.item_id
      WHERE i.user_id=${userId}::uuid
    ), observations AS (
      SELECT a.id, t.date, t.pending, false AS balance, NULL::numeric AS current,
        (a.source='import' OR t.plaid_transaction_id LIKE 'history:%') AS imported
      FROM owned a JOIN transactions t ON t.account_id=a.id
      WHERE a.type<>'investment' AND t.date BETWEEN ${window.start}::date AND ${window.end}::date
      UNION ALL
      SELECT a.id, t.date, false, false, NULL::numeric, a.source='import'
      FROM owned a JOIN investment_transactions t ON t.account_id=a.id
      WHERE a.type='investment' AND t.removed_at IS NULL AND t.date BETWEEN ${window.start}::date AND ${window.end}::date
      UNION ALL
      SELECT a.id, s.date, false, true, s.current, false
      FROM owned a JOIN balance_snapshots s ON s.account_id=a.id
      WHERE s.current IS NOT NULL AND s.date BETWEEN ${window.start}::date AND ${window.end}::date
    )
    SELECT id AS "accountId", to_char(date,'YYYY-MM') AS month,
      (count(*) FILTER (WHERE NOT pending AND NOT balance))::int AS posted,
      (count(*) FILTER (WHERE NOT pending AND imported))::int AS imported,
      (count(*) FILTER (WHERE pending))::int AS pending,
      (min(date) FILTER (WHERE NOT pending AND NOT balance))::text AS first,
      (max(date) FILTER (WHERE NOT pending AND NOT balance))::text AS last,
      (count(*) FILTER (WHERE balance))::int AS balances,
      (min(date) FILTER (WHERE balance))::text AS "firstBalance",
      (max(date) FILTER (WHERE balance))::text AS "lastBalance",
      ((array_agg(current ORDER BY date DESC) FILTER (WHERE balance))[1])::text AS "lastBalanceValue"
    FROM observations GROUP BY id, to_char(date,'YYYY-MM')`;
  const byAccount = new Map<string, Observation[]>();
  for (const row of rows) {
    const group = byAccount.get(row.accountId) ?? [];
    group.push(row);
    byAccount.set(row.accountId, group);
  }
  return {
    ...window,
    accounts: accounts.map(({ id, type, currency, item, statementPeriods, snapshots }): AccountHistory => {
      const covered = readPeriods(statementPeriods, window);
      let statements: AccountHistory["statements"] = null;
      if (trial && item.source === "plaid" && currency === "USD" && ["depository", "credit"].includes(type)) {
        const requestedDays = item.transactionsDaysRequested ?? 30;
        const eligible = intersect(
          window,
          statementRange(item.createdAt, requestedDays, firstByAccount.get(id) ?? null, window.end),
        );
        statements = {
          requestedDays,
          eligible,
          ready: historyReady(item),
          covered,
          unchecked: eligible ? gaps(eligible, covered) : [],
        };
      }
      const opening = snapshots[0];
      const openingBalance =
        opening?.current == null
          ? null
          : {
              date: opening.date.toISOString().slice(0, 10),
              value: opening.current.toString(),
            };
      return {
        accountId: id,
        statements,
        months: monthCoverage(window, byAccount.get(id) ?? [], covered, openingBalance),
      };
    }),
  };
}
