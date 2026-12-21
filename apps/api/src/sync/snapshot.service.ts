import { today as reportingDay } from "../calendar";
import { Injectable, Logger } from "@nestjs/common";
import { PrismaOwnerService } from "../prisma/prisma-owner.service";

/** One cross-user daily backfill. Imports and connected balance changes write
 * their own same-day snapshots. Never overwrite a more recent observation
 * with a balance read by the nightly job before a concurrent refresh. */
@Injectable()
export class SnapshotService {
  private readonly logger = new Logger(SnapshotService.name);
  constructor(private readonly prisma: PrismaOwnerService) {}

  async snapshotAllBalances(): Promise<{ accounts: number }> {
    const day = reportingDay();
    const accounts = await this.prisma.$executeRaw`
      INSERT INTO balance_snapshots (id, account_id, date, current, available)
        SELECT gen_random_uuid(), id, ${day}::date, current_balance, available_balance
        FROM accounts WHERE current_balance IS NOT NULL ORDER BY id
      ON CONFLICT (account_id, date) DO NOTHING`;
    this.logger.log(`filled ${accounts} missing daily balance snapshots`);
    return { accounts };
  }
}
