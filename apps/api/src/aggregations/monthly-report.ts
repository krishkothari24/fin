import { Prisma } from "@prisma/client";
import type { CashFlowPointDto, MonthlyReport, MonthReview, PerformancePeriod } from "@fin/shared";
import { plusDays, monthOf, today } from "../calendar";
import { performance } from "../investments/performance";
import type { PrismaService } from "../prisma/prisma.service";
import { ledger } from "./ledger";

const D = Prisma.Decimal;
const zero = new D(0);
export function rollingCashFlow(end: string, months: CashFlowPointDto[]): MonthlyReport["rolling"] {
  const start = monthOf(end, -11) + "-01";
  const income = months.reduce((n, m) => n.plus(m.income), zero);
  const outflow = months.reduce((n, m) => n.plus(m.outflow), zero);
  const net = income.minus(outflow);
  return {
    start,
    months,
    income: income.toFixed(2),
    outflow: outflow.toFixed(2),
    net: net.toFixed(2),
    savingsRate: income.gt(0) ? net.div(income).times(100).toDecimalPlaces(1).toNumber() : null,
  };
}

/** Only compare exact observations on the same set of accounts. Cash flow
 * is a separate measure from the balance change, particularly for transfers
 * outside this group and loan principal. Never assume missing balances are 0. */
export function reconcile(
  accounts: MonthlyReport["balances"]["accounts"],
  cash: Pick<MonthReview, "start" | "current" | "hasData" | "excludedCurrency">,
  investments: Pick<PerformancePeriod, "gain"> | null,
): MonthlyReport["balances"] {
  const openingDate = plusDays(cash.start, -1);
  function sum(key: "opening" | "closing") {
    if (!accounts.length) return null;
    let total = zero;
    for (const a of accounts) {
      const amount = a[key];
      if (amount === null) return null;
      total = total.plus(amount);
    }
    return total;
  }
  const opening = sum("opening"),
    closing = sum("closing");
  const change = opening !== null && closing !== null ? closing.minus(opening) : null;
  const other =
    change !== null && cash.hasData && !cash.excludedCurrency && investments?.gain !== null
      ? change.minus(cash.current.net).minus(investments?.gain ?? 0)
      : null;
  return {
    openingDate,
    opening: opening?.toFixed(2) ?? null,
    closing: closing?.toFixed(2) ?? null,
    change: change?.toFixed(2) ?? null,
    otherChange: other?.toFixed(2) ?? null,
    accounts,
  };
}

export async function monthlyReport(
  db: PrismaService,
  userId: string,
  review: MonthReview,
  months: CashFlowPointDto[],
): Promise<MonthlyReport> {
  const { start, end } = review,
    openingDate = plusDays(start, -1);
  const [accounts, limits, [counts], pending] = await Promise.all([
    db.account.findMany({
      where: {
        item: { userId },
        isHidden: false,
        currency: "USD",
        type: { in: ["depository", "investment", "credit", "loan"] },
      },
      select: {
        id: true,
        name: true,
        type: true,
        currentBalance: true,
        item: { select: { institutionName: true, source: true } },
        snapshots: {
          where: { date: { in: [new Date(openingDate), new Date(end)] } },
          select: { current: true, date: true },
        },
      },
      orderBy: [{ type: "asc" }, { name: "asc" }, { id: "asc" }],
    }),
    db.budget.findMany({ where: { userId, currency: "USD" }, orderBy: { category: "asc" } }),
    db.$queryRaw<Array<{ uncategorized: number }>>`
      ${ledger(userId, start, end)}
      SELECT count(DISTINCT id)::int uncategorized FROM ledger
      WHERE category='UNCATEGORIZED' AND kind IN ('income','expense')`,
    db.transaction.count({
      where: {
        account: { item: { userId }, type: { not: "investment" }, isHidden: false },
        pending: true,
        date: { gte: new Date(start), lte: new Date(end) },
      },
    }),
  ]);
  const now = today();
  const rows = accounts.map((a) => {
    const observation = (date: string) => {
      const balance =
        date === now
          ? a.currentBalance
          : a.snapshots.find((s) => s.date.toISOString().slice(0, 10) === date)?.current;
      if (balance == null) return null;
      return ["credit", "loan"].includes(a.type) ? balance.negated() : balance;
    };
    const opening = observation(openingDate),
      closing = observation(end);
    return {
      id: a.id,
      name: a.name,
      institution: a.item.institutionName,
      type: a.type,
      source: a.item.source,
      opening: opening?.toString() ?? null,
      closing: closing?.toString() ?? null,
      change: opening !== null && closing !== null ? closing.minus(opening).toFixed(2) : null,
    };
  });
  const budgets = limits.map((b) => {
    const spent = review.categories.find((c) => c.category === b.category)?.amount ?? "0";
    return {
      category: b.category,
      limit: b.monthlyLimit.toString(),
      spent,
      remaining: b.monthlyLimit.minus(spent).toFixed(2),
    };
  });
  let investments: MonthlyReport["investments"] = null;
  if (rows.some((r) => r.type === "investment")) {
    const p = await performance(db, userId, start, end, undefined, undefined, false);
    investments = {
      start,
      end,
      openingDate,
      opening: p.opening,
      closing: p.closing,
      change: p.change,
      netFunding: p.netFunding,
      deposits: p.deposits,
      withdrawals: p.withdrawals,
      fundingCount: p.fundingCount,
      unknownCount: p.unknownCount,
      gain: p.gain,
      returnPercent: p.returnPercent,
    };
  }
  return {
    ...review,
    rolling: rollingCashFlow(end, months),
    balances: reconcile(rows, review, investments),
    budgets,
    pending,
    uncategorized: counts.uncategorized,
    investments,
  };
}
