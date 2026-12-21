import { Matches } from "class-validator";

/** Set (create or replace) the monthly limit for one category. */
export class UpsertBudgetDto {
  @Matches(/^(?!0+(?:\.0+)?$)\d{1,15}(?:\.\d{1,2})?$/)
  monthlyLimit!: string;
}
