ALTER TABLE "plaid_items" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'plaid';
ALTER TABLE "accounts" ADD COLUMN "tax_status" TEXT;
ALTER TABLE "profiles" ADD COLUMN "allocation" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "transactions" ADD COLUMN "purchase_time" TEXT;
ALTER TABLE "holdings" ADD COLUMN "tax_lots" JSONB NOT NULL DEFAULT '[]';
-- Imported security descriptions are private, unlike the shared Plaid catalog.
ALTER TABLE "securities" ADD COLUMN "owner_id" UUID REFERENCES "profiles"(id) ON DELETE CASCADE;
CREATE INDEX securities_owner_id_idx ON "securities"(owner_id);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='app_runtime') THEN
    DROP POLICY IF EXISTS app_runtime_all ON "securities";
    CREATE POLICY catalog_read ON "securities" FOR SELECT TO app_runtime
      USING (owner_id IS NULL OR owner_id = NULLIF(current_setting('app.user_id',true),'')::uuid);
    CREATE POLICY own_security ON "securities" FOR ALL TO app_runtime
      USING (owner_id = NULLIF(current_setting('app.user_id',true),'')::uuid)
      WITH CHECK (owner_id = NULLIF(current_setting('app.user_id',true),'')::uuid);
  END IF;
END $$;
