-- Some Supabase projects grant table-wide privileges on new public tables.
-- A subsequent column grant does not narrow a pre-existing table grant.
-- Reset just Fin's tables, including any column grants, before restoring the
-- read-only surface protected by the existing authenticated RLS policies.
DO $$
DECLARE
  relation_name text;
  browser_role text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'profiles', 'plaid_items', 'accounts', 'transactions', 'transaction_details',
    'transaction_splits', 'balance_snapshots', 'dashboard_configs', 'webhook_events',
    'securities', 'holdings', 'investment_transactions', 'liabilities',
    'recurring_streams', 'manual_assets', 'budgets', 'goals', 'merchant_rules',
    '_prisma_migrations'
  ] LOOP
    IF to_regclass(format('public.%I', relation_name)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', relation_name);
    FOR browser_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', relation_name, browser_role);
    END LOOP;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
     AND to_regprocedure('auth.uid()') IS NOT NULL THEN
    GRANT SELECT (id, user_id, plaid_item_id, institution_id, institution_name,
                  status, last_synced_at, created_at)
      ON public.plaid_items TO authenticated;
    GRANT SELECT ON public.profiles, public.accounts, public.transactions,
      public.transaction_details, public.transaction_splits, public.balance_snapshots,
      public.dashboard_configs, public.holdings, public.investment_transactions,
      public.liabilities, public.recurring_streams, public.manual_assets,
      public.budgets, public.goals TO authenticated;
  END IF;
END $$;
