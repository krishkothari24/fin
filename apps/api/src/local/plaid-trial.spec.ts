import { ConfigService } from "@nestjs/config";
import type { AccountBase } from "plaid";
import { investmentLink, type TrialLinkKind } from "@fin/shared";
import { PlaidService } from "../plaid/plaid.service";
import {
  checkAccountUpdate,
  checkTrialAccounts,
  checkPinnedAccounts,
  pinnedKind,
  type TrialHandoff,
} from "./plaid-trial";

const account = (type: string, subtype: string) =>
  ({
    account_id: subtype,
    type,
    subtype,
    balances: { iso_currency_code: "USD" },
  }) as AccountBase;
const bank = account("depository", "checking"),
  savings = account("depository", "savings");
const card = account("credit", "credit card"),
  broker = account("investment", "brokerage"),
  roth = account("investment", "roth");
const pins = [broker, roth].map((a) => ({
  plaidAccountId: a.account_id,
  type: a.type,
  subtype: a.subtype ?? null,
}));
const choices: { kind: TrialLinkKind; accounts: AccountBase[] }[] = [
  { kind: "bank", accounts: [bank] },
  { kind: "bank", accounts: [card] },
  { kind: "bank", accounts: [bank, savings, card, { ...bank, account_id: "another" }] },
  { kind: "brokerage", accounts: [broker] },
  { kind: "brokerage", accounts: [roth] },
  { kind: "brokerage", accounts: [broker, roth] },
  {
    kind: "brokerage",
    accounts: [broker, { ...broker, account_id: "two" }, roth, account("investment", "ira")],
  },
];
function sdk() {
  return new PlaidService(
    new ConfigService({
      FIN_LOCAL_TRIAL: "guided",
      FIN_LOCAL_DIR: "/private/test",
      PLAID_ENV: "production",
      FIN_TRIAL_USER_ID: "opaque-user",
    }),
  );
}

describe("Trial Link session verification", () => {
  const linkToken = "link-production-synthetic";
  const publicToken = "public-production-synthetic";
  const handoff: TrialHandoff = {
    kind: "brokerage",
    linkToken,
    accountIds: [],
    institutionId: "ins_test",
    assertActive: () => {},
  };
  const selected = { id: "selected", type: "investment", subtype: "brokerage" };
  const item = {
    public_token: publicToken,
    accounts: [selected],
    institution: { institution_id: "ins_test" },
  };
  const session = { results: { item_add_results: [item] } };
  const payload = { link_token: linkToken, link_sessions: [session] };
  const withItem = (value: unknown) => ({
    ...payload,
    link_sessions: [{ results: { item_add_results: [value] } }],
  });
  it("accepts only exact, uniquely identified accounts from the original session", async () => {
    const plaid = sdk();
    const get = jest.spyOn(plaid["client"], "linkTokenGet").mockResolvedValue({ data: payload } as never);
    await expect(plaid.getTrialSelection(handoff, publicToken)).resolves.toEqual({
      accountIds: ["selected"],
      institutionId: "ins_test",
    });
    expect(get).toHaveBeenCalledWith({ link_token: linkToken }, { timeout: 5000 });
  });
  it.each([
    { ...payload, link_token: "link-production-different" },
    { ...payload, link_sessions: [] },
    { ...payload, link_sessions: [session, session] },
    { ...payload, link_sessions: [{ results: { item_add_results: [item, item] } }] },
    withItem({ ...item, public_token: "public-production-wrong" }),
    withItem({ ...item, institution: { institution_id: "ins_other" } }),
    withItem({ ...item, institution: null }),
    withItem({ ...item, accounts: [] }),
    withItem({ ...item, accounts: [selected, selected] }),
    withItem({ ...item, accounts: [{ ...selected, type: "depository", subtype: "checking" }] }),
    withItem({ ...item, accounts: [{ ...selected, id: "" }] }),
    withItem({ ...item, accounts: [{ ...selected, id: " ".repeat(5) }] }),
  ])("fails closed before exchange for an unverified Link result %#", async (data) => {
    const plaid = sdk();
    jest.spyOn(plaid["client"], "linkTokenGet").mockResolvedValue({ data } as never);
    await expect(plaid.getTrialSelection(handoff, publicToken)).rejects.toThrow(
      "didn’t request an access token",
    );
  });
  it("never reinterprets a supplied or invalid list as a missing callback", async () => {
    const plaid = sdk();
    const get = jest.spyOn(plaid["client"], "linkTokenGet").mockRejectedValue(Error("synthetic-canary"));
    for (const incomplete of [
      { accountIds: undefined },
      { accountIds: ["a", "b"] },
      { accountIds: ["a", "a"] },
    ]) {
      await expect(plaid.getTrialSelection({ ...handoff, ...incomplete }, publicToken)).rejects.toThrow(
        "didn’t request",
      );
    }
    expect(get).not.toHaveBeenCalled();
    await expect(plaid.getTrialSelection(handoff, publicToken)).rejects.toThrow("Plaid didn’t confirm");
  });
});
it.each(choices)(
  "limits the SDK payload to the selected $kind product and subtypes %#",
  async ({ kind, accounts }) => {
    expect(() =>
      checkTrialAccounts(kind, accounts, accounts.map((a) => a.account_id).reverse()),
    ).not.toThrow();
    const plaid = sdk();
    const link = jest
      .spyOn(plaid["client"], "linkTokenCreate")
      .mockResolvedValue({ data: { link_token: "fake", expiration: "2099" } } as never);
    const investment = accounts[0].type === "investment";
    await expect(plaid.createLinkToken("internal-id", investment)).rejects.toThrow();
    await expect(plaid.createLinkToken("internal-id", !investment, kind)).rejects.toThrow();
    await plaid.createLinkToken("internal-id", investmentLink(kind), kind);
    expect(link).toHaveBeenCalledTimes(1);
    expect(JSON.parse(JSON.stringify(link.mock.calls[0][0]))).toEqual({
      user: { client_user_id: "opaque-user" },
      client_name: "fin-dashboard",
      ...(investment ? {} : { transactions: { days_requested: 730 } }),
      account_filters: investment
        ? { investment: { account_subtypes: ["all"] } }
        : { depository: { account_subtypes: ["all"] }, credit: { account_subtypes: ["all"] } },
      products: [investment ? "investments" : "transactions"],
      country_codes: ["US"],
      language: "en",
    });
  },
);
it.each(
  [
    [],
    [bank, bank],
    [bank, savings],
    [{ ...bank, account_id: "different" }],
    [{ ...bank, type: "investment" }],
    [{ ...bank, type: "unknown" }],
    [card],
    [broker],
    [{ ...bank, balances: { iso_currency_code: "EUR" } }],
    [{ ...bank, balances: { iso_currency_code: null } }],
  ].map((rows) => ({ rows })),
)("rejects scope drift %#", ({ rows }) => {
  expect(() => checkTrialAccounts("bank", rows as AccountBase[], ["checking"])).toThrow();
});
it("requires the exact selection including every account ID and original type", () => {
  expect(() => checkTrialAccounts("brokerage", [broker], ["brokerage", "roth"])).toThrow();
  expect(() => checkTrialAccounts("brokerage", [broker, roth], ["brokerage", "brokerage"])).toThrow();
  expect(() => checkTrialAccounts("brokerage", [broker], [])).toThrow();
  expect(() => checkTrialAccounts("brokerage", [broker, roth], ["brokerage"])).toThrow();
  expect(() =>
    checkTrialAccounts("brokerage", [broker, roth, bank], ["brokerage", "roth", "checking"]),
  ).toThrow();
  expect(() => pinnedKind([])).toThrow();
  expect(() => pinnedKind([pins[0], pins[0]])).toThrow();
  expect(() => checkPinnedAccounts(pins, [roth, broker])).not.toThrow();
  expect(() =>
    checkPinnedAccounts(pins, [
      { ...roth, account_id: "brokerage" },
      { ...broker, account_id: "roth" },
    ]),
  ).toThrow();
});
it("distinguishes a previous list from a verified change, even for a one-for-one replacement", () => {
  const ira = account("investment", "ira");
  const ids = [roth.account_id, ira.account_id];
  expect(checkAccountUpdate("brokerage", pins, [roth, broker], ids)).toBe("previous");
  expect(checkAccountUpdate("brokerage", pins, [ira, roth], ids)).toBe("selected");
  expect(checkAccountUpdate("brokerage", pins, [roth, broker], ["brokerage", "roth"])).toBe("selected");
  for (const list of [
    [],
    [broker, broker],
    [broker, { ...roth, subtype: broker.subtype }],
    [ira, { ...roth, subtype: broker.subtype }],
    [roth, { ...broker, balances: { iso_currency_code: "EUR" } }],
    [roth, broker, ira],
  ]) {
    expect(() => checkAccountUpdate("brokerage", pins, list as AccountBase[], ids)).toThrow();
  }
});
it("scopes every incremental request to the verified IDs", async () => {
  const plaid = sdk();
  const sync = jest.spyOn(plaid["client"], "transactionsSync").mockResolvedValue({ data: {} } as never);
  const positions = jest
    .spyOn(plaid["client"], "investmentsHoldingsGet")
    .mockResolvedValue({ data: {} } as never);
  const activity = jest
    .spyOn(plaid["client"], "investmentsTransactionsGet")
    .mockResolvedValue({ data: {} } as never);
  await expect(plaid.transactionsSync("fake")).rejects.toThrow("Missing trial");
  await expect(plaid.investmentsHoldings("fake", [])).rejects.toThrow("Missing trial");
  await expect(plaid.investmentsTransactions("fake", "start", "end", 0)).rejects.toThrow("Missing trial");
  await plaid.transactionsSync("fake", "cursor", "selected");
  expect(sync).toHaveBeenCalledTimes(1);
  expect(sync).toHaveBeenCalledWith({
    access_token: "fake",
    count: 500,
    cursor: "cursor",
    options: { account_id: "selected" },
  });
  const ids = ["brokerage", "roth", "another", "ira"];
  await plaid.investmentsHoldings("fake", ids);
  await plaid.investmentsTransactions("fake", "start", "end", 500, 500, ids);
  expect(positions).toHaveBeenCalledWith({ access_token: "fake", options: { account_ids: ids } });
  expect(activity).toHaveBeenCalledWith(
    {
      access_token: "fake",
      start_date: "start",
      end_date: "end",
      options: { count: 500, offset: 500, account_ids: ids },
    },
    { timeout: 130_000 },
  );
});

it("blocks extra products and invalid investment selections at the SDK boundary", async () => {
  const plaid = sdk();
  const call = jest.fn();
  Object.assign(plaid["client"], {
    accountsBalanceGet: call,
    liabilitiesGet: call,
    transactionsRecurringGet: call,
    investmentsHoldingsGet: call,
  });
  await expect(plaid.getBalances("test")).rejects.toThrow("disabled");
  await expect(plaid.liabilities("test")).rejects.toThrow("disabled");
  await expect(plaid.transactionsRecurring("test")).rejects.toThrow("disabled");
  for (const ids of [["one", "one"], ["one", "two", "two"], [""]])
    await expect(plaid.investmentsHoldings("test", ids)).rejects.toThrow("invalid selection");
  expect(call).not.toHaveBeenCalled();
});
