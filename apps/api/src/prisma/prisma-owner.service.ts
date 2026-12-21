import { Injectable, OnModuleDestroy, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaClient } from "@prisma/client";

/** Secondary background client. Hosted API uses fin_dispatch. The separate
 * worker uses fin_worker. Only the isolated local launcher uses its owner. */
@Injectable()
export class PrismaOwnerService extends PrismaClient implements OnModuleDestroy {
  constructor(@Optional() config?: ConfigService) {
    // Worker and producer can start in separate Nest contexts. Keep each
    // hosted login bound to its own process settings at construction time.
    const trial = process.env.FIN_LOCAL_TRIAL === "guided";
    const url = trial
      ? config?.getOrThrow<string>("DIRECT_URL")
      : process.env.FIN_PROCESS_ROLE
        ? process.env.QUEUE_DATABASE_URL
        : process.env.DIRECT_URL;
    if ((trial || process.env.FIN_PROCESS_ROLE) && !url)
      throw new Error("Missing restricted queue connection.");
    super(url ? { datasourceUrl: url } : {});
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
