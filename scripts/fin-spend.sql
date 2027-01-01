-- Run in the Fin project's Supabase SQL Editor. Replace NULLs with the
-- monthly per-Item USD rates from Plaid Plans or Contracts & Rates.
-- This forecasts a full month at the current connection count on a paid
-- Plaid plan. Reconcile it with Plaid's invoice for changes during the month.
with rates as (
  select null::numeric as transactions_usd,
         null::numeric as investment_holdings_usd,
         null::numeric as investment_transactions_usd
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
         + brokerage_items * (investment_holdings_usd + investment_transactions_usd), 2)
         as estimated_monthly_plaid_usd
from items cross join rates;
