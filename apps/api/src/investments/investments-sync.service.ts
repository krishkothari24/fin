import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { InvestmentAccount, InvestmentTransaction, Security } from "plaid";
import { CryptoService } from "../crypto/crypto.service";
import { investmentLink } from "@fin/shared";
import { checkPinnedAccounts, pinnedKind, type PinnedAccount } from "../local/plaid-trial";
import { mapPlaidAccount } from "../items/account.mapper";
import { PlaidService } from "../plaid/plaid.service";
import { PrismaOwnerService } from "../prisma/prisma-owner.service";
import { mapPlaidHolding, mapPlaidInvestmentTransaction } from "./investment.mappers";
import { saveActivity, saveSecurities } from "./investment-store";
import { historyWindow, plusDays, today } from "../calendar";

export interface InvestmentsSyncResult {
  itemId: string;
  securities: number;
  holdings: number;
  investmentTransactions: number;
  skipped?: string;
}

type Snapshot = Awaited<ReturnType<PlaidService["investmentsHoldings"]>>;
interface History {
  accounts: Map<string, InvestmentAccount>;
  securities: Map<string, Security>;
  activity: InvestmentTransaction[];
  start: string;
  end: string;
}
const SKIPPABLE_CODES = new Set([
  "PRODUCTS_NOT_SUPPORTED",
  "NO_INVESTMENT_ACCOUNTS",
  "NO_ACCOUNTS",
  "PRODUCT_NOT_READY",
]);
function lookup(map: Map<string, string>, key: string, kind: string) {
  const id = map.get(key);
  if (!id) throw Error("Incomplete investment " + kind + " map. Prior snapshot retained.");
  return id;
}

/** Fetch the entire provider response without holding a database connection.
 * Only a complete snapshot can displace the previous version. */
@Injectable()
export class InvestmentsSyncService {
  private readonly logger = new Logger(InvestmentsSyncService.name);
  constructor(
    private readonly prisma: PrismaOwnerService,
    private readonly plaid: PlaidService,
    private readonly crypto: CryptoService,
  ) {}

  async syncItem(itemId: string, assertActive?: () => void): Promise<InvestmentsSyncResult> {
    const item = await this.prisma.plaidItem.findUnique({
      where: { id: itemId, source: "plaid" },
      select: {
        accessTokenCiphertext: true,
        investmentSyncVersion: true,
        accounts: this.plaid.trial ? { select: { plaidAccountId: true, type: true, subtype: true } } : false,
      },
    });
    if (!item) throw new NotFoundException("Investment connection not found.");
    const { accounts, ...claim } = item;
    const pins = this.plaid.trial ? accounts : undefined;
    if (this.plaid.trial && (!pins || !investmentLink(pinnedKind(pins))))
      throw Error("Trial investment accounts unavailable.");
    const token = this.crypto.decrypt(item.accessTokenCiphertext);
    let skipped: string | undefined;
    const skip = (err: unknown) => {
      const code = (err as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
      if (!code || !SKIPPABLE_CODES.has(code)) throw err;
      skipped ??= code;
      return undefined;
    };
    const snapshot = await this.readHoldings(token, pins, assertActive).catch(skip);
    const firstLink = pins && item.investmentSyncVersion === 0;
    const history = await this.history(
      token,
      skip,
      pins,
      firstLink ? historyWindow() : undefined,
      assertActive,
    );
    const empty = { itemId, securities: 0, holdings: 0, investmentTransactions: 0 };
    if (!snapshot && !history) return { ...empty, skipped };
    const result = await this.prisma.$transaction(
      async (tx) => {
        assertActive?.();
        // Claim the version read before contacting the institution. Disconnects,
        // re-links and a concurrent successful refresh invalidate older results.
        const { count } = await tx.plaidItem.updateMany({
          where: { id: itemId, source: "plaid", ...claim },
          data: { investmentSyncVersion: { increment: 1 } },
        });
        if (!count) return { ...empty, skipped: "superseded" };
        const result = await this.persist(tx, itemId, snapshot, history);
        if (snapshot) {
          await tx.plaidItem.updateMany({
            where: {
              id: itemId,
              accounts: { every: { type: "investment" } },
              status: { not: "login_required" },
            },
            data: { lastSyncedAt: new Date(), status: "good" },
          });
        }
        assertActive?.();
        return { itemId, ...result, skipped };
      },
      { timeout: 45000, maxWait: 10000 },
    );
    if (!this.plaid.trial)
      this.logger.log(
        "investments sync: " +
          result.securities +
          " securities, " +
          result.holdings +
          " holdings, " +
          result.investmentTransactions +
          " txns" +
          (result.skipped ? " (skipped: " + result.skipped + ")" : ""),
      );
    return result;
  }

  async readHoldings(token: string, pins?: PinnedAccount[], assertActive?: () => void) {
    const ids = pins?.map((a) => a.plaidAccountId);
    assertActive?.();
    const snapshot = await (ids ? this.plaid.investmentsHoldings(token, ids) : this.plaid.investmentsHoldings(token));
    assertActive?.();
    if (pins) {
      checkPinnedAccounts(pins, snapshot.accounts);
      if (snapshot.holdings.some((row) => !ids?.includes(row.account_id)))
        throw Error("Unexpected holding account.");
    }
    return snapshot;
  }

  private async history(
    token: string,
    skip: (err: unknown) => undefined,
    pins?: PinnedAccount[],
    window?: { start: string; end: string; assertActive?(): void },
    assertActive = window?.assertActive,
  ): Promise<History | undefined> {
    const end = window?.end ?? (pins ? today() : new Date().toISOString().slice(0, 10)),
      start = window?.start ?? plusDays(end, pins ? -29 : -730);
    const ids = pins?.map((a) => a.plaidAccountId);
    const result: History = { start, end, accounts: new Map(), securities: new Map(), activity: [] };
    const seen = new Set<string>();
    let total: number | undefined;
    let pages = 0;
    do {
      assertActive?.();
      if (window && ++pages > 200) throw Error("History request limit reached.");
      const offset = result.activity.length;
      // Only the first page can report a product as unavailable. If a later
      // page fails, throw so the worker retries without publishing part of it.
      const request = ids
        ? this.plaid.investmentsTransactions(token, start, end, offset, 500, ids)
        : this.plaid.investmentsTransactions(token, start, end, offset);
      const page = await (offset ? request : request.catch(skip));
      assertActive?.();
      if (!page) return;
      if (pins) {
        checkPinnedAccounts(pins, page.accounts);
        if (page.investment_transactions.some((row) => !ids?.includes(row.account_id)))
          throw Error("Unexpected investment activity account.");
      }
      total ??= page.total_investment_transactions;
      if (
        !Number.isSafeInteger(total) ||
        total < 0 ||
        (window && (total > 100000 || page.investment_transactions.length > 500)) ||
        total !== page.total_investment_transactions ||
        (offset < total && !page.investment_transactions.length) ||
        offset + page.investment_transactions.length > total
      )
        throw Error("Inconsistent investment pagination. Prior snapshot retained.");
      for (const account of page.accounts) result.accounts.set(account.account_id, account);
      for (const security of page.securities) result.securities.set(security.security_id, security);
      for (const row of page.investment_transactions) {
        if (
          !row.investment_transaction_id ||
          seen.has(row.investment_transaction_id) ||
          !/^\d{4}-\d\d-\d\d$/.test(row.date) ||
          new Date(row.date).toISOString().slice(0, 10) !== row.date ||
          row.date < start ||
          row.date > end
        )
          throw Error("Duplicate or out-of-range investment activity. Prior snapshot retained.");
        seen.add(row.investment_transaction_id);
        result.activity.push(row);
      }
    } while (result.activity.length < total);
    return result;
  }

  async readTrialHistory(
    token: string,
    pins: PinnedAccount[],
    window: { start: string; end: string; assertActive(): void },
  ) {
    if (!this.plaid.trial) throw Error("Invalid investment selection.");
    return this.readAccountHistory(token, pins, window);
  }

  async readAccountHistory(
    token: string,
    pins: PinnedAccount[],
    window: { start: string; end: string; assertActive(): void },
  ) {
    if (!investmentLink(pinnedKind(pins))) throw Error("Invalid investment selection.");
    return this.history(
      token,
      (err) => {
        throw err;
      },
      pins,
      window,
    );
  }

  private async persist(
    tx: Prisma.TransactionClient,
    itemId: string,
    snapshot?: Snapshot,
    history?: History,
  ) {
    // Prefer current holdings values to balances repeated on history pages.
    const accounts = new Map(history?.accounts),
      securities = new Map(history?.securities);
    for (const a of snapshot?.accounts ?? []) accounts.set(a.account_id, a);
    for (const s of snapshot?.securities ?? []) securities.set(s.security_id, s);
    if (this.plaid.trial) {
      const used = new Set([
        ...(snapshot?.holdings ?? []).map((row) => row.security_id),
        ...(history?.activity ?? []).map((row) => row.security_id),
      ]);
      for (const key of securities.keys()) if (!used.has(key)) securities.delete(key);
    }
    const accountMap = new Map<string, string>();
    for (const account of accounts.values()) {
      if (account.type !== "investment") continue;
      const data = mapPlaidAccount(itemId, account);
      const where = { plaidAccountId: data.plaidAccountId, itemId };
      const select = { id: true, plaidAccountId: true, type: true };
      const update = {
        officialName: data.officialName,
        currentBalance: data.currentBalance,
        availableBalance: data.availableBalance,
        currency: data.currency,
      };
      const row = this.plaid.trial
        ? await tx.account.update({ where, select, data: update })
        : await tx.account.upsert({
            where,
            select,
            create: data,
            update: { ...update, subtype: data.subtype },
          });
      if (row.type !== "investment") throw Error("Investment account type mismatch.");
      accountMap.set(row.plaidAccountId, row.id);
    }
    const securityMap = await saveSecurities(tx, [...securities.values()]);
    const securityId = (key: string) => lookup(securityMap, key, "security");
    const accountId = (key: string) => lookup(accountMap, key, "account");
    if (snapshot) {
      const covered = new Set(
        snapshot.accounts.filter((a) => a.type === "investment").map((a) => a.account_id),
      );
      const positions = snapshot.holdings.map((row) => {
        if (!covered.has(row.account_id)) throw Error("Holding outside the returned account set.");
        return mapPlaidHolding(accountId(row.account_id), securityId(row.security_id), row);
      });
      await tx.holding.deleteMany({ where: { accountId: { in: [...covered].map(accountId) } } });
      if (positions.length) await tx.holding.createMany({ data: positions });
    }
    if (history) {
      const covered = new Set(
        [...history.accounts.values()].filter((a) => a.type === "investment").map((a) => a.account_id),
      );
      const records = history.activity.map((row) => {
        if (!covered.has(row.account_id))
          throw Error("Investment activity outside the returned account set.");
        return mapPlaidInvestmentTransaction(
          accountId(row.account_id),
          row.security_id ? securityId(row.security_id) : null,
          row,
        );
      });
      await saveActivity(tx, [...covered].map(accountId), history.start, history.end, records);
    }
    return {
      securities: securityMap.size,
      holdings: snapshot?.holdings.length ?? 0,
      investmentTransactions: history?.activity.length ?? 0,
    };
  }
}
