import type { TransferSide } from "@fin/shared";
import { statementFile } from "./reconciliation";
import { matchTransfers } from "./transfer-matching";

const out: TransferSide = {
  accountId: "bank",
  account: "Checking",
  accountType: "depository",
  id: "o",
  amount: "50.0000",
  kind: "expense",
  description: "Online",
  category: "UNCATEGORIZED",
  date: "2025-03-31",
};
const incoming: TransferSide = {
  ...out,
  accountId: "amex",
  account: "Blue",
  id: "i",
  amount: "-50.0000",
  accountType: "credit",
  date: "2025-04-03",
};
const pairs = (...sides: TransferSide[]) => matchTransfers(sides, "2025-03-01", "2025-03-31");

describe("Monthly reconciliation", () => {
  it("finds a cross-month payment but rejects mismatches and duplicates on either account", () => {
    expect(pairs(out, incoming)).toHaveLength(1);
    expect(pairs(out, incoming, { ...incoming, id: "i2" })).toHaveLength(0);
    expect(pairs(out, incoming, { ...out, id: "o2", date: "2025-04-05" })).toHaveLength(0);
    expect(pairs(out, { ...incoming, date: "2025-04-04" })).toHaveLength(0);
    expect(pairs(out, { ...incoming, amount: "-50.1000" })).toHaveLength(0);
    expect(pairs(out, { ...incoming, accountId: out.accountId })).toHaveLength(0);
    expect(pairs({ ...out, kind: "transfer" }, { ...incoming, kind: "transfer" })).toHaveLength(0);
    expect(pairs({ ...out, date: "2025-04-01" }, incoming)).toHaveLength(0);
  });
  it("preserves signed numeric columns and quotes spreadsheet formulas, quotes and newlines", () => {
    const result = statementFile("2025-03", [
      {
        ...out,
        time: null,
        merchant: "=EXAMPLE",
        institution: " +ABC",
        currency: "USD",
        authorized: null,
        note: 'A "note"\nsecond line',
        splitNote: null,
        tags: ["@name"],
        income: "0",
        amount: "-50.0000",
        spending: "50.0000",
        net: "-50.0000",
      },
    ]);
    expect(result.csv).toContain('"\'=EXAMPLE"');
    expect(result.csv).toContain('"\' +ABC"');
    expect(result.csv).toContain('"\'@name"');
    expect(result.csv).toContain('"A ""note""\nsecond line"');
    expect(result.csv).toContain(",-50.0000,0,50.0000,-50.0000,");
  });
});
