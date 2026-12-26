import { BadRequestException } from "@nestjs/common";
import {
  ImportValidationError,
  isoDate as normalizeDate,
  parseImportRows,
  type ImportInput,
  type ParsedRow,
} from "@fin/shared";
import { parse } from "csv-parse/sync";
import { createHash } from "node:crypto";
import { today } from "../calendar";

export type { ParsedRow };

function asBadRequest<T>(parseValue: () => T): T {
  try {
    return parseValue();
  } catch (error) {
    if (error instanceof ImportValidationError) throw new BadRequestException(error.message);
    throw error;
  }
}

export function fingerprint(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export function isoDate(value: string) {
  return asBadRequest(() => normalizeDate(value));
}

export function parseImport(opts: ImportInput, postedOnly = false) {
  let data: string[][];
  try {
    data = parse(opts.csv, { bom: true, skip_empty_lines: true, trim: true, max_record_size: 16000 });
  } catch {
    throw new BadRequestException(
      "Malformed CSV. Use one header row and matching columns. Quote descriptions or amounts containing commas.",
    );
  }
  return asBadRequest(() => parseImportRows(data, opts, today(), postedOnly));
}
