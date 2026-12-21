-- An exact match within one account. Removing a rule leaves all original
-- bank data, manual edits and splits intact.
CREATE TABLE "merchant_rules" (
  "id" UUID PRIMARY KEY,
  "account_id" UUID NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "merchant" TEXT NOT NULL,
  "category" TEXT NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "merchant_rules_account_id_merchant_key" ON "merchant_rules"("account_id","merchant");
ALTER TABLE "merchant_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "merchant_rules" FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "merchant_rules" TO app_runtime;
    CREATE POLICY app_runtime_all ON "merchant_rules" FOR ALL TO app_runtime
      USING (account_id IN (
        SELECT a.id FROM "accounts" a JOIN "plaid_items" i ON i.id=a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id',true),'')::uuid
      ))
      WITH CHECK (account_id IN (
        SELECT a.id FROM "accounts" a JOIN "plaid_items" i ON i.id=a.item_id
        WHERE i.user_id = NULLIF(current_setting('app.user_id',true),'')::uuid
      ));
  END IF;
END $$;

-- Capture connected balances on initial link and refresh, even if the
-- service is asleep at the daily snapshot time. Inherit the caller's RLS.
CREATE FUNCTION public.capture_connected_balance() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.current_balance IS NOT NULL AND EXISTS (
    SELECT FROM public.plaid_items WHERE id=NEW.item_id AND source='plaid'
  ) THEN
    INSERT INTO public.balance_snapshots (id,account_id,date,current,available)
    VALUES (gen_random_uuid(),NEW.id,(CURRENT_TIMESTAMP AT TIME ZONE 'America/New_York')::date,
      NEW.current_balance,NEW.available_balance)
    ON CONFLICT (account_id,date) DO UPDATE
      SET current=excluded.current,available=excluded.available;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER capture_connected_balance
AFTER INSERT OR UPDATE OF current_balance,available_balance ON public.accounts
FOR EACH ROW EXECUTE FUNCTION public.capture_connected_balance();
