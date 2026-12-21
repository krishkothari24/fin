import { Controller, Get, OnApplicationBootstrap, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SkipThrottle } from "@nestjs/throttler";
import { Public } from "../auth/public.decorator";
import { PrismaService } from "../prisma/prisma.service";
import { QueueService } from "../sync/queue.service";

@Public()
@SkipThrottle()
@Controller("health")
export class HealthController implements OnApplicationBootstrap {
  constructor(
    private readonly db: PrismaService,
    private readonly queue: QueueService,
    private readonly config: ConfigService,
  ) {}

  async onApplicationBootstrap() {
    if (this.config.get("NODE_ENV") === "production" || this.config.get("FIN_LOCAL_DIR")) {
      if (this.config.get("FIN_PROCESS_ROLE") !== "worker" && !(await this.db.isRuntimeIsolated()))
        throw new Error(
          "Unsafe database role or missing row security. Connect DATABASE_URL as app_runtime and run all migrations via DIRECT_URL.",
        );
      if (!this.queue.started)
        throw new Error(
          "Sync workers unavailable. Check the session-mode connection and start the background worker first.",
        );
    }
  }

  @Get()
  check() {
    return { status: "ok", service: "fin-api", ts: new Date().toISOString() };
  }

  @Get("ready")
  async ready() {
    if (
      !(await this.queue.workerAvailable().catch(() => false)) ||
      !(await this.db.isRuntimeIsolated().catch(() => false))
    )
      throw new ServiceUnavailableException("Service not ready");
    return { status: "ready" };
  }
}
