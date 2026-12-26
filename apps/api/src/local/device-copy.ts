import { Prisma } from "@prisma/client";
import type { PrismaService } from "../prisma/prisma.service";

// Dependency order is also the restore order. SQL identifiers come exclusively
// from this list. Store the PostgreSQL JSON text verbatim so JS never rounds a
// monetary value, share quantity or price while transferring the ledger.
export const financialTables = [
  "profiles", "plaid_items", "accounts", "transactions", "transaction_details",
  "transaction_splits", "balance_snapshots", "dashboard_configs", "securities",
  "holdings", "investment_transactions", "liabilities", "recurring_streams",
  "recurring_corrections", "manual_assets", "budgets", "goals", "merchant_rules",
] as const;

export async function deviceCopy(db: Pick<PrismaService,"$queryRaw">, userId:string) {
  // Never select item credentials, cursors, webhooks, email or hosted AI records.
  const sources = [
    "SELECT id,created_at,allocation,alert_preferences,advisor_preferences FROM profiles WHERE id=(SELECT uid FROM owner)",
    "SELECT * FROM own_items",
    "SELECT * FROM own_accounts",
    "SELECT * FROM own_transactions",
    ...["transaction_details","transaction_splits"].map(t=>`SELECT * FROM ${t} WHERE transaction_id IN (SELECT id FROM own_transactions)`),
    "SELECT * FROM balance_snapshots WHERE account_id IN (SELECT id FROM own_accounts)",
    "SELECT * FROM dashboard_configs WHERE user_id=(SELECT uid FROM owner)",
    `SELECT * FROM securities WHERE (owner_id IS NULL OR owner_id=(SELECT uid FROM owner))
       AND id IN (SELECT security_id FROM holdings WHERE account_id IN (SELECT id FROM own_accounts)
         UNION SELECT security_id FROM investment_transactions WHERE account_id IN (SELECT id FROM own_accounts))`,
    ...["holdings","investment_transactions","liabilities","recurring_streams","recurring_corrections"]
      .map(t=>`SELECT * FROM ${t} WHERE account_id IN (SELECT id FROM own_accounts)`),
    ...["manual_assets","budgets","goals"].map(t=>`SELECT * FROM ${t} WHERE user_id=(SELECT uid FROM owner)`),
    "SELECT * FROM merchant_rules WHERE account_id IN (SELECT id FROM own_accounts)",
  ];
  const selects=financialTables.map((table,i)=>Prisma.raw(`SELECT '${table}' AS name,coalesce(json_agg(r),'[]')::text AS data FROM (${sources[i]}) r`));
  const rows=await db.$queryRaw<{name:string;data:string}[]>`
    WITH owner AS (SELECT ${userId}::uuid uid),
    own_items AS (
      SELECT id,user_id,source,'device:'||id::text plaid_item_id,''::text access_token_ciphertext,
        institution_id,institution_name,status,sync_progress,investment_sync_version,
        transactions_days_requested,last_synced_at,created_at
      FROM plaid_items WHERE user_id=(SELECT uid FROM owner)
    ), own_accounts AS (
      SELECT id,item_id,tax_status,'device:'||id::text plaid_account_id,name,official_name,mask,type,subtype,
        current_balance,available_balance,currency,is_hidden,statement_periods,updated_at
      FROM accounts WHERE item_id IN (SELECT id FROM own_items)
    ), own_transactions AS (SELECT * FROM transactions WHERE account_id IN (SELECT id FROM own_accounts))
    ${Prisma.join(selects," UNION ALL ")}`;
  return {version:1, tables:Object.fromEntries(rows.map(r=>[r.name,r.data])) as Record<string,string>};
}
