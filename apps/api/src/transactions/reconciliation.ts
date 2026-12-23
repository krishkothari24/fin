import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import type { HistoryRange, MonthlyStatement, TransferAction, TransferReview } from "@fin/shared";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsUUID, Matches, Max, Min, ValidateIf } from "class-validator";
import { historyWindow, monthPeriod, plusDays, today } from "../calendar";
import { ledger } from "../aggregations/ledger";
import { refreshImportedRecurring } from "../imports/recurring";
import { fingerprint } from "../imports/parse";
import { PrismaService } from "../prisma/prisma.service";
import { dismissalKey, matchTransfers, reviewSide, type TransferEntry } from "./transfer-matching";

const validMonth = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
export class StatementQuery {
  @Matches(validMonth) month!: string;
}
export class ReviewQuery {
  @IsOptional() @Matches(validMonth) month?: string;
  @IsIn(["pending", "dismissed"]) view: "pending" | "dismissed" = "pending";
  @Type(() => Number) @IsInt() @Min(1) @Max(100000) page = 1;
}
export class ConfirmTransfer extends StatementQuery {
  @IsUUID() out!: string;
  @IsUUID() incoming!: string;
  @Matches(/^[a-f0-9]{64}$/) confirmation!: string;
  @ValidateIf((_obj, value) => value !== undefined)
  @IsIn(["confirm", "dismiss", "restore"])
  action?: TransferAction;
}

interface StatementRow {
  date: string;
  authorized: string | null;
  time: string | null;
  account: string;
  institution: string | null;
  description: string;
  merchant: string;
  category: string;
  kind: "income" | "expense" | "transfer" | "currency" | "duplicate";
  amount: string;
  currency: string | null;
  note: string | null;
  splitNote: string | null;
  tags: string[] | null;
  id: string;
  income: string;
  spending: string;
  net: string;
}

function textCell(value: string | null) {
  let safe = value ?? "";
  // Spreadsheet consumers can evaluate even a quoted CSV cell. Escape all
  // external text, while leaving SQL-computed numeric columns numeric.
  if (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(safe) || /^[\t\r\n]/.test(safe)) safe = "'" + safe;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function statementFile(month: string, rows: StatementRow[]): MonthlyStatement {
  const header =
    "Posted Date,Authorized Date,Time,Institution,Account,Description,Merchant,Category,Kind,Currency,Amount,Income USD,Spending USD,Net USD,Note,Split note,Tags,Transaction ID";
  const lines = rows.map((r) =>
    [
      ...[
        r.date,
        r.authorized,
        r.time,
        r.institution,
        r.account,
        r.description,
        r.merchant,
        r.category,
        r.kind,
        r.currency,
      ].map(textCell),
      r.amount,
      r.income,
      r.spending,
      r.net,
      ...[r.note, r.splitNote, r.tags?.join(" | ") ?? null, r.id].map(textCell),
    ].join(","),
  );
  return { month, rows: rows.length, csv: [header, ...lines, ""].join("\r\n") };
}

@Injectable()
export class ReconciliationService {
  constructor(private readonly db: PrismaService) {}

  async statement(userId: string, month: string) {
    const { start, end } = monthPeriod(month);
    const rows = await this.db.$queryRaw<StatementRow[]>`
      ${ledger(userId, start, end)}
      SELECT date::text AS date, authorized_date::text AS authorized, purchase_time AS time,
             institution_name AS institution,account_name AS account,name AS description,merchant,category,kind,currency,
             (-amount)::text AS amount,
             (CASE WHEN kind='income' THEN -amount ELSE 0 END)::text AS income,
             (CASE WHEN kind='expense' THEN amount ELSE 0 END)::text AS spending,
             (CASE WHEN kind IN ('income','expense') THEN -amount ELSE 0 END)::text AS net,
             note,split_note AS "splitNote",tags,id
      FROM ledger ORDER BY date,id,split_id LIMIT 50001`;
    if (rows.length > 50000)
      throw new BadRequestException("This month exceeds the 50,000-line download limit.");
    return statementFile(month, rows);
  }

  private async entries(userId: string, { start, end }: HistoryRange) {
    const now = today();
    if (start > now) return [];
    // Check the full three days on both sides of a boundary candidate.
    const from = plusDays(start, -6),
      through = [plusDays(end, 6), now].sort()[0];
    return this.db.$queryRaw<TransferEntry[]>`
      ${ledger(userId, from, through)}
      SELECT l.id, l.account_id AS "accountId",l.account_name AS account,l.account_type AS "accountType",
             l.date::text AS date,l.name AS description,l.category,l.kind,l.amount::text AS amount,
             d.dismissed_transfer AS "dismissedTransfer", d.reviewed_unmatched AS "reviewedUnmatched", l.customized AS blocked
      FROM ledger l
      JOIN accounts a ON a.id=l.account_id
      LEFT JOIN transaction_details d ON d.transaction_id=l.id
      WHERE l.currency='USD' AND a.currency='USD'
        AND (l.kind='transfer' OR (l.kind<>'duplicate' AND NOT l.customized AND l.category IN ('OTHER','UNCATEGORIZED','LOAN_PAYMENTS')))
        AND ((l.account_type='depository' AND l.amount<>0) OR (l.account_type='credit' AND l.amount<0))
        AND NOT EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id=l.id)
      UNION ALL
      SELECT t.id, a.id, a.name, a.type, t.date::text, t.name,
             CASE WHEN t.amount>0 THEN 'TRANSFER_OUT' ELSE 'TRANSFER_IN' END, 'transfer', t.amount::text, NULL, NULL, false
      FROM investment_transactions t JOIN accounts a ON a.id=t.account_id JOIN plaid_items i ON i.id=a.item_id
      WHERE i.user_id=${userId}::uuid AND a.type='investment' AND NOT a.is_hidden
        AND t.removed_at IS NULL AND t.date BETWEEN ${from}::date AND ${through}::date
        AND a.currency='USD' AND t.currency='USD' AND t.type='cash' AND t.security_id IS NULL
        AND ((t.amount<0 AND t.subtype IN ('deposit','contribution')) OR (t.amount>0 AND t.subtype='withdrawal'))`;
  }

  private async matches(userId: string, range: HistoryRange) {
    return matchTransfers(await this.entries(userId, range), range.start, range.end);
  }

  async closeTransfers(userId: string, range: HistoryRange) {
    const rows = await this.entries(userId, range);
    const matches = matchTransfers(rows, range.start, range.end, true);
    const paired = new Set(matches.flatMap((pair) => [pair.out.id, pair.incoming.id]));
    const unmatched = rows
      .filter((row) => row.kind === "transfer" && row.accountType !== "investment" &&
        row.date >= range.start && row.date <= range.end && !paired.has(row.id))
      .map(({ dismissedTransfer: _dismissed, reviewedUnmatched, blocked: _blocked, ...row }) => {
        const { account: _name, ...identity } = row;
        const confirmation = fingerprint(identity);
        return { row, confirmation, reviewed: confirmation === reviewedUnmatched };
      })
      .sort((a, b) => b.row.date.localeCompare(a.row.date) || a.row.id.localeCompare(b.row.id));
    return { pairs: matches.filter((p) => !p.dismissed && (p.out.kind !== "transfer" || p.incoming.kind !== "transfer")), unmatched };
  }

  async candidates(userId: string, month: string) {
    return (await this.matches(userId, monthPeriod(month))).filter((p) => !p.dismissed);
  }

  async review(userId: string, query: ReviewQuery): Promise<TransferReview> {
    const { start, end } = query.month ? monthPeriod(query.month) : historyWindow();
    const all = await this.matches(userId, { start, end });
    const size = 6;
    const dismissed = all.filter((p) => p.dismissed).length;
    const selected = all.filter((p) => p.dismissed === (query.view === "dismissed"));
    const pages = Math.max(1, Math.ceil(selected.length / size));
    const page = Math.min(query.page, pages);
    return {
      start,
      end,
      page,
      pages,
      pending: all.length - dismissed,
      dismissed,
      matches: selected.slice((page - 1) * size, page * size),
    };
  }

  async mark(userId: string, input: ConfirmTransfer) {
    const { month, out, incoming, confirmation, action = "confirm" } = input;
    // Both source records must still exist under this user. Lock in stable
    // order and repeat the matcher, including decisions and new competitors.
    await this.db.$queryRaw`
      SELECT t.id FROM transactions t JOIN accounts a ON a.id=t.account_id JOIN plaid_items i ON i.id=a.item_id
      WHERE t.id IN (${out}::uuid,${incoming}::uuid) AND i.user_id=${userId}::uuid
      ORDER BY t.id FOR UPDATE OF t`;
    await this.db.$queryRaw`
      SELECT t.id FROM investment_transactions t JOIN accounts a ON a.id=t.account_id JOIN plaid_items i ON i.id=a.item_id
      WHERE t.id IN (${out}::uuid,${incoming}::uuid) AND i.user_id=${userId}::uuid
      ORDER BY t.id FOR UPDATE OF t`;
    const pair = (await this.matches(userId, monthPeriod(month))).find(
      (p) => p.out.id === out && p.incoming.id === incoming && p.confirmation === confirmation,
    );
    if (!pair || pair.dismissed !== (action === "restore"))
      throw new ConflictException("This match has changed. Refresh and review it again.");
    if (action !== "confirm") {
      const transactionId = reviewSide(pair).id;
      const dismissedTransfer = action === "dismiss" ? dismissalKey(pair) : null;
      await this.db.transactionDetail.upsert({
        where: { transactionId, categoryOverride: null },
        create: { transactionId, dismissedTransfer },
        update: { dismissedTransfer },
      });
      return { changed: 0 };
    }
    const payment = pair.incoming.accountType === "credit";
    const changed = [pair.out, pair.incoming]
      .filter((r) => r.kind !== "transfer")
      .sort((a, b) => a.accountId.localeCompare(b.accountId));
    for (const row of changed) {
      const categoryOverride = payment
        ? "CREDIT_CARD_PAYMENT"
        : row.id === out
          ? "TRANSFER_OUT"
          : "TRANSFER_IN";
      await this.db.transactionDetail.upsert({
        where: { transactionId: row.id, categoryOverride: null },
        create: { transactionId: row.id, categoryOverride },
        update: { categoryOverride, dismissedTransfer: null },
      });
      await refreshImportedRecurring(this.db, userId, row.accountId);
    }
    return { changed: changed.length };
  }
}
