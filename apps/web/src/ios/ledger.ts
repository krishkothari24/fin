import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type {
  AccountDto, BudgetDto, CashFlowPointDto, CategorySpendDto, HoldingDto, InvestmentTransactionDto, ManualAssetDto,
  NetWorthDto, TransactionDto,
} from "@fin/shared";

export type LedgerActivity = Pick<TransactionDto, "id" | "accountId" | "name" | "date" | "amount" | "currency"> & {
  category?: string | null;
} & Partial<Pick<TransactionDto, "categoryOverride" | "note" | "tags" | "pending">>;

export interface LedgerOverview {
  accounts: (Pick<AccountDto, "id" | "name" | "currentBalance" | "currency"> & Partial<Pick<AccountDto, "source" | "type">>)[];
  transactions: LedgerActivity[];
  cashBalance: string;
}

export interface LedgerImport {
  accountId: string;
  entries: {
    key: string;
    name: string;
    date: string;
    amount: string;
    amountUnits: string;
    authorizedDate: string | null;
    time: string | null;
    category: string | null;
  }[];
}

export interface ImportCounts {
  added: number;
  duplicates: number;
}

export interface BankSyncOutcome {
  name: string;
  state: "ready" | "history" | "preparing" | "reconnect" | "error";
}

export interface PortfolioHolding extends Omit<HoldingDto, "gainLoss"> {
  taxLots: { acquired: string | null; quantity: string | null; basis: string | null; value: string | null; short: boolean }[];
}

export interface LedgerPortfolio {
  accounts: { id: string; name: string; subtype: string | null; balance: string | null; currency: string }[];
  holdings: PortfolioHolding[];
}

export type LocalManualAsset = Pick<ManualAssetDto, "id" | "name" | "kind" | "category" | "currentValue" | "notes">;

export interface LedgerNetWorth extends Pick<NetWorthDto, "assets" | "liabilities" | "netWorth"> {
  balances: { id: string; name: string; balance: string | null; debt: boolean }[];
  manual: LocalManualAsset[];
}

export type LocalBudget = Pick<BudgetDto, "category" | "monthlyLimit">;

type LocalCashFlow = CashFlowPointDto & { categories: Pick<CategorySpendDto, "category" | "amount">[] };

export interface LedgerBudgets {
  budgets: LocalBudget[];
  cashFlow: LocalCashFlow;
}

interface FinLedger {
  unlock(): Promise<LedgerOverview>;
  lock(): Promise<void>;
  addAccount(input: { name: string; openingUnits: number }): Promise<LedgerOverview>;
  addTransaction(input: {
    accountId: string;
    name: string;
    date: string;
    amountUnits: number;
  }): Promise<LedgerOverview>;
  activity(request: { offset: number; accountId?: string }): Promise<{ transactions: LedgerActivity[]; hasMore: boolean }>;
  cashFlow(request: { month: string }): Promise<LocalCashFlow>;
  budgets(request: { month: string }): Promise<LedgerBudgets>;
  saveBudget(request: { month: string; budget: LocalBudget }): Promise<LedgerBudgets>;
  removeBudget(request: { month: string; category: string }): Promise<LedgerBudgets>;
  portfolio(): Promise<LedgerPortfolio>;
  investmentActivity(request: { accountId?: string; offset: number }): Promise<{ transactions: InvestmentTransactionDto[]; hasMore: boolean }>;
  netWorth(): Promise<LedgerNetWorth>;
  saveManualAsset(request: Omit<LocalManualAsset, "id"> & { id?: string }): Promise<LedgerNetWorth>;
  removeManualAsset(request: { id: string }): Promise<LedgerNetWorth>;
  updateDetail(request: { id: string; categoryOverride: string | null; note: string | null; tags: string[] }): Promise<LedgerOverview>;
  previewImport(request: LedgerImport): Promise<ImportCounts>;
  applyImport(request: LedgerImport): Promise<{ overview: LedgerOverview; counts: ImportCounts }>;
  bankStatus(): Promise<{ paired: boolean }>;
  pairBankRelay(request: { address: string; code: string }): Promise<{ paired: boolean }>;
  forgetBankRelay(): Promise<{ paired: boolean }>;
  syncBankAccounts(): Promise<{ overview: LedgerOverview; outcomes: BankSyncOutcome[] }>;
  addListener(event: "locked", listener: () => void): Promise<PluginListenerHandle>;
}

export const ledger = registerPlugin<FinLedger>("FinLedger");

// Parse decimal text without multiplying a floating-point dollar amount.
export function dollarsToUnits(input: string): number {
  const match = /^(-?)(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!match) throw new Error("Enter a USD amount with up to two decimal places.");
  const [, sign, dollars, fraction = ""] = match;
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
  return (sign === "-" ? -1 : 1) * cents * 100;
}

export function workspaceError(error: unknown): string {
  return error instanceof Error ? error.message : "Fin couldn’t open the workspace. Try again.";
}
