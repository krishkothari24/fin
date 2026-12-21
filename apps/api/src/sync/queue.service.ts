import { writeProgress, resultStatus } from "./product-status";
import { PrismaOwnerService } from "../prisma/prisma-owner.service";
import {
  NotFoundException,
  UnauthorizedException,
  ServiceUnavailableException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import { Job, PgBoss } from "pg-boss";
import { localPlaidUser } from "../local/identity";
import { LocalSessions } from "../local/local-session";
import { investmentLink } from "@fin/shared";
import { pinnedKind, trialProgress } from "../local/plaid-trial";
import { InvestmentsSyncService } from "../investments/investments-sync.service";
import { LiabilitiesSyncService } from "../liabilities/liabilities-sync.service";
import { RecurringSyncService } from "../recurring/recurring-sync.service";
import { SnapshotService } from "./snapshot.service";
import { SyncService } from "./sync.service";

export const SYNC_QUEUE = "sync-item";
export const INVESTMENTS_QUEUE = "sync-investments";
export const LIABILITIES_QUEUE = "sync-liabilities";
export const RECURRING_QUEUE = "sync-recurring";
export const SNAPSHOT_QUEUE = "snapshot-balances";
/** Daily at 06:00 UTC — cheap and off-peak. */
const SNAPSHOT_CRON = "0 6 * * *";

interface SyncJob {
  itemId: string;
  unlockId?: string;
  attempt?: number;
  after?: string;
}

/** Hosted API only enqueues. An isolated worker handles background writes.
 * Local runs both in one process on loopback. */
@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private boss?: PgBoss;
  private ready = false;
  private heartbeat?: NodeJS.Timeout;
  private async touch() {
    const sync = this.config.get("FIN_BANK_SYNC") !== "off";
    await this.owner
      .$executeRaw`INSERT INTO fin_jobs.worker_status(touched,sync_enabled) VALUES(now(),${sync})
      ON CONFLICT(singleton) DO UPDATE SET touched=excluded.touched,sync_enabled=excluded.sync_enabled`;
  }
  async workerAvailable() {
    if (!this.ready) return false;
    if (this.config.get("FIN_PROCESS_ROLE") !== "api") return true;
    const sync = this.config.get("FIN_BANK_SYNC") !== "off";
    const [row] = await this.owner.$queryRaw<
      Array<{ alive: boolean }>
    >`SELECT touched>now()-interval '100 seconds' AND sync_enabled=${sync} AS alive FROM fin_jobs.worker_status WHERE singleton`;
    return !!row?.alive;
  }

  constructor(
    private readonly config: ConfigService,
    private readonly sync: SyncService,
    private readonly snapshot: SnapshotService,
    private readonly investments: InvestmentsSyncService,
    private readonly liabilities: LiabilitiesSyncService,
    private readonly recurring: RecurringSyncService,
    private readonly owner: PrismaOwnerService,
    private readonly sessions: LocalSessions,
  ) {}

  async onModuleInit(): Promise<void> {
    const role = this.config.get<string>("FIN_PROCESS_ROLE");
    const producer = role === "api";
    const connectionString = role
      ? this.config.get<string>("QUEUE_DATABASE_URL")
      : this.config.get<string>("DIRECT_URL") || this.config.get<string>("DATABASE_URL");
    if (!connectionString) {
      this.logger.warn("No DIRECT_URL/DATABASE_URL set — job queue disabled.");
      return;
    }

    try {
      if (role || this.config.get("FIN_LOCAL_TRIAL")) {
        const [check] = await this.owner.$queryRaw<
          Array<{ role: string; safe: boolean }>
        >`SELECT current_user AS role, NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb
 AND NOT has_any_column_privilege(current_user,'public.profiles','SELECT')
 AND (current_user='fin_worker' OR NOT has_column_privilege(current_user,'public.plaid_items','access_token_ciphertext','SELECT')) AS safe FROM pg_roles WHERE rolname=current_user`;
        if (!check?.safe || check.role !== (producer ? "fin_dispatch" : "fin_worker"))
          throw Error("Unexpected queue login");
      }
      const queueUrl = new URL(connectionString);
      if (role && this.config.get("NODE_ENV") === "production") {
        queueUrl.searchParams.delete("sslaccept");
        queueUrl.searchParams.delete("connection_limit");
        queueUrl.searchParams.set("sslmode", "verify-full");
      }
      this.boss = new PgBoss({
        connectionString: queueUrl.href,
        schema: role ? "fin_jobs" : "pgboss",
        max: producer ? 2 : 4,
        ...(role || this.config.get("FIN_LOCAL_TRIAL") ? { createSchema: false } : {}),
        ...(producer ? { migrate: false, supervise: false, schedule: false, registerInstance: false } : {}),
      });
      this.boss.on("error", () => this.logger.error("pg-boss worker error"));
      await this.boss.start();
      if (producer) {
        for (const name of [SYNC_QUEUE, INVESTMENTS_QUEUE, LIABILITIES_QUEUE, RECURRING_QUEUE]) {
          if (!(await this.boss.getQueue(name))) throw Error("Start the worker first.");
        }
        this.ready = true;
        return;
      }

      const workers = [
        [SYNC_QUEUE, this.sync, "transactions"],
        [INVESTMENTS_QUEUE, this.investments, "investments"],
        [LIABILITIES_QUEUE, this.liabilities, "liabilities"],
        [RECURRING_QUEUE, this.recurring, "recurring"],
      ] as const;
      for (const [name, worker, product] of workers) {
        await this.boss.createQueue(name);
        await this.boss.work<SyncJob>(name, async (jobs: Job<SyncJob>[]) => {
          for (const job of jobs) {
            const { itemId } = job.data;
            if (this.config.get("FIN_BANK_SYNC") === "off") continue;
            try {
              // Jobs can outlive a restart. Never send an access token from
              // another profile/environment, or make requests in offline mode.
              if (this.config.get("FIN_LOCAL_DIR")) {
                const userId = localPlaidUser(this.config.get("FIN_LOCAL_PLAID"));
                const trial = this.config.get("FIN_LOCAL_TRIAL");
                if (!userId || (trial && product !== "transactions" && product !== "investments")) continue;
                const item = await this.owner.plaidItem.findFirst({
                  where: { id: itemId, userId, source: "plaid" },
                  select: {
                    id: true,
                    accounts: trial ? { select: { plaidAccountId: true, type: true, subtype: true } } : false,
                  },
                });
                if (!item) continue;
                if (
                  trial &&
                  (!item.accounts.length ||
                    investmentLink(pinnedKind(item.accounts)) !== (product === "investments"))
                )
                  continue;
              }
              const claimed = await writeProgress(
                this.owner,
                itemId,
                product,
                "syncing",
                job.id,
                job.data.after,
              );
              if (!claimed) continue;
              const { unlockId } = job.data;
              const check = unlockId ? this.sessions.trialLease(unlockId).assertActive : undefined;
              const result = await worker.syncItem(itemId, check);
              const attempt = job.data.attempt ?? 0;
              const { state, delay } = resultStatus(result, attempt);
              const current = await writeProgress(this.owner, itemId, product, state, job.id, job.id);
              if (current && this.config.get("FIN_LOCAL_TRIAL"))
                trialProgress(
                  state === "current"
                    ? product === "investments"
                      ? "investments-synced"
                      : "synced"
                    : delay
                      ? "waiting"
                      : "incomplete",
                );
              if (current && delay) {
                await this.boss!.sendAfter(
                  name,
                  { itemId, attempt: attempt + 1, after: job.id, unlockId },
                  this.config.get("FIN_LOCAL_TRIAL") ? { retryLimit: 0 } : null,
                  delay,
                );
              }
            } catch (error) {
              if (error instanceof NotFoundException) continue; // Disconnected while queued.
              if (job.data.unlockId && error instanceof UnauthorizedException) {
                // A locked or replaced session cannot start another Plaid read.
                await writeProgress(this.owner, itemId, product, "partial", job.id, job.id);
                continue;
              }
              const recorded = await writeProgress(
                this.owner,
                itemId,
                product,
                "error",
                job.id,
                job.id,
              ).catch(() => undefined);
              if (recorded && this.config.get("FIN_LOCAL_TRIAL")) trialProgress("needs-review");
              const code = (error as { response?: { data?: { error_code?: string } } })?.response?.data
                ?.error_code;
              // The transaction worker already marks its own scoped failure.
              // Only require reauthentication on an explicit login error.
              if (code === "ITEM_LOGIN_REQUIRED") {
                await this.owner.plaidItem
                  .updateMany({ where: { id: itemId, source: "plaid" }, data: { status: "login_required" } })
                  .catch(() => undefined);
              } else if (name === INVESTMENTS_QUEUE) {
                await this.owner.plaidItem
                  .updateMany({
                    where: {
                      id: itemId,
                      source: "plaid",
                      status: { not: "login_required" },
                      accounts: { every: { type: "investment" } },
                    },
                    data: { status: "error" },
                  })
                  .catch(() => undefined);
              }
              // pg-boss saves exceptions. Never give it provider requests,
              // response payloads, access tokens, or raw database errors.
              this.logger.error(name + " worker failed, job " + job.id);
              throw new Error(name + " worker failed.");
            }
          }
        });
      }

      // Daily balance snapshots (cron -> net-worth-over-time).
      await this.boss.createQueue(SNAPSHOT_QUEUE);
      await this.boss.work(SNAPSHOT_QUEUE, async () => {
        try {
          await this.snapshot.snapshotAllBalances();
        } catch {
          throw new Error("Balance snapshot failed.");
        }
      });
      await this.boss.schedule(SNAPSHOT_QUEUE, SNAPSHOT_CRON);
      if (role === "worker") {
        await this.owner.$executeRaw`GRANT SELECT ON fin_jobs.version,fin_jobs.queue TO fin_dispatch`;
        await this.owner
          .$executeRaw`GRANT INSERT,SELECT(id) ON fin_jobs.job,fin_jobs.job_common TO fin_dispatch`;
        await this.touch();
        this.heartbeat = setInterval(
          () => void this.touch().catch(() => this.logger.warn("Worker heartbeat failed")),
          30000,
        );
        this.heartbeat.unref();
      }

      this.ready = true;
      this.logger.log(
        `pg-boss started; workers on '${SYNC_QUEUE}', '${INVESTMENTS_QUEUE}', ` +
          `'${LIABILITIES_QUEUE}', '${RECURRING_QUEUE}', '${SNAPSHOT_QUEUE}' (daily ${SNAPSHOT_CRON})`,
      );
    } catch {
      this.logger.warn(
        "pg-boss failed to start. Verify the queue login, schema privileges and PostgreSQL availability.",
      );
    }
  }

  /** True once pg-boss has started and the worker is listening. */
  get started(): boolean {
    return this.ready;
  }

  /** Enqueue an incremental/initial sync for an Item. Propagate queue failures for retry. */
  async enqueueSync(itemId: string, unlockId?: string): Promise<void> {
    return this.enqueueProduct(itemId, "transactions", unlockId);
  }

  async enqueueInvestmentsSync(itemId: string, unlockId?: string): Promise<void> {
    return this.enqueueProduct(itemId, "investments", unlockId);
  }

  private async enqueueProduct(itemId: string, product: "transactions" | "investments", unlockId?: string) {
    const name = product === "investments" ? INVESTMENTS_QUEUE : SYNC_QUEUE;
    if (!this.ready || !this.boss) throw new ServiceUnavailableException("Sync queue unavailable.");
    if (this.config.get("FIN_LOCAL_TRIAL")) {
      const after = randomUUID();
      if (!(await writeProgress(this.owner, itemId, product, "syncing", after)))
        throw new NotFoundException("Connection was removed.");
      try {
        await this.boss.send(name, { itemId, after, unlockId }, { retryLimit: 0 });
      } catch {
        await writeProgress(this.owner, itemId, product, "error", after, after);
        throw new ServiceUnavailableException(
          "The connection is saved. Retry Refresh in Connected Accounts.",
        );
      }
      return;
    }
    await this.boss.send(name, { itemId });
  }

  /** Enqueue a liabilities sync (card / loan detail). Propagate queue failures for retry. */
  async enqueueLiabilitiesSync(itemId: string): Promise<void> {
    if (!this.ready || !this.boss) throw new ServiceUnavailableException("Sync queue unavailable.");
    await this.boss.send(LIABILITIES_QUEUE, { itemId });
  }

  /** Enqueue a recurring-transactions sync (subscriptions / bills). Propagate queue failures for retry. */
  async enqueueRecurringSync(itemId: string): Promise<void> {
    if (!this.ready || !this.boss) throw new ServiceUnavailableException("Sync queue unavailable.");
    await this.boss.send(RECURRING_QUEUE, { itemId });
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.heartbeat);
    await this.boss?.stop().catch(() => undefined);
  }
}
