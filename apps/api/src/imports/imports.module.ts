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
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsUUID,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Max,
  Min,
  ValidateNested,
} from "class-validator";
import { ConfigService } from "@nestjs/config";
import { PERSONAL_ID } from "../local/identity";
import { Type } from "class-transformer";
import { PriceUpdateInput, accountKinds, AccountKind, ImportInput, ImportKind } from "@fin/shared";
import { CurrentUser } from "../auth/current-user.decorator";
import { AuthUser } from "../auth/supabase-jwt.guard";
import { ImportsService } from "./imports.service";
import { linkedHistory } from "./linked-history";
import { PrismaService } from "../prisma/prisma.service";

class Balance {
  @Matches(/^-?\d{1,15}(\.\d{1,4})?$/) balance!: string;
  @IsOptional() @Matches(/^\d{1,15}(\.\d{1,4})?$/) minimum?: string;
  @IsOptional() @Matches(/^\d{1,3}(\.\d{1,4})?$/) apr?: string;
  @IsOptional() @IsString() @Length(10, 10) due?: string;
}
class CreateAccount extends Balance {
  @IsString() @Length(1, 100) name!: string;
  @IsString() @Length(1, 100) institution!: string;
  @IsIn(accountKinds) kind!: AccountKind;
}
class PriceFile implements PriceUpdateInput {
  @IsArray()
  @ArrayUnique()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID("4", { each: true })
  accountIds!: string[];
  @IsString() @Length(10, 10) asOf!: string;
  @IsString() @Length(1, 100000) csv!: string;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) confirmation?: string;
}
class ImportFile implements ImportInput {
  @IsOptional() @IsBoolean() adjustBalance?: boolean;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) revision?: string;
  @IsIn(["transactions", "positions", "activity", "balances"]) kind!: ImportKind;
  @IsString() @Length(1, 1500000) csv!: string;
  @IsOptional() @IsBoolean() expensesPositive?: boolean;
  @IsOptional() @IsString() @MaxLength(10) asOf?: string;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) confirmation?: string;
}
class Period {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) start!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) end!: string;
  @IsInt() @Min(0) @Max(5000) entries!: number;
}
class CardPeriod extends Period {
  @IsInt() @Min(-999999999999999) @Max(999999999999999) opening!: number;
  @IsInt() @Min(-999999999999999) @Max(999999999999999) closing!: number;
}
class CardFile extends ImportFile {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(26)
  @ValidateNested({ each: true })
  @Type(() => CardPeriod)
  cardStatements?: CardPeriod[];
  @IsOptional() @IsBoolean() fillCloses?: boolean;
}
class HistoryFile extends CardFile {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(26)
  @ValidateNested({ each: true })
  @Type(() => Period)
  periods?: Period[];
}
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
