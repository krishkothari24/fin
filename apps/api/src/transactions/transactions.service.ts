import { refreshImportedRecurring } from "../imports/recurring";
import { assertRange, ledger } from "../aggregations/ledger";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PLAID_PRIMARY_CATEGORIES, MerchantRuleDto, TransactionDto, TransactionsPage } from "@fin/shared";
import { PrismaService } from "../prisma/prisma.service";
import { toTransactionDto } from "./transaction.dto";
import { ListTransactionsQuery } from "./dto/list-transactions.query";
import { UpdateTransactionDetailDto } from "./dto/update-transaction-detail.dto";
import { SetTransactionSplitsDto } from "./dto/set-transaction-splits.dto";

const INCLUDE = { detail: true, splits: true } as const;

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Filtered, paginated transactions for the user, newest first. */
  async list(userId: string, q: ListTransactionsQuery): Promise<TransactionsPage> {
    if (q.report || q.category) return this.reportLines(userId, q);
    if (q.merchant)
      throw new BadRequestException("Choose a spending or income report to filter by exact merchant.");
    const where = this.buildWhere(userId, q);

    const total = await this.prisma.transaction.count({ where });
    const rows = await this.prisma.transaction.findMany({
      where,
      include: INCLUDE,
      orderBy: [{ date: "desc" }, { id: "desc" }],
      take: q.limit,
      skip: q.offset,
    });

    return {
      transactions: await this.annotate(userId, rows),
      total,
      limit: q.limit,
      offset: q.offset,
    };
  }

  async rules(userId: string): Promise<MerchantRuleDto[]> {
    const rows = await this.prisma.merchantRule.findMany({
      where: { account: { item: { userId } } },
      include: { account: { select: { name: true } } },
      orderBy: [{ merchant: "asc" }, { accountId: "asc" }],
    });
    return rows.map(({ id, accountId, account, merchant, category }) => ({
      id,
      accountId,
      accountName: account.name,
      merchant,
      category,
    }));
  }

  async removeRule(userId: string, id: string) {
    const rule = await this.prisma.merchantRule.findFirst({ where: { id, account: { item: { userId } } } });
    if (!rule) throw new NotFoundException("Rule not found");
    await this.prisma.merchantRule.delete({ where: { id } });
    await refreshImportedRecurring(this.prisma, userId, rule.accountId);
    return { removed: true };
  }

  private async annotate(userId: string, rows: Prisma.TransactionGetPayload<{ include: typeof INCLUDE }>[]) {
    if (!rows.length) return [];
    const rules = await this.prisma.merchantRule.findMany({
      where: {
        account: { item: { userId } },
        accountId: { in: [...new Set(rows.map((r) => r.accountId))] },
        merchant: { in: rows.map((r) => r.merchantName ?? r.name) },
      },
    });
    const byMerchant = new Map(rules.map((r) => [r.accountId + r.merchant, r.category]));
    return rows.map((t) =>
      toTransactionDto(t, byMerchant.get(t.accountId + (t.merchantName ?? t.name)) ?? null),
    );
  }

  // Group by transaction *after* applying the report filters. A mixed
  // purchase counts once and only its applicable splits enter the report.
  private async reportLines(userId: string, q: ListTransactionsQuery): Promise<TransactionsPage> {
    if (q.report && (q.id || q.tags || q.pending !== undefined))
      throw new BadRequestException("Report rows cannot also filter by ID, tags or pending status.");
    const search = q.search?.toLowerCase();
    const filters: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (q.report === "uncategorized")
      filters.push(Prisma.sql`category='UNCATEGORIZED' AND kind IN ('income','expense')`);
    else if (q.report === "pending") filters.push(Prisma.sql`pending`);
    else if (q.report) filters.push(Prisma.sql`kind=${q.report}`);
    if (q.id) filters.push(Prisma.sql`id=${q.id}::uuid`);
    if (q.tags?.length) filters.push(Prisma.sql`tags && ARRAY[${Prisma.join(q.tags)}]::text[]`);
    if (q.pending !== undefined) filters.push(Prisma.sql`pending=${q.pending}`);
    const page = await this.prisma.$queryRaw<
      Array<{ id: string | null; matched: string | null; total: number; net: string }>
    >`
      ${ledger(userId, q.startDate, q.endDate, q.accountId, { register: !q.report, allowPending: q.report === "pending" })}, matches AS (
        SELECT id,date,sum(amount) matched FROM ledger
        WHERE ${Prisma.join(filters, " AND ")}
          AND (${q.category ?? null}::text IS NULL OR category=${q.category ?? null})
          AND (${q.merchant ?? null}::text IS NULL OR merchant=${q.merchant ?? null})
          AND (${search ?? null}::text IS NULL OR strpos(lower(merchant),${search ?? null})>0
                OR strpos(lower(name),${search ?? null})>0 OR strpos(lower(note),${search ?? null})>0
                OR ${q.search ?? null}=ANY(tags))
        GROUP BY id,date
      ), totals AS (
        SELECT count(*)::int total,coalesce(sum(matched),0)::text net FROM matches
      )
      SELECT m.id,m.matched::text AS matched,t.total,t.net FROM totals t
      LEFT JOIN (SELECT * FROM matches ORDER BY date DESC,id DESC LIMIT ${q.limit} OFFSET ${q.offset}) m ON true
      ORDER BY m.date DESC,m.id DESC`;
    const matched = new Map(
      page.flatMap((row) => (row.id && row.matched ? [[row.id, row.matched] as const] : [])),
    );
    const rows = await this.prisma.transaction.findMany({
      where: { id: { in: [...matched.keys()] }, account: { item: { userId } } },
      include: INCLUDE,
      orderBy: [{ date: "desc" }, { id: "desc" }],
    });
    const net = new Prisma.Decimal(page[0].net);
    const txs = await this.annotate(userId, rows);
    return {
      transactions: q.report ? txs.map((t) => ({ ...t, matchedAmount: matched.get(t.id) })) : txs,
      total: page[0].total,
      reportTotal:
        q.report === "income"
          ? net.negated().toString()
          : q.report === "expense"
            ? net.toString()
            : undefined,
      limit: q.limit,
      offset: q.offset,
    };
  }

  /** Set note / category override / tags. Upserts the 1:1 detail row (created lazily). */
  async updateDetail(userId: string, id: string, dto: UpdateTransactionDetailDto): Promise<TransactionDto> {
    const txn = await this.findOwned(userId, id);

    if (dto.useMerchantRule) {
      const category = dto.categoryOverride;
      const merchant = txn.merchantName ?? txn.name;
      if (
        !category ||
        !(PLAID_PRIMARY_CATEGORIES as readonly string[]).includes(category) ||
        !merchant.trim() ||
        merchant.length > 500
      ) {
        throw new BadRequestException("Choose a supported category and merchant for this rule.");
      }
      const accountId = txn.accountId;
      await this.prisma.merchantRule.upsert({
        where: { accountId_merchant: { accountId, merchant } },
        create: { accountId, merchant, category },
        update: { category },
      });
    }
    // Saving a merchant rule replaces only the selected row's own override.
    // Other manually edited transactions and all explicit splits take priority.
    const category = dto.useMerchantRule ? null : dto.categoryOverride;
    const data: Prisma.TransactionDetailUncheckedUpdateInput = {};
    if (dto.note !== undefined) data.note = dto.note;
    if (category !== undefined) data.categoryOverride = category;
    if (dto.tags !== undefined) data.tags = dto.tags ?? [];

    await this.prisma.transactionDetail.upsert({
      where: { transactionId: id },
      create: {
        transactionId: id,
        note: dto.note ?? null,
        categoryOverride: category ?? null,
        tags: dto.tags ?? [],
      },
      update: data,
    });

    if (dto.categoryOverride !== undefined)
      await refreshImportedRecurring(this.prisma, userId, txn.accountId);
    return this.getOne(userId, id);
  }

  /** Replace the full set of splits. Amounts must sum exactly to the transaction's amount. */
  async setSplits(userId: string, id: string, dto: SetTransactionSplitsDto): Promise<TransactionDto> {
    const txn = await this.findOwned(userId, id);

    const sum = dto.splits.reduce((s, line) => s.plus(line.amount), new Prisma.Decimal(0));
    if (!sum.equals(txn.amount)) {
      throw new BadRequestException(
        `Split amounts (${sum.toString()}) must sum to the transaction amount (${txn.amount.toString()})`,
      );
    }

    await this.prisma.$transaction([
      this.prisma.transactionSplit.deleteMany({ where: { transactionId: id } }),
      this.prisma.transactionSplit.createMany({
        data: dto.splits.map((line) => ({
          transactionId: id,
          amount: new Prisma.Decimal(line.amount),
          categoryOverride: line.category ?? null,
          note: line.note ?? null,
        })),
      }),
    ]);

    await refreshImportedRecurring(this.prisma, userId, txn.accountId);
    return this.getOne(userId, id);
  }

  /** Clear all splits — back to unsplit. */
  async clearSplits(userId: string, id: string): Promise<TransactionDto> {
    const txn = await this.findOwned(userId, id);
    await this.prisma.transactionSplit.deleteMany({ where: { transactionId: id } });
    await refreshImportedRecurring(this.prisma, userId, txn.accountId);
    return this.getOne(userId, id);
  }

  private async getOne(userId: string, id: string): Promise<TransactionDto> {
    const row = await this.prisma.transaction.findUniqueOrThrow({ where: { id }, include: INCLUDE });
    return (await this.annotate(userId, [row]))[0];
  }

  /** Ownership check via the account -> item -> user chain (same as buildWhere). */
  private async findOwned(userId: string, id: string) {
    const txn = await this.prisma.transaction.findFirst({ where: { id, account: { item: { userId } } } });
    if (!txn) throw new NotFoundException("Transaction not found");
    return txn;
  }

  private buildWhere(userId: string, q: ListTransactionsQuery): Prisma.TransactionWhereInput {
    assertRange(q.startDate, q.endDate);
    const date: Prisma.DateTimeFilter = {};
    if (q.startDate) date.gte = new Date(`${q.startDate}T00:00:00.000Z`);
    if (q.endDate) date.lte = new Date(`${q.endDate}T00:00:00.000Z`);

    const and: Prisma.TransactionWhereInput[] = [
      { account: { item: { userId }, ...(q.accountId ? { id: q.accountId } : {}) } },
    ];
    if (q.id) and.push({ id: q.id });
    if (q.startDate || q.endDate) and.push({ date });
    if (q.pending !== undefined) and.push({ pending: q.pending });
    if (q.search) {
      const term = q.search.replace(/[\\%_]/g, "\\$&");
      and.push({
        OR: [
          { detail: { note: { contains: term, mode: "insensitive" } } },
          { detail: { tags: { has: q.search } } },
          { name: { contains: term, mode: "insensitive" } },
          { merchantName: { contains: term, mode: "insensitive" } },
        ],
      });
    }
    if (q.tags?.length) and.push({ detail: { tags: { hasSome: q.tags } } });

    return { AND: and };
  }
}
