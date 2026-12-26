import {
  Body,
  Controller,
  Get,
  Delete,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PERSONAL_ID } from "../local/identity";
import { CurrentUser } from "../auth/current-user.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { ImportsService } from "./imports.service";
import { linkedHistory } from "./linked-history";
import { PrismaService } from "../prisma/prisma.service";

import { Balance, CreateAccount, PriceFile, HistoryFile, CardFile } from "./input";
@Controller("imports")
class ImportsController {
  constructor(
    private readonly imports: ImportsService,
    private readonly db: PrismaService,
    private readonly config: ConfigService,
  ) {}
  @Post(":id/history")
  history(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() input: HistoryFile) {
    if (user.localTrial !== "guided" || user.localPlaid !== "production") throw new NotFoundException();
    return linkedHistory(this.db, user.id, id, input);
  }
  @Post("accounts")
  create(@CurrentUser() user: AuthUser, @Body() input: CreateAccount) {
    return this.imports.create(user.id, input);
  }
  @Put(":id/balance")
  balance(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() input: Balance) {
    return this.imports.balance(user.id, id, input);
  }
  @Get(":id/positions")
  draft(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.imports.draft(user.id, id);
  }
  @Post("prices")
  prices(@CurrentUser() user: AuthUser, @Body() input: PriceFile) {
    return this.imports.prices(user.id, input);
  }
  @Post(":id")
  import(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() input: CardFile) {
    if (input.cardStatements || input.fillCloses !== undefined) {
      if (!this.config.get("FIN_LOCAL_DIR") || user.id !== PERSONAL_ID || !input.cardStatements)
        throw new NotFoundException();
      return linkedHistory(this.db, user.id, id, input, "import");
    }
    return this.imports.run(user.id, id, input);
  }
  @Delete(":id/activity/:tx")
  removeTrade(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("tx", ParseUUIDPipe) tx: string,
  ) {
    return this.imports.removeActivity(user.id, id, tx);
  }
  @Delete(":id/transactions/:tx")
  remove(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("tx", ParseUUIDPipe) tx: string,
  ) {
    return this.imports.removeEntry(user.id, id, tx);
  }
}
@Module({ controllers: [ImportsController], providers: [ImportsService] })
export class ImportsModule {}
