/**
 * Shared types / API contract for the fin-dashboard.
 * Imported by the NestJS API today and the web app later.
 */

// ---- domain enums -------------------------------------------------------
export * from "./trial";

export type ItemStatus = "good" | "login_required" | "error";

/** Plaid high-level account types. Used to split assets vs liabilities. */
export type AccountType = "depository" | "credit" | "loan" | "investment" | "other";

/** depository + investment are assets; credit + loan are liabilities. */
export const LIABILITY_TYPES: AccountType[] = ["credit", "loan"];

// ---- DTOs (API responses) ----------------------------------------------

export interface AccountDto {
  itemId: string;
  source: string;
  taxStatus: string | null;
  id: string;
  name: string;
  officialName: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  currentBalance: string | null;
  availableBalance: string | null;
  /** Latest account commit on this device, independent of the provider's update time. */
  deviceSyncedAt?: string;
  /** Plaid's last successful fetch for this product. May be unavailable. */
  feedUpdatedAt?: string | null;
  currency: string | null;
  isHidden: boolean;
  institutionName: string | null;
}

export type HistoryRange = { start: string; end: string };
export type StatementPeriod = HistoryRange & { entries: number };
/** Original statement balances, in cents of card debt. */
export type CardStatement = StatementPeriod & { opening: number; closing: number };
export interface HistoryMonth extends HistoryRange {
  posted: number;
  imported: number;
  pending: number;
  first: string | null;
  last: string | null;
  balances: number;
  firstBalance: string | null;
  lastBalance: string | null;
  balance: { date: string; value: string; carriedForward: boolean } | null;
  statementDays: number;
}
export interface AccountHistory {
  accountId: string;
  months: HistoryMonth[];
  /** Only the guided trial can add statement activity to a Plaid account. */
  statements: {
    requestedDays: number;
    eligible: HistoryRange | null;
    ready: boolean;
    covered: HistoryRange[];
    unchecked: HistoryRange[];
  } | null;
}
export interface HistoryCoverage extends HistoryRange {
  accounts: AccountHistory[];
}

/** One line of a user-split transaction. See TransactionDto.splits. */
export interface TransactionSplitDto {
  id: string;
  amount: string;
  category: string | null;
  note: string | null;
}

export interface MerchantRuleDto {
  id: string;
  accountId: string;
  accountName: string;
  merchant: string;
  category: string;
}
export interface TransactionDto {
  ruleCategory: string | null;
  categoryOverride: string | null;
  /** Only the lines counted by a report filter, in the original sign convention. */
  matchedAmount?: string;
  purchaseTime: string | null;
  authorizedDate: string | null;
  id: string;
  accountId: string;
  amount: string; // Plaid sign: positive = money out of the account
  currency: string | null;
  date: string; // ISO date
  name: string;
  merchantName: string | null;
  pending: boolean;
  /** Effective parent category, after individual and merchant overrides. */
  category: { primary: string | null; detailed: string | null };
  note: string | null;
  tags: string[];
  /** Empty when the transaction hasn't been split. Amounts sum to `amount`. */
  splits: TransactionSplitDto[];
}

/** PATCH /transactions/:id body — all fields optional. */
export interface UpdateTransactionDetailDto {
  useMerchantRule?: boolean;
  note?: string | null;
  categoryOverride?: string | null;
  tags?: string[];
}

/** PUT /transactions/:id/splits body — full replacement set. */
export interface SetTransactionSplitsDto {
  splits: Array<{ amount: string; category?: string; note?: string }>;
}

export interface NetWorthDto {
  asOf: string;
  assets: string;
  liabilities: string;
  netWorth: string;
  currency: string;
  series?: Array<{
    date: string;
    netWorth: string;
    assets: string;
    liabilities: string;
    accounts: number;
  }>;
}

export interface CategorySpendDto {
  category: string;
  amount: string;
}

/** One month of cash flow. `net` = income - outflow (refunds can make outflow negative). */
export interface CashFlowPointDto {
  month: string; // YYYY-MM
  income: string; // money in  (Plaid amount < 0, sign flipped)
  outflow: string; // money out (Plaid amount > 0)
  net: string;
}

/** A page of transactions (offset pagination). */
export const transactionReports = [
  "expense",
  "income",
  "uncategorized",
  "transfer",
  "currency",
  "pending",
  "duplicate",
] as const;
export type TransactionReport = (typeof transactionReports)[number];
export interface TransactionsPage {
  /** Net amount in the filtered period before pagination, in USD. */
  reportTotal?: string;
  transactions: TransactionDto[];
  total: number;
  limit: number;
  offset: number;
}

// ---- investments (Plaid Investments product) ---------------------------

export interface SecurityDto {
  isCashEquivalent?: boolean;
  id: string;
  tickerSymbol: string | null;
  name: string | null;
  type: string | null;
  closePrice: string | null;
  currency: string | null;
}

/** One position: a quantity of one security in one account. Money as strings. */
export interface HoldingDto {
  taxLots?: { acquired: string | null; quantity: string | null; basis: string | null; value: string | null; short: boolean }[];
  priceDate: string | null;
  id: string;
  accountId: string;
  security: SecurityDto;
  quantity: string | null;
  institutionPrice: string | null;
  value: string | null; // institution_value (market value)
  costBasis: string | null;
  gainLoss: string | null; // value - costBasis, when both known
  currency: string | null;
}

/** Holdings for the user plus portfolio totals. */
export interface HoldingsResponse {
  holdings: HoldingDto[];
  totals: {
    value: string;
    costBasis: string;
    gainLoss: string;
    unknownBasis: number;
    excluded: number;
    currency: string;
  };
}

export interface InvestmentTransactionDto {
  id: string;
  accountId: string;
  security: { tickerSymbol: string | null; name: string | null } | null;
  type: string; // buy | sell | cash | fee | transfer | cancel
  subtype: string | null;
  quantity: string | null;
  amount: string | null; // Plaid sign: positive = cash out of the account
  price: string | null;
  fees: string | null;
  date: string; // ISO date
  name: string;
  currency: string | null;
}

/** A page of investment transactions (offset pagination). */
export interface InvestmentTransactionsPage {
  transactions: InvestmentTransactionDto[];
  total: number;
  limit: number;
  offset: number;
}

// ---- liabilities (Plaid Liabilities product) ---------------------------

export type LiabilityKind = "credit" | "student" | "mortgage";

/** Liability detail for one account. Money/rates as strings; dates ISO (YYYY-MM-DD). */
export interface LiabilityDto {
  id: string;
  accountId: string;
  accountName: string;
  mask: string | null;
  kind: LiabilityKind;
  /** Outstanding balance (from the account itself). */
  currentBalance: string | null;
  /** Representative APR / interest rate as a percentage (credit: purchase APR). */
  aprPercentage: string | null;
  lastPaymentAmount: string | null;
  lastPaymentDate: string | null;
  lastStatementBalance: string | null;
  lastStatementIssueDate: string | null;
  minimumPaymentAmount: string | null;
  nextPaymentDueDate: string | null;
  isOverdue: boolean | null;
  currency: string | null;
}

/** All liabilities for the user plus a debt total. */
export interface LiabilitiesResponse {
  liabilities: LiabilityDto[];
  totals: {
    totalDebt: string; // sum of outstanding balances across liability accounts
    minimumPaymentDue: string; // sum of minimum payments
    currency: string;
  };
}

// ---- recurring transactions (Plaid Recurring Transactions) -------------

export type RecurringDirection = "inflow" | "outflow";
export type RecurringFrequency = "UNKNOWN" | "WEEKLY" | "BIWEEKLY" | "SEMI_MONTHLY" | "MONTHLY" | "ANNUALLY";

/** One recurring stream (subscription / paycheck / bill). Amounts as strings. */
export interface RecurringStreamDto {
  id: string;
  accountId: string;
  direction: RecurringDirection;
  description: string;
  merchantName: string | null;
  category: string | null;
  frequency: RecurringFrequency | string;
  status: string;
  isActive: boolean;
  firstDate: string;
  lastDate: string;
  predictedNextDate: string | null;
  averageAmount: string | null; // positive magnitude; use `direction` for sign
  lastAmount: string | null;
  /** User-entered expected payment, separate from the last posted charge. */
  expectedAmount?: string;
  /** `averageAmount` normalized to a per-month figure using `frequency`. */
  monthlyEstimate: string | null;
  currency: string | null;
}

/** Recurring streams split by direction, with normalized monthly totals. */
export interface RecurringResponse {
  inflows: RecurringStreamDto[];
  outflows: RecurringStreamDto[];
  totals: {
    monthlyInflow: string; // active inflow streams, normalized to per-month
    monthlyOutflow: string; // active outflow streams, normalized to per-month
    currency: string;
  };
}

export const PAYMENT_FREQUENCIES = ["WEEKLY", "BIWEEKLY", "SEMI_MONTHLY", "MONTHLY", "ANNUALLY", "UNKNOWN"] as const;
export const PAYMENT_KINDS = ["bill", "subscription", "unclassified"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export interface PaymentCorrection {
  name?: string;
  kind?: PaymentKind;
  frequency?: RecurringFrequency;
  amount?: string;
  nextDate?: string;
  hidden?: boolean;
  paidDate?: string;
}

export interface UpcomingPayment {
  key: string;
  accountId: string;
  accountName: string;
  name: string;
  kind: PaymentKind;
  source: "detected" | "liability";
  frequency: RecurringFrequency;
  currency: string | null;
  amount: string | null;
  nextDate: string | null;
  lastChargeDate: string | null;
  active: boolean;
  remainingDates: string[];
  correction: PaymentCorrection | null;
}

export interface PaymentsResponse {
  today: string;
  remaining: Record<PaymentKind, string>;
  payments: UpcomingPayment[];
  inflows: RecurringStreamDto[];
}

export interface PaymentHistory {
  match: "recorded" | "merchant" | "reported";
  charges: { id: string | null; name: string; date: string; amount: string; currency: string | null }[];
}

export interface CashForecastEvent {
  id: string;
  date: string;
  name: string;
  amount: string;
  kind: "deposit" | "bill" | "subscription" | "recurring";
  href: string;
}

export interface CashForecastInputs {
  start: string;
  end: string;
  startingBalance: string | null;
  scheduled: CashForecastEvent[];
  optionalBills: CashForecastEvent[];
  undated: string[];
}

// ---- manual assets & liabilities (user-entered, off-platform net worth) ----

export type ManualAssetKind = "asset" | "liability";
export type ManualAssetCategory =
  "real_estate" | "vehicle" | "cash" | "crypto" | "other_asset" | "loan" | "credit_debt" | "other_liability";

/** Runtime list of every ManualAssetCategory (for validation). */
export const MANUAL_ASSET_CATEGORIES: ManualAssetCategory[] = [
  "real_estate",
  "vehicle",
  "cash",
  "crypto",
  "other_asset",
  "loan",
  "credit_debt",
  "other_liability",
];

/** A user-entered, off-platform net-worth item (not synced from Plaid). */
export interface ManualAssetDto {
  id: string;
  name: string;
  kind: ManualAssetKind;
  category: ManualAssetCategory;
  currentValue: string;
  currency: string | null;
  notes: string | null;
  updatedAt: string;
}

export interface CreateManualAssetDto {
  name: string;
  kind: ManualAssetKind;
  category: ManualAssetCategory;
  currentValue: string;
  currency?: string;
  notes?: string;
}

export type UpdateManualAssetDto = Partial<CreateManualAssetDto>;

/** All manual entries for the user, split by kind, plus net totals. */
export interface ManualAssetsResponse {
  assets: ManualAssetDto[];
  liabilities: ManualAssetDto[];
  totals: {
    assetsValue: string;
    liabilitiesValue: string;
    currency: string;
  };
}

// ---- budgets (monthly spend limit per Plaid PFC category) --------------

/** Plaid's fixed personal_finance_category primary values. */
import type { PlaidPrimaryCategory } from "./plaid-categories";
export { PLAID_PRIMARY_CATEGORIES, type PlaidPrimaryCategory } from "./plaid-categories";

/** One category's budget vs. actual spend for the requested month. */
export interface BudgetDto {
  category: PlaidPrimaryCategory | string;
  monthlyLimit: string;
  spent: string;
  remaining: string; // monthlyLimit - spent (can be negative when over)
  percentUsed: number; // spent / monthlyLimit * 100, uncapped
  currency: string;
}

export interface BudgetsResponse {
  month: string; // YYYY-MM
  budgets: BudgetDto[];
}

// ---- goals (savings target / debt payoff) -------------------------------

export type GoalKind = "savings" | "debt_payoff";

/**
 * A savings target or debt-payoff goal. `currentAmount`/`progressPercent` are
 * computed on read: from the linked account's live balance when `linkedAccountId`
 * is set, else from `currentAmountOverride`. For `debt_payoff`, `currentAmount`
 * is the amount paid down (targetAmount - remaining balance), not the balance.
 */
export interface GoalDto {
  id: string;
  name: string;
  kind: GoalKind;
  targetAmount: string;
  targetDate: string | null; // ISO date
  linkedAccountId: string | null;
  linkedAccountName: string | null;
  currentAmount: string | null; // A linked account can have no balance yet.
  monthlyPace: string | null;
  progressPercent: number | null; // uncapped; a debt paid down past target can exceed 100
  notes: string | null;
  currency: string;
  updatedAt: string;
}

export interface CreateGoalDto {
  name: string;
  kind: GoalKind;
  targetAmount: string;
  targetDate?: string;
  linkedAccountId?: string;
  currentAmountOverride?: string;
  notes?: string;
}

export type UpdateGoalDto = Partial<Omit<CreateGoalDto, "targetDate">> & {
  targetDate?: string | null;
};

// ---- dashboard config ("choose what to show") --------------------------

export type WidgetId =
  | "net_worth"
  | "accounts"
  | "spending_by_category"
  | "recent_transactions"
  | "cash_flow"
  | "holdings"
  | "liabilities"
  | "recurring"
  | "manual_assets"
  | "budgets"
  | "goals";

/** Runtime list of every WidgetId (for validation). Keep in sync with WidgetId. */
export const WIDGET_IDS: WidgetId[] = [
  "net_worth",
  "accounts",
  "spending_by_category",
  "recent_transactions",
  "cash_flow",
  "holdings",
  "liabilities",
  "recurring",
  "manual_assets",
  "budgets",
  "goals",
];

export interface DashboardConfig {
  widgets: Array<{ id: WidgetId; enabled: boolean; order: number }>;
  hiddenAccountIds: string[];
  defaultRangeDays: number;
  currency: string;
}

export const DEFAULT_DASHBOARD_CONFIG: DashboardConfig = {
  widgets: [
    { id: "cash_flow", enabled: true, order: 0 },
    { id: "net_worth", enabled: true, order: 1 },
    { id: "accounts", enabled: true, order: 2 },
    { id: "recent_transactions", enabled: true, order: 3 },
    { id: "spending_by_category", enabled: false, order: 4 },
    { id: "holdings", enabled: false, order: 5 },
    { id: "liabilities", enabled: false, order: 6 },
    { id: "recurring", enabled: false, order: 7 },
    { id: "manual_assets", enabled: false, order: 8 },
    { id: "budgets", enabled: false, order: 9 },
    { id: "goals", enabled: false, order: 10 },
  ],
  hiddenAccountIds: [],
  defaultRangeDays: 30,
  currency: "USD",
};

export interface MonthReview {
  start: string;
  end: string;
  prevStart: string;
  prevEnd: string;
  current: CashFlowPointDto;
  previous: CashFlowPointDto;
  categories: Array<CategorySpendDto & { previous: string }>;
  merchants: Array<{ name: string; amount: string; count: number }>;
  /** Only the interactive review needs every source and merchant, including net credits. */
  flows?: Array<{ kind: "income" | "expense"; name: string; amount: string }>;
  savingsRate: number | null;
  hasData: boolean;
  hasPrevious: boolean;
  excludedTransfers: number;
  excludedDuplicates?: number;
  excludedCurrency: number;
}

export const accountKinds = [
  "checking",
  "savings",
  "credit card",
  "brokerage",
  "roth",
  "ira",
  "401k",
  "mortgage",
  "student",
] as const;
export type AccountKind = (typeof accountKinds)[number];
export type ImportKind = "transactions" | "positions" | "activity" | "balances";
export interface PositionInput {
  symbol: string;
  name: string;
  type: string;
  quantity: string;
  price: string;
  basis: string;
  acquired: string;
}
export interface PositionDraft {
  mixedDates?: boolean;
  rows: PositionInput[];
  revision: string;
  asOf: string | null;
}
export interface ImportInput {
  /** Dates and row counts only, for reviewed deposit statement activity. */
  periods?: StatementPeriod[];
  /** An empty array means a Capital One transaction CSV without statement coverage. */
  cardStatements?: CardStatement[];
  fillCloses?: boolean;
  adjustBalance?: boolean;
  revision?: string;
  kind: ImportKind;
  csv: string;
  expensesPositive?: boolean;
  asOf?: string;
  confirmation?: string;
}
export interface ImportResult {
  closes?: {
    changes: number;
    duplicates: number;
    conflicts: number;
    outside: number;
    preview: { date: string; amount: string }[];
  };
  history?: HistoryRange & {
    outside: number;
    overlap: number;
    addedDays?: number;
    conflictingPeriods?: number;
    protectedMatched?: number;
    protectedMissing?: number;
  };
  balanceAfter?: string;
  rows: number;
  changes: number;
  duplicates: number;
  replaced: number;
  total: string;
  preview: Array<{
    date: string;
    name: string;
    description: string;
    amount: string;
  }>;
  confirmation: string;
  applied: boolean;
}

export interface LocalBackupStatus {
  running: boolean;
  last: { filename: string; verifiedAt: string; bytes: number } | null;
}

export interface AllocationRow {
  symbol: string;
  value: string;
  percent: number;
  target: number | null;
  gap: string | null;
  contribution: string | null;
  afterPercent: number | null;
}
export interface ContributionScenario {
  contribution: string;
  skipSymbols: string[];
}
export interface LossReview {
  basis: string;
  value: string;
  symbol: string;
  account: string;
  accountId: string;
  quantity: string;
  acquired: string | null;
  term: "short" | "long" | "unknown";
  loss: string;
  scope: "lot" | "position";
  priceDate: string | null;
  purchases: Array<{ date: string; account: string; retirement: boolean }>;
}
export interface RecentSaleReview {
  id: string;
  account: string;
  symbol: string | null;
  unclassified: boolean;
  sold: string;
  windowStart: string;
  windowEnd: string;
  // Gross losses on individually matched FIFO lots before adjustments.
  // Null means the recorded inventory or proceeds were incomplete.
  grossLoss: string | null;
  purchases: LossReview["purchases"];
}
export interface PortfolioReview {
  asOf: string;
  windowStart: string;
  windowEnd: string;
  allocation: AllocationRow[];
  contribution: string;
  skipSymbols: string[];
  unassigned: string;
  total: string;
  gain: string;
  excluded: number;
  unknownBasis: number;
  unclassified: number;
  hidden: number;
  incompleteLots: number;
  losses: LossReview[];
  recentSales: RecentSaleReview[];
  accounts: Array<{
    id: string;
    name: string;
    institution: string;
    subtype: string | null;
    status: string;
    value: string;
    gain: string;
    balance: string | null;
  }>;
  types: Array<{ name: string; value: string; percent: number }>;
  realized: {
    year: number;
    estimated: string;
    matched: number;
    unmatched: number;
  };
}

export type ChatScope = "finance" | "portfolio";
export type OnDeviceClassifier = (question: string, scope: ChatScope) => Promise<unknown>;
export const tools = [
  "overall",
  "alerts",
  "overview",
  "spending",
  "income",
  "transactions",
  "worth",
  "balances",
  "budgets",
  "bills",
  "goals",
  "holdings",
  "allocation",
  "losses",
  "recentSales",
  "activity",
  "performance",
  "outlook",
  "monthlyClose",
  "capacity",
  "payoff",
  "forecast",
  "growth",
  "optimize",
  "stress",
  "taxScenario",
  "help",
] as const;
export type FinanceTool = (typeof tools)[number];
// Standard short-context USD rates per million tokens. Kept in one place for
// the device budget and the visible estimate. No provider or URL is user input.
export const frontierModels = {
  luna: { id: "gpt-6-luna", name: "GPT-6 Luna", input: 0.1, output: 0.5 },
  terra: { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", input: 1, output: 5 },
  sol: { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", input: 2, output: 10 },
} as const;
export type FrontierModel = keyof typeof frontierModels;
export type AiMode = "local" | "auto" | FrontierModel;
export type AiRoute = { version: string; mode: AiMode };
export interface AiDeviceStatus {
  mode: AiMode;
  version: string;
  credential: "none" | "session" | "device" | "unreadable" | "hosted";
  shareMetrics: boolean;
  monthlyBudgetCents: number;
  usage: {
    month: string;
    calls: number;
    estimatedUsd: string;
    reservedUsd: string;
  };
}
export interface AiReceipt {
  reason: "simple" | "ambiguous" | "complex" | "manual" | "sensitive" | "stale" | "local" | "blocked";
  model?: FrontierModel;
  error?: "limit" | "credentials" | "provider" | "format" | "rate" | "timeout" | "access" | "storage";
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedUsd: string;
  reservedUsd: string;
  metricsSent: boolean;
}
export interface ChatPlan {
  comparison?: "gt" | "gte" | "lt" | "lte" | "between";
  upper?: string;
  focus?:
    | "groceries"
    | "dining"
    | "share"
    | "overweight"
    | "underweight"
    | "refunds"
    | "biggest"
    | "merchants"
    | "duplicates";
  months?: number;
  rate?: number;
  payment?: string;
  initial?: string;
  shares?: string;
  saleAll?: boolean;
  salePercent?: number;
  clarify?: "sale" | "rates" | "scenario" | "date" | "currency";
  explain?: boolean;
  average?: boolean;
  oneOff?: boolean;
  extraPayment?: boolean;
  reduction?: string;
  extraSpending?: string;
  exclude?: string[];
  reserve?: number;
  avoidLosses?: boolean;
  activityType?: "dividends" | "realized";
  purchasesOnly?: boolean;
  tool: FinanceTool;
  start?: string;
  end?: string;
  term?: string;
  amount?: string;
  time?: string;
  account?: string;
  category?: string;
}
export type AdviceLink = {
  title: string;
  label: string;
  value: string;
  href: string;
};
export type AdvisorPreferences = {
  priority: "balanced" | "reserves" | "investing" | "debt";
  reserveMonths: number;
  monthlySavings: string;
  contribution: string;
  horizonYears: number;
  annualReturn: number;
  singleStockLimit: number;
  shortTermRate: number | null;
  longTermRate: number | null;
  avoidLosses: boolean;
  explanations: boolean;
  favorites: { question: string; scope: ChatScope }[];
};
export const defaultAdvisorPreferences: AdvisorPreferences = {
  priority: "balanced",
  reserveMonths: 3,
  monthlySavings: "0",
  contribution: "0",
  horizonYears: 10,
  annualReturn: 0,
  singleStockLimit: 15,
  shortTermRate: null,
  longTermRate: null,
  avoidLosses: false,
  explanations: true,
  favorites: [],
};
export type ProjectionPoint = {
  period: string;
  value: string;
  baseline: string;
};
export interface AdvisorFinding extends AdviceLink {
  kind: "cash" | "spike" | "recurring" | "drift" | "price" | "bill" | "budget" | "loss" | "history";
  question: string;
}
export interface AdvisorReview {
  date: string;
  findings: AdvisorFinding[];
  months: number;
}
export interface AnswerBody {
  metric?: {
    name: string;
    value: string;
    label: string;
    unit: "USD" | "percent";
  };
  scenario?: ContributionScenario;
  answer: string;
  detail?: string;
  evidence: AdviceLink[];
  followUps: string[];
  projection?: {
    title: string;
    baseline: string;
    scenario: string;
    series: ProjectionPoint[];
  };
}
export interface ChatStep extends AnswerBody {
  plan: ChatPlan;
}
export interface ChatAnswer extends AnswerBody {
  plan: ChatPlan;
  engine: string;
  narrative?: string;
  routing?: AiReceipt;
  steps?: ChatStep[];
  interpretation?: string;
  synthesis?: { text: string; sources: number[]; generated: boolean };
  assumptions?: string[];
  pendingPreference?: Partial<Omit<AdvisorPreferences, "favorites">>;
}

export interface TransferSide {
  id: string;
  accountId: string;
  account: string;
  accountType: "depository" | "credit" | "investment";
  date: string;
  description: string;
  category: string;
  kind: "income" | "expense" | "transfer";
  /** Plaid sign convention. A positive amount is money leaving the account. */
  amount: string;
}
export interface TransferPair {
  out: TransferSide;
  incoming: TransferSide;
  confirmation: string;
  evidence: "funding" | "category" | "description" | "amount";
  dismissed: boolean;
}
export type TransferAction = "confirm" | "dismiss" | "restore";
export interface TransferReview extends HistoryRange {
  matches: TransferPair[];
  pending: number;
  dismissed: number;
  page: number;
  pages: number;
}

export interface CloseReceipt {
  id: string;
  accountId: string;
  account: string;
  date: string;
  description: string;
  amount: string;
  time: string | null;
  source: "bank" | "import" | "sample";
  supportsDuplicate: boolean;
}

export interface MonthlyClose extends HistoryRange {
  statements: Array<{
    accountId: string;
    account: string;
    source: string;
    uncovered: HistoryRange[];
    missingDays: number;
  }>;
  pairs: TransferPair[];
  unmatched: Array<{ row: TransferSide; confirmation: string; reviewed: boolean }>;
  duplicates: Array<{ rows: CloseReceipt[]; confirmation: string; reviewed: boolean }>;
  excluded: Array<{ row: CloseReceipt; keptId: string; confirmation: string; active: boolean }>;
}

export const MONTHLY_CLOSE_ACTIONS = [
  "exclude", "restore", "keep-all", "reopen-group", "review-unmatched", "reopen-unmatched",
] as const;
export interface MonthlyCloseDecision {
  month: string;
  action: (typeof MONTHLY_CLOSE_ACTIONS)[number];
  id: string;
  confirmation: string;
  keptId?: string;
}
export interface MonthlyStatement {
  month: string;
  rows: number;
  csv: string;
}

export interface PerformancePeriod {
  start: string;
  end: string;
  openingDate: string;
  opening: string | null;
  closing: string | null;
  change: string | null;
  deposits: string;
  withdrawals: string;
  netFunding: string;
  fundingCount: number;
  unknownCount: number;
  gain: string | null;
  returnPercent: number | null;
}
export interface InvestmentPerformance extends PerformancePeriod {
  accounts: Array<{
    id: string;
    name: string;
    source: string;
    opening: string | null;
    closing: string | null;
  }>;
  excludedAccounts: number;
  provisional: boolean;
  movements: Array<{
    id: string;
    date: string;
    account: string;
    name: string;
    amount: string | null;
  }>;
  history: PerformancePeriod[];
}

/** Cash-flow history and exact date comparisons for one monthly report. */
export interface MonthlyReport extends MonthReview {
  rolling: {
    start: string;
    months: CashFlowPointDto[];
    income: string;
    outflow: string;
    net: string;
    savingsRate: number | null;
  };
  budgets: Array<{
    category: string;
    limit: string;
    spent: string;
    remaining: string;
  }>;
  uncategorized: number;
  pending: number;
  balances: {
    openingDate: string;
    opening: string | null;
    closing: string | null;
    change: string | null;
    otherChange: string | null;
    accounts: Array<{
      id: string;
      name: string;
      institution: string | null;
      type: string;
      source: string;
      opening: string | null;
      closing: string | null;
      change: string | null;
    }>;
  };
  investments: PerformancePeriod | null;
}

/** A null threshold disables that in-app check. No notification delivery. */
export interface AlertPreferences {
  dueDays: number | null;
  budgetPercent: number | null;
  lowBalance: string | null;
  priceDays: number | null;
}
export const defaultAlerts: AlertPreferences = {
  dueDays: 7,
  budgetPercent: 90,
  lowBalance: null,
  priceDays: 7,
};
export interface FinancialAlert {
  kind: "balance" | "payment" | "recurring" | "budget" | "price";
  title: string;
  note: string;
  value: string | null;
  href: string;
  date: string | null;
  priority: "attention" | "upcoming";
}
export interface AlertsResponse {
  date: string;
  preferences: AlertPreferences;
  alerts: FinancialAlert[];
}

export type SyncProduct = "transactions" | "investments" | "liabilities" | "recurring";
export type ProductSyncState = "syncing" | "waiting" | "partial" | "current" | "unavailable" | "error";
export interface ProductSync {
  product: SyncProduct;
  state: ProductSyncState;
  checkedAt: string;
}

export { readOfx } from "./ofx";
export { statementAccounts } from "./statement-accounts";

export interface PriceUpdateInput {
  accountIds: string[];
  asOf: string;
  csv: string;
  confirmation?: string;
}
export interface PricePreview {
  asOf: string;
  confirmation: string;
  applied: boolean;
  positions: Array<{
    accountId: string;
    symbol: string;
    oldPrice: string;
    newPrice: string;
    previousDate: string | null;
    quantity: string;
    change: string;
  }>;
  balances: Array<{
    accountId: string;
    name: string;
    before: string;
    after: string;
    change: string;
  }>;
  change: string;
}

export { ImportValidationError, importIdentity, isoDate, parseImportRows, type ParsedRow } from "./statement-import";
export { statementFingerprint } from "./statement-fingerprint";
export { holdingTotals } from "./holding-totals";
export { budgetProgress } from "./budget-progress";
