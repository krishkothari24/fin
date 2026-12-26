import { Injectable, Inject } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  stopTrialSelection,
  validTrialId,
  validSelection,
  reviewLabel,
  verifySessionAccounts,
  type TrialHandoff,
} from "../local/plaid-trial";
import { investmentLink, type TrialLinkKind } from "@fin/shared";
import {
  AccountBase,
  CreditAccountSubtype,
  DepositoryAccountSubtype,
  InvestmentAccountSubtype,
  type LinkTokenAccountFilters,
  Configuration,
  CountryCode,
  InvestmentsHoldingsGetResponse,
  InvestmentsTransactionsGetResponse,
  JWKPublicKey,
  LiabilitiesGetResponse,
  PlaidApi,
  PlaidEnvironments,
  Products,
  SandboxItemFireWebhookRequestWebhookCodeEnum,
  TransactionsRecurringGetResponse,
  TransactionsSyncResponse,
} from "plaid";

const trialFilters: Record<TrialLinkKind, LinkTokenAccountFilters> = {
  bank: {
    depository: { account_subtypes: [DepositoryAccountSubtype.All] },
    credit: { account_subtypes: [CreditAccountSubtype.All] },
  },
  brokerage: { investment: { account_subtypes: [InvestmentAccountSubtype.All] } },
};

export const bankHistoryDays = 730;

/**
 * Thin wrapper over the Plaid Node SDK. Only knows how to talk to Plaid — it has
 * no database or business logic (that lives in ItemsService). One place to
 * configure the client and to centralize the exact API calls we use.
 */
@Injectable()
export class PlaidService {
  private readonly client: PlaidApi;
  private readonly clientName = "fin-dashboard";
  private readonly redirectUri?: string;
  private readonly webhookUrl?: string;
  readonly trial: boolean;
  private readonly trialUser?: string;

  constructor(@Inject(ConfigService) config: {get<T = string>(name: string): T | undefined}) {
    this.trial = config.get("FIN_LOCAL_TRIAL") === "guided";
    this.trialUser = config.get<string>("FIN_TRIAL_USER_ID");
    const env = (config.get<string>("PLAID_ENV") ?? "sandbox") as keyof typeof PlaidEnvironments;
    this.redirectUri = config.get<string>("PLAID_REDIRECT_URI") || undefined;
    this.webhookUrl = config.get<string>("PLAID_WEBHOOK_URL") || undefined;
    this.client = new PlaidApi(
      new Configuration({
        basePath: PlaidEnvironments[env],
        baseOptions: {
          timeout: 30000,
          // No forwarding client secrets to redirects or ambient HTTP proxies.
          maxRedirects: 0,
          ...(config.get("FIN_LOCAL_DIR") ? { proxy: false } : {}),
          headers: {
            "PLAID-CLIENT-ID": config.get<string>("PLAID_CLIENT_ID") ?? "",
            "PLAID-SECRET": config.get<string>("PLAID_SECRET") ?? "",
          },
        },
      }),
    );
  }

  /**
   * New connection: a link_token the frontend opens Plaid Link with.
   * Transactions is required; Investments and Liabilities are requested via
   * `required_if_supported_products` so institutions that support them grant the
   * extra data (holdings, loan/card detail), while depository-only banks still
   * link. The private trial restricts each token to just one selected product.
   */
  async createLinkToken(userId: string, brokerage = false, kind?: TrialLinkKind) {
    if (
      this.trial !== !!kind ||
      (kind && (!Object.hasOwn(trialFilters, kind) || investmentLink(kind) !== brokerage))
    )
      throw Error("Missing or inconsistent trial account selection.");
    const res = await this.client.linkTokenCreate({
      user: { client_user_id: this.trialUser ?? userId },
      client_name: this.clientName,
      transactions: brokerage ? undefined : { days_requested: bankHistoryDays },
      account_filters: kind ? trialFilters[kind] : undefined,
      products: brokerage ? [Products.Investments] : [Products.Transactions],
      required_if_supported_products:
        brokerage || this.trial ? undefined : [Products.Investments, Products.Liabilities],
      country_codes: [CountryCode.Us],
      language: "en",
      webhook: this.webhookUrl,
      redirect_uri: this.redirectUri,
    });
    return { linkToken: res.data.link_token, expiration: res.data.expiration };
  }

  /** Reuse the Item. Only an explicit account change requests Plaid's picker. */
  async createUpdateLinkToken(userId: string, accessToken: string, selection?: TrialLinkKind) {
    if (selection && (!this.trial || !Object.hasOwn(trialFilters, selection)))
      throw Error("Invalid account selection mode.");
    const res = await this.client.linkTokenCreate({
      user: { client_user_id: this.trialUser ?? userId },
      client_name: this.clientName,
      country_codes: [CountryCode.Us],
      language: "en",
      access_token: accessToken,
      ...(selection
        ? {
            update: { account_selection_enabled: true },
            account_filters: trialFilters[selection],
          }
        : {}),
      webhook: this.webhookUrl,
      redirect_uri: this.redirectUri,
    });
    return { linkToken: res.data.link_token, expiration: res.data.expiration };
  }

  async mobileLink(userId:string,kind:TrialLinkKind,liabilities:boolean){
    const result=await this.client.linkTokenCreate({
      user:{client_user_id:userId},client_name:"Fin",country_codes:[CountryCode.Us],language:"en",
      redirect_uri:this.redirectUri,account_filters:trialFilters[kind],
      products:[kind==="bank"?Products.Transactions:Products.Investments],
      ...(kind==="bank"?{transactions:{days_requested:bankHistoryDays},
        ...(liabilities?{required_if_supported_products:[Products.Liabilities]}:{})}:{})
    });
    return result.data.link_token;
  }
  async verifyMobileSelection(linkToken:string,publicToken:string,kind:TrialLinkKind){
    const {data}=await this.client.linkTokenGet({link_token:linkToken});
    const items=data.link_sessions?.[0]?.results?.item_add_results;
    if(data.link_token!==linkToken||data.link_sessions?.length!==1||items?.length!==1||
       items[0].public_token!==publicToken)throw Error("Link session did not match.");
    return verifySessionAccounts(kind,items[0].accounts);
  }

  async getTrialSelection(handoff: TrialHandoff, publicToken: string) {
    if (
      !this.trial ||
      handoff.accountIds?.length !== 0 ||
      !handoff.linkToken.startsWith("link-production-") ||
      !publicToken.startsWith("public-production-")
    )
      stopTrialSelection("mismatch");
    // This read has no access token. Never return the raw session or SDK
    // errors to the browser, logs or a job. Ambiguous sessions fail closed.
    const result = await this.client
      .linkTokenGet({ link_token: handoff.linkToken }, { timeout: 5000 })
      .catch(() => undefined);
    const data = result?.data;
    if (!data || !data.link_sessions?.length) stopTrialSelection("missing");
    if (data.link_token !== handoff.linkToken || data.link_sessions.length !== 1)
      stopTrialSelection("mismatch");
    const items = data.link_sessions[0]?.results?.item_add_results;
    if (!Array.isArray(items) || items.length === 0) stopTrialSelection("missing");
    const first = items[0];
    const institutionId = first?.institution?.institution_id;
    if (
      items.length !== 1 ||
      first?.public_token !== publicToken ||
      !validTrialId(institutionId) ||
      (handoff.institutionId !== undefined && handoff.institutionId !== institutionId)
    )
      stopTrialSelection("mismatch");
    const accountIds = verifySessionAccounts(handoff.kind, first.accounts);
    return {
      accountIds,
      institutionId,
      reviewLabels: accountIds.length > 1 ? first.accounts.map(reviewLabel) : undefined,
    };
  }

  async exchangePublicToken(publicToken: string) {
    const res = await this.client.itemPublicTokenExchange({ public_token: publicToken });
    return { accessToken: res.data.access_token, itemId: res.data.item_id };
  }

  async verifyExistingItem(accessToken: string, itemId: string) {
    const { data } = await this.client.itemGet({ access_token: accessToken });
    if (data.item.item_id !== itemId) throw Error("Unexpected connection.");
    return data.item.error?.error_code;
  }

  async getItemInstitution(accessToken: string): Promise<string | null> {
    const res = await this.client.itemGet({ access_token: accessToken });
    return res.data.item.institution_id ?? null;
  }

  async getInstitutionName(institutionId: string): Promise<string | null> {
    const res = await this.client.institutionsGetById({
      institution_id: institutionId,
      country_codes: [CountryCode.Us],
    });
    return res.data.institution.name ?? null;
  }

  async getAccounts(accessToken: string, timeoutMs?: number): Promise<AccountBase[]> {
    const res = await this.client.accountsGet(
      { access_token: accessToken },
      timeoutMs === undefined ? undefined : { timeout: timeoutMs },
    );
    return res.data.accounts;
  }

  async getBalances(accessToken: string): Promise<AccountBase[]> {
    if (this.trial) throw Error("Real-time balance requests are disabled in the trial.");
    const res = await this.client.accountsBalanceGet({ access_token: accessToken });
    return res.data.accounts;
  }

  async removeItem(accessToken: string): Promise<void> {
    await this.client.itemRemove({ access_token: accessToken });
  }

  /**
   * One page of `/transactions/sync`. Pass the saved cursor (undefined on the
   * first call) and loop while `has_more` is true, persisting `next_cursor`.
   */
  async transactionsSync(
    accessToken: string,
    cursor?: string,
    accountId?: string,
  ): Promise<TransactionsSyncResponse> {
    if (this.trial && !accountId) throw Error("Missing trial account.");
    const res = await this.client.transactionsSync({
      access_token: accessToken,
      cursor,
      ...(accountId ? { options: { account_id: accountId } } : {}),
      count: 500,
    });
    return res.data;
  }

  /**
   * Current holdings for an item: `/investments/holdings/get` returns the
   * accounts, the positions (holdings), and the securities they reference.
   */
  async investmentsHoldings(
    accessToken: string,
    accountIds?: string[],
  ): Promise<InvestmentsHoldingsGetResponse> {
    if (this.trial) this.requireInvestmentIds(accountIds);
    const res = await this.client.investmentsHoldingsGet({
      access_token: accessToken,
      ...(accountIds ? { options: { account_ids: accountIds } } : {}),
    });
    return res.data;
  }

  /**
   * One page of investment transactions over [startDate, endDate].
   * Unlike `/transactions/sync`, this is date-range + offset paginated; loop
   * while `offset + count < total_investment_transactions`.
   */
  async investmentsTransactions(
    accessToken: string,
    startDate: string,
    endDate: string,
    offset: number,
    count = 500,
    accountIds?: string[],
  ): Promise<InvestmentsTransactionsGetResponse> {
    if (this.trial) this.requireInvestmentIds(accountIds);
    const request = {
      access_token: accessToken,
      start_date: startDate,
      end_date: endDate,
      options: { offset, count, ...(accountIds ? { account_ids: accountIds } : {}) },
    };
    // Older Plaid teams can wait up to two minutes for the first history
    // response. Allow for this on the worker without blocking the Link tab.
    const res = this.trial
      ? await this.client.investmentsTransactionsGet(request, { timeout: 130_000 })
      : await this.client.investmentsTransactionsGet(request);
    return res.data;
  }

  private requireInvestmentIds(ids?: string[]) {
    if (!ids || !validSelection(ids)) throw Error("Missing trial investment accounts or invalid selection.");
  }

  /**
   * Liability detail (`/liabilities/get`): the accounts plus a `liabilities`
   * object with credit / student / mortgage arrays (APR, statement + due dates,
   * minimum payment).
   */
  async liabilities(accessToken: string): Promise<LiabilitiesGetResponse> {
    if (this.trial) throw Error("Liabilities are disabled in the trial.");
    const res = await this.client.liabilitiesGet({ access_token: accessToken });
    return res.data;
  }

  /**
   * Recurring transaction streams (`/transactions/recurring/get`): detected
   * inflow + outflow streams (subscriptions, bills, paychecks). Derived from the
   * Transactions product, so it only works once transactions have been synced.
   */
  async transactionsRecurring(accessToken: string): Promise<TransactionsRecurringGetResponse> {
    if (this.trial) throw Error("Recurring Transactions is disabled in the trial.");
    const res = await this.client.transactionsRecurringGet({
      access_token: accessToken,
      options: { include_personal_finance_category: true },
    });
    return res.data;
  }

  /** Fetch the public key Plaid signed a webhook JWT with (verified in WebhookVerificationService). */
  async getWebhookVerificationKey(keyId: string): Promise<JWKPublicKey> {
    const res = await this.client.webhookVerificationKeyGet({ key_id: keyId }, { timeout: 5000 });
    return res.data.key;
  }

  /** Sandbox-only: make Plaid POST a webhook to our configured URL (for testing the pipeline). */
  async sandboxFireWebhook(
    accessToken: string,
    code: SandboxItemFireWebhookRequestWebhookCodeEnum = SandboxItemFireWebhookRequestWebhookCodeEnum.SyncUpdatesAvailable,
  ): Promise<void> {
    await this.client.sandboxItemFireWebhook({ access_token: accessToken, webhook_code: code });
  }

  /**
   * Sandbox-only: mint a public_token without the frontend Link flow (for tests).
   * Includes Investments + Liabilities so the sandbox item carries holdings,
   * investment transactions, and loan/card detail (ins_109508 supports them).
   * Recurring streams derive from Transactions, so no extra product is needed.
   */
  async sandboxCreatePublicToken(institutionId = "ins_109508"): Promise<string> {
    const res = await this.client.sandboxPublicTokenCreate({
      institution_id: institutionId,
      initial_products: [Products.Transactions, Products.Investments, Products.Liabilities],
    });
    return res.data.public_token;
  }
}
