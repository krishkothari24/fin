import { parse } from "csv-parse/browser/esm/sync";
import { importIdentity, parseImportRows, readOfx, statementFingerprint } from "@fin/shared";
import { prepareStatement } from "@/lib/statement-csv";
import { currentDay } from "@/lib/format";
import type { LedgerImport } from "./ledger";

export async function readStatement(file: File) {
  if (file.size > 1_500_000) throw new Error("Choose a file up to 1.5 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ofx = /\.(ofx|qfx)$/i.test(file.name);
  if (!ofx && !/\.csv$/i.test(file.name)) throw new Error("Choose a CSV, OFX, or QFX statement.");
  const statement = ofx ? await readOfx(bytes, "depository") : null;
  const csv = statement?.csv ?? new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const grouped = prepareStatement(csv);
  if (grouped?.error) throw new Error(grouped.error);
  return {
    ofx,
    pending: statement?.pending ?? 0,
    sources: grouped?.accounts ?? [{ label: "Statement", value: "0", csv }],
  };
}

export function statementEntries(csv: string, accountId: string, expensesPositive: boolean): LedgerImport["entries"] {
  const rows: string[][] = parse(csv, { bom: true, skip_empty_lines: true, trim: true, max_record_size: 16000 });
  const transactions = parseImportRows(rows, { kind: "transactions", csv, expensesPositive }, currentDay(), true);
  const occurrences = new Map<string, number>();

  return transactions.map((entry) => {
    if (entry.kind !== "transactions") throw new Error("Choose a transaction statement.");
    const digest = statementFingerprint(JSON.stringify(importIdentity(entry, accountId)));
    const occurrence = occurrences.get(digest) ?? 0;
    if (entry.externalId && occurrence > 0) throw new Error("Duplicate transaction ID in this file.");
    occurrences.set(digest, occurrence + 1);
    const match = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(entry.amount);
    if (!match) throw new Error("Check the amount precision in this statement.");
    const [, sign, dollars, fraction = ""] = match;
    const magnitude = BigInt(dollars) * 10_000n + BigInt(fraction.padEnd(4, "0"));
    return {
      key: `import:${digest}:${occurrence}`,
      name: entry.name,
      date: entry.date,
      amount: entry.amount,
      amountUnits: (sign === "-" ? -magnitude : magnitude).toString(),
      authorizedDate: entry.authorizedDate,
      time: entry.time,
      category: entry.category,
    };
  });
}
