import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomBytes } from "node:crypto";
import type { AiDeviceStatus, AiRoute, AiMode } from "@fin/shared";
import { z } from "zod";
import type { AuthUser } from "../auth/supabase-jwt.guard";
import { PrismaService } from "../prisma/prisma.service";
import { dollars, modeSchema, usageMonth } from "../local/ai-device";

const patch = z
  .object({
    mode: modeSchema,
    version: z.union([z.literal(""), z.string().regex(/^[a-f0-9]{32}$/)]),
    shareMetrics: z.boolean(),
  })
  .strict();
type Row = {
  mode: AiMode;
  version: string;
  metrics: boolean;
  period: string;
  spent: bigint;
  pending: bigint;
  calls: number;
};
@Injectable()
export class HostedAi {
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService,
  ) {}
  private get key() {
    if (this.config.get("FIN_LOCAL_DIR")) throw new NotFoundException();
    if (this.config.get("FIN_AI") !== "off") return this.config.get<string>("OPENAI_API_KEY");
  }
  private get limit() {
    return Number(this.config.get("FIN_AI_BUDGET_CENTS") ?? 200);
  }
  // HTTP settings handlers already run inside the authenticated transaction.
  async status(user: AuthUser): Promise<AiDeviceStatus> {
    const enabled = !!this.key,
      month = usageMonth();
    const [row] = enabled
      ? await this.db.$queryRaw<
          Row[]
        >`SELECT mode,version,metrics,period,spent,pending,calls FROM fin_private.routing WHERE user_id=${user.id}::uuid`
      : [];
    const current = row?.period === month ? row : undefined;
    return {
      credential: enabled ? "hosted" : "none",
      mode: row?.mode ?? "local",
      version: row?.version ?? "",
      shareMetrics: row?.metrics ?? false,
      monthlyBudgetCents: this.limit,
      usage: {
        month,
        calls: current?.calls ?? 0,
        estimatedUsd: dollars(Number(current?.spent ?? 0)),
        reservedUsd: dollars(Number(current?.pending ?? 0)),
      },
    };
  }
  async save(user: AuthUser, input: unknown) {
    if (!this.key) throw new NotFoundException();
    const parsed = patch.safeParse(input);
    if (!parsed.success) throw new BadRequestException("Check your routing settings.");
    const { mode, version, shareMetrics } = parsed.data;
    const next = randomBytes(16).toString("hex");
    const changed = await this.db
      .$executeRaw`INSERT INTO fin_private.routing AS r(user_id,mode,version,metrics,period)
 VALUES(${user.id}::uuid,${mode},${next},${mode !== "local" && shareMetrics},${usageMonth()})
 ON CONFLICT(user_id) DO UPDATE SET mode=excluded.mode,version=excluded.version,metrics=excluded.metrics WHERE r.version=${version}`;
    if (!changed) throw new ConflictException("Routing changed. Refresh before saving.");
    return this.status(user);
  }
  async authorize(user: AuthUser, route: AiRoute) {
    if (!this.key || route.mode === "local") return;
    const s = await this.db.withUserContext(user.id, () => this.status(user));
    if (
      !s.version ||
      s.version !== route.version ||
      s.mode === "local" ||
      (s.mode !== "auto" && s.mode !== route.mode)
    )
      return;
    return { mode: route.mode, shareMetrics: s.shareMetrics };
  }
  // One row per invited member. Concurrent turns serialize at UPDATE, even
  // across overlapping Render deploys. No question or response is stored.
  async reserve(user: AuthUser, route: AiRoute, nanos: number) {
    const key = this.key,
      month = usageMonth(),
      limit = this.limit * 1e7;
    if (!key || !Number.isSafeInteger(nanos) || nanos <= 0 || route.mode === "local") return;
    const changed = await this.db.withUserContext(
      user.id,
      () => this.db.$executeRaw`
 UPDATE fin_private.routing SET period=${month},
 calls=CASE WHEN period=${month} THEN calls+1 ELSE 1 END,
 spent=CASE WHEN period=${month} THEN spent ELSE 0 END,
 pending=CASE WHEN period=${month} THEN pending ELSE 0 END + ${nanos}
 WHERE user_id=${user.id}::uuid AND version=${route.version} AND mode IN ('auto',${route.mode})
 AND period<=${month} AND (CASE WHEN period=${month} THEN pending+spent ELSE 0 END)+${nanos}<=${limit}`,
    );
    if (!changed) return;
    let open = true;
    return {
      key,
      settle: async (cost: number) => {
        if (!open || !Number.isSafeInteger(cost) || cost < 0) return;
        open = false;
        await this.db.withUserContext(
          user.id,
          () => this.db
            .$executeRaw`UPDATE fin_private.routing SET pending=pending-${nanos}, spent=spent+${cost}
 WHERE user_id=${user.id}::uuid AND period=${month} AND pending>=${nanos}`,
        );
      },
    };
  }
}
