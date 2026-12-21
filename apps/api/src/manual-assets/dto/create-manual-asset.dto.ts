import { MANUAL_ASSET_CATEGORIES, ManualAssetCategory, ManualAssetKind } from "@fin/shared";
import { IsIn, Matches, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

const MANUAL_ASSET_KINDS: ManualAssetKind[] = ["asset", "liability"];

/** A user-entered, off-platform net-worth item (house, car, cash, crypto, manual debt…). */
export class CreateManualAssetDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @IsIn(MANUAL_ASSET_KINDS)
  kind!: ManualAssetKind;

  @IsIn(MANUAL_ASSET_CATEGORIES)
  category!: ManualAssetCategory;

  @Matches(/^\d{1,14}(?:\.\d{1,4})?$/)
  currentValue!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
