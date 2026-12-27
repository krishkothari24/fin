import type { InvestmentAccount, InvestmentTransaction, Security } from "plaid";
import { investmentLink } from "@fin/shared";
import { checkPinnedAccounts, pinnedKind, type PinnedAccount } from "../local/plaid-trial";
import type { PlaidService } from "../plaid/plaid.service";
import { plusDays, today } from "../calendar";

export interface History {
  accounts: Map<string, InvestmentAccount>;
  securities: Map<string, Security>;
  activity: InvestmentTransaction[];
  start: string;
  end: string;
}

/** Stateless reader shared with the phone relay. No database or stored credentials. */
export class InvestmentReader {
  constructor(protected readonly plaid: Pick<PlaidService, "trial" | "investmentsHoldings" | "investmentsTransactions">) {}
  async readHoldings(token: string, pins?: PinnedAccount[], assertActive?: () => void) {
    const ids = pins?.map((a) => a.plaidAccountId);
    assertActive?.();
    const snapshot = await (ids ? this.plaid.investmentsHoldings(token, ids) : this.plaid.investmentsHoldings(token));
    assertActive?.();
    if (pins) {
      checkPinnedAccounts(pins, snapshot.accounts);
      if (snapshot.holdings.some((row) => !ids?.includes(row.account_id)))
        throw Error("Unexpected holding account.");
    }
    return snapshot;
  }

  protected async history(
    token: string,
    skip: (err: unknown) => undefined,
    pins?: PinnedAccount[],
    window?: { start: string; end: string; assertActive?(): void },
    assertActive = window?.assertActive,
  ): Promise<History | undefined> {
    const end = window?.end ?? (pins ? today() : new Date().toISOString().slice(0, 10)),
      start = window?.start ?? plusDays(end, pins ? -29 : -730);
    const ids = pins?.map((a) => a.plaidAccountId);
    const result: History = { start, end, accounts: new Map(), securities: new Map(), activity: [] };
    const seen = new Set<string>();
    let total: number | undefined;
    let pages = 0;
    do {
      assertActive?.();
      if (window && ++pages > 200) throw Error("History request limit reached.");
      const offset = result.activity.length;
      // Only the first page can report a product as unavailable. If a later
      // page fails, throw so the worker retries without publishing part of it.
      const request = ids
        ? this.plaid.investmentsTransactions(token, start, end, offset, 500, ids)
        : this.plaid.investmentsTransactions(token, start, end, offset);
      const page = await (offset ? request : request.catch(skip));
      assertActive?.();
      if (!page) return;
      if (pins) {
        checkPinnedAccounts(pins, page.accounts);
        if (page.investment_transactions.some((row) => !ids?.includes(row.account_id)))
          throw Error("Unexpected investment activity account.");
      }
      total ??= page.total_investment_transactions;
      if (
        !Number.isSafeInteger(total) ||
        total < 0 ||
        (window && (total > 100000 || page.investment_transactions.length > 500)) ||
        total !== page.total_investment_transactions ||
        (offset < total && !page.investment_transactions.length) ||
        offset + page.investment_transactions.length > total
      )
        throw Error("Inconsistent investment pagination. Prior snapshot retained.");
      for (const account of page.accounts) result.accounts.set(account.account_id, account);
      for (const security of page.securities) result.securities.set(security.security_id, security);
      for (const row of page.investment_transactions) {
        if (
          !row.investment_transaction_id ||
          seen.has(row.investment_transaction_id) ||
          !/^\d{4}-\d\d-\d\d$/.test(row.date) ||
          new Date(row.date).toISOString().slice(0, 10) !== row.date ||
          row.date < start ||
          row.date > end
        )
          throw Error("Duplicate or out-of-range investment activity. Prior snapshot retained.");
        seen.add(row.investment_transaction_id);
        result.activity.push(row);
      }
    } while (result.activity.length < total);
    return result;
  }

  async readTrialHistory(
    token: string,
    pins: PinnedAccount[],
    window: { start: string; end: string; assertActive(): void },
  ) {
    if (!this.plaid.trial) throw Error("Invalid investment selection.");
    return this.readAccountHistory(token, pins, window);
  }

  async readAccountHistory(
    token: string,
    pins: PinnedAccount[],
    window: { start: string; end: string; assertActive(): void },
  ) {
    if (!investmentLink(pinnedKind(pins))) throw Error("Invalid investment selection.");
    return this.history(
      token,
      (err) => {
        throw err;
      },
      pins,
      window,
    );
  }

}
