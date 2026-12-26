import type { TransactionsSyncResponse } from "plaid";
import {checkPinnedAccounts, type PinnedAccount} from "../local/plaid-trial";
import type { PlaidService } from "../plaid/plaid.service";

export function plaidCode(error: unknown) {
  return (error as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
}

export class TransactionReader {
  constructor(protected readonly plaid: Pick<PlaidService, "transactionsSync" | "trial">) {}
  async readPages(token: string, start: string | null, pin?: PinnedAccount, check?: () => void) {
    const accountId = pin?.plaidAccountId;
    for (let attempt = 1; ; attempt++) {
      const pages: TransactionsSyncResponse[] = [];
      const seen = new Set<string>();
      let cursor = start || undefined;
      if (cursor) seen.add(cursor);
      try {
        for (;;) {
          check?.();
          if (check && pages.length >= 200) throw Error("History request limit reached.");
          const page = await this.plaid.transactionsSync(token, cursor, accountId);
          check?.();
          if (pin) {
            if (
              typeof page.has_more !== "boolean" ||
              page.added.length + page.modified.length + page.removed.length > 500
            )
              throw Error("Incomplete transaction page.");
            if (page.accounts.length) checkPinnedAccounts([pin], page.accounts);
            if (
              [...page.added, ...page.modified].some(
                (t) =>
                  t.account_id !== accountId ||
                  t.transaction_id?.startsWith("history:") ||
                  t.pending_transaction_id?.startsWith("history:"),
              ) ||
              page.removed.some(
                (t) =>
                  (t.account_id && t.account_id !== accountId) || t.transaction_id?.startsWith("history:"),
              )
            )
              throw Error("Trial account changed.");
          }
          pages.push(page);
          if (!page.has_more) return pages;
          if (!page.next_cursor || seen.has(page.next_cursor) || pages.length >= 2000)
            throw Error("Unexpected pagination state.");
          seen.add(page.next_cursor);
          cursor = page.next_cursor;
        }
      } catch (e) {
        if (attempt >= 3 || plaidCode(e) !== "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION") throw e;
      }
    }
  }

}
