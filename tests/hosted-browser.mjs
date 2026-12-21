// Run the hosted build against the real API, RLS and pg-boss on a disposable
// database. Only the identity provider, Plaid endpoints and Link UI are fakes.
import { chromium, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { randomUUID, createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const home = process.env.FIN_LOCAL_DIR;
assert.equal(process.env.NODE_ENV, "test");
assert.match(home, /\/fin-test-[a-zA-Z0-9]+$/);
const owner =
  "postgresql://fin_owner:" +
  readFileSync(resolve(home, "db-key"), "utf8").trim() +
  "@127.0.0.1:55440/postgres";
const runtime =
  "postgresql://app_runtime:" +
  readFileSync(resolve(home, "runtime-key"), "utf8").trim() +
  "@127.0.0.1:55440/postgres";
if (process.env.DIRECT_URL !== owner || process.env.DATABASE_URL !== runtime)
  throw Error("Refusing to run outside the isolated test database.");
process.chdir(home);
delete process.env.FIN_LOCAL_DIR;
const api = createRequire(new URL("../apps/api/package.json", import.meta.url));
api("../../tests/openai-fixture.cjs");
const { exportJWK, generateKeyPair, SignJWT } = api("jose");
const express = api("express");
const { Test } = api("@nestjs/testing");
const { privateKey, publicKey } = await generateKeyPair("ES256");
const jwk = {
  ...(await exportJWK(publicKey)),
  use: "sig",
  alg: "ES256",
  kid: randomUUID(),
  expired_at: null,
};
const user = {
  id: randomUUID(),
  email: "test@example.invalid",
  role: "authenticated",
  aud: "authenticated",
  app_metadata: {},
  user_metadata: {},
};
const password = randomUUID();
const web = express();
web.use(express.json());
const server = web.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const auth = origin + "/auth/v1";
process.env.FIN_MEMBER_IDS = user.id;
process.env.SUPABASE_URL = origin;
process.env.CORS_ORIGINS = origin;
const jwt = await new SignJWT({ aal: "aal2", role: "authenticated", sub: user.id, email: user.email })
  .setIssuer(auth)
  .setAudience(user.aud)
  .setIssuedAt()
  .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
  .setExpirationTime("5 min")
  .sign(privateKey);
const first = await new SignJWT({ aal: "aal1", role: "authenticated", sub: user.id })
  .setIssuer(auth)
  .setAudience(user.aud)
  .setIssuedAt()
  .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
  .setExpirationTime("5 min")
  .sign(privateKey);
web.post("/auth/v1/factors", (_, res) =>
  res.json({ id: "fixture", type: "totp", totp: { qr_code: "<svg/>", secret: "dummy" } }),
);
web.post("/auth/v1/factors/fixture/challenge", (_, res) =>
  res.json({ id: "challenge", type: "totp", expires_at: Math.floor(Date.now() / 1000) + 60 }),
);
web.post("/auth/v1/factors/fixture/verify", (req, res) =>
  req.body.code === "123456"
    ? res.json({
        access_token: jwt,
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: randomUUID(),
        user,
      })
    : res.status(400).json({ message: "Invalid" }),
);
web.get("/auth/v1/.well-known/jwks.json", (_, res) => res.json({ keys: [jwk] }));
web.post("/auth/v1/token", (req, res) => {
  if (req.body.email !== user.email || req.body.password !== password)
    return res.status(400).json({ message: "Invalid login credentials" });
  res.json({
    access_token: first,
    token_type: "bearer",
    expires_in: 3600,
    refresh_token: randomUUID(),
    user,
  });
});
web.post("/auth/v1/logout", (_, res) => res.sendStatus(204));
web.get("/auth/v1/user", (_, res) => res.json(user));
const dist = resolve(home, "www");
web.use(express.static(dist));
web.use((_, res) => res.sendFile(resolve(dist, "index.html")));

const bank = {
  account_id: randomUUID(),
  type: "depository",
  subtype: "checking",
  name: "Hosted checking",
  balances: { current: 610, iso_currency_code: "USD" },
};
const broker = {
  account_id: randomUUID(),
  type: "investment",
  subtype: "brokerage",
  name: "Hosted brokerage",
  balances: { current: 240, iso_currency_code: "USD" },
};
const security = {
  security_id: randomUUID(),
  ticker_symbol: "ZZT",
  name: "Test fund",
  type: "etf",
  iso_currency_code: "USD",
};
const day = new Date().toISOString().slice(0, 10);
const itemIds = { bank: randomUUID(), broker: randomUUID() };
const tokenNames = new Map();
const links = new Map();
const revoked = [];
let refresh = 0;
function link(type) {
  const linkToken = "link-sandbox-" + type + "-" + randomUUID();
  links.set(linkToken, type);
  return { linkToken, expiration: new Date(Date.now() + 60000).toISOString() };
}
const plaid = {
  createLinkToken(id, brokerage) {
    assert.equal(id, user.id);
    return link(brokerage ? "broker" : "bank");
  },
  createUpdateLinkToken(id, access) {
    assert.equal(id, user.id);
    assert.equal(tokenNames.get(access), "bank");
    return link("reauth");
  },
  exchangePublicToken(token) {
    const type = links.get(token.slice("public-".length));
    assert.ok(type === "bank" || type === "broker");
    const accessToken = randomUUID();
    tokenNames.set(accessToken, type);
    return { accessToken, itemId: itemIds[type] };
  },
  getItemInstitution: (access) => tokenNames.get(access),
  getInstitutionName: (type) => (type === "bank" ? "Fixture bank" : "Fixture broker"),
  getAccounts(access) {
    if (tokenNames.get(access) === "bank") {
      refresh++;
      return [bank];
    }
    return [broker];
  },
  removeItem: async (access) => {
    revoked.push(tokenNames.get(access));
  },
  transactionsSync: async () => ({
    added: [
      {
        account_id: bank.account_id,
        transaction_id: "meal",
        date: day,
        name: "Hosted cafe",
        amount: 8.05,
        iso_currency_code: "USD",
        pending: false,
      },
    ],
    modified: [],
    removed: [],
    accounts: [bank],
    has_more: false,
    next_cursor: "ready",
  }),
  transactionsRecurring: async () => ({ inflow_streams: [], outflow_streams: [] }),
  investmentsHoldings: async () => ({
    securities: [security],
    accounts: [broker],
    holdings: [
      {
        security_id: security.security_id,
        account_id: broker.account_id,
        quantity: 2,
        institution_price: 120,
        institution_price_as_of: day,
        institution_value: 240,
        cost_basis: 250,
        iso_currency_code: "USD",
      },
    ],
  }),
  investmentsTransactions: async () => ({
    accounts: [broker],
    investment_transactions: [],
    securities: [],
    total_investment_transactions: 0,
  }),
  getWebhookVerificationKey: async () => jwk,
};
const sdk = `
 window.Plaid={create(options){
   queueMicrotask(()=>options.onLoad());
   return {
     open(){
       if(options.token.includes("-bank-")&&!options.receivedRedirectUri){
         location.assign("/plaid/callback?oauth_state_id=fixture");
         return;
       }
       if(options.token.includes("-bank-")&&!options.receivedRedirectUri.includes("oauth_state_id=fixture"))throw Error("Missing OAuth return URL");
       queueMicrotask(()=>options.onSuccess("public-"+options.token,{}));
     },
     exit(){},destroy(){}
   };
 }};
`;
const workerSecret = randomUUID(),
  dispatchSecret = randomUUID();
execFileSync(
  "psql",
  [
    "-X",
    "-q",
    "-v",
    "ON_ERROR_STOP=1",
    "-h",
    "127.0.0.1",
    "-p",
    "55440",
    "-U",
    "fin_owner",
    "-d",
    "postgres",
  ],
  {
    env: { PATH: process.env.PATH, PGPASSWORD: readFileSync(resolve(home, "db-key"), "utf8").trim() },
    input:
      readFileSync(resolve(root, "scripts/hosted-roles.sql"), "utf8") +
      "\nALTER ROLE fin_worker PASSWORD '" +
      workerSecret +
      "'; ALTER ROLE fin_dispatch PASSWORD '" +
      dispatchSecret +
      "';",
  },
);
delete process.env.DIRECT_URL;
process.env.FIN_PROCESS_ROLE = "worker";
process.env.QUEUE_DATABASE_URL = "postgresql://fin_worker:" + workerSecret + "@127.0.0.1:55440/postgres";
let worker, app, browser;
try {
  const { AppModule } = api("./dist/app.module");
  const { applyHardening } = api("./dist/bootstrap");
  const { PlaidService } = api("./dist/plaid/plaid.service");
  const { QueueService } = api("./dist/sync/queue.service");
  worker = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PlaidService)
    .useValue(plaid)
    .compile();
  await worker.init();
  assert.equal(worker.get(QueueService).started, true, "Worker startup failed");
  process.env.FIN_PROCESS_ROLE = "api";
  process.env.QUEUE_DATABASE_URL =
    "postgresql://fin_dispatch:" + dispatchSecret + "@127.0.0.1:55440/postgres";
  process.env.OPENAI_API_KEY = "sk-test-" + randomUUID();
  const { ConfigService } = api("@nestjs/config");
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PlaidService)
    .useValue(plaid)
    .compile();
  module.get(ConfigService).set("FIN_PROCESS_ROLE", "api");
  module.get(ConfigService).set("QUEUE_DATABASE_URL", process.env.QUEUE_DATABASE_URL);
  module.get(ConfigService).set("OPENAI_API_KEY", process.env.OPENAI_API_KEY);
  app = module.createNestApplication({ rawBody: true });
  applyHardening(app);
  await app.listen(0, "127.0.0.1");
  assert.equal(app.get(QueueService).started, true, "Producer failed");
  const backend = await app.getUrl();
  const base = backend + "/api";
  assert.equal((await fetch(base + "/local/status")).status, 404);
  for (const method of ["GET", "POST"]) {
    assert.equal(
      (await fetch(base + "/local/backup", { method, headers: { Authorization: "Bearer " + jwt } })).status,
      404,
    );
  }
  assert.equal((await fetch(base + "/health/ready")).status, 200);
  execFileSync("pnpm", ["--filter", "@fin/web", "build", "--outDir", dist], {
    cwd: root,
    env: {
      ...process.env,
      VITE_FIN_LOCAL: "false",
      VITE_SUPABASE_URL: origin,
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
      VITE_GOOGLE_SIGN_IN: "false",
      VITE_API_BASE_URL: base,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  browser = await chromium.launch({
    channel: existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1350, height: 930 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === "https://cdn.plaid.com/link/v2/stable/link-initialize.js")
      return route.fulfill({ contentType: "application/javascript", body: sdk });
    if ([origin, backend].includes(new URL(url).origin)) return route.continue();
    errors.push("Unexpected browser request");
    return route.abort();
  });
  await page.goto(origin);
  await page.getByLabel("Email").fill(user.email);
  await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  assert.equal(
    (await fetch(base + "/accounts", { headers: { Authorization: "Bearer " + first } })).status,
    401,
  );
  await page.getByRole("button", { name: "Set up authenticator" }).click();
  await page.getByLabel("Authenticator code").fill("123456");
  await page.getByRole("button", { name: "Verify code" }).click();
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  await page.getByRole("button", { name: "Link bank or card" }).click();
  await expect(page.getByText("Hosted checking", { exact: true })).toBeVisible({ timeout: 12000 });
  assert.equal(new URL(page.url()).pathname, "/accounts");
  await page.getByRole("button", { name: "Link brokerage" }).click();
  await expect(page.getByText("Hosted brokerage", { exact: true })).toBeVisible();
  const read = async (path) => {
    const res = await fetch(base + path, { headers: { Authorization: "Bearer " + jwt } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    return res.json();
  };
  await expect
    .poll(
      async () => [(await read("/transactions")).total, (await read("/investments/holdings")).totals.value],
      { timeout: 16000 },
    )
    .toEqual([1, "240"]);
  assert.equal((await read("/aggregations/net-worth")).netWorth, "850");
  const send = async (path, method, body, expected = 200) => {
    const r = await fetch(base + path, {
      method,
      headers: { Authorization: "Bearer " + jwt, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, expected, path);
    return r.json();
  };
  const status = await read("/advisor/routing");
  assert.equal(status.credential, "hosted");
  assert.equal(status.mode, "local");
  await send(
    "/advisor/routing",
    "PUT",
    { mode: "auto", version: "", shareMetrics: false, apiKey: "invalid" },
    400,
  );
  const permission = await send("/advisor/routing", "PUT", {
    mode: "luna",
    version: "",
    shareMetrics: false,
  });
  assert.ok(!JSON.stringify(permission).includes(process.env.OPENAI_API_KEY));
  const ask = () =>
    send("/advisor", "POST", {
      scope: "finance",
      question: "What is my net worth?",
      route: { version: permission.version, mode: "luna" },
    });
  const answer = await ask();
  assert.equal(answer.routing.estimatedUsd, "0.00017");
  assert.equal(answer.routing.calls, 1);
  assert.match(answer.answer, /850/);
  await send("/advisor/routing", "PUT", { mode: "local", version: permission.version, shareMetrics: false });
  assert.equal((await ask()).routing.calls, 0);
  assert.equal((await read("/advisor/routing")).usage.calls, 1);
  const { PrismaService } = api("./dist/prisma/prisma.service");
  const { PrismaClient } = api("@prisma/client");
  const { HostedAi } = api("./dist/advisor/hosted-ai");
  const db = app.get(PrismaService),
    hosted = app.get(HostedAi),
    second = { id: randomUUID() };
  const other = await db.withUserContext(second.id, () => hosted.status(second));
  assert.equal(other.usage.calls, 0);
  assert.equal(other.version, "");
  const route = await db.withUserContext(second.id, () =>
    hosted.save(second, { mode: "auto", version: "", shareMetrics: false }),
  );
  const attempts = await Promise.all([1, 2, 3].map(() => hosted.reserve(second, route, 1500000000)));
  assert.equal(attempts.filter(Boolean).length, 1);
  await attempts.find(Boolean).settle(900);
  console.log(
    "Verified hosted MFA, revocation of AI consent, concurrent reservations and isolated usage with simulated OpenAI.",
  );
  assert.equal((await read("/investments/review")).losses[0].loss, "10.00");
  const payload = JSON.stringify({
    item_id: itemIds.bank,
    webhook_type: "ITEM",
    webhook_code: "ERROR",
    error: { error_code: "ITEM_LOGIN_REQUIRED" },
  });
  const verification = await new SignJWT({
    request_body_sha256: createHash("sha256").update(payload).digest("hex"),
  })
    .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
    .setIssuedAt()
    .sign(privateKey);
  const webhook = await fetch(base + "/plaid/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "plaid-verification": verification },
    body: payload,
  });
  assert.deepEqual(await webhook.json(), { ok: true });
  await page.reload();
  await page.getByRole("button", { name: "Reconnect", exact: true }).first().click();
  await expect.poll(() => refresh, { timeout: 10000 }).toBe(2);
  await expect
    .poll(async () => (await read("/items")).every((i) => i.status === "good"), { timeout: 16000 })
    .toBe(true);
  assert.equal(tokenNames.size, 2);
  await page.goto(origin + "/settings?tab=connected");
  for (const type of ["bank", "broker"]) {
    await page.getByRole("button", { name: "Disconnect", exact: true }).first().click();
    await page.getByRole("button", { name: "Disconnect", exact: true }).nth(1).click();
    await expect.poll(() => revoked.length).toEqual(type === "bank" ? 1 : 2);
    await expect.poll(async () => (await read("/items")).length).toBe(type === "bank" ? 1 : 0);
  }
  assert.deepEqual(revoked.sort(), ["bank", "broker"]);
  await expect(page.getByText("No connected accounts yet.")).toBeVisible();
  await page.getByRole("button", { name: /Sign out/ }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  assert.deepEqual(errors, []);
  const secondJwt = await new SignJWT({ aal: "aal2", role: "authenticated", sub: second.id })
    .setIssuer(auth)
    .setAudience(user.aud)
    .setProtectedHeader({ alg: "ES256", kid: jwk.kid })
    .setExpirationTime("5 min")
    .sign(privateKey);
  const members = module.get(ConfigService);
  members.set("FIN_MEMBER_IDS", [user.id, second.id].join(","));
  const secondRequest = (path, method = "GET", body) =>
    fetch(base + path, {
      method,
      headers: { Authorization: "Bearer " + secondJwt, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const added = await secondRequest("/imports/accounts", "POST", {
    kind: "checking",
    name: "Other member checking",
    institution: "Fixture",
    balance: "17.25",
  });
  assert.equal(added.status, 201);
  const otherAccount = await added.json();
  await send("/accounts/" + otherAccount.id, "PATCH", { isHidden: true }, 404);
  assert.deepEqual(await read("/accounts"), []);
  const openSecond = async () => {
    const response = await secondRequest("/accounts");
    assert.equal(response.status, 200);
    assert.deepEqual(
      (await response.json()).map((account) => account.id),
      [otherAccount.id],
    );
  };
  await openSecond();
  members.set("FIN_MEMBER_IDS", second.id);
  for (const path of [
    "/accounts",
    "/transactions/statement",
    "/advisor/memory",
    "/advisor/routing",
    "/items",
  ]) {
    assert.equal((await fetch(base + path, { headers: { Authorization: "Bearer " + jwt } })).status, 401);
  }
  await openSecond();

  // Expire the stopped worker's heartbeat without adding 100 seconds to CI.
  await worker.close();
  worker = undefined;
  const releaseDb = new PrismaClient({ datasourceUrl: owner });
  try {
    await releaseDb.$executeRaw`UPDATE fin_jobs.worker_status SET touched=now()-interval '2 minutes' WHERE singleton`;
    assert.equal((await fetch(base + "/health/ready")).status, 503);
  } finally {
    await releaseDb.$disconnect();
  }
  const producerUrl = process.env.QUEUE_DATABASE_URL;
  process.env.FIN_PROCESS_ROLE = "worker";
  process.env.QUEUE_DATABASE_URL = "postgresql://fin_worker:" + workerSecret + "@127.0.0.1:55440/postgres";
  try {
    worker = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PlaidService)
      .useValue(plaid)
      .compile();
    await worker.init();
  } finally {
    process.env.FIN_PROCESS_ROLE = "api";
    process.env.QUEUE_DATABASE_URL = producerUrl;
  }
  assert.equal((await fetch(base + "/health/ready")).status, 200);
  await openSecond();
  console.log(
    "Verified hosted browser sign-in, Link, webhook, disconnect, two-user isolation, allowlist removal and worker readiness recovery using simulated providers.",
  );
} finally {
  await browser?.close();
  await app?.close();
  await worker?.close();
  server.close();
  server.closeAllConnections();
}
