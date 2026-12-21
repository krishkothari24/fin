import { Module } from "@nestjs/common";
import { TransactionsController } from "./transactions.controller";
import { TransactionsService } from "./transactions.service";
import { ReconciliationService } from "./reconciliation";

@Module({
  controllers: [TransactionsController],
  providers: [TransactionsService, ReconciliationService],
})
export class TransactionsModule {}
