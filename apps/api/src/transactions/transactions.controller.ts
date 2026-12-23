import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Put, Query } from "@nestjs/common";
import { CurrentUser } from "../auth/current-user.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { ListTransactionsQuery } from "./dto/list-transactions.query";
import { UpdateTransactionDetailDto } from "./dto/update-transaction-detail.dto";
import { SetTransactionSplitsDto } from "./dto/set-transaction-splits.dto";
import { TransactionsService } from "./transactions.service";
import { ConfirmTransfer, ReconciliationService, ReviewQuery, StatementQuery } from "./reconciliation";
import { CloseDecision, MonthlyCloseService } from "./monthly-close";

@Controller("transactions")
export class TransactionsController {
  constructor(
    private readonly transactions: TransactionsService,
    private readonly reconciliation: ReconciliationService,
    private readonly close: MonthlyCloseService,
  ) {}

  @Get("monthly-close")
  monthlyClose(@CurrentUser() user: AuthUser, @Query() query: StatementQuery) {
    return this.close.list(user.id, query.month);
  }

  @Put("monthly-close")
  approveCloseDecision(@CurrentUser() user: AuthUser, @Body() body: CloseDecision) {
    return this.close.decide(user.id, body);
  }

  @Get("statement")
  statement(@CurrentUser() user: AuthUser, @Query() query: StatementQuery) {
    return this.reconciliation.statement(user.id, query.month);
  }

  @Get("transfer-candidates")
  candidates(@CurrentUser() user: AuthUser, @Query() query: StatementQuery) {
    return this.reconciliation.candidates(user.id, query.month);
  }

  @Get("transfer-review")
  review(@CurrentUser() user: AuthUser, @Query() query: ReviewQuery) {
    return this.reconciliation.review(user.id, query);
  }

  @Put("transfer-candidates")
  confirm(@CurrentUser() user: AuthUser, @Body() body: ConfirmTransfer) {
    return this.reconciliation.mark(user.id, body);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListTransactionsQuery) {
    return this.transactions.list(user.id, query);
  }

  @Get("merchant-rules")
  rules(@CurrentUser() user: AuthUser) {
    return this.transactions.rules(user.id);
  }

  @Delete("merchant-rules/:id")
  removeRule(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.transactions.removeRule(user.id, id);
  }

  @Patch(":id")
  updateDetail(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateTransactionDetailDto,
  ) {
    return this.transactions.updateDetail(user.id, id, dto);
  }

  @Put(":id/splits")
  setSplits(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: SetTransactionSplitsDto,
  ) {
    return this.transactions.setSplits(user.id, id, dto);
  }

  @Delete(":id/splits")
  clearSplits(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.transactions.clearSplits(user.id, id);
  }
}
