import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Liability, Prisma, RecurringStream } from "@prisma/client";
import {
  PaymentCorrection,
  PaymentHistory,
  PaymentsResponse,
  RecurringStreamDto,
  UpcomingPayment,
} from "@fin/shared";
import { today } from "../calendar";
import { fingerprint } from "../imports/parse";
import { PrismaService } from "../prisma/prisma.service";
import {
  detectedPaymentDates,
  nextPaymentDate,
  paymentKind,
  paymentsLeft,
} from "./payment-schedule";
import { toRecurringStreamDto } from "./recurring.dto";

const liabilityKey = "liability";
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const streamKey = (stream: Pick<RecurringStream, "plaidStreamId">) =>
  fingerprint(stream.plaidStreamId);
const transferCategories = new Set([
  "TRANSFER_IN",
  "TRANSFER_OUT",
  "CREDIT_CARD_PAYMENT",
]);
const visible = (userId: string): Prisma.AccountWhereInput => ({
  isHidden: false,
  item: { userId },
});
type SavedCorrection = PaymentCorrection & { reportedDate?: string | null };

@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<PaymentsResponse> {
    const now = today();
    const accounts = await this.prisma.account.findMany({
      where: {
        ...visible(userId),
        OR: [
          { recurringStreams: { some: {} } },
          { liability: { isNot: null } },
        ],
      },
      select: {
        id: true,
        name: true,
        currency: true,
        recurringStreams: { select: streamSummary },
        liability: true,
        recurringCorrections: true,
      },
    });

    const inflows: RecurringStreamDto[] = [];
    const payments: UpcomingPayment[] = [];
    const totals = {
      bill: new Prisma.Decimal(0),
      subscription: new Prisma.Decimal(0),
      unclassified: new Prisma.Decimal(0),
    };
    for (const account of accounts) {
      const corrections = new Map(
        account.recurringCorrections.map((row) => [
          row.key,
          row.settings as SavedCorrection,
        ]),
      );
      for (const stream of account.recurringStreams) {
        if (stream.direction === "inflow") {
          inflows.push(toRecurringStreamDto(stream));
        } else {
          const key = streamKey(stream);
          const correction = corrections.get(key) ?? null;
          if (transferCategories.has(stream.category ?? "") && !correction)
            continue;
          payments.push(
            this.detected(stream, account.name, key, correction, now),
          );
        }
      }
      const bill = account.liability;
      if (bill && (bill.nextPaymentDueDate || bill.minimumPaymentAmount)) {
        payments.push(
          this.liability(bill, account, corrections.get(liabilityKey), now),
        );
      }
    }

    for (const item of payments) {
      if (item.currency === "USD" && item.amount !== null) {
        totals[item.kind] = totals[item.kind].plus(
          new Prisma.Decimal(item.amount).times(item.remainingDates.length),
        );
      }
    }
    payments.sort(
      (a, b) =>
        (a.nextDate ?? "9999").localeCompare(b.nextDate ?? "9999") ||
        a.name.localeCompare(b.name),
    );
    return {
      today: now,
      remaining: {
        bill: totals.bill.toFixed(2),
        subscription: totals.subscription.toFixed(2),
        unclassified: totals.unclassified.toFixed(2),
      },
      payments,
      inflows: inflows.sort((a, b) => Number(b.isActive) - Number(a.isActive)),
    };
  }

  async history(
    userId: string,
    accountId: string,
    key: string,
  ): Promise<PaymentHistory> {
    const { account, stream } = await this.findPayment(userId, accountId, key);
    if (!stream) {
      const bill = account.liability!;
      return {
        match: "reported",
        charges:
          bill.lastPaymentDate && bill.lastPaymentAmount !== null
            ? [
                {
                  id: null,
                  name: "Last reported payment",
                  date: day(bill.lastPaymentDate)!,
                  amount: bill.lastPaymentAmount.toString(),
                  currency: account.currency,
                },
              ]
            : [],
      };
    }

    const matches = [
      ...new Set([stream.description, stream.merchantName]),
    ].flatMap((name) =>
      name ? [{ equals: name, mode: "insensitive" as const }] : [],
    );
    const charges = await this.prisma.transaction.findMany({
      where: {
        accountId,
        account: visible(userId),
        pending: false,
        amount: { gt: 0 },
        ...(stream.transactionIds.length
          ? {
              plaidTransactionId: { in: stream.transactionIds },
            }
          : {
              currency: stream.currency,
              date: { gte: stream.firstDate, lte: stream.lastDate },
              OR: matches.flatMap((filter) => [
                { name: filter },
                { merchantName: filter },
              ]),
            }),
      },
      orderBy: [{ date: "desc" }, { id: "desc" }],
      take: 30,
      select: {
        id: true,
        name: true,
        merchantName: true,
        date: true,
        amount: true,
        currency: true,
      },
    });
    return {
      match: stream.transactionIds.length ? "recorded" : "merchant",
      charges: charges.map((charge) => ({
        id: charge.id,
        name: charge.merchantName || charge.name,
        date: day(charge.date)!,
        amount: charge.amount.toString(),
        currency: charge.currency,
      })),
    };
  }

  async save(
    userId: string,
    accountId: string,
    key: string,
    input: PaymentCorrection,
  ) {
    const { account, stream } = await this.findPayment(userId, accountId, key);
    if (!stream && (input.frequency || (input.kind && input.kind !== "bill"))) {
      throw new BadRequestException(
        "A reported debt payment is a bill with one reported due date.",
      );
    }
    const settings = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value != null),
    );
    if (!Object.keys(settings).length) {
      await this.prisma.recurringCorrection.deleteMany({
        where: { accountId, key },
      });
    } else {
      if (!stream)
        settings.reportedDate = day(account.liability!.nextPaymentDueDate);
      await this.prisma.recurringCorrection.upsert({
        where: { accountId_key: { accountId, key } },
        create: { accountId, key, settings },
        update: { settings },
      });
    }
  }

  private async findPayment(userId: string, accountId: string, key: string) {
    const account = await this.prisma.account.findFirst({
      where: { id: accountId, ...visible(userId) },
      select: {
        currency: true,
        liability: true,
        recurringStreams: { where: { direction: "outflow" } },
      },
    });
    if (!account) throw new NotFoundException("Payment not found.");
    const stream = account.recurringStreams.find(
      (row) => streamKey(row) === key,
    );
    if (!stream && (key !== liabilityKey || !account.liability)) {
      throw new NotFoundException("Payment not found.");
    }
    return { account, stream };
  }

  private detected(
    stream: Omit<RecurringStream, "transactionIds">,
    accountName: string,
    key: string,
    correction: PaymentCorrection | null,
    now: string,
  ): UpcomingPayment {
    const originalName = stream.merchantName || stream.description;
    const name = correction?.name ?? originalName;
    const { frequency, nextDate, active } = detectedPaymentDates(
      toRecurringStreamDto(stream),
      correction,
      now,
    );
    return {
      key,
      accountId: stream.accountId,
      accountName,
      name,
      kind: correction?.kind ?? paymentKind(originalName, stream.category),
      source: "detected",
      frequency,
      currency: stream.currency,
      amount:
        correction?.amount ??
        (stream.lastAmount ?? stream.averageAmount)?.toFixed(2) ??
        null,
      nextDate,
      lastChargeDate: day(stream.lastDate),
      active,
      correction,
      remainingDates: active ? paymentsLeft(nextDate, frequency, now) : [],
    };
  }

  private liability(
    bill: Liability,
    account: { name: string; currency: string | null },
    saved: SavedCorrection | undefined,
    now: string,
  ): UpcomingPayment {
    const reportedDate = day(bill.nextPaymentDueDate);
    const correction = saved
      ? ({ name: saved.name, hidden: saved.hidden } as PaymentCorrection)
      : null;
    // A manual amount, due date or paid mark belongs to the reported billing cycle.
    if (correction && saved?.reportedDate === reportedDate) {
      correction.amount = saved.amount;
      correction.nextDate = saved.nextDate;
      correction.paidDate = saved.paidDate;
    }
    const nextDate = nextPaymentDate(
      correction?.nextDate ?? reportedDate,
      "UNKNOWN",
      correction?.paidDate ?? null,
    );
    const active = !correction?.hidden && !(correction?.paidDate && !nextDate);
    return {
      key: liabilityKey,
      accountId: bill.accountId,
      accountName: account.name,
      name: correction?.name ?? account.name,
      source: "liability",
      kind: "bill",
      frequency: "UNKNOWN",
      currency: account.currency,
      amount:
        correction?.amount ?? bill.minimumPaymentAmount?.toFixed(2) ?? null,
      nextDate,
      lastChargeDate: day(bill.lastPaymentDate),
      active,
      correction,
      remainingDates: active ? paymentsLeft(nextDate, "UNKNOWN", now) : [],
    };
  }
}

// Provider transaction IDs are needed only when opening an item's charge history.
const streamSummary = {
  id: true,
  accountId: true,
  plaidStreamId: true,
  direction: true,
  description: true,
  merchantName: true,
  category: true,
  frequency: true,
  status: true,
  isActive: true,
  firstDate: true,
  lastDate: true,
  predictedNextDate: true,
  averageAmount: true,
  lastAmount: true,
  currency: true,
  transactionIds: false,
  updatedAt: true,
} satisfies Prisma.RecurringStreamSelect;
