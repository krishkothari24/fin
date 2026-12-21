import { Controller, Body, Get, Put, Module } from "@nestjs/common";
import { CurrentUser } from "../auth/current-user.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { BudgetsModule } from "../budgets/budgets.module";
import { LiabilitiesModule } from "../liabilities/liabilities.module";
import { RecurringModule } from "../recurring/recurring.module";
import { AlertsService } from "./alerts.service";

@Controller("alerts")
class AlertsController {
  constructor(private readonly service: AlertsService) {}
  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.list(user.id);
  }
  @Put("preferences")
  save(@CurrentUser() user: AuthUser, @Body() settings: unknown) {
    return this.service.save(user.id, settings);
  }
}
@Module({
  imports: [BudgetsModule, LiabilitiesModule, RecurringModule],
  providers: [AlertsService],
  controllers: [AlertsController],
  exports: [AlertsService],
})
export class AlertsModule {}
