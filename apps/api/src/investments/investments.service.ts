import { performance } from "./performance";
import { assertRange } from "../aggregations/ledger";
import { analyzePortfolio, parseTargets } from "./portfolio";
import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { HoldingsResponse, InvestmentTransactionsPage } from "@fin/shared";
import { PrismaService } from "../prisma/prisma.service";
import { ListInvestmentTransactionsQuery } from "./dto/list-investment-transactions.query";
import { toHoldingDto, toInvestmentTransactionDto } from "./investment.dto";

@Injectable()
export class InvestmentsService {
  constructor(private readonly prisma: PrismaService) {}

  performance(userId: string, start: string, end: string, accountId?: string[], accountHint?: string) {
    return performance(this.prisma, userId, start, end, accountId, accountHint);
  }

  async setTargets(userId: string, input: unknown) {
    const allocation = parseTargets(input);
    await this.prisma.profile.upsert({
      where: { id: userId },
      create: { id: userId, allocation },
      update: { allocation },
    });
    return allocation;
  }

  async review(userId: string, contribution = "0", skip: readonly string[] | "losses" = []) {
    const [accounts, holdings, trades, profile] = await Promise.all([
      this.prisma.account.findMany({
        where: { type: "investment", item: { userId } },
        include: { item: { select: { institutionName: true } } },
        orderBy: { name: "asc" },
      }),
      this.prisma.holding.findMany({ where: { account: { item: { userId } } }, include: { security: true } }),
      this.prisma.investmentTransaction.findMany({
        where: { removedAt: null, account: { item: { userId } } },
        include: { security: true },
        orderBy: [{ date: "asc" }, { type: "asc" }, { id: "asc" }],
      }),
      this.prisma.profile.findUnique({ where: { id: userId }, select: { allocation: true } }),
    ]);
    return analyzePortfolio(
      accounts,
      holdings,
      trades,
      parseTargets(profile?.allocation ?? {}),
      new Prisma.Decimal(contribution),
      undefined,
      skip,
    );
  }

  /** Current holdings for the user (hidden accounts excluded), plus portfolio totals. */
  async listHoldings(userId: string): Promise<HoldingsResponse> {
    const rows = await this.prisma.holding.findMany({
      where: { account: { isHidden: false, item: { userId } } },
      include: { security: true },
      orderBy: { institutionValue: { sort: "desc", nulls: "last" } },
    });

    let value = new Prisma.Decimal(0);
    let costBasis = new Prisma.Decimal(0);
    let gainLoss = new Prisma.Decimal(0);
    let unknownBasis = 0,
      excluded = 0;
    for (const h of rows) {
      if (
        h.currency !== "USD" ||
        h.institutionValue === null ||
        h.institutionValue.lt(0) ||
        h.quantity === null ||
        h.quantity.lt(0)
      ) {
        excluded++;
        continue;
      }
      value = value.plus(h.institutionValue);
      if (h.costBasis == null) {
        unknownBasis++;
        continue;
      }
      costBasis = costBasis.plus(h.costBasis);
      gainLoss = gainLoss.plus(h.institutionValue.minus(h.costBasis));
    }

    return {
      holdings: rows.map(toHoldingDto),
      totals: {
        value: value.toString(),
        costBasis: costBasis.toString(),
        gainLoss: gainLoss.toString(),
        currency: "USD",
        unknownBasis,
        excluded,
      },
    };
  }

  /** Filtered, paginated investment transactions for the user, newest first. */
  async listInvestmentTransactions(
    userId: string,
    q: ListInvestmentTransactionsQuery,
  ): Promise<InvestmentTransactionsPage> {
    assertRange(q.startDate, q.endDate);
    const where = this.buildWhere(userId, q);

    const total = await this.prisma.investmentTransaction.count({ where });
    const rows = await this.prisma.investmentTransaction.findMany({
      where,
      include: { security: true },
      orderBy: [{ date: "desc" }, { id: "desc" }],
      take: q.limit,
      skip: q.offset,
    });

    return {
      transactions: rows.map(toInvestmentTransactionDto),
      total,
      limit: q.limit,
      offset: q.offset,
    };
  }

  private buildWhere(
    userId: string,
    q: ListInvestmentTransactionsQuery,
  ): Prisma.InvestmentTransactionWhereInput {
    const date: Prisma.DateTimeFilter = {};
    if (q.startDate) date.gte = new Date(`${q.startDate}T00:00:00.000Z`);
    if (q.endDate) date.lte = new Date(`${q.endDate}T00:00:00.000Z`);

    return {
      removedAt: null,
      account: {
        item: { userId },
        isHidden: false,
        ...(q.accountId ? { id: q.accountId } : {}),
      },
      ...(q.startDate || q.endDate ? { date } : {}),
      ...(q.id ? { id: q.id } : {}),
      ...(q.ticker ? { security: { tickerSymbol: { equals: q.ticker, mode: "insensitive" } } } : {}),
      ...(q.type ? { type: q.type } : {}),
    };
  }
}
