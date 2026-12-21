import { today } from "../calendar";
import { Account, Goal, Prisma } from "@prisma/client";
import { GoalDto, GoalKind } from "@fin/shared";

const ZERO = new Prisma.Decimal(0);

/** Equal monthly contributions, including this month and the target month.
 * Round up to a cent to avoid a shortfall. No return or interest assumption. */
export function goalPace(remaining: Prisma.Decimal, targetDate: string | null, day: string): string | null {
  if (!targetDate || day > targetDate || !remaining.gt(0)) return null;
  const index = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
  return remaining.div(index(targetDate) - index(day) + 1).toFixed(2, Prisma.Decimal.ROUND_UP);
}
export function toGoalDto(g: Goal & { linkedAccount?: Account | null }): GoalDto {
  const kind = g.kind as GoalKind;
  let currentAmount: Prisma.Decimal | null;
  let currency = "USD";

  if (g.linkedAccount) {
    const balance = g.linkedAccount.currentBalance;
    currentAmount = balance == null ? null : kind === "debt_payoff" ? g.targetAmount.minus(balance) : balance;
    currency = g.linkedAccount.currency ?? "unknown";
  } else {
    currentAmount = g.currentAmountOverride ?? ZERO;
  }

  const targetDate = g.targetDate?.toISOString().slice(0, 10) ?? null;
  const progressPercent =
    currentAmount == null
      ? null
      : g.targetAmount.isZero()
        ? 0
        : currentAmount.dividedBy(g.targetAmount).times(100).toNumber();

  return {
    id: g.id,
    name: g.name,
    kind,
    targetAmount: g.targetAmount.toString(),
    targetDate,
    monthlyPace:
      currentAmount === null ? null : goalPace(g.targetAmount.minus(currentAmount), targetDate, today()),
    linkedAccountId: g.linkedAccountId,
    linkedAccountName: g.linkedAccount?.name ?? null,
    currentAmount: currentAmount?.toString() ?? null,
    progressPercent,
    notes: g.notes,
    currency,
    updatedAt: g.updatedAt.toISOString(),
  };
}
