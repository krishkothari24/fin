import { dismissalKey, matchTransfers, reviewSide, type TransferEntry } from "./transfer-matching";

const checking: TransferEntry = {
  accountId: "a",
  id: "1",
  account: "Checking",
  accountType: "depository",
  date: "2026-01-31",
  amount: "200.0000",
  description: "Online XFER",
  category: "UNCATEGORIZED",
  kind: "expense",
};
const savings: TransferEntry = {
  ...checking,
  accountId: "b",
  id: "2",
  account: "Savings",
  date: "2026-02-01",
  amount: "-200",
  kind: "income",
};
const card: TransferEntry = {
  ...savings,
  accountId: "c",
  id: "3",
  account: "Visa",
  accountType: "credit",
  kind: "expense",
  description: "Payment received",
};
const brokerage: TransferEntry = {
  ...savings,
  accountId: "d",
  id: "4",
  account: "Brokerage",
  accountType: "investment",
  kind: "transfer",
  category: "TRANSFER_IN",
  description: "Cash contribution",
};
const match = (...rows: TransferEntry[]) => matchTransfers(rows, "2026-01-01", "2026-02-28");
describe("Transfer detection", () => {
  it("matches only precise, signed non-zero amounts, including small fractions", () => {
    expect(match(checking, savings)[0]).toMatchObject({ evidence: "description", dismissed: false });
    expect(
      match({ ...checking, amount: "12000000000000.1111" }, { ...savings, amount: "-12000000000000.1112" }),
    ).toHaveLength(0);
    expect(match({ ...checking, amount: "0.0001" }, { ...savings, amount: "-0.0001" })).toHaveLength(1);
    expect(match({ ...checking, amount: "0" }, { ...savings, amount: "-0.0000" })).toHaveLength(0);
    expect(match(checking, { ...savings, amount: "200.00" })).toHaveLength(0);
  });
  it("checks card credits, clear loan payment signals and weak evidence separately", () => {
    expect(
      match({ ...checking, category: "LOAN_PAYMENTS", description: "Capital One MOBILE PMT" }, card)[0]
        .evidence,
    ).toBe("description");
    expect(
      match({ ...checking, category: "LOAN_PAYMENTS", description: "Capital One MOBILE PMT" }, savings),
    ).toEqual([]);
    expect(match({ ...checking, category: "LOAN_PAYMENTS", description: "Repayment" }, card)).toEqual([]);
    expect(match({ ...checking, kind: "transfer", category: "TRANSFER_OUT" }, card)[0].evidence).toBe(
      "category",
    );
    expect(
      match({ ...checking, description: "Online" }, { ...savings, description: "ACH" })[0].evidence,
    ).toBe("amount");
  });
  it.each([
    "RewardS bonus",
    "Grocery Refund",
    "Payroll",
    "Reversal",
    "Mortgage autopay",
    "Interest",
    "Direct deposit",
    "Cash back",
  ])("rejects lookalikes like %s", (description) => {
    expect(match(checking, { ...card, description })).toEqual([]);
  });
  it("limits investment evidence to bank counterparties in either direction", () => {
    const deposit = match(checking, brokerage)[0];
    expect(deposit.evidence).toBe("funding");
    expect(reviewSide(deposit).id).toBe(checking.id);
    const withdrawal: TransferEntry = { ...brokerage, amount: "200", category: "TRANSFER_OUT" };
    expect(reviewSide(match(savings, withdrawal)[0]).id).toBe(savings.id);
    expect(match(card, withdrawal)).toEqual([]);
    expect(match(checking, brokerage, card)).toEqual([]);
  });
  it("uses both directions for uniqueness and never reuses the untouched half of a confirmed payment", () => {
    expect(match(checking, savings, { ...card, date: "2026-02-03" })).toEqual([]);
    expect(match(checking, savings, { ...checking, blocked: true, kind: "transfer", id: "5" })).toEqual([]);
    expect(match({ ...checking, blocked: true }, savings)).toEqual([]);
    expect(match(checking, savings, { ...checking, id: "5", accountId: "b" })).toHaveLength(1);
  });
  it("remembers a decision through renames and reopens a corrected pair without exposing metadata", () => {
    const [initial] = match(checking, card);
    const reviewed = { ...checking, dismissedTransfer: dismissalKey(initial) };
    const [next] = match(reviewed, { ...card, account: "Another name" });
    expect(next.dismissed).toBe(true);
    expect(next.confirmation).not.toBe(initial.confirmation);
    expect(next.out).not.toHaveProperty("dismissedTransfer");
    expect(match(reviewed, { ...card, description: "Adjusted payment" })[0].dismissed).toBe(false);
    expect(match(reviewed, { ...card, id: "6" })[0].dismissed).toBe(false);
  });
});
