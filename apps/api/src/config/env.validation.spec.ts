import { validateEnv } from "./env.validation";
const local = {
  FIN_LOCAL_DIR: "/tmp/fin-test",
  DATABASE_URL: "postgresql://app_runtime@127.0.0.1:55440/test",
  DIRECT_URL: "postgresql://owner@127.0.0.1:55440/test",
};
it("accepts the isolated stack and ignores empty settings", () => {
  expect(validateEnv({ ...local, OLLAMA_MODEL: "", PLAID_SECRET: "" }).OLLAMA_MODEL).toBeUndefined();
});
it.each([
  { NODE_ENV: "production" },
  { DATABASE_URL: "postgresql://remote.example/fin" },
  { DIRECT_URL: "postgresql://external.example/fin" },
  { SUPABASE_URL: "https://auth.example" },
  { PLAID_SECRET: "test" },
  { SENTRY_DSN: "https://test.example" },
  { TRUST_PROXY: 1 },
  { CORS_ORIGINS: "https://host.example" },
  { OLLAMA_MODEL: "foo:cloud" },
  { OLLAMA_PORT: 0 },
])("rejects unsafe local setting %#", (change) =>
  expect(() => validateEnv({ ...local, ...change })).toThrow(),
);
const connected = {
  ...local,
  FIN_LOCAL_PLAID: "sandbox",
  PLAID_ENV: "sandbox",
  PLAID_CLIENT_ID: "test",
  PLAID_SECRET: "test-value",
};
it("requires the explicit launcher mode to match the local Plaid environment", () => {
  expect(validateEnv(connected).PLAID_ENV).toBe("sandbox");
  expect(
    validateEnv({ ...connected, FIN_LOCAL_PLAID: "production", PLAID_ENV: "production" }).PLAID_ENV,
  ).toBe("production");
});
it.each([
  { FIN_LOCAL_DIR: "" },
  { PLAID_ENV: "" },
  { FIN_LOCAL_PLAID: "production" },
  { FIN_LOCAL_PLAID: "" },
  { PLAID_SECRET: " " },
  { PLAID_CLIENT_ID: "" },
  { PLAID_WEBHOOK_URL: "https://app.example.com/api/plaid/webhook" },
  { PLAID_REDIRECT_URI: "https://app.example.com/plaid/callback" },
])("rejects incomplete or cross-environment Plaid configuration %#", (change) =>
  expect(() => validateEnv({ ...connected, ...change })).toThrow(),
);

const trial = {
  ...connected,
  PORT: "4397",
  DATABASE_URL: "postgresql://app_runtime:" + "1".repeat(64) + "@127.0.0.1:55449/postgres",
  DIRECT_URL: "postgresql://fin_worker:" + "2".repeat(64) + "@127.0.0.1:55449/postgres",
  FIN_LOCAL_PLAID: "production",
  PLAID_ENV: "production",
  FIN_LOCAL_TRIAL: "guided",
  FIN_TRIAL_CODE_HASH: "b".repeat(64),
  FIN_TRIAL_USER_ID: "516ef391-2bc5-4eef-a6d5-e2ea3b363ffd",
  FIN_AI: "off",
  ENCRYPTION_KEY: Buffer.alloc(32, 42).toString("base64"),
};
it("allows only an explicit, restricted Production trial", () => {
  expect(validateEnv(trial).FIN_LOCAL_TRIAL).toBe("guided");
});
it.each([
  { FIN_LOCAL_TRIAL: "" },
  { FIN_LOCAL_TRIAL: "credit" },
  { FIN_LOCAL_DIR: "" },
  { FIN_TRIAL_CODE_HASH: "" },
  { FIN_TRIAL_USER_ID: "personal" },
  { FIN_AI: "on" },
  { PORT: "4387" },
  { DIRECT_URL: trial.DATABASE_URL },
  { DATABASE_URL: trial.DIRECT_URL },
  { DIRECT_URL: trial.DIRECT_URL.replace("fin_worker", "fin_owner") },
  { DIRECT_URL: trial.DIRECT_URL.replace("55449", "55439") },
  { DATABASE_URL: trial.DATABASE_URL + "?schema=other" },
  { ENCRYPTION_KEY: trial.ENCRYPTION_KEY + "." },
  { FIN_BANK_SYNC: "off" },
  { FIN_LOCAL_PLAID: "sandbox", PLAID_ENV: "sandbox" },
  { OLLAMA_MODEL: "test" },
  { OPENAI_API_KEY: "unexpected" },
  { ENCRYPTION_KEY: "short" },
  { SENTRY_DSN: "https://example.com/" },
  { NODE_ENV: "production" },
])("fails closed on an unsafe trial configuration %#", (change) =>
  expect(() => validateEnv({ ...trial, ...change })).toThrow(),
);
