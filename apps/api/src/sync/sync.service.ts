import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { AccountBase, Transaction, TransactionsSyncResponse } from "plaid";
import { Prisma } from "@prisma/client";
import { groupedCursors } from "./trial-cursors";
import { CryptoService } from "../crypto/crypto.service";
import { mapPlaidAccount } from "../items/account.mapper";
import { investmentLink } from "@fin/shared";
import { checkPinnedAccounts, pinnedKind, type PinnedAccount } from "../local/plaid-trial";
import { PlaidService } from "../plaid/plaid.service";
import { PrismaOwnerService } from "../prisma/prisma-owner.service";
import { mapPlaidTransaction } from "./transaction.mapper";

export interface SyncResult {
  itemId: string;
  added: number;
  modified: number;
  removed: number;
  pages: number;
  pending?: boolean;
}
export function plaidCode(error: unknown) {
  return (error as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
}

interface Batch {
  pin?: { id: string; plaidAccountId: string };
  accounts: Map<string, AccountBase>;
  changes: Map<string, Transaction>;
  deleted: Set<string>;
}

/**
 * Fetch a consistent update before opening a database transaction. Plaid
 * requires restarting from the original cursor if its data changes mid-page.
 * The cursor comparison prevents a slower worker from rewinding a newer one.
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);
  constructor(
    private readonly prisma: PrismaOwnerService,
    private readonly plaid: PlaidService,
    private readonly crypto: CryptoService,
  ) {}

  async readPages(token: string, start: string | null, pin?: PinnedAccount, check?: () => void) {
    const accountId = pin?.plaidAccountId;
    for (let attempt = 1; ; attempt++) {
      const pages: TransactionsSyncResponse[] = [];
      const seen = new Set<string>();
      let cursor = start || undefined;
      if (cursor) seen.add(cursor);
      try {
        for (;;) {
          check?.();
          if (check && pages.length >= 200) throw Error("History request limit reached.");
          const page = await this.plaid.transactionsSync(token, cursor, accountId);
          check?.();
          if (pin) {
            if (
              typeof page.has_more !== "boolean" ||
              page.added.length + page.modified.length + page.removed.length > 500
            )
              throw Error("Incomplete transaction page.");
            if (page.accounts.length) checkPinnedAccounts([pin], page.accounts);
            if (
              [...page.added, ...page.modified].some(
                (t) =>
                  t.account_id !== accountId ||
                  t.transaction_id?.startsWith("history:") ||
                  t.pending_transaction_id?.startsWith("history:"),
              ) ||
              page.removed.some(
                (t) =>
                  (t.account_id && t.account_id !== accountId) || t.transaction_id?.startsWith("history:"),
              )
            )
              throw Error("Trial account changed.");
          }
          pages.push(page);
          if (!page.has_more) return pages;
          if (!page.next_cursor || seen.has(page.next_cursor) || pages.length >= 2000)
            throw Error("Unexpected pagination state.");
          seen.add(page.next_cursor);
          cursor = page.next_cursor;
        }
      } catch (e) {
        if (attempt >= 3 || plaidCode(e) !== "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") throw e;
      }
    }
  }

  /** Replay the available log per account without moving its live cursor. */
  async readTrialHistory(token: string, pin: PinnedAccount, check: () => void) {
    if (!this.plaid.trial || investmentLink(pinnedKind([pin]))) throw Error("Invalid bank selection.");
    const pages = await this.readPages(token, null, pin, check);
    if (pages.at(-1)?.transactions_update_status !== "HISTORICAL_UPDATE_COMPLETE") return;
    const rows = new Map<string, Transaction>();
    for (const page of pages) {
      for (const row of [...page.added, ...page.modified]) {
        if (
          !row.transaction_id ||
          !/^\d{4}-\d\d-\d\d$/.test(row.date) ||
          new Date(row.date).toISOString().slice(0, 10) !== row.date ||
          typeof row.pending !== "boolean"
        )
          throw Error("Invalid bank activity.");
        rows.set(row.transaction_id, row);
      }
      for (const row of page.removed) {
        if (!row.transaction_id) throw Error("Invalid bank removal.");
        rows.delete(row.transaction_id);
      }
    }
    return [...rows.values()].filter((r) => !r.pending);
  }

  async syncItem(itemId: string, assertActive?: () => void): Promise<SyncResult> {
    const item = await this.prisma.plaidItem.findFirst({
      where: { id: itemId, source: "plaid" },
      include: { accounts: true },
    });
    if (!item) throw new NotFoundException("Linked institution not found.");
    // Selection changes increment the item version, even when both the old
    // and new accounts have null cursors. Discard pre-change network results.
    const claimWhere = {
      id: itemId,
      transactionsCursor: item.transactionsCursor,
      ...(this.plaid.trial ? { investmentSyncVersion: item.investmentSyncVersion } : {}),
    };
    try {
      if (this.plaid.trial && investmentLink(pinnedKind(item.accounts)))
        throw Error("Trial account unavailable.");
      const token = this.crypto.decrypt(item.accessTokenCiphertext);
      const streams = this.plaid.trial ? item.accounts : [undefined];
      const cursors = streams.length > 1 ? groupedCursors(item.transactionsCursor, item.accounts) : undefined;
      const batches: Batch[] = [];
      const result: SyncResult = { itemId, added: 0, modified: 0, removed: 0, pages: 0 };
      let next = item.transactionsCursor;
      // Fetch outside the transaction. No cursor advances if any account
      // returns unexpected data or a later write fails.
      for (const pin of streams) {
        const start = cursors && pin ? cursors[pin.id] : item.transactionsCursor;
        const pages = await this.readPages(token, start, pin, assertActive);
        result.pages += pages.length;
        const last = pages[pages.length - 1];
        const status = last.transactions_update_status;
        if (status === "NOT_READY" || (!last.next_cursor && status !== "HISTORICAL_UPDATE_COMPLETE")) {
          result.pending = true;
          continue;
        }
        if (cursors && pin) cursors[pin.id] = last.next_cursor;
        else next = last.next_cursor;
        const changes = new Map<string, Transaction>();
        const deleted = new Set<string>();
        const accounts = new Map<string, AccountBase>();
        if (status === "INITIAL_UPDATE_COMPLETE") result.pending = true;
        for (const page of pages) {
          for (const a of page.accounts) accounts.set(a.account_id, a);
          for (const t of [...page.added, ...page.modified]) {
            changes.set(t.transaction_id, t);
            deleted.delete(t.transaction_id);
          }
          for (const r of page.removed) {
            changes.delete(r.transaction_id);
            deleted.add(r.transaction_id);
          }
          result.added += page.added.length;
          result.modified += page.modified.length;
          result.removed += page.removed.length;
        }
        batches.push({ pin, changes, deleted, accounts });
      }
      if (!batches.length) return result;
      if (cursors) next = JSON.stringify({ version: 1, cursors });
      const saved = await this.prisma.$transaction(
        async (db) => {
          assertActive?.();
          const claim = await db.plaidItem.updateMany({
            where: claimWhere,
            data: { transactionsCursor: next, lastSyncedAt: new Date(), status: "good" },
          });
          if (!claim.count) return false;
          // A removal can omit account_id. Restrict it to the requesting
          // account so it can never delete another selected account's rows.
          for (const { pin, accounts, changes, deleted } of batches) {
            const accountIds = pin
              ? new Map([[pin.plaidAccountId, pin.id]])
              : new Map(item.accounts.map((a) => [a.plaidAccountId, a.id]));
            for (const a of accounts.values()) {
              const data = mapPlaidAccount(itemId, a);
              const where = { plaidAccountId: data.plaidAccountId, itemId };
              const update = {
                officialName: data.officialName,
                currentBalance: data.currentBalance,
                availableBalance: data.availableBalance,
                currency: data.currency,
              };
              const stored = this.plaid.trial
                ? await db.account.update({ where, data: update })
                : await db.account.upsert({ where, create: data, update });
              accountIds.set(a.account_id, stored.id);
            }
            await this.apply(db, accountIds, changes, deleted);
          }
          assertActive?.();
          return true;
        },
        { timeout: 60000, maxWait: 10000 },
      );
      if (!saved) return { itemId, added: 0, modified: 0, removed: 0, pages: result.pages };
      return result;
    } catch (e) {
      assertActive?.();
      const status = plaidCode(e) === "ITEM_LOGIN_REQUIRED" ? "login_required" : "error";
      await this.prisma.plaidItem.updateMany({ where: claimWhere, data: { status } }).catch(() => undefined);
      this.logger.error("Transaction sync failed. Status " + status);
      // pg-boss persists thrown errors. Keep credentials and row details out.
      throw new Error("Transaction sync failed. Status " + status);
    }
  }

  private async apply(
    db: Prisma.TransactionClient,
    ids: Map<string, string>,
    changes: Map<string, Transaction>,
    deleted: Set<string>,
  ) {
    const accounts = [...ids.values()];
    const records = [...changes.values()].map((t) => {
      const accountId = ids.get(t.account_id);
      if (!accountId) throw new Error("Incomplete account map.");
      return mapPlaidTransaction(accountId, t);
    });
    // Preserve user notes and categories when a pending entry settles. Migrate
    // its internal identity only when both IDs belong to the same account.
    for (const t of changes.values()) {
      if (!t.pending_transaction_id || !deleted.has(t.pending_transaction_id)) continue;
      await db.transaction.updateMany({
        where: {
          accountId: ids.get(t.account_id)!,
          pending: true,
          plaidTransactionId: t.pending_transaction_id,
        },
        data: { plaidTransactionId: t.transaction_id },
      });
    }
    for (let i = 0; i < records.length; i += 1000) {
      const chunk = records.slice(i, i + 1000);
      const existing = await db.transaction.findMany({
        where: {
          accountId: { in: accounts },
          plaidTransactionId: { in: chunk.map((r) => r.plaidTransactionId) },
        },
        select: { id: true, accountId: true, plaidTransactionId: true },
      });
      const stored = new Map(existing.map((r) => [r.plaidTransactionId, r]));
      const inserts = chunk.filter((r) => !stored.has(r.plaidTransactionId));
      if (inserts.length) await db.transaction.createMany({ data: inserts });
      for (const record of chunk) {
        const row = stored.get(record.plaidTransactionId);
        if (!row) continue;
        if (row.accountId !== record.accountId) throw new Error("Account changed unexpectedly.");
        await db.transaction.update({ where: { id: row.id, accountId: row.accountId }, data: record });
      }
    }
    const removed = [...deleted];
    for (let i = 0; i < removed.length; i += 1000) {
      await db.transaction.deleteMany({
        where: { accountId: { in: accounts }, plaidTransactionId: { in: removed.slice(i, i + 1000) } },
      });
    }
  }
}
