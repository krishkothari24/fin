ALTER TABLE "recurring_streams" ADD COLUMN "transaction_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "recurring_corrections" (
  "account_id" UUID NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "key" TEXT NOT NULL,
  "settings" JSONB NOT NULL,
  PRIMARY KEY ("account_id", "key")
);
ALTER TABLE "recurring_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recurring_corrections" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON "recurring_corrections" FROM PUBLIC;
DO $$
DECLARE browser text;
BEGIN
  FOR browser IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON "recurring_corrections" FROM %I', browser);
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "recurring_corrections" TO app_runtime;
    CREATE POLICY app_runtime_all ON "recurring_corrections" FOR ALL TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a JOIN "plaid_items" i ON i.id=a.item_id
        WHERE i.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      ))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a JOIN "plaid_items" i ON i.id=a.item_id
        WHERE i.user_id=NULLIF(current_setting('app.user_id',true),'')::uuid
      ));
  END IF;
END $$;
