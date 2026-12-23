-- Run as migration administrator after Prisma on a dedicated Fin project.
-- Passwords are set interactively using psql \password, never in this file.
BEGIN;
DO $setup$
DECLARE t text; b text;
BEGIN
  IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='fin_dispatch') THEN
    CREATE ROLE fin_dispatch LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='fin_worker') THEN
    CREATE ROLE fin_worker LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT FROM pg_roles r WHERE rolname IN ('app_runtime','fin_dispatch','fin_worker')
    AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)))
  THEN RAISE EXCEPTION 'Unsafe service login'; END IF;
  FOREACH t IN ARRAY ARRAY['profiles','plaid_items','accounts','transactions','transaction_details',
    'transaction_splits','balance_snapshots','dashboard_configs','webhook_events','securities',
    'holdings','investment_transactions','liabilities','recurring_streams','recurring_corrections','manual_assets','budgets','goals','merchant_rules','_prisma_migrations']
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,fin_dispatch,fin_worker',t);
    FOR b IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %I',t,b);
    END LOOP;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['plaid_items','accounts','transactions','balance_snapshots','securities','holdings','investment_transactions','liabilities','recurring_streams']
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS fin_sync ON public.%I',t);
    EXECUTE format('CREATE POLICY fin_sync ON public.%I TO fin_worker USING(true) WITH CHECK(true)',t);
  END LOOP;
END $setup$;
REVOKE CREATE ON SCHEMA public FROM PUBLIC,fin_dispatch,fin_worker,app_runtime;
GRANT USAGE ON SCHEMA public TO fin_dispatch,fin_worker;
GRANT SELECT,UPDATE ON public.plaid_items TO fin_worker;
GRANT SELECT,INSERT,UPDATE ON public.accounts,public.securities,public.balance_snapshots TO fin_worker;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.transactions,public.holdings,public.investment_transactions,public.liabilities,public.recurring_streams TO fin_worker;
REVOKE ALL ON public.webhook_events FROM app_runtime;
GRANT SELECT(id,plaid_item_id,source),UPDATE(status) ON public.plaid_items TO fin_dispatch;
DROP POLICY IF EXISTS fin_webhook ON public.plaid_items;
CREATE POLICY fin_webhook ON public.plaid_items TO fin_dispatch USING(source='plaid') WITH CHECK(source='plaid' AND status='login_required');
GRANT INSERT,SELECT(id) ON public.webhook_events TO fin_dispatch;
DROP POLICY IF EXISTS fin_audit ON public.webhook_events;
CREATE POLICY fin_audit ON public.webhook_events TO fin_dispatch USING(true) WITH CHECK(true);
CREATE SCHEMA IF NOT EXISTS fin_jobs;
REVOKE ALL ON SCHEMA fin_jobs FROM PUBLIC;
GRANT USAGE,CREATE ON SCHEMA fin_jobs TO fin_worker;
GRANT USAGE ON SCHEMA fin_jobs TO fin_dispatch;
CREATE TABLE IF NOT EXISTS fin_jobs.worker_status(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), touched timestamptz NOT NULL,
 sync_enabled boolean NOT NULL
);
REVOKE ALL ON fin_jobs.worker_status FROM PUBLIC;
GRANT SELECT ON fin_jobs.worker_status TO fin_dispatch;
GRANT SELECT,INSERT,UPDATE ON fin_jobs.worker_status TO fin_worker;
CREATE SCHEMA IF NOT EXISTS fin_private;
REVOKE ALL ON SCHEMA fin_private FROM PUBLIC;
GRANT USAGE ON SCHEMA fin_private TO app_runtime;
CREATE TABLE IF NOT EXISTS fin_private.routing (
 user_id uuid PRIMARY KEY, mode text NOT NULL CHECK(mode IN ('local','auto','luna','terra','sol')),
 version text NOT NULL,metrics boolean NOT NULL,period text NOT NULL,
 spent bigint NOT NULL DEFAULT 0 CHECK(spent>=0),pending bigint NOT NULL DEFAULT 0 CHECK(pending>=0),
 calls int NOT NULL DEFAULT 0 CHECK(calls>=0)
);
ALTER TABLE fin_private.routing ENABLE ROW LEVEL SECURITY;
ALTER TABLE fin_private.routing FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS own_routing ON fin_private.routing;
CREATE POLICY own_routing ON fin_private.routing TO app_runtime
 USING (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid)
 WITH CHECK (user_id=NULLIF(current_setting('app.user_id',true),'')::uuid);
GRANT SELECT,INSERT,UPDATE ON fin_private.routing TO app_runtime;
COMMIT;
