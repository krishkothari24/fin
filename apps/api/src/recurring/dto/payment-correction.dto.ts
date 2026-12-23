import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from "class-validator";
import { Transform } from "class-transformer";
import {
  PAYMENT_FREQUENCIES,
  PAYMENT_KINDS,
  PaymentCorrection,
  PaymentKind,
  RecurringFrequency,
} from "@fin/shared";

export class PaymentCorrectionDto implements PaymentCorrection {
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(PAYMENT_KINDS)
  kind?: PaymentKind;

  @IsOptional()
  @IsIn(PAYMENT_FREQUENCIES)
  frequency?: RecurringFrequency;

  @IsOptional()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/)
  amount?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^(19|20)\d{2}-\d{2}-\d{2}$/)
  nextDate?: string;

  @IsOptional()
  @IsBoolean()
  hidden?: boolean;

  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^(19|20)\d{2}-\d{2}-\d{2}$/)
  paidDate?: string;
}
