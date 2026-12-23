import { HostedAi } from "./hosted-ai";
import { LocalSessions } from "../local/local-session";
import { TrialModel } from "../local/trial-model";
import { routeSchema } from "../local/ai-device";
import { Frontier } from "./frontier";
import { AdvisorMemory } from "./preferences";
import { ReviewService } from "./review";
import { Scenarios } from "./scenarios";
import { AlertsModule } from "../alerts/alerts.module";
import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Module,
  Post,
  Get,
  Put,
  Delete,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { CurrentUser } from "../auth/current-user.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { SkipUserContext } from "../auth/skip-user-context.decorator";
import { AggregationsModule } from "../aggregations/aggregations.module";
import { InvestmentsModule } from "../investments/investments.module";
import { BudgetsModule } from "../budgets/budgets.module";
import { GoalsModule } from "../goals/goals.module";
import { LiabilitiesModule } from "../liabilities/liabilities.module";
import { RecurringModule } from "../recurring/recurring.module";
import { TransactionsModule } from "../transactions/transactions.module";
import { Planner, planSchema } from "./planner";
import { Advisor } from "./advisor.service";
import { recentChat } from "./local-answer";

const request = z
  .object({
    scope: z.enum(["finance", "portfolio"]),
    question: z.string().trim().min(1).max(600),
    route: routeSchema.optional(),
    previous: planSchema.optional(),
    history: z.array(planSchema).max(6).optional(),
    recent: recentChat.optional(),
  })
  .strict();

@Controller("advisor")
class AdvisorController {
  constructor(
    private readonly advisor: Advisor,
    private readonly memory: AdvisorMemory,
    private readonly reviews: ReviewService,
    private readonly routing: HostedAi,
  ) {}
  @Get("routing")
  status(@CurrentUser() user: AuthUser) {
    return this.routing.status(user);
  }
  @Put("routing")
  route(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.routing.save(user, body);
  }
  @Get("memory")
  preferences(@CurrentUser() user: AuthUser) {
    return this.memory.get(user.id);
  }
  @Put("memory")
  save(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return this.memory.save(user.id, body);
  }
  @Get("review")
  review(@CurrentUser() user: AuthUser) {
    return this.reviews.get(user.id);
  }
  @Post()
  @HttpCode(200)
  @SkipUserContext()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  ask(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = request.safeParse(body);
    if (!input.success) throw new BadRequestException("Enter a question up to 600 characters.");
    const { question, scope, previous } = input.data;
    return this.advisor.ask(
      user,
      question,
      scope,
      previous,
      input.data.history,
      input.data.route,
      user.localTrial ? input.data.recent : undefined,
    );
  }
}
@Controller("local/ai")
@SkipUserContext()
class DeviceAiController {
  constructor(
    private readonly sessions: LocalSessions,
    private readonly frontier: Frontier,
  ) {}
  @Get()
  read(@CurrentUser() user: AuthUser) {
    return this.sessions.ai.status(user);
  }
  @Put()
  @Throttle({ default: { limit: 12, ttl: 60000 } })
  save(@CurrentUser() user: AuthUser, @Body() value: unknown) {
    return this.sessions.ai.save(user, value);
  }
  @Delete()
  remove(@CurrentUser() user: AuthUser) {
    return this.sessions.ai.clear(user);
  }
  @Post("check")
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  check(@CurrentUser() user: AuthUser) {
    return this.frontier.check(user);
  }
}

@Module({
  imports: [
    AlertsModule,
    AggregationsModule,
    InvestmentsModule,
    BudgetsModule,
    GoalsModule,
    LiabilitiesModule,
    RecurringModule,
    TransactionsModule,
  ],
  controllers: [AdvisorController, DeviceAiController],
  providers: [HostedAi, Advisor, Frontier, Planner, TrialModel, AdvisorMemory, ReviewService, Scenarios],
})
export class AdvisorModule {}
