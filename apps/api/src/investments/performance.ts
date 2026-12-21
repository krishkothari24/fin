import { taxStatus } from "./portfolio";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma, InvestmentTransaction } from "@prisma/client";
import type { InvestmentPerformance, PerformancePeriod } from "@fin/shared";
import { assertRange } from "../aggregations/ledger";
import { monthOf, lastDay, plusDays, today } from "../calendar";
import { PrismaService } from "../prisma/prisma.service";

const D = Prisma.Decimal;
const zero = new D(0);
type Movement = InvestmentPerformance["movements"][number];
type Activity = Pick<InvestmentTransaction, "type" | "subtype" | "amount" | "currency" | "securityId">;
const cashIncome = new Set([
  "interest",
  "interest receivable",
  "dividend",
  "qualified dividend",
  "non-qualified dividend",
  "dividend reinvestment",
  "interest reinvestment",
  "long-term capital gain",
  "short-term capital gain",
  "long-term capital gain reinvestment",
  "short-term capital gain reinvestment",
  "return of principal",
  "management fee",
  "margin expense",
  "non-resident tax",
  "account fee",
  "legal fee",
  "miscellaneous fee",
  "tax",
]);

/** undefined = internal trading or income. null = unresolved movement.
 * For external funding, positive means money entering the measured account. */
export function externalAmount(t: Activity): Prisma.Decimal | null | undefined {
  const type = t.type.toLowerCase(),
    sub = t.subtype?.toLowerCase() ?? "";
  if (["deposit", "contribution", "withdrawal"].includes(sub)) {
    if (t.currency !== "USD" || t.securityId || type !== "cash" || t.amount === null || t.amount.isZero())
      return null;
    const funded = t.amount.negated();
    return (sub === "withdrawal" ? funded.lt(0) : funded.gt(0)) ? funded : null;
  }
  if (["buy", "sell", "dividend", "fee"].includes(type) || (type === "cash" && cashIncome.has(sub)))
    return undefined;
  // Security transfers, cancellations, adjustments and unidentified cash events
  // can reflect funding or corrections. Don't silently call them profit.
  return null;
}

/** Modified Dietz, with external flows assumed at the end of each day.
 * See the CFA Institute GIPS handbook example cited in docs/IMPORTS.md.
 * Dates are UTC midnights for stable day counts across daylight saving time. */
export function calculatePeriod(
  start: string,
  end: string,
  opening: Prisma.Decimal | null,
  closing: Prisma.Decimal | null,
  events: Movement[],
): PerformancePeriod {
  assertRange(start, end);
  const openingDate = plusDays(start, -1);
  const days = (Date.parse(end) - Date.parse(openingDate)) / 86400000;
  let weightedDays = zero,
    deposits = zero,
    withdrawals = zero,
    unknownCount = 0,
    fundingCount = 0;
  for (const event of events) {
    if (event.date < start || event.date > end) continue;
    if (event.amount === null) {
      unknownCount++;
      continue;
    }
    fundingCount++;
    const amount = new D(event.amount);
    if (amount.gt(0)) deposits = deposits.plus(amount);
    else withdrawals = withdrawals.minus(amount);
    weightedDays = weightedDays.plus(amount.times((Date.parse(end) - Date.parse(event.date)) / 86400000));
  }
  const net = deposits.minus(withdrawals);
  const change = opening !== null && closing !== null ? closing.minus(opening) : null;
  const gain = change !== null && !unknownCount ? change.minus(net) : null;
  const capital = opening?.plus(weightedDays.div(days));
  const rate =
    gain !== null && capital?.gt(0) && opening!.gte(0) && closing!.gte(0)
      ? gain.div(capital).times(100).toDecimalPlaces(2).toNumber()
      : null;
  return {
    start,
    end,
    openingDate,
    opening: opening?.toFixed(2) ?? null,
    closing: closing?.toFixed(2) ?? null,
    change: change?.toFixed(2) ?? null,
    deposits: deposits.toFixed(2),
    withdrawals: withdrawals.toFixed(2),
    netFunding: net.toFixed(2),
    unknownCount,
    fundingCount,
    gain: gain?.toFixed(2) ?? null,
    returnPercent: rate,
  };
}

export async function performance(
  db: PrismaService,
  userId: string,
  start: string,
  end: string,
  accountIds?: string[],
  accountHint?: string,
  includeHistory = true,
): Promise<InvestmentPerformance> {
  const now = today();
  assertRange(start, end);
  if (start < "1900-01-01" || end > now) throw new BadRequestException("Choose a period through today.");
  const all = await db.account.findMany({
    where: {
      item: { userId },
      type: "investment",
      isHidden: false,
      id: accountIds ? { in: accountIds } : undefined,
    },
    select: {
      id: true,
      name: true,
      currentBalance: true,
      currency: true,
      subtype: true,
      taxStatus:true,
      item: { select: { source: true, institutionName: true } },
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  if (accountIds && (!all.length || all.length !== new Set(accountIds).size))
    throw new NotFoundException("Investment account not found.");
  const matching = accountHint
    ? all.filter((a) => accountHint==="retirement"?taxStatus(a)==="retirement":accountHint==="brokerage"?taxStatus(a)==="taxable":
        [a.name, a.subtype, a.item.institutionName]
          .join(" ")
          .toLowerCase()
          .includes(accountHint.toLowerCase()),
      )
    : all;
  const selected = matching.filter((a) => a.currency === "USD");
  const names = new Map(selected.map((a) => [a.id, a.name]));
  const ids = selected.map((a) => a.id);
  const historical = Array.from({ length: includeHistory ? 12 : 0 }, (_, i) => {
    const month = monthOf(end, -i);
    return { start: month + "-01", end: i === 0 ? end : lastDay(month) };
  });
  const dates = [
    ...new Set([plusDays(start, -1), end, ...historical.flatMap((p) => [plusDays(p.start, -1), p.end])]),
  ];
  const earliest = [start, historical.at(-1)?.start ?? start].sort()[0];
  const [snapshots, activity] = await Promise.all([
    db.balanceSnapshot.findMany({
      where: { accountId: { in: ids }, date: { in: dates.map((d) => new Date(d)) } },
      select: { accountId: true, date: true, current: true },
    }),
    db.investmentTransaction.findMany({
      where: {
        removedAt: null,
        accountId: { in: ids },
        date: { gte: new Date(earliest), lte: new Date(end) },
      },
      select: {
        id: true,
        accountId: true,
        name: true,
        date: true,
        amount: true,
        subtype: true,
        type: true,
        currency: true,
        securityId: true,
      },
      orderBy: [{ date: "desc" }, { id: "asc" }],
    }),
  ]);
  const balances = new Map(
    snapshots.map((s) => [s.accountId + "/" + s.date.toISOString().slice(0, 10), s.current]),
  );
  const balance = (a: (typeof selected)[number], date: string) =>
    date === now ? a.currentBalance : (balances.get(a.id + "/" + date) ?? null);
  const total = (date: string) => {
    if (!selected.length) return null;
    let value = zero;
    for (const a of selected) {
      const b = balance(a, date);
      if (b === null) return null;
      value = value.plus(b);
    }
    return value;
  };
  const events: Movement[] = [];
  for (const row of activity) {
    const flow = externalAmount(row);
    if (flow === undefined) continue;
    events.push({
      id: row.id,
      name: row.name,
      account: names.get(row.accountId)!,
      date: row.date.toISOString().slice(0, 10),
      amount: flow?.toString() ?? null,
    });
  }
  const period = (from: string, through: string) =>
    calculatePeriod(from, through, total(plusDays(from, -1)), total(through), events);
  const result = period(start, end);
  return {
    ...result,
    provisional: end === now,
    excludedAccounts: matching.length - selected.length,
    accounts: selected.map((a) => ({
      id: a.id,
      name: a.name,
      source: a.item.source,
      opening: balance(a, result.openingDate)?.toFixed(2) ?? null,
      closing: balance(a, end)?.toFixed(2) ?? null,
    })),
    movements: events.filter((e) => e.date >= start).slice(0, 100),
    history: historical
      .map((p) => period(p.start, p.end))
      .filter((p) => p.opening !== null || p.closing !== null || p.fundingCount + p.unknownCount > 0),
  };
}
