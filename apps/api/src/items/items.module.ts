import { Module } from "@nestjs/common";
import { InvestmentsModule } from "../investments/investments.module";
import { PlaidModule } from "../plaid/plaid.module";
import { SyncModule } from "../sync/sync.module";
import { ItemsController } from "./items.controller";
import { ItemsService } from "./items.service";
import { TrialSyncScheduler } from "./trial-sync-scheduler";
import { PlaidLinkController } from "./plaid-link.controller";
import { IPhoneSyncController } from "../local/iphone-sync";
import { LocalLinkController } from "../local/local-link";

@Module({
  imports: [PlaidModule, SyncModule, InvestmentsModule],
  controllers: [PlaidLinkController, ItemsController, LocalLinkController, IPhoneSyncController],
  providers: [ItemsService, TrialSyncScheduler],
  exports: [ItemsService],
})
export class ItemsModule {}
