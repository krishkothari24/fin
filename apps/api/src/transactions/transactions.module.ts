import { Module } from "@nestjs/common";
import { TransactionsController } from "./transactions.controller";
import { TransactionsService } from "./transactions.service";
import { ReconciliationService } from "./reconciliation";
import { MonthlyCloseService } from "./monthly-close";

@Module({
  controllers: [TransactionsController],
  providers: [TransactionsService, ReconciliationService, MonthlyCloseService],
  exports: [MonthlyCloseService],
})
export class TransactionsModule {}
