import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  CashForecastEvent,
  CashForecastInputs,
  RecurringStreamDto,
} from "@fin/shared";
import { ledger } from "../aggregations/ledger";
import { monthOf, plusDays } from "../calendar";
import { inferRecurring } from "../imports/recurring";
import { PrismaService } from "../prisma/prisma.service";
import {
  billingDay,
  forecastDates,
  inMonth,
  paymentFrequency,
} from "./payment-schedule";
import { PaymentsService } from "./payments.service";

type Deposit = {
  id: string;
  name: string;
  date: Date;
  amount: Prisma.Decimal;
  pfcPrimary: string;
};
const iso = (date: Date) => date.toISOString().slice(0, 10);
const normalized = (name: string | null) => name?.trim().toLowerCase();

@Injectable()
export class CashForecastService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
  ) {}

  async inputs(userId: string, accountId: string): Promise<CashForecastInputs> {
    const account = await this.prisma.account.findFirst({
      where: {
        id: accountId,
        item: { userId },
        isHidden: false,
        type: "depository",
        subtype: "checking",
        currency: "USD",
      },
      select: { currentBalance: true },
    });
    if (!account) throw new NotFoundException("Checking account not found.");

    const plan = await this.payments.list(userId);
    const start = plan.today;
    const end = plusDays(start, 29);
    const scheduled: CashForecastEvent[] = [];
    const optionalBills: CashForecastEvent[] = [];
    const undated = new Set<string>();

    for (const payment of plan.payments) {
      const direct =
        payment.source === "detected" && payment.accountId === accountId;
      if (
        !payment.active ||
        payment.currency !== "USD" ||
        (!direct && payment.source !== "liability")
      )
        continue;
      if (
        !payment.nextDate ||
        payment.nextDate < start ||
        payment.amount === null
      ) {
        if (direct) undated.add(payment.name);
        continue;
      }
      const next = payment.nextDate;
      const dates = direct
        ? forecastDates(
            next,
            payment.frequency,
            start,
            end,
            payment.lastChargeDate,
            payment.correction?.nextDate ?? next,
          )
        : next <= end
          ? [next]
          : [];
      for (const date of dates) {
        (direct ? scheduled : optionalBills).push({
          id: payment.accountId + ":" + payment.key + ":" + date,
          name: payment.name,
          date,
          kind: payment.kind === "unclassified" ? "recurring" : payment.kind,
          amount: payment.amount,
          href: "/recurring",
        });
      }
    }

    const deposits = plan.inflows.filter(
      (stream) =>
        stream.accountId === accountId &&
        stream.currency === "USD" &&
        stream.isActive &&
        stream.category !== "TRANSFER_IN" &&
        stream.category !== "TRANSFER_OUT" &&
        stream.predictedNextDate &&
        stream.predictedNextDate >= start &&
        (stream.lastAmount ?? stream.averageAmount) !== null,
    );
    for (const deposit of deposits) {
      for (const date of forecastDates(
        deposit.predictedNextDate,
        paymentFrequency(deposit.frequency),
        start,
        end,
        deposit.lastDate,
      )) {
        scheduled.push({
          id: deposit.id + ":" + date,
          name: deposit.merchantName || deposit.description,
          date,
          kind: "deposit",
          amount: new Prisma.Decimal(
            deposit.lastAmount ?? deposit.averageAmount!,
          ).toFixed(2),
          href: "/recurring#recurring-income",
        });
      }
    }
    scheduled.push(
      ...(await this.inferredDeposits(userId, accountId, deposits, start, end)),
    );

    const byDate = (a: CashForecastEvent, b: CashForecastEvent) =>
      a.date.localeCompare(b.date) || a.name.localeCompare(b.name);
    return {
      start,
      end,
      startingBalance: account.currentBalance?.toFixed(2) ?? null,
      scheduled: scheduled.sort(byDate),
      optionalBills: optionalBills.sort(byDate),
      undated: [...undated].sort(),
    };
  }

  private async inferredDeposits(
    userId: string,
    accountId: string,
    streams: RecurringStreamDto[],
    start: string,
    end: string,
  ): Promise<CashForecastEvent[]> {
    // Posted income only. Require the full deposit to be income so a split transfer
    // or a refund does not become a second paycheck.
    const deposits = await this.prisma.$queryRaw<Deposit[]>`
      ${ledger(userId, plusDays(start, -165), start, accountId)}
      SELECT id,merchant AS name,date,original_amount AS amount,'INCOME' AS "pfcPrimary"
      FROM ledger WHERE kind='income'
      GROUP BY id,merchant,date,original_amount
      HAVING sum(amount)=original_amount AND original_amount < 0
      ORDER BY date,id`;
    const groups = new Map<string, Deposit[]>();
    for (const deposit of deposits) {
      const key = normalized(deposit.name)!;
      groups.set(key, [...(groups.get(key) ?? []).slice(-5), deposit]);
    }
    return [...groups.entries()].flatMap(([key, rows]) => {
      const latest = rows.at(-1)!;
      if (
        streams.some(
          (stream) =>
            [
              normalized(stream.merchantName),
              normalized(stream.description),
            ].includes(key) ||
            (stream.lastDate === iso(latest.date) &&
              latest.amount.abs().eq(stream.lastAmount ?? 0)),
        )
      )
        return [];
      const last = iso(latest.date);
      const semiMonthly = nextSemiMonthly(rows);
      const detected = semiMonthly ? null : inferRecurring(accountId, rows)[0];
      const next =
        semiMonthly ??
        (detected?.predictedNextDate
          ? iso(new Date(detected.predictedNextDate))
          : null);
      const frequency = semiMonthly
        ? "SEMI_MONTHLY"
        : paymentFrequency(detected?.frequency ?? "");
      return forecastDates(next, frequency, start, end, last).map((date) => ({
        id: latest.id + ":" + date,
        name: latest.name,
        kind: "deposit",
        date,
        amount: latest.amount.abs().toFixed(2),
        href: "/transactions?id=" + latest.id,
      }));
    });
  }
}

/** Require three repeated pairs before inferring a twice-monthly payday from posted dates. */
function nextSemiMonthly(rows: Deposit[]): string | null {
  if (rows.length !== 6) return null;
  const dates = rows.map((row) => iso(row.date));
  const days = dates.map(billingDay);
  const gap = Math.abs(days[0] - days[1]);
  if (gap < 8 || gap > 22 || days.some((day, index) => day !== days[index % 2]))
    return null;
  const mostRecent = dates[5];
  const nextFor = (from: string, nextDay: number) => {
    const sameMonth = inMonth(monthOf(from), nextDay);
    return sameMonth > from ? sameMonth : inMonth(monthOf(from, 1), nextDay);
  };
  const amount = rows[5].amount.abs();
  if (
    dates
      .slice(1)
      .some((date, i) => date !== nextFor(dates[i], days[(i + 1) % 2])) ||
    rows.some((row) =>
      row.amount.abs().minus(amount).abs().gt(amount.times("0.15")),
    )
  )
    return null;
  return nextFor(mostRecent, days[0]);
}
