// Runs the same diagnostics as the standalone Plaid Sandbox scripts against
// a disposable database, using a Nest provider with only synthetic records.
import "reflect-metadata";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { today } from "../src/calendar";
import { PlaidService } from "../src/plaid/plaid.service";
import { sandboxSession } from "./sandbox-context";
import { checkBudgets } from "./budgets-e2e";
import { checkDashboard } from "./dashboard-e2e";
import { checkGoals } from "./goals-e2e";
import { checkInvestments } from "./investments-e2e";
import { checkLiabilitiesRecurring } from "./liabilities-recurring-e2e";
import { checkManualAssets } from "./manual-assets-e2e";
import { checkRead } from "./read-e2e";
import { checkSandbox } from "./sandbox-e2e";
import { checkSync } from "./sync-e2e";
import { checkTransactionDetails } from "./transaction-details-e2e";
function syntheticInstitution() {
  const date = today();
  const acct = (type: string, subtype: string, current: number) => ({
    type,
    subtype,
    balances: { current, available: current, iso_currency_code: "USD" },
    name: subtype,
    account_id: randomUUID(),
  });
  const bank = acct("depository", "checking", 850),
    card = acct("credit", "credit card", 210),
    broker = acct("investment", "brokerage", 300);
  const accounts = [bank, card, broker];
  const usd = { iso_currency_code: "USD" };
  const t = (name: string, amount: number, primary: string, id = bank.account_id) => ({
    name,
    amount,
    ...usd,
    pending: false,
    transaction_id: randomUUID(),
    personal_finance_category: { primary, detailed: primary + "_OTHER" },
    account_id: id,
    date,
  });
  const added = [
    t("Lunch", 16.25, "FOOD_AND_DRINK", card.account_id),
    t("Deposit", -500, "INCOME"),
    t("Wallet", 150, "TRANSFER_OUT"),
    t("Wallet", -150, "TRANSFER_IN", card.account_id),
    t("Refund", -1, "FOOD_AND_DRINK", card.account_id),
    t("Gas", 70, "TRANSPORTATION"),
    t("Store", 60, "GENERAL_MERCHANDISE"),
  ];
  const security = {
    security_id: randomUUID(),
    ticker_symbol: "SYNT",
    name: "Synthetic",
    type: "etf",
    ...usd,
  };
  const trade = {
    ...usd,
    type: "buy",
    subtype: "buy",
    security_id: security.security_id,
    account_id: broker.account_id,
    date,
    name: "Purchased",
    quantity: 3,
    price: 97,
    amount: 291,
    investment_transaction_id: randomUUID(),
  };
  const stream = {
    account_id: bank.account_id,
    stream_id: randomUUID(),
    description: "Subscription",
    frequency: "MONTHLY",
    status: "MATURE",
    is_active: true,
    first_date: "2026-01-01",
    last_date: date,
    average_amount: { amount: 12, ...usd },
    last_amount: { amount: 12, ...usd },
  };
  return {
    sandboxCreatePublicToken: async () => "public-sandbox-" + randomUUID(),
    exchangePublicToken: async () => ({
      accessToken: "access-sandbox-" + randomUUID(),
      itemId: randomUUID(),
    }),
    getItemInstitution: async () => "ins_109508",
    getInstitutionName: async () => "First Platypus Bank",
    getAccounts: async () => accounts,
    getBalances: async () => accounts,
    removeItem: async () => {},
    transactionsSync: async (_token: string, cursor?: string) => ({
      accounts,
      added: cursor ? [] : added,
      modified: [],
      removed: [],
      next_cursor: "a",
      has_more: false,
      transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
    }),
    investmentsHoldings: async () => ({
      accounts: [broker],
      holdings: [
        {
          security_id: security.security_id,
          account_id: broker.account_id,
          quantity: 3,
          institution_price: 100,
          institution_value: 300,
          cost_basis: null,
          ...usd,
        },
      ],
      securities: [security],
    }),
    investmentsTransactions: async () => ({
      accounts: [broker],
      securities: [security],
      investment_transactions: [trade],
      total_investment_transactions: 1,
    }),
    liabilities: async () => ({
      accounts: [card],
      liabilities: {
        credit: [
          {
            account_id: card.account_id,
            aprs: [],
            last_statement_balance: 99,
            minimum_payment_amount: 5,
            is_overdue: false,
          },
        ],
        student: [],
        mortgage: [],
      },
    }),
    transactionsRecurring: async () => ({ inflow_streams: [], outflow_streams: [stream] }),
  };
}

async function main() {
  assert.equal(process.env.NODE_ENV, "test");
  assert.match(
    process.env.DIRECT_URL ?? "",
    /^postgresql:\/\/fin_owner:[a-f0-9]{64}@127\.0\.0\.1:55440\/fin_roles$/,
  );
  assert.match(
    process.env.DATABASE_URL ?? "",
    /^postgresql:\/\/app_runtime:[a-f0-9]{64}@127\.0\.0\.1:55440\/fin_roles$/,
  );
  assert(!process.env.PLAID_CLIENT_ID && !process.env.PLAID_SECRET && !process.env.SUPABASE_URL);
  const start = async () => {
    const app = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PlaidService)
      .useValue(syntheticInstitution())
      .compile();
    await app.init();
    return sandboxSession(app);
  };
  const checks = [
    checkBudgets,
    checkDashboard,
    checkGoals,
    checkInvestments,
    checkLiabilitiesRecurring,
    checkManualAssets,
    checkRead,
    checkSandbox,
    checkSync,
    checkTransactionDetails,
  ];
  for (const check of checks) await check(start);
  console.log("Verified " + checks.length + " staging diagnostics with a synthetic institution.");
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
