import type { Prisma } from "@prisma/client";
import type { Security } from "plaid";
import { type InvestmentTransactionRecord, mapPlaidSecurity } from "./investment.mappers";

/** These writes run as the sync owner. Match public securities only and abort
 * on a key collision with a private import. Sort for consistent locking across
 * concurrent items. One parameterized write per batch keeps round trips low. */
export async function saveSecurities(tx: Prisma.TransactionClient, securities: Security[]) {
  const ids = new Map<string, string>();
  if (!securities.length) return ids;
  const rows = await tx.$queryRaw<{ id: string; plaid_security_id: string }[]>`INSERT INTO securities
    (id,plaid_security_id,name,ticker_symbol,type,close_price,close_price_as_of,currency,is_cash_equivalent,cusip,isin,updated_at)
    SELECT gen_random_uuid(), "plaidSecurityId",name,"tickerSymbol",type,"closePrice","closePriceAsOf",currency,"isCashEquivalent",cusip,isin,now()
    FROM jsonb_to_recordset(${JSON.stringify(securities.map(mapPlaidSecurity))}::jsonb)
      AS s("plaidSecurityId" text,name text,"tickerSymbol" text,type text,"closePrice" numeric,
            "closePriceAsOf" date,currency text,"isCashEquivalent" boolean,cusip text,isin text)
    ORDER BY "plaidSecurityId"
    ON CONFLICT (plaid_security_id) DO UPDATE SET
      name=excluded.name,ticker_symbol=excluded.ticker_symbol,type=excluded.type,
      close_price=excluded.close_price,close_price_as_of=excluded.close_price_as_of,
      currency=excluded.currency,is_cash_equivalent=excluded.is_cash_equivalent,
      cusip=excluded.cusip,isin=excluded.isin,updated_at=now()
    WHERE securities.owner_id IS NULL
    RETURNING id,plaid_security_id`;
  if (rows.length !== securities.length) throw Error("Investment security scope mismatch.");
  for (const row of rows) ids.set(row.plaid_security_id, row.id);
  return ids;
}

export async function saveActivity(
  tx: Prisma.TransactionClient,
  accounts: string[],
  start: string,
  end: string,
  records: InvestmentTransactionRecord[],
) {
  if (!accounts.length) return;
  // Only reconcile accounts and dates explicitly covered by this complete
  // response. A pulled record can reappear later under its original local ID.
  const previous = await tx.investmentTransaction.findMany({
    where: {
      accountId: { in: accounts },
      date: { gte: new Date(start), lte: new Date(end) },
      removedAt: null,
    },
    select: { id: true, plaidInvestmentTransactionId: true },
  });
  const incoming = new Set(records.map((t) => t.plaidInvestmentTransactionId));
  const missing = previous.filter((t) => !incoming.has(t.plaidInvestmentTransactionId)).map((t) => t.id);
  for (let i = 0; i < missing.length; i += 1000)
    await tx.investmentTransaction.updateMany({
      where: { accountId: { in: accounts }, id: { in: missing.slice(i, i + 1000) } },
      data: { removedAt: new Date() },
    });
  for (let i = 0; i < records.length; i += 1000) {
    const batch = records.slice(i, i + 1000);
    const count = await tx.$executeRaw`INSERT INTO investment_transactions
      (id,account_id,security_id,plaid_investment_transaction_id,type,subtype,quantity,amount,price,fees,date,name,currency,updated_at)
      SELECT gen_random_uuid(),"accountId","securityId","plaidInvestmentTransactionId",
        type,subtype,quantity,amount,price,fees,date,name,currency,now()
      FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb)
        AS t("accountId" uuid,"securityId" uuid,"plaidInvestmentTransactionId" text,type text,subtype text,
             quantity numeric,amount numeric,price numeric,fees numeric,date date,name text,currency text)
      ON CONFLICT (plaid_investment_transaction_id) DO UPDATE SET
        security_id=excluded.security_id,type=excluded.type,subtype=excluded.subtype,quantity=excluded.quantity,
        amount=excluded.amount,price=excluded.price,fees=excluded.fees,date=excluded.date,name=excluded.name,
        currency=excluded.currency,updated_at=now(),removed_at=NULL
      WHERE investment_transactions.account_id=excluded.account_id`;
    if (count !== batch.length) throw Error("Investment activity scope mismatch.");
  }
}
