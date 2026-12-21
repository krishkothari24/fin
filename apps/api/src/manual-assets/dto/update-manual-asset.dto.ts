import { MANUAL_ASSET_CATEGORIES, ManualAssetCategory, ManualAssetKind } from "@fin/shared";
import { IsIn, Matches, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

const MANUAL_ASSET_KINDS: ManualAssetKind[] = ["asset", "liability"];

/** Partial edit of a manual asset/liability — every field optional. */
export class UpdateManualAssetDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(MANUAL_ASSET_KINDS)
  kind?: ManualAssetKind;

  @IsOptional()
  @IsIn(MANUAL_ASSET_CATEGORIES)
  category?: ManualAssetCategory;

  @IsOptional()
  @Matches(/^\d{1,14}(?:\.\d{1,4})?$/)
  currentValue?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
