import {
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from "@nestjs/common";
import type { OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { LocalSessions } from "../local/local-session";
import { ItemsService } from "./items.service";

// Connections become due independently. Poll their local timestamps on a short
// interval so a connection can become due during an existing unlock.
const DUE_CHECK_MS = 5 * 60_000;

@Injectable()
export class TrialSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrialSyncScheduler.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly config: ConfigService,
    private readonly sessions: LocalSessions,
    private readonly items: ItemsService,
  ) {}

  onModuleInit() {
    if (
      this.config.get("FIN_LOCAL_TRIAL") !== "guided" ||
      this.config.get("FIN_BANK_SYNC") === "off"
    )
      return;
    this.timer = setInterval(() => void this.checkDue(), DUE_CHECK_MS).unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  private async checkDue() {
    try {
      // The lease checks the current unlock without extending its lifetime.
      await this.items.syncAll(this.sessions.trialLease(), "scheduled");
    } catch (error) {
      if (
        error instanceof UnauthorizedException ||
        error instanceof ConflictException
      )
        return;
      this.logger.warn("Couldn’t start scheduled account sync.");
    }
  }
}
