import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { historyWindow, plusDays } from "../calendar";
import { mapPlaidHolding, mapPlaidInvestmentTransaction, mapPlaidSecurity } from "../investments/investment.mappers";
import { mapPlaidAccount } from "../items/account.mapper";
import { mapPlaidTransaction } from "../sync/transaction.mapper";
import { checkPinnedAccounts, type PinnedAccount } from "./plaid-trial";
import type { InvestmentReader } from "../investments/reader";
import type { PlaidService } from "../plaid/plaid.service";
import { plaidCode, type TransactionReader } from "../sync/reader";

type Account = PinnedAccount & {id:string;name:string;item:{id:string}};
export async function investmentBatch(reader:InvestmentReader,token:string,account:Account,input:{through?:string},assertActive:()=>void){
      const { start: earliest, end } = historyWindow();
      const recent = plusDays(end, -29);
      const through = input.through;
      const previous = through && through >= earliest && through <= end &&
        Number.isFinite(Date.parse(through)) && new Date(through).toISOString().slice(0, 10) === through
        ? through : undefined;
      // Keep the Mac's recent overlap and fill a gap if the iPhone was offline longer.
      const start = previous ? (previous < recent ? previous : recent) : earliest;
      const snapshot = await reader.readHoldings(token, [account], assertActive);
      const history = await reader.readAccountHistory(token, [account], { start, end, assertActive })
        .catch((error: unknown) => {
          if (plaidCode(error) === "PRODUCT_NOT_READY") return undefined;
          throw error;
        });
      const securities = new Map(history?.securities);
      for (const security of snapshot.securities) securities.set(security.security_id, security);
      const lookup = (id: string) => {
        const security = securities.get(id);
        if (!security) throw new ServiceUnavailableException("Fin could not verify the investment data.");
        const row = mapPlaidSecurity(security);
        return {
          id, name: row.name, tickerSymbol: row.tickerSymbol, type: row.type, currency: row.currency,
          closePrice: row.closePrice, isCashEquivalent: row.isCashEquivalent,
        };
      };
      const balance = mapPlaidAccount(account.item.id, snapshot.accounts[0]).currentBalance;
      return {
        state: "ready" as const,
        account: { id: account.id, name: account.name, subtype: account.subtype, balance: balance?.toString() ?? null, currency: "USD" },
        holdings: snapshot.holdings.map((entry) => {
          const row = mapPlaidHolding(account.id, entry.security_id, entry);
          return {
            id: row.securityId, accountId: account.id, security: lookup(row.securityId), quantity: row.quantity,
            institutionPrice: row.institutionPrice, priceDate: row.institutionPriceAsOf?.toISOString().slice(0, 10) ?? null,
            value: row.institutionValue, costBasis: row.costBasis, currency: row.currency, taxLots: row.taxLots,
          };
        }),
        history: history ? {
          start, end,
          transactions: history.activity.map((entry) => {
            const row = mapPlaidInvestmentTransaction(account.id, entry.security_id, entry);
            return {
              id: row.plaidInvestmentTransactionId, accountId: account.id,
              security: row.securityId ? lookup(row.securityId) : null, type: row.type, subtype: row.subtype,
              quantity: row.quantity, amount: row.amount, price: row.price, fees: row.fees,
              date: row.date.toISOString().slice(0, 10), name: row.name, currency: row.currency,
            };
          }),
        } : null,
      };

}
export async function bankBatch(reader:TransactionReader,plaid:Pick<PlaidService,"getAccounts">,token:string,account:Account,input:{cursor?:string|null},check:()=>void){
      const deadline = Date.now() + 82_000;
      const pages = await reader.readPages(token, input.cursor ?? null, account, () => {
        check();
        if (Date.now() >= deadline) throw new ServiceUnavailableException();
      });
      const last = pages.at(-1)!;
      const latestAccount = pages.flatMap((page) => page.accounts).reverse().find((row) => row.account_id === account.plaidAccountId)
        ?? (await plaid.getAccounts(token, 8_000)).find((row) => row.account_id === account.plaidAccountId);
      if (!last.next_cursor || last.transactions_update_status === "NOT_READY") {
        return { state: "preparing" as const };
      }
      const transactions = new Map<string, ReturnType<typeof mapPlaidTransaction> & { pendingId: string | null }>();
      const removed = new Set<string>();
      for (const page of pages) {
        for (const entry of [...page.added, ...page.modified]) {
          removed.delete(entry.transaction_id);
          transactions.set(entry.transaction_id, {
            ...mapPlaidTransaction(account.id, entry), pendingId: entry.pending_transaction_id ?? null,
          });
        }
        for (const entry of page.removed) {
          transactions.delete(entry.transaction_id);
          removed.add(entry.transaction_id);
        }
      }
      if (!latestAccount) throw new ConflictException("The connected account changed. Sync again.");
      checkPinnedAccounts([account], [latestAccount]);
      const mapped = mapPlaidAccount(account.item.id, latestAccount);
      return {
        state: "ready" as const,
        account: {
          id: account.id, name: account.name, type: account.type,
          balance: mapped.currentBalance?.toString() ?? null,
          available: mapped.availableBalance?.toString() ?? null,
        },
        cursor: last.next_cursor,
        startingCursor: input.cursor ?? null,
        historyPending: last.transactions_update_status === "INITIAL_UPDATE_COMPLETE",
        removed: [...removed],
        transactions: [...transactions.values()].map((entry) => ({
          id: entry.plaidTransactionId, pendingId: entry.pendingId, amount: entry.amount,
          currency: entry.currency, pending: entry.pending, name: entry.name, merchant: entry.merchantName,
          date: entry.date.toISOString().slice(0, 10), authorizedDate: entry.authorizedDate?.toISOString().slice(0, 10) ?? null,
          time: entry.purchaseTime, category: entry.pfcPrimary, detailedCategory: entry.pfcDetailed,
        })),
      };
}
