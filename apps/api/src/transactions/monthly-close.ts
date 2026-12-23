import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { IsIn, IsOptional, IsUUID, Matches } from "class-validator";
import {
  MONTHLY_CLOSE_ACTIONS,
  type CloseReceipt,
  type HistoryRange,
  type MonthlyClose,
  type MonthlyCloseDecision,
} from "@fin/shared";
import { ledger } from "../aggregations/ledger";
import { monthOf, monthPeriod, today } from "../calendar";
import { refreshImportedRecurring } from "../imports/recurring";
import { fingerprint } from "../imports/parse";
import { gaps, lengthInDays, readPeriods } from "../imports/statement-periods";
import { PrismaService } from "../prisma/prisma.service";
import { ReconciliationService, StatementQuery } from "./reconciliation";

export class CloseDecision
  extends StatementQuery
  implements MonthlyCloseDecision
{
  @IsIn(MONTHLY_CLOSE_ACTIONS) action!: MonthlyCloseDecision["action"];
  @IsUUID() id!: string;
  @Matches(/^[a-f0-9]{64}$/) confirmation!: string;
  @IsOptional() @IsUUID() keptId?: string;
}

type DuplicateRow = CloseReceipt & {
  merchantKey: string;
  duplicate: boolean;
  duplicateOfId: string | null;
  reviewedDuplicate: string | null;
};

function receipt(row: DuplicateRow): CloseReceipt {
  const {
    merchantKey: _merchant,
    duplicate: _duplicate,
    duplicateOfId: _kept,
    reviewedDuplicate: _reviewed,
    ...visible
  } = row;
  return visible;
}

function groupFingerprint(rows: DuplicateRow[]) {
  return fingerprint(
    rows.map(({ id, date, amount, description, merchantKey, time }) => [
      id,
      date,
      amount,
      description,
      merchantKey,
      time,
    ]),
  );
}

@Injectable()
export class MonthlyCloseService {
  constructor(
    private readonly db: PrismaService,
    private readonly reconciliation: ReconciliationService,
  ) {}

  private range(month: string) {
    if (month > monthOf(today()))
      throw new BadRequestException("Choose this month or an earlier month.");
    const { start, end } = monthPeriod(month);
    return { start, end };
  }

  async list(userId: string, month: string): Promise<MonthlyClose> {
    const range = this.range(month);
    const [accounts, transfers, duplicates] = await Promise.all([
      this.db.account.findMany({
        where: {
          item: { userId },
          isHidden: false,
          currency: "USD",
          type: { in: ["depository", "credit"] },
        },
        select: {
          id: true,
          name: true,
          statementPeriods: true,
          item: { select: { source: true } },
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
      this.reconciliation.closeTransfers(userId, range),
      this.duplicates(userId, range),
    ]);
    return {
      ...range,
      statements: accounts.map((account) => {
        const uncovered = gaps(
          range,
          readPeriods(account.statementPeriods, range),
        );
        return {
          accountId: account.id,
          account: account.name,
          source: account.item.source,
          uncovered,
          missingDays: uncovered.reduce(
            (days, period) => days + lengthInDays(period),
            0,
          ),
        };
      }),
      ...transfers,
      ...duplicates,
    };
  }

  private async duplicates(
    userId: string,
    range: HistoryRange,
  ): Promise<Pick<MonthlyClose, "duplicates" | "excluded">> {
    const rows = await this.db.$queryRaw<DuplicateRow[]>`
      ${ledger(userId, range.start, range.end)}, receipts AS (
        SELECT DISTINCT l.id, l.account_id AS "accountId", l.account_name AS account, l.date::text AS date,
          l.name AS description, l.original_amount::text AS amount, l.purchase_time AS time,
          lower(trim(l.merchant)) AS "merchantKey", l.duplicate,
          CASE WHEN i.source='sample' THEN 'sample'
               WHEN i.source='import' OR t.plaid_transaction_id LIKE 'history:%' THEN 'import'
               ELSE 'bank' END AS source,
          d.duplicate_of_id AS "duplicateOfId", d.reviewed_duplicate AS "reviewedDuplicate",
          EXISTS (SELECT 1 FROM transaction_details x WHERE x.duplicate_of_id=l.id) AS "supportsDuplicate"
        FROM ledger l JOIN transactions t ON t.id=l.id JOIN accounts a ON a.id=l.account_id
        JOIN plaid_items i ON i.id=a.item_id LEFT JOIN transaction_details d ON d.transaction_id=l.id
        WHERE l.currency='USD' AND l.original_amount<>0 AND l.account_type IN ('depository','credit')
          AND (l.kind IN ('income','expense','duplicate') OR d.duplicate_of_id IS NOT NULL)
      ), possible AS (
        SELECT *, count(*) FILTER (WHERE NOT duplicate) OVER (
          PARTITION BY "accountId",date,amount,"merchantKey"
        ) AS "matches" FROM receipts
      )
      SELECT id,"accountId",account,date,description,amount,time,"merchantKey",duplicate,
        source,"duplicateOfId","reviewedDuplicate","supportsDuplicate"
      FROM possible WHERE "matches">1 OR "duplicateOfId" IS NOT NULL
      ORDER BY date DESC,id`;
    const byKey = new Map<string, DuplicateRow[]>();
    const excluded: MonthlyClose["excluded"] = [];
    for (const row of rows) {
      if (row.duplicateOfId) {
        excluded.push({
          row: receipt(row),
          keptId: row.duplicateOfId,
          confirmation: fingerprint([
            row.id,
            row.duplicateOfId,
            row.date,
            row.amount,
            row.merchantKey,
          ]),
          active: row.duplicate,
        });
      }
      if (!row.duplicate) {
        const key = JSON.stringify([
          row.accountId,
          row.date,
          row.amount,
          row.merchantKey,
        ]);
        const group = byKey.get(key) ?? [];
        group.push(row);
        byKey.set(key, group);
      }
    }
    return {
      duplicates: [...byKey.values()]
        .filter((group) => group.length > 1)
        .map((group) => {
          const confirmation = groupFingerprint(group);
          return {
            rows: group.map(receipt),
            confirmation,
            reviewed: group.some(
              (row) => row.reviewedDuplicate === confirmation,
            ),
          };
        }),
      excluded,
    };
  }

  private async lock(userId: string, ids: string[]) {
    const owned = await this.db.$queryRaw<{ id: string }[]>`
      SELECT t.id FROM transactions t JOIN accounts a ON a.id=t.account_id JOIN plaid_items i ON i.id=a.item_id
      WHERE t.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
        AND i.user_id=${userId}::uuid AND NOT a.is_hidden
      ORDER BY t.id FOR UPDATE OF t`;
    if (owned.length !== ids.length) this.changed();
  }

  private changed(): never {
    throw new ConflictException(
      "The source records changed. Review the refreshed entries before approving.",
    );
  }

  async decide(
    userId: string,
    { month, action, id, confirmation, keptId }: CloseDecision,
  ) {
    const range = this.range(month);
    if (action === "review-unmatched" || action === "reopen-unmatched") {
      await this.lock(userId, [id]);
      const { unmatched } = await this.reconciliation.closeTransfers(
        userId,
        range,
      );
      const item = unmatched.find(
        (entry) => entry.row.id === id && entry.confirmation === confirmation,
      );
      if (!item || item.reviewed !== (action === "reopen-unmatched"))
        this.changed();
      const reviewedUnmatched =
        action === "review-unmatched" ? confirmation : null;
      await this.db.transactionDetail.upsert({
        where: { transactionId: id },
        create: { transactionId: id, reviewedUnmatched },
        update: { reviewedUnmatched },
      });
      return;
    }

    if (action === "restore") {
      await this.lock(userId, [id]);
      const { excluded } = await this.duplicates(userId, range);
      const item = excluded.find(
        (entry) => entry.row.id === id && entry.confirmation === confirmation,
      );
      if (!item) this.changed();
      await this.db.transactionDetail.update({
        where: { transactionId: id },
        data: { duplicateOfId: null },
      });
      await refreshImportedRecurring(this.db, userId, item.row.accountId);
      return;
    }

    const findGroup = async () => {
      const { duplicates } = await this.duplicates(userId, range);
      return duplicates.find(
        (group) =>
          group.confirmation === confirmation &&
          group.rows.some((row) => row.id === id),
      );
    };
    const preview = await findGroup();
    if (!preview) this.changed();
    await this.lock(
      userId,
      preview.rows.map((row) => row.id),
    );
    const group = await findGroup();
    if (!group || group.reviewed !== (action === "reopen-group"))
      this.changed();
    if (action === "exclude") {
      const selected = group.rows.find((row) => row.id === id);
      if (
        !selected ||
        selected.supportsDuplicate ||
        !keptId ||
        keptId === id ||
        !group.rows.some((row) => row.id === keptId)
      )
        throw new BadRequestException(
          "Choose two matching records. A record kept by a previous decision must stay included.",
        );
      await this.db.transactionDetail.upsert({
        where: { transactionId: id },
        create: { transactionId: id, duplicateOfId: keptId },
        update: { duplicateOfId: keptId },
      });
      await refreshImportedRecurring(this.db, userId, selected.accountId);
      return;
    }

    if (action === "reopen-group") {
      await this.db.transactionDetail.updateMany({
        where: {
          transactionId: { in: group.rows.map((row) => row.id) },
          reviewedDuplicate: confirmation,
        },
        data: { reviewedDuplicate: null },
      });
    } else {
      const leader = group.rows[0].id;
      await this.db.transactionDetail.upsert({
        where: { transactionId: leader },
        create: { transactionId: leader, reviewedDuplicate: confirmation },
        update: { reviewedDuplicate: confirmation },
      });
    }
  }
}
