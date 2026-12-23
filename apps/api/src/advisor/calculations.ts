import { Prisma } from "@prisma/client";
import type {
  AdvisorPreferences,
  ChatPlan,
  ProjectionPoint,
  CashFlowPointDto,
  GoalDto,
  RecurringStreamDto,
  LiabilityDto,
  AllocationRow,
} from "@fin/shared";
import { monthOf, plusDays } from "../calendar";

export const D = Prisma.Decimal;
export const cash = (v: Prisma.Decimal.Value) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(v));
export const positive = (x: Prisma.Decimal.Value) => D.max(0, x);
export const sum = (amounts: Prisma.Decimal.Value[]) =>
  amounts.reduce<Prisma.Decimal>((s, x) => s.plus(x), new D(0));

type Liquid = { type: string; currentBalance: Prisma.Decimal | null };
export function liquidity(
  day: string,
  history: CashFlowPointDto[],
  accounts: Liquid[],
  streams: RecurringStreamDto[],
  debts: LiabilityDto[],
  goals: GoalDto[],
  prefs: AdvisorPreferences,
  plan: ChatPlan,
) {
  const periods = history.filter((m) => m.month < monthOf(day)).slice(-3);
  const bank = accounts.filter((a) => a.type === "depository");
  const cashBalance = sum(bank.map((a) => a.currentBalance ?? 0));
  const cards = accounts.filter((a) => a.type === "credit");
  const outstanding = sum(cards.map((a) => positive(a.currentBalance ?? 0)));
  const reserveMonths = plan.reserve ?? prefs.reserveMonths;
  const averageSpending = positive(sum(periods.map((m) => m.outflow)).div(periods.length || 1));
  const averageNet = sum(periods.map((m) => m.net)).div(periods.length || 1);
  const reserve = averageSpending.times(reserveMonths);
  const due = (d: string | null) => !!d && d >= day && d <= plusDays(day, 29);
  const dated = streams.filter((b) => b.isActive && b.currency === "USD" && due(b.predictedNextDate));
  const loans = debts.filter(
    (d) => d.kind !== "credit" && d.currency === "USD" && (due(d.nextPaymentDueDate) || d.isOverdue),
  );
  const bills = sum(dated.map((b) => b.expectedAmount ?? b.lastAmount ?? b.averageAmount ?? 0)).plus(
    sum(loans.map((d) => d.minimumPaymentAmount ?? 0)),
  );
  const usdGoals = goals.filter((g) => g.currency === "USD");
  const protectedGoals = sum(
    usdGoals
      .filter((g) => g.kind === "savings" && g.currentAmount && g.linkedAccountId)
      .map((g) => D.min(positive(g.currentAmount!), g.targetAmount)),
  );
  const plannedSavings = D.max(prefs.monthlySavings, sum(usdGoals.map((g) => positive(g.monthlyPace ?? 0))));
  // Both constraints matter. The buffer and linked savings can cover the same dollars.
  // A dated bill is part of the cash test, not a second deduction from historical net income.
  const retained = D.max(protectedGoals, reserve);
  const cashRoom = cashBalance.minus(outstanding).minus(bills).minus(retained).minus(plannedSavings);
  const recurringRoom = averageNet.minus(plannedSavings);
  const incomplete: string[] = [];
  if (!bank.length) incomplete.push("no USD bank balance");
  if (accounts.some((a) => a.currentBalance === null)) incomplete.push("unknown bank or card balance");
  if (periods.length < 3 || periods.some((m, i) => m.month !== monthOf(day, i - 3)))
    incomplete.push("fewer than three consecutive prior months");
  if (periods.some((m) => new D(m.income).lte(0) || new D(m.outflow).lte(0)))
    incomplete.push("incomplete income or expense history");
  if (
    loans.some((l) => l.minimumPaymentAmount === null) ||
    dated.some((b) => !b.expectedAmount && !b.lastAmount && !b.averageAmount)
  )
    incomplete.push("payments with unknown amounts");
  if (usdGoals.some((g) => g.currentAmount === null)) incomplete.push("unknown goal balances");
  const capacity = incomplete.length
    ? null
    : positive(D.min(cashRoom, recurringRoom)).toDecimalPlaces(2, D.ROUND_DOWN);
  return {
    months: periods.length,
    cashBalance,
    outstanding,
    bills,
    averageNet,
    averageSpending,
    plannedSavings,
    retained,
    reserve,
    reserveMonths,
    protectedGoals,
    cashRoom,
    recurringRoom,
    capacity,
    incomplete,
  };
}

// Nominal monthly compounding, contributions at month end. No rounding inside the loop.
export function simulate(
  initial: Prisma.Decimal.Value,
  monthly: Prisma.Decimal.Value,
  annual: number,
  months: number,
  day: string,
  baselinePayment?: Prisma.Decimal.Value,
) {
  if (
    !Number.isInteger(months) ||
    months < 1 ||
    months > 600 ||
    annual < -50 ||
    annual > 50 ||
    !Number.isFinite(annual)
  )
    throw Error("Projection out of range");
  const step = new D(1).plus(new D(annual).div(1200));
  let total = new D(initial),
    baseline = total;
  const series: ProjectionPoint[] = [];
  const add = (n: number) =>
    series.push({ period: monthOf(day, n), value: total.toFixed(2), baseline: baseline.toFixed(2) });
  add(0);
  for (let i = 1; i <= months; i++) {
    total = total.times(step).plus(monthly);
    baseline = baseline.plus(baselinePayment ?? monthly);
    if (i === months || i % Math.ceil(months / 24) === 0) add(i);
  }
  return { total, baseline, series };
}

// Minimize sum of squared dollar deviations from saved targets, subject to
// no sales, excluded symbols, per-stock ceilings and a fixed cash budget.
// Water filling projects the deficit vector onto a capped simplex.
export function optimize(
  rows: AllocationRow[],
  contribution: Prisma.Decimal,
  skip: string[],
  stocks: Set<string>,
  limit: number,
) {
  const total = sum(rows.map((r) => r.value)),
    after = total.plus(contribution);
  const items = rows.map((r) => {
    const ideal = after.mul(r.target ?? 0).div(100);
    const limitValue = stocks.has(r.symbol) ? after.times(limit).div(100) : after;
    const capped = D.min(ideal, limitValue);
    const deficit = positive(ideal.minus(r.value));
    const available = skip.includes(r.symbol) ? new D(0) : positive(capped.minus(r.value)).mul(100).floor();
    return {
      symbol: r.symbol,
      deficit: deficit.mul(100),
      available,
      assigned: new D(0),
      standard: new D(r.contribution ?? 0),
      value: new D(r.value),
    };
  });
  const spend = D.min(contribution.mul(100).floor(), sum(items.map((i) => i.available)));
  let lo = new D(0),
    hi = items.reduce((x, r) => D.max(x, r.deficit), lo);
  for (let i = 0; i < 80; i++) {
    const mid = lo.plus(hi).div(2);
    const n = sum(items.map((r) => D.min(r.available, positive(r.deficit.minus(mid)))));
    if (n.gt(spend)) lo = mid;
    else hi = mid;
  }
  for (const item of items) item.assigned = D.min(item.available, positive(item.deficit.minus(hi))).floor();
  let remain = spend.minus(sum(items.map((i) => i.assigned))).toNumber();
  const free = items
    .filter((i) => i.assigned.lt(i.available))
    .sort(
      (a, b) =>
        b.deficit.minus(b.assigned).cmp(a.deficit.minus(a.assigned)) || a.symbol.localeCompare(b.symbol),
    );
  for (const row of free)
    if (remain > 0) {
      row.assigned = row.assigned.plus(1);
      remain--;
    }
  const modeled = items.map((i) => ({ ...i, assigned: i.assigned.div(100) }));
  const deviation = (mode: "standard" | "assigned") =>
    sum(
      modeled.map((r, i) =>
        r.value
          .plus(r[mode])
          .minus(after.mul(rows[i].target ?? 0).div(100))
          .pow(2),
      ),
    ).sqrt();
  return {
    items: modeled,
    after,
    unassigned: contribution.minus(sum(modeled.map((i) => i.assigned))),
    standardError: deviation("standard"),
    optimizedError: deviation("assigned"),
  };
}
