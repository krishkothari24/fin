import { IsOptional, Matches } from "class-validator";

export class ListBudgetsQuery {
  /** YYYY-MM. Defaults to the current calendar month. */
  @IsOptional()
  @Matches(/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/)
  month?: string;
}
