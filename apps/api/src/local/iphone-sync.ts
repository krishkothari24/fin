import { investmentBatch, bankBatch } from "./phone-batches";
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
import { InvestmentsSyncService } from "../investments/investments-sync.service";
import { CryptoService } from "../crypto/crypto.service";
import { PlaidService } from "../plaid/plaid.service";
import { PrismaService } from "../prisma/prisma.service";
import { plaidCode, SyncService } from "../sync/sync.service";
import { deviceCopy } from "./device-copy";
import { PERSONAL_ID } from "./identity";
import { LocalSessions } from "./local-session";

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

  // Mac-only export. A paired phone credential cannot request a whole ledger.
  @Post("workspace")
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  async workspace(@Headers("authorization") header: string) {
    const owner = header.slice(7);
    const check = () => {
      if (!this.config.get("FIN_LOCAL_DIR") || this.sessions.resolve(owner).id !== PERSONAL_ID)
        throw new NotFoundException();
    };
    check();
    const copy = await this.prisma.withUserContext(PERSONAL_ID, () => deviceCopy(this.prisma, PERSONAL_ID));
    check();
    return copy;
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
          currency: "USD", isHidden: false, type: { in: [...bankTypes, "investment", "loan"] },
          item: { userId, source: "plaid" },
        },
        select: {
          id: true, name: true, type: true, mask:true, subtype:true, currentBalance:true,
          item: { select: { institutionName: true, createdAt:true, transactionsDaysRequested:true } },
          liability:{select:{kind:true,aprPercentage:true,lastPaymentAmount:true,lastPaymentDate:true,lastStatementBalance:true,
            lastStatementIssueDate:true,minimumPaymentAmount:true,nextPaymentDueDate:true,isOverdue:true}},
          recurringStreams:{select:{plaidStreamId:true,transactionIds:true,direction:true,description:true,merchantName:true,
            category:true,frequency:true,status:true,isActive:true,firstDate:true,lastDate:true,predictedNextDate:true,
            averageAmount:true,lastAmount:true,currency:true}},
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      }),
    );
    check();
    return accounts.map(({ id, name, type, item, mask, subtype, currentBalance, liability, recurringStreams }) => ({
      id, name, type, institution: item.institutionName, mask, subtype,
      metadata: JSON.stringify({balance: currentBalance, createdAt:item.createdAt, days:item.transactionsDaysRequested,
        liability, recurring:recurringStreams}),
    }));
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
      const result = await investmentBatch(this.investmentsSync,token,account,input,assertActive);
      const current = await read();
      assertActive();
      if (!current || current.plaidAccountId !== account.plaidAccountId ||
          current.item.id !== account.item.id ||
          current.item.investmentSyncVersion !== account.item.investmentSyncVersion ||
          current.item.accessTokenCiphertext !== account.item.accessTokenCiphertext) {
        throw new ConflictException("The connected account changed. Sync again.");
      }

      return result;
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
      const result = await bankBatch(this.sync,this.plaid,token,account,input,check);
      const current = await read();
      check();
      if (
        !current || current.plaidAccountId !== account.plaidAccountId ||
        current.item.investmentSyncVersion !== account.item.investmentSyncVersion ||
        current.item.accessTokenCiphertext !== account.item.accessTokenCiphertext
      ) throw new ConflictException("The connected account changed. Sync again.");
      return result;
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
