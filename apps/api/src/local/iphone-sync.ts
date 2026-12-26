import {
  Body, ConflictException, Controller, Headers, HttpCode, NotFoundException,
  OnModuleDestroy, Post, ServiceUnavailableException, UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Throttle } from "@nestjs/throttler";
import { IsOptional, IsString, IsUUID, Matches, MaxLength } from "class-validator";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Public } from "../auth/public.decorator";
import { SkipUserContext } from "../auth/skip-user-context.decorator";
import { historyWindow, plusDays } from "../calendar";
import { InvestmentsSyncService } from "../investments/investments-sync.service";
import { mapPlaidHolding, mapPlaidInvestmentTransaction, mapPlaidSecurity } from "../investments/investment.mappers";
import { CryptoService } from "../crypto/crypto.service";
import { mapPlaidAccount } from "../items/account.mapper";
import { PlaidService } from "../plaid/plaid.service";
import { PrismaService } from "../prisma/prisma.service";
import { plaidCode, SyncService } from "../sync/sync.service";
import { mapPlaidTransaction } from "../sync/transaction.mapper";
import { PERSONAL_ID } from "./identity";
import { LocalSessions } from "./local-session";
import { checkPinnedAccounts } from "./plaid-trial";

class PairCode {
  @Matches(/^[a-f0-9]{64}$/) code!: string;
}

class SyncAccount {
  @IsUUID() accountId!: string;
  @IsOptional() @IsString() @MaxLength(2048) cursor?: string | null;
}

class SyncInvestmentAccount {
  @IsUUID() accountId!: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) through?: string;
}

type Grant = { owner: string; digest: Buffer };
const fingerprint = (value: string) => createHash("sha256").update(value).digest();
const bankTypes = ["depository", "credit"];

/**
 * A phone borrows the unlocked Mac's verified Plaid connections. A pairing
 * credential only authorizes this relay and expires when the Mac locks.
 * The phone sends its own cursor. This controller never writes financial data.
 */
@Controller("local/iphone-sync")
@SkipUserContext()
export class IPhoneSyncController implements OnModuleDestroy {
  private pending?: Grant & { expires: number };
  private paired?: Grant;
  private readonly syncing = new Set<string>();
  private readonly unsubscribe: () => void;

  constructor(
    private readonly sessions: LocalSessions,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly plaid: PlaidService,
    private readonly sync: SyncService,
    private readonly investmentsSync: InvestmentsSyncService,
  ) {
    this.unsubscribe = sessions.onRevoke((token) => {
      if (this.pending?.owner === token) this.pending = undefined;
      if (this.paired?.owner === token) this.paired = undefined;
    });
  }

  onModuleDestroy() {
    this.unsubscribe();
    this.pending = undefined;
    this.paired = undefined;
  }

  private requireMac(owner: string) {
    if (!this.config.get("FIN_LOCAL_DIR") || this.config.get("FIN_LOCAL_PLAID") !== "production")
      throw new NotFoundException();
    if (this.config.get("FIN_BANK_SYNC") === "off") throw new NotFoundException();
    const user = this.sessions.resolve(owner);
    if (user.id !== PERSONAL_ID || user.localPlaid !== "production") throw new NotFoundException();
    return user.id;
  }

  private authorize(header: string | undefined) {
    const grant = this.paired;
    const match = /^Bearer ([a-f0-9]{64})$/.exec(header ?? "");
    if (!grant || !match || !timingSafeEqual(grant.digest, fingerprint(match[1])))
      throw new UnauthorizedException("Pair with Fin on your Mac.");
    const check = () => {
      if (this.paired !== grant) throw new UnauthorizedException("Pair with Fin on your Mac.");
      return this.requireMac(grant.owner);
    };
    return { userId: check(), check };
  }

  @Post("pair-code")
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  createPairCode(@Headers("authorization") header: string) {
    const owner = header.slice(7);
    this.requireMac(owner);
    const code = randomBytes(32).toString("hex");
    const expires = Date.now() + 5 * 60_000;
    this.pending = { owner, digest: fingerprint(code), expires };
    return { code, expires };
  }

  @Post("revoke")
  @HttpCode(204)
  revoke(@Headers("authorization") header: string) {
    this.requireMac(header.slice(7));
    this.pending = undefined;
    this.paired = undefined;
  }

  @Public()
  @Post("redeem")
  @Throttle({ default: { limit: 8, ttl: 60000 } })
  redeem(@Body() { code }: PairCode) {
    const pending = this.pending;
    if (!pending || pending.expires <= Date.now() || !timingSafeEqual(pending.digest, fingerprint(code)))
      throw new UnauthorizedException("Generate a fresh pairing code on your Mac.");
    this.requireMac(pending.owner);
    this.pending = undefined;
    const token = randomBytes(32).toString("hex");
    this.paired = { owner: pending.owner, digest: fingerprint(token) };
    return { token };
  }

  @Public()
  @Post("accounts")
  @HttpCode(200)
  async accounts(@Headers("authorization") header?: string) {
    const { userId, check } = this.authorize(header);
    const accounts = await this.prisma.withUserContext(userId, () =>
      this.prisma.account.findMany({
        where: {
          currency: "USD", isHidden: false, type: { in: [...bankTypes, "investment"] },
          item: { userId, source: "plaid" },
        },
        select: { id: true, name: true, type: true, item: { select: { institutionName: true } } },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
    );
    check();
    return accounts.map(({ id, name, type, item }) => ({ id, name, type, institution: item.institutionName }));
  }

  private readAccount(userId: string, accountId: string, types: string[]) {
    return this.prisma.withUserContext(userId, () =>
      this.prisma.account.findFirst({
        where: {
          id: accountId, currency: "USD", isHidden: false, type: { in: types },
          item: { userId, source: "plaid" },
        },
        select: {
          id: true, plaidAccountId: true, name: true, type: true, subtype: true,
          item: { select: { id: true, accessTokenCiphertext: true, investmentSyncVersion: true } },
        },
      }),
    );
  }

  @Public()
  @Post("investments")
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async investments(@Headers("authorization") header: string | undefined, @Body() input: SyncInvestmentAccount) {
    const { userId, check } = this.authorize(header);
    const read = () => this.readAccount(userId, input.accountId, ["investment"]);
    const account = await read();
    check();
    if (!account) throw new NotFoundException("Fin could not find that investment account.");
    if (this.syncing.has(account.id)) throw new ConflictException("This account is already syncing.");
    this.syncing.add(account.id);
    const deadline = Date.now() + 155_000;
    const assertActive = () => {
      check();
      if (Date.now() >= deadline) throw new ServiceUnavailableException();
    };
    try {
      const token = this.crypto.decrypt(account.item.accessTokenCiphertext);
      const { start: earliest, end } = historyWindow();
      const recent = plusDays(end, -29);
      const through = input.through;
      const previous = through && through >= earliest && through <= end &&
        Number.isFinite(Date.parse(through)) && new Date(through).toISOString().slice(0, 10) === through
        ? through : undefined;
      // Keep the Mac's recent overlap and fill a gap if the iPhone was offline longer.
      const start = previous ? (previous < recent ? previous : recent) : earliest;
      const snapshot = await this.investmentsSync.readHoldings(token, [account], assertActive);
      const history = await this.investmentsSync.readAccountHistory(token, [account], { start, end, assertActive })
        .catch((error: unknown) => {
          if (plaidCode(error) === "PRODUCT_NOT_READY") return undefined;
          throw error;
        });
      const current = await read();
      assertActive();
      if (!current || current.plaidAccountId !== account.plaidAccountId ||
          current.item.id !== account.item.id ||
          current.item.investmentSyncVersion !== account.item.investmentSyncVersion ||
          current.item.accessTokenCiphertext !== account.item.accessTokenCiphertext) {
        throw new ConflictException("The connected account changed. Sync again.");
      }

      const securities = new Map(history?.securities);
      for (const security of snapshot.securities) securities.set(security.security_id, security);
      const lookup = (id: string) => {
        const security = securities.get(id);
        if (!security) throw new ServiceUnavailableException("Fin could not verify the investment data.");
        const row = mapPlaidSecurity(security);
        return {
          id, name: row.name, tickerSymbol: row.tickerSymbol, type: row.type, currency: row.currency,
          closePrice: row.closePrice, isCashEquivalent: row.isCashEquivalent,
        };
      };
      const balance = mapPlaidAccount(account.item.id, snapshot.accounts[0]).currentBalance;
      return {
        state: "ready" as const,
        account: { id: account.id, name: current.name, subtype: current.subtype, balance: balance?.toString() ?? null, currency: "USD" },
        holdings: snapshot.holdings.map((entry) => {
          const row = mapPlaidHolding(account.id, entry.security_id, entry);
          return {
            id: row.securityId, accountId: account.id, security: lookup(row.securityId), quantity: row.quantity,
            institutionPrice: row.institutionPrice, priceDate: row.institutionPriceAsOf?.toISOString().slice(0, 10) ?? null,
            value: row.institutionValue, costBasis: row.costBasis, currency: row.currency, taxLots: row.taxLots,
          };
        }),
        history: history ? {
          start, end,
          transactions: history.activity.map((entry) => {
            const row = mapPlaidInvestmentTransaction(account.id, entry.security_id, entry);
            return {
              id: row.plaidInvestmentTransactionId, accountId: account.id,
              security: row.securityId ? lookup(row.securityId) : null, type: row.type, subtype: row.subtype,
              quantity: row.quantity, amount: row.amount, price: row.price, fees: row.fees,
              date: row.date.toISOString().slice(0, 10), name: row.name, currency: row.currency,
            };
          }),
        } : null,
      };
    } catch (error) {
      check();
      if (error instanceof ConflictException) throw error;
      if (plaidCode(error) === "ITEM_LOGIN_REQUIRED") return { state: "reconnect" as const };
      if (plaidCode(error) === "PRODUCT_NOT_READY") return { state: "preparing" as const };
      throw new ServiceUnavailableException("Fin could not sync this investment account. Try again.");
    } finally {
      this.syncing.delete(account.id);
    }
  }

  @Public()
  @Post("changes")
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async changes(@Headers("authorization") header: string | undefined, @Body() input: SyncAccount) {
    const { userId, check } = this.authorize(header);
    const read = () => this.readAccount(userId, input.accountId, bankTypes);
    const account = await read();
    check();
    if (!account) throw new NotFoundException("Fin could not find that bank account.");
    if (this.syncing.has(account.id)) throw new ConflictException("This account is already syncing.");
    this.syncing.add(account.id);
    try {
      const token = this.crypto.decrypt(account.item.accessTokenCiphertext);
      const deadline = Date.now() + 82_000;
      const pages = await this.sync.readPages(token, input.cursor ?? null, account, () => {
        check();
        if (Date.now() >= deadline) throw new ServiceUnavailableException();
      });
      const last = pages.at(-1)!;
      const latestAccount = pages.flatMap((page) => page.accounts).reverse().find((row) => row.account_id === account.plaidAccountId)
        ?? (await this.plaid.getAccounts(token, 8_000)).find((row) => row.account_id === account.plaidAccountId);
      const current = await read();
      check();
      if (
        !current || current.plaidAccountId !== account.plaidAccountId ||
        current.item.investmentSyncVersion !== account.item.investmentSyncVersion ||
        current.item.accessTokenCiphertext !== account.item.accessTokenCiphertext
      ) throw new ConflictException("The connected account changed. Sync again.");
      if (!last.next_cursor || last.transactions_update_status === "NOT_READY") {
        return { state: "preparing" as const };
      }
      const transactions = new Map<string, ReturnType<typeof mapPlaidTransaction> & { pendingId: string | null }>();
      const removed = new Set<string>();
      for (const page of pages) {
        for (const entry of [...page.added, ...page.modified]) {
          removed.delete(entry.transaction_id);
          transactions.set(entry.transaction_id, {
            ...mapPlaidTransaction(account.id, entry), pendingId: entry.pending_transaction_id ?? null,
          });
        }
        for (const entry of page.removed) {
          transactions.delete(entry.transaction_id);
          removed.add(entry.transaction_id);
        }
      }
      if (!latestAccount) throw new ConflictException("The connected account changed. Sync again.");
      checkPinnedAccounts([current], [latestAccount]);
      const mapped = mapPlaidAccount(account.item.id, latestAccount);
      return {
        state: "ready" as const,
        account: { id: account.id, name: current.name, type: account.type, balance: mapped?.currentBalance?.toString() ?? null },
        cursor: last.next_cursor,
        startingCursor: input.cursor ?? null,
        historyPending: last.transactions_update_status === "INITIAL_UPDATE_COMPLETE",
        removed: [...removed],
        transactions: [...transactions.values()].map((entry) => ({
          id: entry.plaidTransactionId, pendingId: entry.pendingId, amount: entry.amount,
          currency: entry.currency, pending: entry.pending, name: entry.name, merchant: entry.merchantName,
          date: entry.date.toISOString().slice(0, 10), authorizedDate: entry.authorizedDate?.toISOString().slice(0, 10) ?? null,
          time: entry.purchaseTime, category: entry.pfcPrimary, detailedCategory: entry.pfcDetailed,
        })),
      };
    } catch (error) {
      check();
      if (error instanceof ConflictException) throw error;
      if (plaidCode(error) === "ITEM_LOGIN_REQUIRED") return { state: "reconnect" as const };
      // SDK errors may contain credentials and payloads.
      throw new ServiceUnavailableException("Fin could not sync this account. Try again from your iPhone.");
    } finally {
      this.syncing.delete(account.id);
    }
  }
}
