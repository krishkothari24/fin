import type { AnswerBody, ChatPlan, LiabilityDto, ProjectionPoint } from "@fin/shared";
import type { Prisma } from "@prisma/client";
import { monthOf } from "../calendar";
import { cash, D, sum, positive } from "./calculations";

type Loan = { id: string; principal: Prisma.Decimal; apr: Prisma.Decimal; minimum: Prisma.Decimal };
export type PaymentOrder = "rate" | "balance";
const byRate = (a: Loan, b: Loan) =>
  b.apr.cmp(a.apr) || a.principal.cmp(b.principal) || a.id.localeCompare(b.id);
const byBalance = (a: Loan, b: Loan) => a.principal.cmp(b.principal) || byRate(a, b);
const cents = (v: Prisma.Decimal) => v.toDecimalPlaces(2, D.ROUND_HALF_UP);

// The monthly budget stays fixed. Unused minimums on paid-off debts roll
// directly into that month's extra payment. No spending or new borrowing.
export function payoff(loans: Loan[], budget: Prisma.Decimal, order: PaymentOrder) {
  const debts = loans.map((l) => ({ ...l }));
  const balances = [sum(debts.map((d) => d.principal))];
  let interest = new D(0),
    first: string | undefined;
  if (budget.lt(sum(debts.map((d) => d.minimum)))) return;
  for (let i = 0; i < 600 && balances.at(-1)!.gt(0); i++) {
    let available = budget;
    for (const d of debts) {
      if (!d.principal.gt(0)) continue;
      const fee = cents(d.principal.mul(d.apr).div(1200));
      interest = interest.plus(fee);
      const owed = d.principal.plus(fee);
      const payment = D.min(owed, d.minimum);
      available = available.minus(payment);
      d.principal = owed.minus(payment);
    }
    if (available.isNeg()) return;
    for (const d of debts.filter((l) => l.principal.gt(0)).sort(order === "rate" ? byRate : byBalance)) {
      if (!available.gt(0)) break;
      first ??= d.id;
      const extra = D.min(d.principal, available);
      d.principal = d.principal.minus(extra);
      available = available.minus(extra);
    }
    const remaining = sum(debts.map((d) => d.principal));
    if (!remaining.isFinite() || remaining.gt("1e18")) return;
    balances.push(remaining);
  }
  if (balances.at(-1)!.gt(0)) return;
  return { months: balances.length - 1, balances, interest, first };
}

type Account = { id: string; type: string; name: string; currentBalance: Prisma.Decimal | null };
const href = "/liabilities";
const followUps = [
  "How would an extra $100 a month change my payoff?",
  "Which cards have the highest interest rates?",
  "Which payments are due this month?",
];
export function debtAnswer(
  plan: ChatPlan,
  accounts: Account[],
  liabilities: LiabilityDto[],
  day: string,
): AnswerBody {
  const records = accounts
    .filter((a) => !plan.account || a.type === plan.account)
    .map((a) => {
      const d = liabilities.find((i) => i.accountId === a.id && i.currency === "USD");
      return {
        id: a.id,
        name: a.name,
        balance: a.currentBalance === null ? null : cents(positive(a.currentBalance)),
        apr: d?.aprPercentage != null ? new D(d.aprPercentage) : null,
        minimum: d?.minimumPaymentAmount != null ? cents(new D(d.minimumPaymentAmount)) : null,
      };
    })
    .sort((a, b) => (b.apr?.toNumber() ?? -1) - (a.apr?.toNumber() ?? -1));
  const eligible = records.filter((d) => d.balance === null || d.balance.gt(0));
  const minimum = sum(eligible.map((d) => d.minimum ?? 0));
  const total = sum(eligible.map((d) => d.balance ?? 0));
  const budget = plan.amount ? new D(plan.amount).plus(plan.extraPayment ? minimum : 0) : minimum;
  const evidence = records
    .slice(0, 16)
    .map((d) => ({
      title: d.name,
      label:
        (d.apr === null ? "APR unknown" : d.apr + "% APR") +
        " · " +
        (d.minimum === null ? "minimum unknown" : cash(d.minimum) + " minimum"),
      value: d.balance === null ? "Unknown" : cash(d.balance),
      href,
    }));
  const stop = (answer: string): AnswerBody => ({
    answer,
    evidence,
    followUps,
    detail:
      "Visible USD credit and loan accounts only. Check statements for current terms and overdue amounts.",
  });
  if (!records.length) return stop("No matching USD card or loan accounts found.");
  if (!eligible.length) return stop("No positive balances on the matching accounts.");
  const summary =
    "Recorded balances total " + cash(total) + " and reported minimums total " + cash(minimum) + " a month. ";
  if (
    eligible.some(
      (d) =>
        d.balance === null ||
        d.apr === null ||
        d.apr.lt(0) ||
        d.apr.gt(100) ||
        d.minimum === null ||
        d.minimum.lt(0),
    ) ||
    eligible.length > 60
  )
    return stop(
      summary +
        "I need complete balances, APRs from 0% to 100% and monthly minimums on up to 60 debts for a payoff estimate.",
    );
  if (budget.lt(minimum))
    return stop(
      summary +
        "That budget falls " +
        cash(minimum.minus(budget)) +
        " short of the reported minimum payments.",
    );
  if (!budget.gt(0)) return stop(summary + "Specify a positive monthly payment budget.");
  const loans = eligible.map((d) => ({ id: d.id, principal: d.balance!, apr: d.apr!, minimum: d.minimum! }));
  const rate = payoff(loans, budget, "rate"),
    balance = payoff(loans, budget, "balance");
  if (!rate || !balance)
    return stop(
      summary +
        "At least one scenario does not pay off these balances within 50 years. Check the monthly budget, rates and minimums.",
    );
  const n = Math.max(rate.months, balance.months);
  const series: ProjectionPoint[] = [];
  for (let i = 0; i <= n; i += 1) {
    if (i === n || i === rate.months || i === balance.months || i % Math.ceil(n / 24) === 0)
      series.push({
        period: monthOf(day, i),
        value: rate.balances[i]?.toFixed(2) ?? "0.00",
        baseline: balance.balances[i]?.toFixed(2) ?? "0.00",
      });
  }
  const start = (id?: string) => (id ? records.find((r) => r.id === id)?.name : "No extra payment");
  const gap = balance.interest.minus(rate.interest);
  const savings = gap.isZero()
    ? "Both orders give the same estimated interest."
    : (gap.gt(0) ? "Highest APR first" : "Smallest balance first") +
      " costs " +
      cash(gap.abs()) +
      " less in estimated interest.";
  const reference =
    plan.extraPayment && budget.gt(minimum) && minimum.gt(0) ? payoff(loans, minimum, "rate") : undefined;
  const delta = reference
    ? " Compared with keeping the budget at " +
      cash(minimum) +
      ", the highest-rate case ends " +
      (reference.months - rate.months) +
      " months earlier and reduces interest by " +
      cash(reference.interest.minus(rate.interest)) +
      "."
    : "";
  return {
    answer:
      summary +
      "With " +
      cash(budget) +
      " each month, the estimated payoff takes " +
      rate.months +
      " months highest APR first or " +
      balance.months +
      " months smallest balance first. " +
      savings +
      delta,
    metric: {
      name: "Payoff interest",
      label: cash(budget) + " monthly budget",
      value: rate.interest.toFixed(2),
      unit: "USD",
    },
    detail:
      "Illustration with fixed APRs and minimums, monthly interest before payment, no grace periods, fees or new spending. Excess payments roll to the next debt. Statement calculations can differ. Only visible USD loan and card balances are included.",
    evidence: [
      {
        title: "Highest APR first",
        label:
          "Interest · " + monthOf(day, rate.months) + " payoff · first extra payment to " + start(rate.first),
        value: cash(rate.interest),
        href,
      },
      {
        title: "Smallest balance first",
        label:
          "Interest · " +
          monthOf(day, balance.months) +
          " payoff · first extra payment to " +
          start(balance.first),
        value: cash(balance.interest),
        href,
      },
      ...evidence,
    ],
    projection: {
      title: "Remaining debt",
      baseline: "Smallest balance first",
      scenario: "Highest APR first",
      series,
    },
    followUps,
  };
}
