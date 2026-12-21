import { hostedIssues, deploymentIssues } from "./hosted-settings";
import { validateEnv } from "./env.validation";

const base = {
  NODE_ENV: "production",
  CORS_ORIGINS: "https://app.example.org",
  DATABASE_URL:
    "postgresql://app_runtime.project:runtime%23password@db.example.org:6543/postgres?pgbouncer=true&sslmode=require&sslaccept=strict",
  FIN_PROCESS_ROLE: "api",
  FIN_MEMBER_IDS: "5c60078a-b8af-4c5c-8330-2235f1d0a077",
  QUEUE_DATABASE_URL:
    "postgresql://fin_dispatch.project:dispatch@db.example.org:5432/postgres?sslmode=require&sslaccept=strict",
};
const owner =
  "postgresql://postgres.project:example%40owner@db.example.org:5432/postgres?sslmode=require&sslaccept=strict";
const api = {
  SUPABASE_URL: "https://project.supabase.co",
  ...base,
  PLAID_ENV: "sandbox",
  PLAID_CLIENT_ID: "fixture-team",
  PLAID_SECRET: "fixture-private",
  PLAID_WEBHOOK_URL: "https://api.example.org/api/plaid/webhook",
  PLAID_REDIRECT_URI: "https://app.example.org/plaid/callback",
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};
const web = {
  VITE_SUPABASE_URL: api.SUPABASE_URL,
  VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
  VITE_API_BASE_URL: "https://api.example.org/api",
};
it("accepts the production runtime with Sandbox and with registered HTTPS redirects", () => {
  expect(deploymentIssues(api, web)).toEqual([]);
  expect(validateEnv(api).PLAID_ENV).toBe("sandbox");
  expect(validateEnv({ ...api, PLAID_ENV: "production", PLAID_REDIRECT_URI: "" }).PLAID_ENV).toBe(
    "production",
  );
});
it("runs the statement-only pilot with a separate worker, no owner and no Plaid credentials", () => {
  const worker = {
    NODE_ENV: "production",
    FIN_BANK_SYNC: "off",
    FIN_PROCESS_ROLE: "worker",
    QUEUE_DATABASE_URL: api.QUEUE_DATABASE_URL.replace("fin_dispatch", "fin_worker"),
    ENCRYPTION_KEY: api.ENCRYPTION_KEY,
  };
  expect(validateEnv(worker).FIN_PROCESS_ROLE).toBe("worker");
  expect(() => validateEnv({ ...worker, OPENAI_API_KEY: "sk-test-" + "x".repeat(30) })).toThrow();
  const minimal = {
    ...api,
    FIN_BANK_SYNC: "off",
    PLAID_ENV: undefined,
    PLAID_CLIENT_ID: undefined,
    PLAID_SECRET: undefined,
    PLAID_WEBHOOK_URL: undefined,
    PLAID_REDIRECT_URI: undefined,
  };
  expect(deploymentIssues(minimal, { ...web, VITE_BANK_SYNC: "off" })).toEqual([]);
  expect(validateEnv(minimal).FIN_BANK_SYNC).toBe("off");
  expect(() =>
    validateEnv({ ...minimal, FIN_MEMBER_IDS: Array(11).fill(api.FIN_MEMBER_IDS).join(",") }),
  ).toThrow();
  expect(() => validateEnv({ ...api, FIN_BANK_SYNC: "off" })).toThrow();
});
it.each([
  { PLAID_ENV: undefined },
  { FIN_MEMBER_IDS: "" },
  { FIN_PROCESS_ROLE: "worker" },
  { FIN_AI_BUDGET_CENTS: "0" },
  { OPENAI_API_KEY: "sk-admin-fixture" },
  { QUEUE_DATABASE_URL: owner },
  { QUEUE_DATABASE_URL: base.QUEUE_DATABASE_URL.replace("5432", "6543") },
  { PLAID_SECRET: " " },
  { PLAID_SECRET: api.PLAID_CLIENT_ID },
  { ENCRYPTION_KEY: api.ENCRYPTION_KEY + "extra" },
  { SUPABASE_URL: "https://project.supabase.co/auth/v1/" },
  { CORS_ORIGINS: "https://*.example.org" },
  { CORS_ORIGINS: "https://app.example.org/" },
  { PLAID_WEBHOOK_URL: "https://example.org/" },
  { PLAID_REDIRECT_URI: "https://unowned.example.org/plaid/callback" },
  { DATABASE_URL: owner },
  { DATABASE_URL: api.DATABASE_URL.replace("pgbouncer=true", "pgbouncer=false") },
  { DIRECT_URL: owner.replace("5432", "6543") },
  { DIRECT_URL: owner.replace("require", "disable") },
  { DIRECT_URL: "malformed:fixture-private" },
  { FIN_LOCAL_PLAID: "sandbox" },
])("detects incomplete or unsafe hosted configuration without exposing secrets %#", (change) => {
  const values = { ...api, ...change };
  expect(hostedIssues(values).length).toBeGreaterThan(0);
  expect(hostedIssues(values).join(" ")).not.toMatch(/example%40|runtime%23|fixture-private|BwcH/);
  expect(() => validateEnv(values)).toThrow();
});
it.each([
  { VITE_SUPABASE_URL: "https://other.supabase.co" },
  { VITE_API_BASE_URL: "https://app.example.org/api" },
  { VITE_SUPABASE_PUBLISHABLE_KEY: "sb_secret_example" },
  { VITE_PLAID_SECRET: api.PLAID_SECRET },
  { VITE_OTHER: api.ENCRYPTION_KEY },
  { VITE_FIN_LOCAL: "true" },
])("rejects mismatched browser builds without exposing credentials %#", (change) => {
  const issues = deploymentIssues(api, { ...web, ...change });
  expect(issues.length).toBeGreaterThan(0);
  expect(issues.join(" ")).not.toMatch(/sb_secret_example|BwcH|fixture-private/);
});
