// Run only from test:local on the disposable cluster. The Plaid SDK, institution
// responses and keys are synthetic. Local sessions, origin isolation, storage,
// migrations, sync workers and the built web app are the real implementation.
import { chromium, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { saveLocalPlaid, readLocalPlaid } from "../scripts/local-plaid.mjs";
import { backup, recover } from "../scripts/local-backup.mjs";
const home = process.env.FIN_LOCAL_DIR;
assert.equal(process.env.NODE_ENV, "test");
assert.match(home, /\/fin-test-[a-zA-Z0-9]+$/);
for (const [field, user, file] of [
  ["DIRECT_URL", "fin_owner", "db-key"],
  ["DATABASE_URL", "app_runtime", "runtime-key"],
]) {
  if (
    process.env[field] !==
    "postgresql://" +
      user +
      ":" +
      readFileSync(resolve(home, file), "utf8").trim() +
      "@127.0.0.1:55440/postgres"
  )
    throw Error("Expected the disposable Fin database.");
}
const api = createRequire(new URL("../apps/api/package.json", import.meta.url));
const root = resolve(home, "connected");
mkdirSync(root, { mode: 0o700 });
process.chdir(root);
const keys = { PLAID_CLIENT_ID: randomUUID(), PLAID_SECRET: randomUUID(), PLAID_ENV: "sandbox" };
saveLocalPlaid(root, keys);
assert.equal(statSync(resolve(root, "plaid.env")).mode & 0o077, 0);
Object.assign(process.env, readLocalPlaid(root), { FIN_LOCAL_DIR: root, FIN_LOCAL_PLAID: "sandbox" });
const { Test } = api("@nestjs/testing");
const { AppModule } = api("./dist/app.module");
const { applyHardening } = api("./dist/bootstrap");
const { applyLocalRoutes } = api("./dist/local/local-http");
const { SANDBOX_ID, PERSONAL_ID } = api("./dist/local/identity");
const { PlaidService } = api("./dist/plaid/plaid.service");
const { PrismaOwnerService } = api("./dist/prisma/prisma-owner.service");
const bank = {
  name: "Local checking",
  type: "depository",
  subtype: "checking",
  balances: { current: 472, iso_currency_code: "USD" },
  account_id: randomUUID(),
};
const broker = {
  name: "Local Roth",
  type: "investment",
  subtype: "roth",
  balances: { current: 162, iso_currency_code: "USD" },
  account_id: randomUUID(),
};
const linkTokens = new Map(),
  accounts = new Map();
const security = {
  ticker_symbol: "FTEST",
  name: "Test Fund",
  security_id: randomUUID(),
  type: "etf",
  iso_currency_code: "USD",
};
let transactionCalls = 0;
let updates = 0,
  revocations = 0,
  exchanges = 0,
  loginRequired = false;
function link(id, type) {
  assert.equal(id, SANDBOX_ID);
  const linkToken = "link-sandbox-" + randomUUID();
  linkTokens.set(linkToken, type);
  return { linkToken, expiration: new Date(Date.now() + 60000).toISOString() };
}
const plaid = {
  createLinkToken: (id, investing) => link(id, investing ? broker : bank),
  createUpdateLinkToken: (id, access) => {
    assert.equal(accounts.get(access), updates === 0 ? bank : broker);
    updates++;
    return link(id, "reauth");
  },
  async exchangePublicToken(token) {
    exchanges++;
    const a = linkTokens.get(token.replace(/^public-/, "link-"));
    assert.ok(a === bank || a === broker);
    const accessToken = randomUUID();
    accounts.set(accessToken, a);
    return { accessToken, itemId: randomUUID() };
  },
  getItemInstitution: (access) => accounts.get(access).name,
  getInstitutionName: (name) => name + " institution",
  getAccounts: (access) => {
    if (loginRequired) throw { response: { data: { error_code: "ITEM_LOGIN_REQUIRED" } } };
    return [accounts.get(access)];
  },
  removeItem: async (access) => {
    assert.ok(accounts.delete(access));
    revocations++;
  },
  transactionsSync: async () =>
    ++transactionCalls === 1
      ? {
          next_cursor: "",
          has_more: false,
          transactions_update_status: "NOT_READY",
          added: [],
          modified: [],
          removed: [],
          accounts: [],
        }
      : {
          transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
          added: [
            {
              account_id: bank.account_id,
              transaction_id: "local-merchant",
              date: "2026-01-26",
              name: "Test store",
              amount: 28,
              iso_currency_code: "USD",
              pending: false,
            },
          ],
          modified: [],
          removed: [],
          accounts: [bank],
          next_cursor: "local",
          has_more: false,
        },
  transactionsRecurring: async () => ({ inflow_streams: [], outflow_streams: [] }),
  investmentsHoldings: async () => ({
    accounts: [broker],
    securities: [security],
    holdings: [
      {
        account_id: broker.account_id,
        security_id: security.security_id,
        quantity: 2,
        institution_price: 81,
        institution_value: 162,
        cost_basis: 152,
        iso_currency_code: "USD",
      },
    ],
  }),
  investmentsTransactions: async () => ({
    accounts: [broker],
    securities: [],
    investment_transactions: [],
    total_investment_transactions: 0,
  }),
};
const port = 4388;
const origin = "http://127.0.0.1:" + port;
const password = randomUUID();
const errors = [];
let app,
  browser,
  action = "success",
  launches = 0;
try {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PlaidService)
    .useValue(plaid)
    .compile();
  app = module.createNestApplication({ rawBody: true });
  applyHardening(app);
  applyLocalRoutes(
    app,
    port,
    process.env.FIN_LOCAL_TEST_BUILD === "true"
      ? resolve(home, "dist-local")
      : fileURLToPath(new URL("../apps/web/dist-local", import.meta.url)),
  );
  await app.listen(port, "127.0.0.1");
  const db = app.get(PrismaOwnerService);
  const request = async (token, path, data, method = data ? "POST" : "GET") =>
    fetch(origin + "/api" + path, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
  const session = async (workspace) =>
    (await (await request(null, "/local/session", { workspace, password })).json()).token;
  const sample = await session("sample");
  assert.equal((await request(sample, "/local/link", { kind: "bank" })).status, 404);
  assert.equal((await request(sample, "/plaid/link-token", {})).status, 404);
  assert.equal((await request(null, "/local/link", { kind: "bank" })).status, 401);
  const a = await session("personal"),
    b = await session("personal");
  for (const token of [sample, a]) {
    assert.equal((await request(token, "/items/sync-all", { trigger: "manual" })).status, 404);
    assert.equal((await request(token, "/local/backup")).status, 404);
    assert.equal((await request(token, "/local/backup", {})).status, 404);
  }
  assert.deepEqual(await (await request(a, "/accounts")).json(), []);
  const attempt = await (await request(a, "/local/link", { kind: "bank" })).json();
  assert.equal((await request(b, "/local/link/" + attempt.id)).status, 404);
  assert.equal((await request(a, "/local/link/" + attempt.id + "/finish", {})).status, 409);
  const bridge = new URL(attempt.url);
  const claim = async (origin) =>
    fetch(bridge.origin + "/session", {
      method: "POST",
      headers: { origin, "content-type": "application/json", "x-fin-ticket": bridge.hash.slice(1) },
      body: "{}",
    });
  assert.equal((await claim("https://example.invalid")).status, 403);
  assert.equal((await claim(bridge.origin)).status, 200);
  assert.equal((await claim(bridge.origin)).status, 403);
  await request(a, "/local/lock", {});
  assert.equal((await request(a, "/local/link/" + attempt.id)).status, 401);
  assert.equal((await request(b, "/local/link/" + attempt.id + "/finish", {})).status, 404);
  browser = await chromium.launch({
    channel: existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined,
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  context.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.href === "https://cdn.plaid.com/link/v2/stable/link-initialize.js") {
      assert.notEqual(new URL(route.request().frame().url()).origin, origin);
      launches++;
      const sdk = `if(!document.currentScript.nonce) throw Error("Missing Link CSP nonce");
      window.Plaid={create(options){return {open(){
        if(window.opener || location.hash || sessionStorage.length || localStorage.length) throw Error("Expected an isolated Link window");
        if("${action}"==="exit"){ options.onExit(null);return; }
        options.onSuccess(options.token.replace(/^link-/,"public-"), {});
      }}}}`;
      return route.fulfill({ contentType: "application/javascript", body: sdk });
    }
    if (url.hostname === "127.0.0.1") return route.continue();
    errors.push("Unexpected external request");
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(11000);
  await page.goto(origin + "/sign-in");
  await page.getByLabel("Local password").fill(password);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await expect(page.getByText(/Plaid Sandbox · Test records/)).toBeVisible();
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  await expect(page.getByText("No connected accounts yet.")).toBeVisible();
  async function open(name) {
    await page.getByRole("button", { name, exact: true }).first().click();
    await page.getByRole("link", { name: "Open Plaid" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Link bank or card" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  assert.equal(launches, 0);
  action = "exit";
  await open("Link bank or card");
  assert.equal(exchanges, 0);
  action = "success";
  await open("Link bank or card");
  await expect(page.getByText(bank.name, { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 840 });
  await open("Link brokerage");
  await expect(page.getByText(broker.name, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync all" })).toHaveCount(0);
  await expect(page.getByText("Transactions · History is still loading")).toBeVisible({ timeout: 13000 });
  await expect
    .poll(
      async () => [
        (await (await request(b, "/transactions")).json()).total,
        (await (await request(b, "/investments/holdings")).json()).totals.value,
      ],
      { timeout: 16000 },
    )
    .toEqual([1, "162"]);
  const item = await db.plaidItem.findFirstOrThrow({
    where: { userId: SANDBOX_ID, institutionId: bank.name },
  });
  assert.equal(transactionCalls, 2);
  await expect(page.getByText("Transactions · History is still loading")).toHaveCount(0, { timeout: 11000 });
  const linked = await (await request(b, "/items")).json();
  assert.equal(
    linked.find((i) => i.id === item.id).progress.find((p) => p.product === "transactions").state,
    "current",
  );
  assert.ok(!JSON.stringify(linked).includes("marker"));
  assert.ok(!accounts.has(item.accessTokenCiphertext));
  assert.equal(await db.plaidItem.count({ where: { userId: PERSONAL_ID, source: "plaid" } }), 0);
  assert.equal((await request(sample, "/items/" + item.id + "/refresh", {})).status, 404);
  assert.equal((await request(b, "/items/" + item.id + "/reauth-token", {})).status, 404);
  const saved = backup(home, 55440);
  const target = resolve(home, "recovered-linked");
  recover(saved.path, saved.key, target);
  assert.equal(existsSync(resolve(target, "plaid.env")), false);
  loginRequired = true;
  assert.equal((await request(b, "/items/" + item.id + "/refresh", {})).status, 503);
  loginRequired = false;
  await page.goto(origin + "/settings?tab=connected");
  await open("Reconnect");
  assert.equal(exchanges, 2);
  assert.equal(updates, 1);
  assert.equal(launches, 4);
  await expect
    .poll(async () => (await db.plaidItem.findUniqueOrThrow({ where: { id: item.id } })).status, {
      timeout: 16000,
    })
    .toBe("good");
  const brokerage = await db.plaidItem.findFirstOrThrow({
    where: { userId: SANDBOX_ID, institutionId: broker.name },
  });
  loginRequired = true;
  assert.equal((await request(b, "/items/" + brokerage.id + "/refresh", {})).status, 503);
  loginRequired = false;
  await page.reload();
  await open("Reconnect");
  assert.equal(exchanges, 2);
  assert.equal(updates, 2);
  await expect
    .poll(async () => (await db.plaidItem.findUniqueOrThrow({ where: { id: brokerage.id } })).status, {
      timeout: 16000,
    })
    .toBe("good");
  for (const entry of await (await request(b, "/items")).json())
    assert.equal((await request(b, "/items/" + entry.id, undefined, "DELETE")).status, 200);
  assert.equal(revocations, 2);
  assert.deepEqual(errors, []);
  console.log(
    "Verified local Plaid isolation, one-time handoff, lock, exit, bank, Roth, worker sync, reconnect and revocation.",
  );
} finally {
  await browser?.close();
  await app?.close();
}
