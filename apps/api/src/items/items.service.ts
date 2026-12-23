import { publicProgress } from "../sync/product-status";
import {
  ServiceUnavailableException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { AccountBase } from "plaid";
import { setTimeout as delay } from "node:timers/promises";
import { ConfigService } from "@nestjs/config";
import { localPlaidUser } from "../local/identity";
import type { LocalSessions } from "../local/local-session";
import { investmentLink, type TrialLinkKind } from "@fin/shared";
import {
  checkAccountUpdate,
  checkTrialAccounts,
  checkPinnedAccounts,
  pinnedKind,
  trialProgress,
  stopTrialSelection,
  validSelection,
  type TrialHandoff,
} from "../local/plaid-trial";
import { CryptoService } from "../crypto/crypto.service";
import { PrismaService } from "../prisma/prisma.service";
import { bankHistoryDays, PlaidService } from "../plaid/plaid.service";
import { QueueService } from "../sync/queue.service";
import { reselectCursors } from "../sync/trial-cursors";
import { mapPlaidAccount } from "./account.mapper";

type ConnectedItem = { itemId: string; institutionName: string | null; accountsConnected: number };
type TrialLease = ReturnType<LocalSessions["trialLease"]>;
const AUTOMATIC_SYNC_MS = 6 * 60 * 60 * 1000;
class SyncBusyException extends ConflictException {}

function syncInProgress(progress: ReturnType<typeof publicProgress>) {
  return progress.some((p) => p.state === "syncing" || p.state === "waiting");
}

/**
 * Item lifecycle orchestration: connect (exchange + encrypt + store), list,
 * re-auth, refresh balances, and remove. The Plaid access_token only ever exists
 * decrypted inside a single method call — at rest it is AES-GCM ciphertext.
 *
 * Use short RLS transactions around database operations only. Never
 * hold a connection across a Plaid call or queue submission.
 */
@Injectable()
export class ItemsService {
  private readonly logger = new Logger(ItemsService.name);
  private batchRunning = false;
  private readonly refreshing = new Set<string>();

  constructor(
    private readonly plaid: PlaidService,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly queue: QueueService,
    private readonly config: ConfigService,
  ) {}

  private assertConnection(userId: string) {
    if (this.config.get("FIN_BANK_SYNC") === "off")
      throw new ServiceUnavailableException("Bank connections are disabled. Import statements instead.");
    if (this.config.get("FIN_LOCAL_DIR") && localPlaidUser(this.config.get("FIN_LOCAL_PLAID")) !== userId)
      throw new ServiceUnavailableException("Open Fin with pnpm local:connected to manage this connection.");
  }

  private get trial() {
    return this.config.get("FIN_LOCAL_TRIAL") === "guided";
  }

  private async checkTrialSlot(userId: string) {
    const existing = await this.prisma.withUserContext(userId, async () =>
      this.prisma.plaidItem.findMany({
        where: { userId, source: "plaid" },
        select: { _count: { select: { accounts: true } } },
      }),
    );
    if (existing.some((item) => !item._count.accounts))
      throw new ConflictException("Disconnect the unverified connection in Settings before continuing.");
  }

  /** Create a link_token for a brand-new connection. */
  async createLinkToken(userId: string, brokerage = false, kind?: TrialLinkKind) {
    this.assertConnection(userId);
    if (!this.queue.started) throw new ServiceUnavailableException("Connection service is not ready.");
    if (this.trial) {
      if (!kind) throw new BadRequestException("Choose which account to connect.");
      await this.checkTrialSlot(userId);
    }
    try {
      const link = await this.plaid.createLinkToken(userId, brokerage, kind);
      if (this.trial) trialProgress("link-ready");
      return link;
    } catch (error) {
      if (!this.trial) throw error;
      trialProgress("link-unavailable");
      const code = (error as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
      throw new ServiceUnavailableException(
        code === "INVALID_API_KEYS" || code === "INVALID_CREDENTIALS"
          ? "Plaid rejected the key pair. Stop the trial and enter the client ID and matching Production secret from the same Plaid team."
          : `Plaid could not open Link. Check Production or Trial access for ${brokerage ? "Investments" : "Transactions"}, your keys and your connection. No account was linked.`,
      );
    }
  }

  /** Exchange the Link public_token, store the Item (encrypted) + its accounts. */
  exchangeAndStore(userId: string, publicToken: string): Promise<ConnectedItem>;
  exchangeAndStore(
    userId: string,
    publicToken: string,
    handoff: TrialHandoff | undefined,
  ): Promise<ConnectedItem | { reviewAccounts: string[] }>;
  async exchangeAndStore(userId: string, publicToken: string, handoff?: TrialHandoff) {
    this.assertConnection(userId);
    if (this.trial) {
      if (!handoff) throw new BadRequestException("Missing account selection.");
      const { kind } = handoff;
      // One Item can include any number of accounts. Never guess when the
      // browser didn't supply the IDs, or accept a duplicate or partial list.
      if (!handoff.accountIds) stopTrialSelection("mismatch");
      if (!handoff.accountIds.length) {
        const result = await this.plaid.getTrialSelection(handoff, publicToken);
        Object.assign(handoff, result, { pickerShown: false });
      }
      const { accountIds: selectedAccountIds, institutionId: institutionHint } = handoff;
      if (!selectedAccountIds || !validSelection(selectedAccountIds)) stopTrialSelection("mismatch");
      if (institutionHint) {
        const duplicate = await this.prisma.withUserContext(userId, async () =>
          this.prisma.plaidItem.findFirst({
            where: { userId, source: "plaid", institutionId: institutionHint },
            select: { id: true },
          }),
        );
        if (duplicate)
          throw new ConflictException(
            "This institution is already linked. Use Refresh or Reconnect in Connected Accounts.",
          );
      }
      // The original session can lock while the provider or database responds.
      handoff.assertActive();
      if (selectedAccountIds.length > 1 && !handoff.pickerShown && !handoff.confirmed) {
        if (handoff.reviewLabels?.length !== selectedAccountIds.length) stopTrialSelection("mismatch");
        return { reviewAccounts: handoff.reviewLabels };
      }
      return this.connectTrial(userId, publicToken, kind, selectedAccountIds, institutionHint);
    }
    const { accessToken, itemId } = await this.plaid.exchangePublicToken(publicToken);
    // Keep all network calls outside database transactions. Compensate a
    // partially completed link if the local account graph cannot be persisted.
    let saved = false;
    try {
      const institutionId = await this.plaid.getItemInstitution(accessToken);
      const institutionName = institutionId ? await this.plaid.getInstitutionName(institutionId) : null;
      const accounts = await this.plaid.getAccounts(accessToken);
      const item = await this.prisma.withUserContext(userId, async () => {
        await this.ensureProfile(userId);
        return this.prisma.plaidItem.create({
          data: {
            userId,
            plaidItemId: itemId,
            accessTokenCiphertext: this.crypto.encrypt(accessToken),
            institutionId,
            institutionName,
            accounts: {
              create: accounts.map((account) => {
                const { itemId: unused, ...data } = mapPlaidAccount("", account);
                return data;
              }),
            },
          },
        });
      });
      saved = true;
      await this.schedule(item.id, accounts);
      return { itemId: item.id, institutionName, accountsConnected: accounts.length };
    } catch (error) {
      if (!saved)
        await this.plaid
          .removeItem(accessToken)
          .catch(() => this.logger.warn("Could not revoke incomplete link."));
      throw error;
    }
  }

  // Keep a revocation handle even if the bank returns the wrong scope, or the
  // process stops between exchange and account verification. Zero accounts
  // means disconnect-only. No worker may read from such an Item.
  private async connectTrial(
    userId: string,
    publicToken: string,
    kind: TrialLinkKind,
    selectedAccountIds: string[],
    institutionHint?: string,
  ) {
    const { accessToken, itemId } = await this.plaid.exchangePublicToken(publicToken);
    let id: string | undefined;
    let institutionName: string | null = null;
    try {
      const saved = await this.prisma.withUserContext(userId, async () => {
        await this.ensureProfile(userId);
        return this.prisma.plaidItem.create({
          data: {
            userId,
            plaidItemId: itemId,
            accessTokenCiphertext: this.crypto.encrypt(accessToken),
            transactionsDaysRequested: investmentLink(kind) ? null : bankHistoryDays,
            status: "error",
          },
          select: { id: true },
        });
      });
      id = saved.id;
      const accounts = await this.plaid.getAccounts(accessToken);
      checkTrialAccounts(kind, accounts, selectedAccountIds);
      const institutionId = await this.plaid.getItemInstitution(accessToken);
      if (!institutionId || (institutionHint && institutionId !== institutionHint))
        throw Error("Institution could not be verified.");
      // A missing display name should never cost the user another Trial Item.
      institutionName = await this.plaid.getInstitutionName(institutionId).catch(() => null);
      await this.prisma.withUserContext(userId, async () => {
        await this.prisma.plaidItem.update({
          where: { id: saved.id, userId },
          data: { status: "good", institutionId, institutionName },
        });
        await this.prisma.account.createMany({ data: accounts.map((a) => mapPlaidAccount(saved.id, a)) });
      });
    } catch {
      trialProgress("needs-review");
      try {
        await this.plaid.removeItem(accessToken);
      } catch {
        throw new ServiceUnavailableException(
          id
            ? "No account was imported. Revocation failed. Retry Disconnect in Settings → Connected Accounts."
            : "Fin could not confirm revocation. Check Plaid Dashboard and your bank’s connected apps immediately.",
        );
      }
      if (id)
        await this.prisma.withUserContext(userId, async () =>
          this.prisma.plaidItem.deleteMany({ where: { id, userId } }),
        );
      throw new BadRequestException(
        "Fin revoked the new connection because the shared accounts could not be verified. Check the USD accounts you authorized and any existing connection.",
      );
    }
    trialProgress("connected");
    if (investmentLink(kind)) await this.queue.enqueueInvestmentsSync(id);
    else await this.queue.enqueueSync(id);
    return { itemId: id, institutionName, accountsConnected: selectedAccountIds.length };
  }

  private async schedule(id: string, accounts: AccountBase[], lease?: TrialLease) {
    if (this.trial) {
      lease?.assertActive();
      trialProgress("refresh");
      return accounts[0].type === "investment"
        ? this.queue.enqueueInvestmentsSync(id, lease?.unlockId)
        : this.queue.enqueueSync(id, lease?.unlockId);
    }
    const kinds = new Set(accounts.map((a) => String(a.type)));
    if (kinds.has("investment")) await this.queue.enqueueInvestmentsSync(id);
    if (kinds.has("loan") || kinds.has("credit")) await this.queue.enqueueLiabilitiesSync(id);
    if (!kinds.has("investment") || kinds.size > 1) {
      await this.queue.enqueueSync(id);
      await this.queue.enqueueRecurringSync(id);
    }
  }

  async listItems(userId: string) {
    const items = await this.prisma.withUserContext(userId, async () =>
      this.prisma.plaidItem.findMany({
        where: { userId },
        select: {
          id: true,
          source: true,
          institutionName: true,
          status: true,
          lastSyncedAt: true,
          syncProgress: true,
          _count: { select: { accounts: true } },
        },
        orderBy: { createdAt: "desc" },
      }),
    );
    return items.map((i) => ({
      id: i.id,
      source: i.source,
      institutionName: i.institutionName,
      status: i.status,
      lastSyncedAt: i.lastSyncedAt,
      progress: publicProgress(i.syncProgress),
      accounts: i._count.accounts,
    }));
  }

  async createReauthLinkToken(userId: string, itemId: string) {
    this.assertConnection(userId);
    const item = await this.requireItem(userId, itemId);
    if (item.source !== "plaid") throw new BadRequestException("Imported accounts cannot sync with Plaid.");
    if (this.trial) await this.pinnedAccounts(userId, item.id);
    const accessToken = this.crypto.decrypt(item.accessTokenCiphertext);
    return this.plaid.createUpdateLinkToken(userId, accessToken);
  }

  async createSelectionLinkToken(userId: string, itemId: string, removeAccountId?: string) {
    this.assertConnection(userId);
    if (!this.trial) throw new NotFoundException();
    const item = await this.requireItem(userId, itemId);
    if (item.source !== "plaid" || !item.institutionId)
      throw new ConflictException("Check this connection in Settings.");
    const accounts = await this.pinnedAccounts(userId, item.id);
    const kind = pinnedKind(accounts);
    if (removeAccountId && (accounts.length < 2 || !accounts.some((a) => a.id === removeAccountId)))
      throw new ConflictException(
        "Choose an account under this login. To remove the last account, use Disconnect.",
      );
    try {
      const link = await this.plaid.createUpdateLinkToken(
        userId,
        this.crypto.decrypt(item.accessTokenCiphertext),
        kind,
      );
      trialProgress("selecting");
      return { ...link, kind };
    } catch {
      throw new ServiceUnavailableException(
        "Plaid couldn’t open Account Select. Check the connection and your Link customization, then try again.",
      );
    }
  }

  // Account Select updates the existing Item at Plaid. Only the matching
  // Link callback AND an independent read of that Item can change local rows.
  // Never treat empty or missing metadata as a request to delete everything.
  async updateSelection(userId: string, itemId: string, handoff: TrialHandoff) {
    this.assertConnection(userId);
    if (!this.trial) throw new NotFoundException();
    const item = await this.requireItem(userId, itemId);
    const { accountIds: ids, kind, institutionId } = handoff;
    const mismatch = (reason = "Check which accounts you’re sharing at your institution.") => {
      trialProgress("needs-review");
      return new ConflictException(
        "Fin couldn’t verify the new selection. " +
          reason +
          " No local accounts were changed. Use Manage accounts in Plaid to review sharing.",
      );
    };
    if (ids?.length === 0) throw mismatch("Plaid didn’t return a list of selected accounts.");
    if (
      item.source !== "plaid" ||
      !item.institutionId ||
      (institutionId && institutionId !== item.institutionId) ||
      !ids ||
      !validSelection(ids)
    )
      throw mismatch();
    const previous = await this.pinnedAccounts(userId, itemId);
    if (pinnedKind(previous) !== kind) throw mismatch();
    const selected = new Set(ids);
    const removed = previous.filter((row) => !selected.has(row.plaidAccountId));
    const added = ids.length - (previous.length - removed.length);
    const changed = added > 0 || removed.length > 0;
    // A single-row action must never silently remove another account or
    // change the rest of the login, even if the provider returns more edits.
    if (
      handoff.removeAccountId &&
      changed &&
      (added || removed.length !== 1 || removed[0].id !== handoff.removeAccountId)
    )
      throw mismatch("The selection changed more than the requested account or changed a different one.");

    // Link can finish before a read reflects the new list. Recheck only an
    // exact copy of the old list, using the same Item and unlocked session.
    // Never repeat authorization or a write, or retry a Plaid error.
    let accounts: AccountBase[] | undefined;
    for (const wait of [0, 350, 1000]) {
      if (wait) await delay(wait);
      handoff.assertActive();
      let current: AccountBase[];
      try {
        current = await this.plaid.getAccounts(
          this.crypto.decrypt(item.accessTokenCiphertext),
          wait ? 2500 : undefined,
        );
      } catch {
        throw mismatch("Fin couldn’t read the current account list from Plaid.");
      }
      handoff.assertActive();
      try {
        if (checkAccountUpdate(kind, previous, current, ids) === "selected") {
          accounts = current;
          break;
        }
      } catch {
        throw mismatch("Plaid’s account details didn’t match the selection.");
      }
    }
    if (!accounts) throw mismatch("Plaid still returned the previous account list.");
    if (!changed) {
      trialProgress("unchanged");
      return { added: 0, removed: 0 };
    }
    // OAuth can skip Plaid's picker. In that case, review the returned list
    // before importing additional accounts or permanently deleting history.
    if (!handoff.pickerShown && !handoff.confirmed) {
      if (handoff.reviewLabels?.length !== ids.length) throw mismatch();
      return { reviewAccounts: handoff.reviewLabels };
    }
    await this.prisma.withUserContext(userId, async () => {
      // Lock this Item before reading the latest per-account cursors. Bump
      // the version so already-running workers cannot undo a removal.
      const locked = await this.prisma.plaidItem.update({
        where: { id: itemId, userId, source: "plaid" },
        data: { investmentSyncVersion: { increment: 1 } },
        select: { transactionsCursor: true },
      });
      const rows = () =>
        this.prisma.account.findMany({ where: { itemId }, select: { id: true, plaidAccountId: true } });
      const before = await rows();
      const prior = new Set(previous.map((r) => r.plaidAccountId));
      if (before.length !== prior.size || before.some((r) => !prior.has(r.plaidAccountId))) throw mismatch();
      handoff.assertActive();
      if (removed.length) {
        const result = await this.prisma.account.deleteMany({
          where: { itemId, plaidAccountId: { in: removed.map((r) => r.plaidAccountId) } },
        });
        if (result.count !== removed.length) throw mismatch();
      }
      await this.storeAccounts(itemId, accounts, true);
      const after = await rows();
      if (after.length !== selected.size || after.some((r) => !selected.has(r.plaidAccountId)))
        throw mismatch();
      await this.prisma.plaidItem.update({
        where: { id: itemId, userId },
        data: {
          transactionsCursor: investmentLink(kind)
            ? null
            : reselectCursors(locked.transactionsCursor, before, after),
          status: "good",
          lastSyncedAt: null,
          syncProgress: {},
        },
      });
      handoff.assertActive();
    });
    trialProgress("selection-updated");
    try {
      await this.schedule(item.id, accounts);
    } catch {
      throw new ServiceUnavailableException("Account selection saved. Use Refresh to start syncing.");
    }
    return { added, removed: removed.length };
  }

  // Keep the attempt separate from lastSyncedAt so failures respect the
  // cooldown without reporting fresh data. Retain the stored key used by
  // earlier versions, which only checked on unlock.
  private reserveAutomaticSync(userId: string, itemId: string, now: Date) {
    // Prisma writes UTC into timestamp(3) without a zone. Bind ISO text and
    // cast to that same type so PostgreSQL never applies the Mac's UTC offset.
    const cutoff = new Date(now.getTime() - AUTOMATIC_SYNC_MS).toISOString();
    return this.prisma.withUserContext(
      userId,
      async () =>
        this.prisma.$executeRaw`
        UPDATE plaid_items
           SET sync_progress = jsonb_set(sync_progress, '{lastUnlockAttempt}', to_jsonb(${now.toISOString()}::text))
         WHERE id = ${itemId}::uuid AND user_id = ${userId}::uuid AND source = 'plaid'
           AND status <> 'login_required'
           AND (last_synced_at IS NULL OR last_synced_at <= ${cutoff}::timestamp(3))
           AND COALESCE(sync_progress ->> 'lastUnlockAttempt', '') <= ${cutoff}
      `,
    );
  }

  /** Local trial only. Use the same cached reads, pinned accounts and incremental
   * cursors as an individual refresh. Never create a Link or force a bank refresh. */
  async syncAll(lease: TrialLease, trigger: "unlock" | "scheduled" | "manual") {
    const { userId } = lease;
    if (!this.trial) throw new NotFoundException();
    this.assertConnection(userId);
    lease.assertActive();
    if (!this.queue.started) throw new ServiceUnavailableException("Sync queue unavailable.");
    if (this.batchRunning) throw new ConflictException("A sync is already in progress.");
    this.batchRunning = true;
    const result = { queued: 0, recent: 0, busy: 0, needsAttention: 0, failed: 0 };
    try {
      const now = new Date();
      for (const item of await this.listItems(userId)) {
        lease.assertActive();
        if (item.source !== "plaid") continue;
        if (!item.accounts || item.status === "login_required") {
          result.needsAttention++;
          continue;
        }
        if (this.refreshing.has(item.id) || syncInProgress(item.progress)) {
          result.busy++;
          continue;
        }
        try {
          if (
            trigger !== "manual" &&
            ((item.lastSyncedAt && now.getTime() - item.lastSyncedAt.getTime() < AUTOMATIC_SYNC_MS) ||
              !(await this.reserveAutomaticSync(userId, item.id, now)))
          ) {
            result.recent++;
            continue;
          }
          await this.refreshBalances(userId, item.id, false, lease);
          result.queued++;
        } catch (error) {
          lease.assertActive();
          if (error instanceof SyncBusyException) {
            result.busy++;
            continue;
          }
          // A failed balance check can occur before the worker starts. Keep
          // the previous successful timestamp and any explicit login error.
          result.failed++;
          await this.prisma
            .withUserContext(userId, async () =>
              this.prisma.plaidItem.updateMany({
                where: { id: item.id, userId, status: "good", lastSyncedAt: item.lastSyncedAt },
                data: { status: "error" },
              }),
            )
            .catch(() => undefined);
        }
      }
      return result;
    } finally {
      this.batchRunning = false;
    }
  }

  async refreshBalances(userId: string, itemId: string, reconnected = false, lease?: TrialLease) {
    if (!this.trial) return this.refreshItem(userId, itemId, reconnected);
    if (this.refreshing.has(itemId)) throw new SyncBusyException("This institution is already syncing.");
    this.refreshing.add(itemId);
    try {
      return await this.refreshItem(userId, itemId, reconnected, lease);
    } finally {
      this.refreshing.delete(itemId);
    }
  }

  private async refreshItem(userId: string, itemId: string, reconnected: boolean, lease?: TrialLease) {
    const item = await this.requireItem(userId, itemId);
    if (item.source !== "plaid") throw new BadRequestException("Imported accounts cannot sync with Plaid.");
    this.assertConnection(userId);
    if (lease && (item.status === "login_required" || syncInProgress(publicProgress(item.syncProgress))))
      throw new SyncBusyException("This institution is not ready to sync.");
    const pinned = this.trial ? await this.pinnedAccounts(userId, item.id) : undefined;
    lease?.assertActive();
    const accessToken = this.crypto.decrypt(item.accessTokenCiphertext);
    let accounts: AccountBase[];
    try {
      // Bound each step so an unreachable connection cannot stall the rest of the batch.
      accounts = lease
        ? await this.plaid.getAccounts(accessToken, 10_000)
        : await this.plaid.getAccounts(accessToken);
    } catch (error) {
      lease?.assertActive();
      const code = (error as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
      if (code === "ITEM_LOGIN_REQUIRED") {
        await this.prisma.withUserContext(userId, async () =>
          this.prisma.plaidItem.updateMany({
            where: { id: itemId, userId },
            data: { status: "login_required" },
          }),
        );
        throw new ServiceUnavailableException("Reconnect this institution in Settings to refresh it.");
      }
      throw new ServiceUnavailableException(
        "Couldn’t reach the institution. Check your connection and retry.",
      );
    }
    lease?.assertActive();
    if (pinned) checkPinnedAccounts(pinned, accounts);
    await this.prisma.withUserContext(userId, async () => {
      lease?.assertActive();
      await this.storeAccounts(item.id, accounts);
      lease?.assertActive();
    });
    if (reconnected && item.status === "login_required") {
      // Investment-only connections have no transaction worker to clear this.
      await this.prisma.withUserContext(userId, async () =>
        this.prisma.plaidItem.updateMany({
          where: { userId, id: item.id, status: "login_required" },
          data: { status: "good" },
        }),
      );
    }
    await this.schedule(item.id, accounts, lease);
    return { refreshed: accounts.length };
  }

  async removeItem(userId: string, itemId: string) {
    const item = await this.requireItem(userId, itemId);
    if (item.source !== "plaid") {
      await this.prisma.withUserContext(userId, async () => {
        const tx = this.prisma;
        const accounts = await tx.account.findMany({ where: { itemId: item.id }, select: { id: true } });
        await tx.plaidItem.delete({ where: { id: item.id } });
        if (accounts.length)
          await tx.security.deleteMany({
            where: {
              ownerId: userId,
              OR: accounts.map((a) => ({ plaidSecurityId: { startsWith: "import:" + a.id + ":" } })),
            },
          });
      });
      return { removed: true };
    }
    this.assertConnection(userId);
    const accessToken = this.crypto.decrypt(item.accessTokenCiphertext);
    try {
      await this.plaid.removeItem(accessToken);
    } catch (err) {
      if (this.trial) trialProgress("needs-review");
      const code = (err as { response?: { data?: { error_code?: string } } }).response?.data?.error_code;
      if (this.trial || (code !== "ITEM_NOT_FOUND" && code !== "INVALID_ACCESS_TOKEN"))
        throw new ServiceUnavailableException("Couldn’t revoke access at Plaid. Try disconnecting again.");
    }
    await this.prisma.withUserContext(userId, async () =>
      this.prisma.plaidItem.delete({ where: { id: item.id } }),
    );
    if (this.trial) trialProgress("disconnected");
    return { removed: true };
  }

  // --- helpers -------------------------------------------------------------

  private async pinnedAccounts(userId: string, itemId: string) {
    const rows = await this.prisma.withUserContext(userId, async () =>
      this.prisma.account.findMany({
        where: { itemId },
        select: { id: true, plaidAccountId: true, type: true, subtype: true },
      }),
    );
    pinnedKind(rows);
    return rows;
  }

  private async ensureProfile(userId: string) {
    await this.prisma.profile.upsert({
      where: { id: userId },
      create: { id: userId },
      update: {},
    });
  }

  private async storeAccounts(itemId: string, accounts: AccountBase[], allowTrialInsert = false) {
    for (const a of accounts) {
      const data = mapPlaidAccount(itemId, a);
      const where = { plaidAccountId: data.plaidAccountId, itemId };
      const update = {
        officialName: data.officialName,
        currentBalance: data.currentBalance,
        availableBalance: data.availableBalance,
        currency: data.currency,
      };
      // A late refresh must never re-create an account the user deselected.
      if (this.trial && !allowTrialInsert) await this.prisma.account.update({ where, data: update });
      else await this.prisma.account.upsert({ where, create: data, update });
    }
  }

  private async requireItem(userId: string, itemId: string) {
    const item = await this.prisma.withUserContext(userId, async () =>
      this.prisma.plaidItem.findFirst({ where: { id: itemId, userId } }),
    );
    if (!item) throw new NotFoundException("Item not found");
    return item;
  }
}
