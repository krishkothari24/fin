import { statementAccounts } from "@fin/shared";
import { parseImport, isoDate } from "./parse";
import { identify } from "./imports.service";
import { inferRecurring } from "./recurring";
import { Prisma } from "@prisma/client";
const parse = (csv: string, expensesPositive = false) =>
  parseImport({ kind: "transactions", csv, expensesPositive });

describe("Statement parsing", () => {
  it("keeps refunds, generic payments and fees out of automatic card payment exclusions", () => {
    const rows = parse(
      [
        "Date,Description,Debit,Credit,Category",
        "2024-01-04,Merchant refund,,7.55,Payments and Credits",
        "2024-01-05,Autopay payment,24,,Payment",
        "2024-01-06,Credit card payment fee,15,,Fees",
        "2024-01-07,Payment - Thank You,,150,Payments and Credits",
      ].join("\n"),
    );
    expect(rows.map((r) => (r.kind === "transactions" ? r.category : null))).toEqual([
      null,
      null,
      null,
      "CREDIT_CARD_PAYMENT",
    ]);
  });
  it("keeps posting dates and debit/credit directions for a Capital One activity export", () => {
    const csv = [
      "Transaction Date,Post Date,Card No.,Description,Category,Debit,Credit",
      '2024-12-31,2025-01-02,0123,"Cafe, Downtown",Dining,8.50,',
      "2025-01-03,2025-01-04,0123,Refund,Dining,,3.00",
    ].join("\r\n");
    const rows = parseImport({ kind: "transactions", csv }, true);
    expect(rows[0]).toMatchObject({
      authorizedDate: "2024-12-31",
      date: "2025-01-02",
      name: "Cafe, Downtown",
      amount: "8.5",
    });
    expect(rows[1]).toMatchObject({ date: "2025-01-04", amount: "-3" });
    expect(JSON.stringify(rows)).not.toContain("0123");
    expect(() => parse(csv.replace("0123,Refund", "9876,Refund"))).toThrow("one source account");
  });
  it("separates when a purchase happened from the month in which it posted", () => {
    const [entry] = parse(
      "Transaction Date,Post Date,Description,Amount,Category,Time\n01/31/2024,02/02/2024,Coffee,-6.15,Dining,08:42",
    );
    expect(entry).toMatchObject({ date: "2024-02-02", authorizedDate: "2024-01-31", time: "08:42" });
    expect(() => parse("Authorized Date,Posted Date,Name,Amount\n2023-02-29,2023-03-01,Coffee,-1")).toThrow();
  });
  it("parses quoted fields, formatted amounts, CRLF, a BOM and 24-hour times", () => {
    const [t] = parse(
      '\uFEFFTransaction Date,Payee,Amount,Category,Time\r\n02/29/2024,"Coffee, Inc.","($1,234.50)",Dining,07:21:08',
    );
    expect(t).toMatchObject({
      date: "2024-02-29",
      name: "Coffee, Inc.",
      time: "07:21",
      amount: "1234.5",
      category: "FOOD_AND_DRINK",
    });
  });
  it("respects both bank conventions, debit and credit pairs, and marked transfers", () => {
    expect(parse("Date,Name,Amount\n2023-01-01,Corner,3.44", true)[0].amount).toBe("3.44");
    const [i, o] = parse(
      "Date,Name,Debit,Credit\n2023-01-01,Payroll,,3.44\n2023-01-01,Credit Card Payment,5.22,",
    );
    expect(i).toMatchObject({ amount: "-3.44", category: "INCOME" });
    expect(o).toMatchObject({ amount: "5.22", category: "CREDIT_CARD_PAYMENT" });
  });
  it.each([
    "Date,Name,Amount\n2023-02-29,Bad,1",
    "Date,Name,Amount,Currency\n2022-01-02,Bad,1,EUR",
    "Date,Name,Amount\n2023-01-02,Bad,NaN",
    "Date,Name,Debit,Credit\n2023-01-02,Bad,15,5",
    "Date,Name,Amount,Amount\n2023-01-02,Bad,1,2",
    "Date,Name,Amount,Time\n2023-01-02,Bad,1,25:01",
    "Date,Name,Amount\n2023-01-02,Bad,1,",
  ])("rejects invalid input %#", (csv) => expect(() => parse(csv)).toThrow());
  it("keeps repeated purchases with stable IDs scoped to an account", () => {
    const entries = parse("Date,Name,Amount\n2022-02-01,A,-1\n2022-02-01,A,-1").filter(
      (t) => t.kind === "transactions",
    );
    const [first, second] = identify(entries, "account-a");
    expect(first.key).not.toBe(second.key);
    expect(identify(entries, "account-a")[0].key).toBe(first.key);
    expect(identify(entries, "account-b")[0].key).not.toBe(first.key);
    expect(() =>
      identify(
        entries.map((r) => ({ ...r, externalId: "42" })),
        "account-a",
      ),
    ).toThrow("Duplicate");
  });
  it("requires lot dates before the as-of date and preserves missing basis", () => {
    expect(isoDate("2/9/2021")).toBe("2021-02-09");
    const opts = {
      kind: "positions" as const,
      asOf: "2023-04-15",
      csv: "Ticker,Shares,Price,Acquired\nabc,0.00001,125,2021-09-09",
    };
    expect(parseImport(opts)[0]).toMatchObject({ ticker: "ABC", amount: "0.0013", basis: null });
    expect(() => parseImport({ ...opts, asOf: "2020-01-01" })).toThrow("Acquisition");
  });
  it("checks repeated amounts and dates before predicting a subscription and caps February", () => {
    const bills = ["2023-11-30", "2023-12-31", "2024-01-31"].map((date) => ({
      name: "Movie Club",
      amount: new Prisma.Decimal("14.99"),
      date: new Date(date),
      pfcPrimary: "ENTERTAINMENT",
    }));
    expect(inferRecurring("a", bills.slice(0, 2))).toHaveLength(0);
    expect(inferRecurring("a", bills)[0]).toMatchObject({
      frequency: "MONTHLY",
      direction: "outflow",
      predictedNextDate: new Date("2024-02-29"),
    });
    expect(
      inferRecurring(
        "a",
        bills.map((r) => ({ ...r, pfcPrimary: "TRANSFER_OUT" })),
      ),
    ).toHaveLength(0);
  });
});

it("uses investment activity type to sign cash movements and rejects ambiguous shares", () => {
  const parseActivity = (row: string) =>
    parseImport({ kind: "activity", csv: "Date,Action,Symbol,Quantity,Price,Amount\n2025-02-28," + row })[0];
  expect(parseActivity("deposit,,,,-350")).toMatchObject({ ticker: "", amount: "-350", name: "Deposit" });
  expect(parseActivity("contribution,CASH,,,12.5")).toMatchObject({
    ticker: "",
    amount: "-12.5",
    action: "contribution",
  });
  expect(parseActivity("withdrawal,,,,-25")).toMatchObject({ ticker: "", amount: "25" });
  for (const row of [
    "deposit,ABC,,,100",
    "deposit,,2,,100",
    "contribution,,,1,100",
    "withdrawal,,,,0",
    "deposit,,,,",
  ])
    expect(() => parseActivity(row)).toThrow();
});

describe("source account boundaries", () => {
  it.each(["Account Number", "Account #", "Acct ID", "Card No", "Card ending in", "IBAN"])(
    "rejects mixed %s rows",
    (field) => {
      expect(() => parse(field + ",Date,Name,Amount\nAAA1,2024-01-01,X,-5\nBBB1,2024-01-01,Y,-4")).toThrow(
        "one source account",
      );
    },
  );
  it("keeps same-suffix accounts distinct and strips routing and holder metadata", () => {
    const result = statementAccounts(
      ["Account Number", "Account Name", "Routing Number", "Cardholder", "Amount"],
      [
        ["11119999", "Roth IRA", "sensitive", "private", "10"],
        ["22229999", "Taxable", "sensitive", "private", "20"],
        ["11119999", "Roth IRA", "sensitive", "private", "30"],
      ],
    );
    expect(result).toStrictEqual({
      headers: ["Amount"],
      accounts: [
        { label: "••••9999 · Roth IRA", rows: [["10"], ["30"]] },
        { label: "••••9999 · Taxable", rows: [["20"]] },
      ],
    });
    expect(statementAccounts(["Name", "Amount"], [["Bank", "2"]])).toBeNull();
  });
  it("keeps a one-account statement valid and rejects ambiguous blank accounts", () => {
    expect(parse("Account ID,Date,Name,Amount\nA,2024-01-01,X,-5")).toHaveLength(1);
    expect(() => parse("Account ID,Date,Name,Amount\nA,2024-01-01,X,-5\n,2024-01-01,Y,-4")).toThrow(
      "source account",
    );
  });
});
