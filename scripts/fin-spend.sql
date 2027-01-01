-- Run in the Fin project's Supabase SQL Editor. Update the monthly USD rates
-- if the Pay As You Go rate card changes. The brokerage rate includes holdings
-- and investment transactions. A holdings-only Item has a different rate.
-- This forecasts a full month at the current connection count on a paid
-- Plaid plan. Reconcile it with Plaid's invoice for changes during the month.
with rates as (
  select 0.30::numeric as transactions_usd,
         0.35::numeric as investments_with_transactions_usd
), items as (
  select count(*) filter (where kind = 'bank') as bank_and_card_items,
         count(*) filter (where kind = 'brokerage') as brokerage_items
  from fin_live.connections
)
select bank_and_card_items,
       brokerage_items,
       bank_and_card_items + brokerage_items as total_items,
       (select count(*) from fin_sandbox.connections) as sandbox_connections,
       round(bank_and_card_items * transactions_usd
         + brokerage_items * investments_with_transactions_usd, 2)
         as estimated_monthly_plaid_usd
from items cross join rates;
