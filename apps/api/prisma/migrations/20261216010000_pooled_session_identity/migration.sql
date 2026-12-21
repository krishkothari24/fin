-- PostgreSQL can reset a transaction-local custom setting to an empty
-- string on a reused connection. Treat the empty value as no identity,
-- so unscoped reads return zero rows after both COMMIT and ROLLBACK.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime')
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='profiles' AND policyname='app_runtime_all') THEN
    ALTER POLICY app_runtime_all ON "profiles"
      TO app_runtime
      USING (id = NULLIF(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (id = NULLIF(current_setting('app.user_id', true), '')::uuid);

    ALTER POLICY app_runtime_all ON "plaid_items"
      TO app_runtime
      USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

    ALTER POLICY app_runtime_all ON "accounts"
      TO app_runtime
      USING (item_id IN (
        SELECT id FROM "plaid_items" WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (item_id IN (
        SELECT id FROM "plaid_items" WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "transactions"
      TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "balance_snapshots"
      TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "dashboard_configs"
      TO app_runtime
      USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

    ALTER POLICY app_runtime_all ON "holdings"
      TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "investment_transactions"
      TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "liabilities"
      TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "recurring_streams"
      TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "manual_assets"
      TO app_runtime
      USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

    ALTER POLICY app_runtime_all ON "budgets"
      TO app_runtime
      USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);

    ALTER POLICY app_runtime_all ON "transaction_details"
      TO app_runtime
      USING (transaction_id IN (
        SELECT t.id FROM "transactions" t
        JOIN "accounts" a ON a.id = t.account_id
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (transaction_id IN (
        SELECT t.id FROM "transactions" t
        JOIN "accounts" a ON a.id = t.account_id
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "transaction_splits"
      TO app_runtime
      USING (transaction_id IN (
        SELECT t.id FROM "transactions" t
        JOIN "accounts" a ON a.id = t.account_id
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid))
      WITH CHECK (transaction_id IN (
        SELECT t.id FROM "transactions" t
        JOIN "accounts" a ON a.id = t.account_id
        JOIN "plaid_items" i ON i.id = a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id', true), '')::uuid));

    ALTER POLICY app_runtime_all ON "goals"
      TO app_runtime
      USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
      WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
  END IF;
END $$;
