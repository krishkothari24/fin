// Reproduce a hosted project's pre-existing grants in a second database on
// the ephemeral test cluster. This never touches a linked Supabase project.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const home = process.env.FIN_LOCAL_DIR;
assert.equal(process.env.NODE_ENV, "test");
assert.match(home, /\/fin-test-[a-zA-Z0-9]+$/);
const key = (name) => readFileSync(resolve(home, name), "utf8").trim();
const password = key("db-key");
const endpoint = "@127.0.0.1:55440/";
const owner = "postgresql://fin_owner:" + password + endpoint;
const runtime = "postgresql://app_runtime:" + key("runtime-key") + endpoint;
if (process.env.DIRECT_URL !== owner + "postgres" || process.env.DATABASE_URL !== runtime + "postgres")
  throw Error("Expected a disposable Fin test cluster.");
function sql(input, database = "fin_roles") {
  return execFileSync(
    "psql",
    [
      "-X",
      "-w",
      "-qAt",
      "-v",
      "ON_ERROR_STOP=1",
      "-h",
      "127.0.0.1",
      "-p",
      "55440",
      "-U",
      "fin_owner",
      "-d",
      database,
    ],
    { env: { PATH: process.env.PATH, PGPASSWORD: password }, input, encoding: "utf8" },
  ).trim();
}
sql("CREATE DATABASE fin_roles;", "postgres");
sql(`
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE anon NOLOGIN;
  CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA auth TO authenticated, anon;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
  $$;
  GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated, anon;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO PUBLIC;
`);
delete process.env.FIN_LOCAL_DIR;
process.env.DIRECT_URL = owner + "fin_roles";
process.env.DATABASE_URL = runtime + "fin_roles";
const run = (script) => execFileSync("pnpm", ["--filter", "@fin/api", script], { stdio: "inherit" });
run("prisma:deploy");
// Inspect all tables so an accidental default grant in a future migration
// is caught, even when the table currently happens to have no rows.
assert.equal(
  sql(`
  SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace
    AND relkind IN ('r','p') AND relname <> 'unrelated_application' AND (
      has_any_column_privilege('anon', oid, 'SELECT,INSERT,UPDATE,REFERENCES')
      OR has_table_privilege('anon', oid, 'DELETE,TRUNCATE,TRIGGER')
      OR has_any_column_privilege('authenticated',oid,'INSERT,UPDATE,REFERENCES')
      OR has_table_privilege('authenticated',oid,'DELETE,TRUNCATE,TRIGGER')
      OR (has_any_column_privilege('authenticated', oid, 'SELECT') AND NOT relrowsecurity)
      OR (relname IN ('webhook_events','_prisma_migrations','merchant_rules','recurring_corrections','securities')
          AND has_any_column_privilege('authenticated', oid, 'SELECT'))
    );
`),
  "",
  "Unexpected browser privileges on Fin tables",
);
assert.equal(
  sql(`
  SELECT string_agg(attname, ',' ORDER BY attname)
  FROM pg_attribute WHERE attrelid='public.plaid_items'::regclass AND attnum>0
    AND NOT attisdropped AND has_column_privilege('authenticated', attrelid, attnum, 'SELECT');
`),
  "created_at,id,institution_id,institution_name,last_synced_at,plaid_item_id,status,user_id",
);
run("e2e:rls");
const api = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { PrismaService } = api("./dist/prisma/prisma.service");
const service = new PrismaService();
try {
  assert.equal(await service.isRuntimeIsolated(), true);
  sql(
    "CREATE TABLE public.unrelated_application (id bigint); GRANT SELECT (access_token_ciphertext) ON plaid_items TO authenticated;",
  );
  assert.equal(await service.isRuntimeIsolated(), false);
  sql(
    readFileSync(
      new URL(
        "../apps/api/prisma/migrations/20261218010000_browser_role_permissions/migration.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(sql("SELECT has_table_privilege('anon','unrelated_application','SELECT');"), "t");
  assert.equal(await service.isRuntimeIsolated(), true);
  process.env.FIN_PROCESS_ROLE = "api";
  assert.equal(await service.isRuntimeIsolated(), false);
  const restrictions = readFileSync(new URL("../scripts/hosted-roles.sql", import.meta.url), "utf8");
  sql(restrictions);
  sql(restrictions);
  assert.equal(await service.isRuntimeIsolated(), true);
  assert.equal(
    sql(
      "SELECT has_any_column_privilege('authenticated','public.accounts','SELECT') OR has_any_column_privilege('fin_dispatch','public.transactions','SELECT') OR has_column_privilege('fin_dispatch','public.plaid_items','access_token_ciphertext','SELECT') OR has_any_column_privilege('fin_worker','public.profiles','SELECT');",
    ),
    "f",
  );
  delete process.env.FIN_PROCESS_ROLE;
} finally {
  await service.onModuleDestroy();
}
console.log("Verified browser grants and readiness under permissive database defaults.");
execFileSync("pnpm", ["--filter", "@fin/api", "exec", "ts-node", "scripts/synthetic-checks.ts"], {
  stdio: "inherit",
});
