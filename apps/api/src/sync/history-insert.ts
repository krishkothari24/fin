import type { Prisma } from "@prisma/client";
import type { InvestmentTransaction, Security, Transaction } from "plaid";
import { mapPlaidInvestmentTransaction, mapPlaidSecurity } from "../investments/investment.mappers";
import { mapPlaidTransaction } from "./transaction.mapper";

type Accounts = Map<string, string>;
type Check = () => void;

function localId(map: Accounts, key: string) {
  const id = map.get(key);
  if (!id) throw Error("History record outside the verified selection.");
  return id;
}

// Historical reads never replace a quote used by today's portfolio. Only
// resolve securities referenced by new trades, including delisted securities.
async function securities(
  tx: Prisma.TransactionClient,
  trades: InvestmentTransaction[],
  supplied: Map<string, Security>,
) {
  const ids = new Map<string, string>();
  const keys = [...new Set(trades.flatMap((t) => (t.security_id ? [t.security_id] : [])))].sort();
  if (!keys.length) return ids;
  const data = keys.map((key) => {
    const record = supplied.get(key);
    if (!record) throw Error("Incomplete investment security response.");
    return mapPlaidSecurity(record);
  });
  await tx.security.createMany({ data, skipDuplicates: true });
  const rows = await tx.security.findMany({
    where: { plaidSecurityId: { in: keys }, ownerId: null },
    select: { plaidSecurityId: true, id: true },
  });
  for (const r of rows) ids.set(r.plaidSecurityId, r.id);
  if (ids.size !== keys.length) throw Error("Investment security scope mismatch.");
  return ids;
}

export async function insertTrades(
  tx: Prisma.TransactionClient,
  accounts: Accounts,
  history: { activity: InvestmentTransaction[]; securities: Map<string, Security> },
  check: Check,
) {
  let added = 0;
  for (let i = 0; i < history.activity.length; i += 1000) {
    check();
    const batch = history.activity.slice(i, i + 1000);
    // Keep removed IDs removed. A collision outside these accounts will fail
    // the unique constraint and roll back the entire connection.
    const prior = await tx.investmentTransaction.findMany({
      where: {
        accountId: { in: [...accounts.values()] },
        plaidInvestmentTransactionId: { in: batch.map((r) => r.investment_transaction_id) },
      },
      select: { accountId: true, plaidInvestmentTransactionId: true },
    });
    const existing = new Map(prior.map((r) => [r.plaidInvestmentTransactionId, r.accountId]));
    const missing = batch.filter((r) => {
      const id = localId(accounts, r.account_id);
      const stored = existing.get(r.investment_transaction_id);
      if (stored && stored !== id) throw Error("Investment history scope mismatch.");
      return !stored;
    });
    if (!missing.length) continue;
    const ids = await securities(tx, missing, history.securities);
    const data = missing.map((r) =>
      mapPlaidInvestmentTransaction(
        localId(accounts, r.account_id),
        r.security_id ? localId(ids, r.security_id) : null,
        r,
      ),
    );
    check();
    added += (await tx.investmentTransaction.createMany({ data })).count;
  }
  return added;
}

export async function insertBankHistory(
  tx: Prisma.TransactionClient,
  accounts: Accounts,
  rows: Transaction[],
  check: Check,
) {
  let added = 0;
  for (let i = 0; i < rows.length; i += 1000) {
    check();
    const batch = rows.slice(i, i + 1000);
    const prior = await tx.transaction.findMany({
      where: {
        accountId: { in: [...accounts.values()] },
        plaidTransactionId: {
          in: batch.flatMap((r) =>
            r.pending_transaction_id ? [r.transaction_id, r.pending_transaction_id] : [r.transaction_id],
          ),
        },
      },
      select: { accountId: true, plaidTransactionId: true },
    });
    const existing = new Map(prior.map((r) => [r.plaidTransactionId, r.accountId]));
    const data = batch.flatMap((r) => {
      const id = localId(accounts, r.account_id);
      const stored = existing.get(r.transaction_id);
      if (stored && stored !== id) throw Error("Bank history scope mismatch.");
      // Normal refresh owns the pending-to-posted transition and its notes.
      if (stored || (r.pending_transaction_id && existing.has(r.pending_transaction_id))) return [];
      return [mapPlaidTransaction(id, r)];
    });
    check();
    if (data.length) added += (await tx.transaction.createMany({ data })).count;
  }
  return added;
}
