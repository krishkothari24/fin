import { GoalKind } from "@fin/shared";
import {
  IsIn,
  IsISO8601,
  Matches,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";

const GOAL_KINDS: GoalKind[] = ["savings", "debt_payoff"];

export class CreateGoalDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @IsIn(GOAL_KINDS)
  kind!: GoalKind;

  @Matches(/^(?!0+(?:\.0+)?$)\d{1,15}(?:\.\d{1,2})?$/)
  targetAmount!: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true }, { message: "targetDate must be YYYY-MM-DD" })
  targetDate?: string;

  @IsOptional()
  @IsUUID()
  linkedAccountId?: string;

  @IsOptional()
  @Matches(/^\d{1,15}(?:\.\d{1,4})?$/)
  currentAmountOverride?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
