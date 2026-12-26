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
import { Type } from "class-transformer";
import { PriceUpdateInput, accountKinds, AccountKind, ImportInput, ImportKind } from "@fin/shared";
export class Balance {
  @Matches(/^-?\d{1,15}(\.\d{1,4})?$/) balance!: string;
  @IsOptional() @Matches(/^\d{1,15}(\.\d{1,4})?$/) minimum?: string;
  @IsOptional() @Matches(/^\d{1,3}(\.\d{1,4})?$/) apr?: string;
  @IsOptional() @IsString() @Length(10, 10) due?: string;
}
export class CreateAccount extends Balance {
  @IsString() @Length(1, 100) name!: string;
  @IsString() @Length(1, 100) institution!: string;
  @IsIn(accountKinds) kind!: AccountKind;
}
export class PriceFile implements PriceUpdateInput {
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
export class ImportFile implements ImportInput {
  @IsOptional() @IsBoolean() adjustBalance?: boolean;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) revision?: string;
  @IsIn(["transactions", "positions", "activity", "balances"]) kind!: ImportKind;
  @IsString() @Length(1, 1500000) csv!: string;
  @IsOptional() @IsBoolean() expensesPositive?: boolean;
  @IsOptional() @IsString() @MaxLength(10) asOf?: string;
  @IsOptional() @Matches(/^[a-f0-9]{64}$/) confirmation?: string;
}
export class Period {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) start!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) end!: string;
  @IsInt() @Min(0) @Max(5000) entries!: number;
}
export class CardPeriod extends Period {
  @IsInt() @Min(-999999999999999) @Max(999999999999999) opening!: number;
  @IsInt() @Min(-999999999999999) @Max(999999999999999) closing!: number;
}
export class CardFile extends ImportFile {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(26)
  @ValidateNested({ each: true })
  @Type(() => CardPeriod)
  cardStatements?: CardPeriod[];
  @IsOptional() @IsBoolean() fillCloses?: boolean;
}
export class HistoryFile extends CardFile {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(26)
  @ValidateNested({ each: true })
  @Type(() => Period)
  periods?: Period[];
}
