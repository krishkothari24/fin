import { today, plusDays } from "../calendar";
import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  PaymentCorrection,
  RecurringResponse,
  RecurringStreamDto,
} from "@fin/shared";
import { PrismaService } from "../prisma/prisma.service";
import { fingerprint } from "../imports/parse";
import { ListRecurringQuery } from "./dto/list-recurring.query";
import { detectedPaymentDates } from "./payment-schedule";
import { toRecurringStreamDto } from "./recurring.dto";
import { monthlyEstimate } from "./recurring.mappers";

@Injectable()
export class RecurringService {
  constructor(private readonly prisma: PrismaService) {}

  /** Recurring streams for the user (hidden accounts excluded), split by direction. */
  async listRecurring(
    userId: string,
    q: ListRecurringQuery,
  ): Promise<RecurringResponse> {
    const where: Prisma.RecurringStreamWhereInput = {
      account: {
        isHidden: false,
        item: { userId },
        ...(q.accountId ? { id: q.accountId } : {}),
      },
    };

    const rows = await this.prisma.recurringStream.findMany({
      where,
      orderBy: [
        { isActive: "desc" },
        { averageAmount: { sort: "desc", nulls: "last" } },
      ],
    });
    const corrections = new Map(
      (
        await this.prisma.recurringCorrection.findMany({
          where: { account: where.account },
        })
      ).map((item) => [
        item.accountId + item.key,
        item.settings as PaymentCorrection,
      ]),
    );

    const inflows: RecurringStreamDto[] = [];
    const outflows: RecurringStreamDto[] = [];
    let monthlyInflow = new Prisma.Decimal(0);
    let monthlyOutflow = new Prisma.Decimal(0);
    const currency = "USD";

    const now = today();
    const cutoff = plusDays(now, -5);
    for (const row of rows) {
      const dto = toRecurringStreamDto(row);
      const correction =
        dto.direction === "outflow"
          ? corrections.get(row.accountId + fingerprint(row.plaidStreamId))
          : undefined;
      if (correction) {
        const schedule = detectedPaymentDates(dto, correction, now);
        dto.description = correction.name ?? dto.description;
        dto.merchantName = correction.name ?? dto.merchantName;
        dto.frequency = schedule.frequency;
        dto.predictedNextDate = schedule.nextDate;
        dto.isActive = schedule.active;
        dto.expectedAmount = correction.amount;
        dto.monthlyEstimate = monthlyEstimate(
          dto.frequency,
          correction.amount ?? dto.averageAmount,
        );
      } else if (
        dto.status === "ESTIMATED" &&
        dto.predictedNextDate &&
        dto.predictedNextDate < cutoff
      ) {
        dto.isActive = false;
      }
      if (q.activeOnly && !dto.isActive) continue;

      // Only active streams contribute to the monthly run-rate totals.
      const monthly =
        row.currency === currency && dto.isActive && dto.monthlyEstimate
          ? new Prisma.Decimal(dto.monthlyEstimate)
          : null;
      if (dto.direction === "inflow") {
        inflows.push(dto);
        if (monthly) monthlyInflow = monthlyInflow.plus(monthly);
      } else {
        outflows.push(dto);
        if (monthly) monthlyOutflow = monthlyOutflow.plus(monthly);
      }
    }

    return {
      inflows,
      outflows,
      totals: {
        monthlyInflow: monthlyInflow.toString(),
        monthlyOutflow: monthlyOutflow.toString(),
        currency,
      },
    };
  }
}
