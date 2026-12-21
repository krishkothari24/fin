import { Transform } from "class-transformer";
import { IsUUID, ArrayMaxSize, IsArray, IsObject, IsOptional, Matches } from "class-validator";
import { Body, Controller, Get, HttpCode, Post, Put, Query } from "@nestjs/common";
import { CurrentUser } from "../auth/current-user.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { ListInvestmentTransactionsQuery } from "./dto/list-investment-transactions.query";
import { InvestmentsService } from "./investments.service";

class PerformanceQuery {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) start!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) end!: string;
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.split(",") : value))
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID("all", { each: true })
  accountId?: string[];
}
class ReviewQuery {
  @IsOptional() @Matches(/^\d{1,10}(\.\d{1,2})?$/) contribution?: string;
}
class Targets {
  @IsObject() targets!: Record<string, number>;
}
class Scenario extends ReviewQuery {
  @IsArray()
  @ArrayMaxSize(500)
  @Matches(/^[A-Z0-9][A-Z0-9.\-]{0,15}$/, { each: true })
  skipSymbols!: string[];
}

/** Read API for Plaid Investments: current holdings + investment transactions. */
@Controller("investments")
export class InvestmentsController {
  constructor(private readonly investments: InvestmentsService) {}

  @Get("performance")
  performance(@CurrentUser() user: AuthUser, @Query() query: PerformanceQuery) {
    return this.investments.performance(user.id, query.start, query.end, query.accountId);
  }
  @Get("review")
  review(@CurrentUser() user: AuthUser, @Query() query: ReviewQuery) {
    return this.investments.review(user.id, query.contribution);
  }
  // A read-only simulation. Keep deposit amounts and selected tickers out of URLs.
  @Post("scenario")
  @HttpCode(200)
  scenario(@CurrentUser() user: AuthUser, @Body() body: Scenario) {
    return this.investments.review(user.id, body.contribution ?? "0", body.skipSymbols);
  }
  @Put("targets")
  targets(@CurrentUser() user: AuthUser, @Body() body: Targets) {
    return this.investments.setTargets(user.id, body.targets);
  }

  /** Current positions (hidden accounts excluded) + portfolio value/cost-basis/gain. */
  @Get("holdings")
  holdings(@CurrentUser() user: AuthUser) {
    return this.investments.listHoldings(user.id);
  }

  /** Buys / sells / dividends / fees / transfers, filtered + paginated. */
  @Get("transactions")
  transactions(@CurrentUser() user: AuthUser, @Query() query: ListInvestmentTransactionsQuery) {
    return this.investments.listInvestmentTransactions(user.id, query);
  }
}
