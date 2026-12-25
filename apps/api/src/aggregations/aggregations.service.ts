import { monthlyReport } from "./monthly-report";
import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { ledger } from "./ledger";
import { monthOf, monthPeriod, today } from "../calendar";
import { MonthReview, CashFlowPointDto, CategorySpendDto, NetWorthDto } from "@fin/shared";
import { PrismaService } from "../prisma/prisma.service";

const ASSET_TYPES = ["depository", "investment"];
const LIABILITY_TYPES = ["credit", "loan"];
const ZERO = new Prisma.Decimal(0);

interface SeriesRow {
  date: string;
  net_worth: string;
  assets: string;
  liabilities: string;
  accounts: number;
}
interface CashFlowRow {
  month: string;
  income: string;
  outflow: string;
}

/**
 * Deterministic financial aggregations (no AI). All queries exclude hidden
 * accounts and follow Plaid's sign convention: transaction amount > 0 is money
 * OUT (spending), amount < 0 is money IN (income).
 */
@Injectable()
export class AggregationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Current net worth = assets − liabilities (optionally with a daily series).
   * Includes manual (off-platform) assets/liabilities in the current point. The
   * historical `series` uses bank and investment snapshots — manual entries have no daily
   * snapshot history, so a change to one only shifts today's point, not the past.
   */
  async netWorth(userId: string, includeSeries: boolean): Promise<NetWorthDto> {
    const [assetsAgg, liabAgg, manualAgg] = await Promise.all([
      this.prisma.account.aggregate({
        where: { item: { userId }, isHidden: false, currency: "USD", type: { in: ASSET_TYPES } },
        _sum: { currentBalance: true },
      }),
      this.prisma.account.aggregate({
        where: { item: { userId }, isHidden: false, currency: "USD", type: { in: LIABILITY_TYPES } },
        _sum: { currentBalance: true },
      }),
      this.prisma.manualAsset.groupBy({
        by: ["kind"],
        where: { userId, currency: "USD" },
        _sum: { currentValue: true },
      }),
    ]);

    const manualAssets = manualAgg.find((r) => r.kind === "asset")?._sum.currentValue ?? ZERO;
    const manualLiabilities = manualAgg.find((r) => r.kind === "liability")?._sum.currentValue ?? ZERO;
    const assets = (assetsAgg._sum.currentBalance ?? ZERO).plus(manualAssets);
    const liabilities = (liabAgg._sum.currentBalance ?? ZERO).plus(manualLiabilities);

    const dto: NetWorthDto = {
      asOf: new Date().toISOString(),
      assets: assets.toString(),
      liabilities: liabilities.toString(),
      netWorth: assets.minus(liabilities).toString(),
      currency: "USD",
    };
    if (includeSeries) dto.series = await this.netWorthSeries(userId);
    return dto;
  }

  async spendingByCategory(
    userId: string,
    start?: string,
    end?: string,
    accountId?: string,
  ): Promise<CategorySpendDto[]> {
    return this.prisma.$queryRaw<CategorySpendDto[]>`
      ${ledger(userId, start, end, accountId)}
      SELECT category,sum(amount)::text AS amount FROM ledger
      WHERE kind='expense' GROUP BY category HAVING sum(amount)<>0 ORDER BY sum(amount) DESC`;
  }

  async cashFlow(
    userId: string,
    start?: string,
    end?: string,
    accountId?: string,
  ): Promise<CashFlowPointDto[]> {
    const rows = await this.prisma.$queryRaw<CashFlowRow[]>`
      ${ledger(userId, start, end, accountId)}
      SELECT to_char(date,'YYYY-MM') AS month,
        coalesce(sum(-amount) FILTER (WHERE kind='income'),0)::text income,
        coalesce(sum(amount) FILTER (WHERE kind='expense'),0)::text outflow
      FROM ledger WHERE kind IN ('income','expense') GROUP BY 1 ORDER BY 1`;
    return rows.map((row) => ({ ...row, net: new Prisma.Decimal(row.income).minus(row.outflow).toString() }));
  }

  async report(userId: string, month = monthOf(today())) {
    if (month > monthOf(today())) throw new BadRequestException("Choose this month or an earlier month.");
    const review = await this.review(userId, month);
    const months = await this.cashFlow(userId, monthOf(review.end, -11) + "-01", review.end);
    return monthlyReport(this.prisma, userId, review, months);
  }

  async topMerchants(userId: string, start: string, end: string) {
    return this.prisma.$queryRaw<MonthReview["merchants"]>`
        ${ledger(userId, start, end)}
        SELECT merchant AS name, sum(amount)::text amount, count(distinct id)::int count
        FROM ledger WHERE kind='expense' GROUP BY 1 HAVING sum(amount)>0 ORDER BY sum(amount) DESC LIMIT 8`;
  }
  async review(
    userId: string,
    month = monthOf(today()),
    { includeFlows = false } = {},
  ): Promise<MonthReview> {
    const period = monthPeriod(month);
    const { start, end, prevStart, prevEnd } = period;
    const empty = (month: string) => ({ month, income: "0", outflow: "0", net: "0" });
    const [curr, prev, cats, old, merchants, [counts], flows] = await Promise.all([
      this.cashFlow(userId, start, end),
      this.cashFlow(userId, prevStart, prevEnd),
      this.spendingByCategory(userId, start, end),
      this.spendingByCategory(userId, prevStart, prevEnd),
      this.topMerchants(userId, start, end),
      this.prisma.$queryRaw<Array<{ transfers: number; duplicates: number; currency: number }>>`
        ${ledger(userId, start, end)}
        SELECT (count(distinct id) FILTER (WHERE kind='transfer'))::int transfers,
               (count(distinct id) FILTER (WHERE kind='duplicate'))::int duplicates,
               (count(distinct id) FILTER (WHERE kind='currency'))::int currency FROM ledger`,
      includeFlows
        ? this.prisma.$queryRaw<NonNullable<MonthReview["flows"]>>`
            ${ledger(userId, start, end)}
            SELECT kind, merchant AS name,
              (CASE WHEN kind='income' THEN -sum(amount) ELSE sum(amount) END)::text AS amount
            FROM ledger WHERE kind IN ('income','expense')
            GROUP BY kind, merchant HAVING sum(amount) <> 0
            ORDER BY abs(sum(amount)) DESC, merchant`
        : undefined,
    ]);
    const current = curr[0] ?? empty(month),
      previous = prev[0] ?? empty(prevStart.slice(0, 7));
    const categories = [...new Set([...cats, ...old].map((c) => c.category))].map((category) => ({
      category,
      amount: cats.find((c) => c.category === category)?.amount ?? "0",
      previous: old.find((c) => c.category === category)?.amount ?? "0",
    }));
    const income = new Prisma.Decimal(current.income);
    return {
      ...period,
      current,
      previous,
      categories,
      merchants,
      ...(flows && { flows }),
      hasData: !!curr.length,
      hasPrevious: !!prev.length,
      savingsRate: income.gt(0)
        ? new Prisma.Decimal(current.net).div(income).times(100).toDecimalPlaces(1).toNumber()
        : null,
      excludedTransfers: counts.transfers,
      excludedDuplicates: counts.duplicates,
      excludedCurrency: counts.currency,
    };
  }

  /**
   * Net-worth-over-time from daily balance_snapshots (assets positive, liabilities
   * negative). A cumulative sum of deltas carries each last known balance
   * forward, even on days with only a subset of accounts reporting.
   */
  private async netWorthSeries(userId: string): Promise<NonNullable<NetWorthDto["series"]>> {
    const rows = await this.prisma.$queryRaw<SeriesRow[]>`
      WITH changes AS (
        SELECT s.date, a.type IN ('credit','loan') AS debt,
        row_number() over(partition by s.account_id order by s.date)=1 AS first_entry,
        s.current-coalesce(lag(s.current) over(partition by s.account_id order by s.date),0) delta
        FROM balance_snapshots s
        JOIN accounts a ON a.id=s.account_id
        JOIN plaid_items i ON i.id=a.item_id
        WHERE i.user_id=${userId}::uuid AND NOT a.is_hidden AND a.currency='USD'
          AND a.type IN ('credit','loan','investment','depository') AND s.current IS NOT NULL
      )
      SELECT to_char(date,'YYYY-MM-DD') AS date,
        (sum(sum(CASE WHEN debt THEN -delta ELSE delta END)) over w)::text AS net_worth,
        (sum(sum(CASE WHEN debt THEN 0 ELSE delta END)) over w)::text AS assets,
        (sum(sum(CASE WHEN debt THEN delta ELSE 0 END)) over w)::text AS liabilities,
        (sum(count(*) FILTER (WHERE first_entry)) over w)::int AS accounts
      FROM changes GROUP BY date WINDOW w AS (ORDER BY date) ORDER BY date
    `;
    return rows.map((r) => ({
      date: r.date,
      netWorth: r.net_worth,
      assets: r.assets,
      liabilities: r.liabilities,
      accounts: r.accounts,
    }));
  }
}
