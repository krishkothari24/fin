import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
} from "@nestjs/common";
import { CurrentUser } from "../auth/current-user.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { ListRecurringQuery } from "./dto/list-recurring.query";
import { RecurringService } from "./recurring.service";
import { PaymentCorrectionDto } from "./dto/payment-correction.dto";
import { PaymentsService } from "./payments.service";
import { CashForecastService } from "./cash-forecast.service";

/** Read API for Plaid Recurring Transactions: detected subscriptions / bills / paychecks. */
@Controller("recurring")
export class RecurringController {
  constructor(
    private readonly recurring: RecurringService,
    private readonly payments: PaymentsService,
    private readonly forecast: CashForecastService,
  ) {}

  /** Recurring streams split into inflows / outflows, with monthly run-rate totals. */
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListRecurringQuery) {
    return this.recurring.listRecurring(user.id, query);
  }

  @Get("payments")
  listPayments(@CurrentUser() user: AuthUser) {
    return this.payments.list(user.id);
  }

  @Get("cash-forecast")
  forecastInputs(
    @CurrentUser() user: AuthUser,
    @Query("accountId", ParseUUIDPipe) accountId: string,
  ) {
    return this.forecast.inputs(user.id, accountId);
  }

  @Get("payments/:accountId/:key/charges")
  charges(
    @CurrentUser() user: AuthUser,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Param("key") key: string,
  ) {
    return this.payments.history(user.id, accountId, key);
  }

  @Put("payments/:accountId/:key")
  save(
    @CurrentUser() user: AuthUser,
    @Param("accountId", ParseUUIDPipe) accountId: string,
    @Param("key") key: string,
    @Body() input: PaymentCorrectionDto,
  ) {
    return this.payments.save(user.id, accountId, key, input);
  }
}
