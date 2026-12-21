import { parse } from "csv-parse/browser/esm/sync";
import { statementAccounts } from "@fin/shared";

const line = (values: string[]) =>
  values.map((v) => (/[,"\r\n]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v)).join(",");
export function prepareStatement(csv: string) {
  if (!csv.trim()) return null;
  if (csv.length > 1_500_000) return { error: "Split the file into parts under 1.5 MB." } as const;
  let lines: string[][];
  try {
    lines = parse(csv, { bom: true, skip_empty_lines: true, trim: true, max_record_size: 16000 });
  } catch {
    return { error: "Check the CSV header, quotation marks and number of columns on each row." } as const;
  }
  if (lines.length < 2 || lines.length > 5001)
    return { error: "Include a header and 1–5,000 data rows." } as const;
  const [headers, ...rows] = lines;
  try {
    const groups = statementAccounts(headers, rows);
    if (!groups) return null;
    if (groups.accounts.length > 100)
      return { error: "Too many distinct accounts. Export one account at a time." } as const;
    const head = line(groups.headers);
    return {
      accounts: groups.accounts.map((g, index) => ({
        label: g.label || "Statement",
        value: String(index),
        count: g.rows.length,
        csv: [head, ...g.rows.map(line)].join("\n"),
      })),
    } as const;
  } catch {
    return {
      error: "Some rows have no account. Fill in their account column or export one account at a time.",
    } as const;
  }
}
