import { Injectable, UnauthorizedException } from "@nestjs/common";
import type { Transaction } from "plaid";
import { investmentLink } from "@fin/shared";
import { historyWindow, plusDays, today } from "../calendar";
import { CryptoService } from "../crypto/crypto.service";
import { InvestmentsSyncService } from "../investments/investments-sync.service";
import { LocalSessions } from "../local/local-session";
import { pinnedKind } from "../local/plaid-trial";
import { PlaidService } from "../plaid/plaid.service";
import { PrismaOwnerService } from "../prisma/prisma-owner.service";
import { insertBankHistory, insertTrades } from "./history-insert";
import { SyncService } from "./sync.service";

const group = () => ({
  accounts: 0,
  added: 0,
  rows: 0,
  empty: 0,
  earliest: null as string | null,
  latest: null as string | null,
});

type Window = ReturnType<typeof historyWindow> & { assertActive(): void };
type Counts = ReturnType<typeof group>;
type Selection = { id: string; investmentSyncVersion: number };

function failure(error: unknown) {
  const code = (error as { response?: { data?: { error_code?: unknown } } })?.response?.data?.error_code;
  if (code === "PRODUCT_NOT_READY") return "waiting";
  if (code === "ITEM_LOGIN_REQUIRED") return "login";
  if (code === "PRODUCTS_NOT_SUPPORTED" || code === "NO_INVESTMENT_ACCOUNTS") return "unavailable";
  return "failed";
}

/** Only the local trial's parent process can request this work. Never give
 * the CLI account identifiers, provider errors, browser tokens or raw rows. */
@Injectable()
export class TrialHistoryService {
  private running = false;
  private readonly attempts: number[] = [];

  constructor(
    private readonly db: PrismaOwnerService,
    private readonly sessions: LocalSessions,
    private readonly crypto: CryptoService,
    private readonly plaid: PlaidService,
    private readonly bank: SyncService,
    private readonly investments: InvestmentsSyncService,
  ) {}

  async run(apply: boolean, cancelled: () => boolean = () => false) {
    if (!this.plaid.trial) return { state: "unavailable" } as const;
    if (this.running) return { state: "busy" } as const;
    this.running = true;
    try {
      const lease = this.sessions.trialLease();
      const now = Date.now();
      while (this.attempts.length && this.attempts[0] <= now - 60000) this.attempts.shift();
      if (this.attempts.length >= 12 || (apply && this.attempts.length >= 6))
        return { state: "busy" } as const;
      this.attempts.push(now);
      const assertActive = () => {
        lease.assertActive();
        if (cancelled() || Date.now() - now > 8 * 60000) throw Error("Backfill stopped.");
      };
      const { userId } = lease;
      const window = { ...historyWindow(), assertActive };
      const report = {
        state: apply ? "applied" : "preview",
        start: window.start,
        end: window.end,
        connections: 0,
        checked: 0,
        waiting: 0,
        login: 0,
        unavailable: 0,
        failed: 0,
        limited: 0,
        bank: group(),
        investments: group(),
      };
      const items = await this.db.plaidItem.findMany({
        where: { userId, source: "plaid" },
        select: {
          id: true,
          investmentSyncVersion: true,
          status: true,
          createdAt: true,
          transactionsDaysRequested: true,
          accounts: { select: { id: true, plaidAccountId: true, type: true, subtype: true } },
        },
        orderBy: { createdAt: "asc" },
      });
      report.connections = items.length;
      const bankIds: string[] = [],
        investmentIds: string[] = [];
      for (const item of items) {
        assertActive();
        try {
          const investment = investmentLink(pinnedKind(item.accounts));
          const ids = investment ? investmentIds : bankIds;
          ids.push(...item.accounts.map((a) => a.id));
          if (
            !investment &&
            plusDays(today(item.createdAt), -(item.transactionsDaysRequested ?? 30)) > window.start
          )
            report.limited += item.accounts.length;
          if (item.status === "login_required") {
            report.login++;
            continue;
          }
          if (!apply) continue;
          const added = await this.fill(userId, item, window);
          if (added === undefined) report.waiting++;
          else {
            report.checked++;
            (investment ? report.investments : report.bank).added += added;
          }
        } catch (error) {
          assertActive();
          report[failure(error)]++;
        }
      }
      assertActive();
      const date = { gte: new Date(window.start), lte: new Date(window.end) };
      if (bankIds.length) {
        const rows = await this.db.transaction.groupBy({
          by: ["accountId"],
          where: { accountId: { in: bankIds }, pending: false, date },
          _count: true,
          _min: { date: true },
          _max: { date: true },
        });
        summarize(report.bank, bankIds.length, rows);
      }
      if (investmentIds.length) {
        const rows = await this.db.investmentTransaction.groupBy({
          by: ["accountId"],
          where: { accountId: { in: investmentIds }, removedAt: null, date },
          _count: true,
          _min: { date: true },
          _max: { date: true },
        });
        summarize(report.investments, investmentIds.length, rows);
      }
      assertActive();
      return report;
    } catch (e) {
      return { state: e instanceof UnauthorizedException ? "locked" : "interrupted" } as const;
    } finally {
      this.running = false;
    }
  }

  private async fill(userId: string, selection: Selection, window: Window) {
    const { id, investmentSyncVersion } = selection;
    const where = { id, userId, source: "plaid", investmentSyncVersion };
    const item = await this.db.plaidItem.findFirstOrThrow({
      where: { ...where, status: { not: "login_required" } },
      select: {
        accessTokenCiphertext: true,
        transactionsCursor: true,
        accounts: { select: { id: true, plaidAccountId: true, type: true, subtype: true } },
      },
    });
    const { accounts, ...claim } = item;
    const investment = investmentLink(pinnedKind(accounts));
    const token = this.crypto.decrypt(item.accessTokenCiphertext);
    const check = window.assertActive;
    // Read all pages before opening a transaction. A partial response never
    // publishes part of an institution, even for a multi-account bank.
    const trades = investment ? await this.investments.readTrialHistory(token, accounts, window) : undefined;
    if (investment && !trades) return;
    const entries: Transaction[] = [];
    if (!investment) {
      for (const pin of accounts) {
        check();
        const rows = await this.bank.readTrialHistory(token, pin, check);
        if (!rows) return;
        for (const row of rows) {
          if (row.date >= window.start && row.date <= window.end) entries.push(row);
        }
      }
    }
    check();
    const ids = new Map(accounts.map((a) => [a.plaidAccountId, a.id]));
    return this.db.$transaction(
      async (tx) => {
        check();
        // Serialize with normal refresh, selection changes and disconnect.
        // Re-check the pinned version and cursor under the lock, without
        // changing them or recording a fresh balance timestamp.
        await tx.$queryRaw`SELECT id FROM plaid_items WHERE id=${id}::uuid AND user_id=${userId}::uuid AND source='plaid' FOR UPDATE`;
        await tx.plaidItem.findFirstOrThrow({
          where: { ...where, ...claim, status: { not: "login_required" } },
          select: { id: true },
        });
        const added = trades
          ? await insertTrades(tx, ids, trades, check)
          : await insertBankHistory(tx, ids, entries, check);
        check();
        return added;
      },
      { timeout: 45000, maxWait: 10000 },
    );
  }
}

function summarize(
  group: Counts,
  accounts: number,
  rows: { _count: number; _min: { date: Date | null }; _max: { date: Date | null } }[],
) {
  group.accounts = accounts;
  group.empty = accounts - rows.length;
  for (const r of rows) {
    group.rows += r._count;
    const first = r._min.date?.toISOString().slice(0, 10);
    const last = r._max.date?.toISOString().slice(0, 10);
    if (first && (!group.earliest || first < group.earliest)) group.earliest = first;
    if (last && (!group.latest || last > group.latest)) group.latest = last;
  }
}
