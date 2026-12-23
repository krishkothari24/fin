import { checkTrialKeys } from "./trial-keys.mjs";
import { checkHistory } from "./trial-history-fixture.mjs";
// Runs only against --trial-check's new encrypted, empty database. Both ends
// of Link are simulated. Never sign in to a bank from an automated browser.
import { chromium, expect } from "@playwright/test";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
const home = process.env.FIN_LOCAL_DIR;
assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env.FIN_LOCAL_TRIAL, "guided");
assert.match(home, /\/fin-trial-[a-zA-Z0-9]+\/vault\/workspace$/);
assert.equal(resolve(home, "../../.."), resolve(tmpdir()));
assert.equal(process.env.PLAID_SECRET, undefined);
await checkTrialKeys(home);
const read = (file) => readFileSync(resolve(home, file), "utf8").trim();
const url = (role, key) => "postgresql://" + role + ":" + read(key) + "@127.0.0.1:55450/postgres";
const code = randomBytes(8).toString("hex");
const privateConfig = {
  FIN_TRIAL_CODE_HASH: createHash("sha256").update(code).digest("hex"),
  PLAID_ENV: "production",
  PLAID_CLIENT_ID: randomUUID(),
  PLAID_SECRET: randomUUID(),
  DATABASE_URL: url("app_runtime", "runtime-key"),
  DIRECT_URL: url("fin_worker", "worker-key"),
  ENCRYPTION_KEY: Buffer.from(read("encryption-key"), "hex").toString("base64"),
};
const api = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { Test } = api("@nestjs/testing");
api("./dist/config/trial-configuration").prepareTrialConfiguration(privateConfig);
const { AppModule } = api("./dist/app.module");
const { applyHardening } = api("./dist/bootstrap");
const { applyLocalRoutes } = api("./dist/local/local-http");
const { PlaidService } = api("./dist/plaid/plaid.service");
const { PrismaOwnerService } = api("./dist/prisma/prisma-owner.service");
const { LocalSessions } = api("./dist/local/local-session");
const { QueueService } = api("./dist/sync/queue.service");
const { ItemsService } = api("./dist/items/items.service");
const { TrialModel } = api("./dist/local/trial-model");
const { today } = api("./dist/calendar");
const bank = {
  account_id: randomUUID(),
  name: "Trial Checking",
  type: "depository",
  subtype: "checking",
  balances: { current: 472, iso_currency_code: "USD" },
};
const extra = { ...bank, account_id: randomUUID(), name: "Unselected Savings", subtype: "savings" };
const broker = {
  ...bank,
  name: "Trial Brokerage",
  account_id: randomUUID(),
  type: "investment",
  subtype: "brokerage",
};
const second = { ...broker, name: "Second Brokerage", account_id: randomUUID() };
const roth = { ...broker, name: "Trial Roth IRA", account_id: randomUUID(), subtype: "roth" };
const card = {
  ...bank,
  name: "Trial Card",
  account_id: randomUUID(),
  type: "credit",
  subtype: "credit card",
};
const investments = [
  broker,
  ...Array.from({ length: 3 }, (_, i) => ({
    ...broker,
    name: "Investment " + i,
    account_id: randomUUID(),
    subtype: i === 2 ? "ira" : "brokerage",
  })),
];
const mixed = [
  card,
  { ...bank, name: "Cardholder Checking", account_id: randomUUID(), mask: "1122" },
  { ...extra, name: "Cardholder Savings", account_id: randomUUID(), mask: "8999" },
];
const cursors = new Map();
const investmentsSeen = new Set();
const security = {
  security_id: "security",
  name: "Synthetic Stock",
  type: "equity",
  ticker_symbol: "ZZZ",
  iso_currency_code: "USD",
};
let returned = [bank, extra],
  selected = [bank],
  institution = "Trial Bank",
  drift = false;
const byAccess = new Map();
let failRemove = true,
  failKey = true,
  pollExtra = false,
  loginRequired = false;
let omitCallbackAccounts = false;
let pickerShown = false;
let managing = false;
let previousAccountsOnce;
let accountReads = 0;
let missingSession = false;
let sessionLookups = 0;
let exchanges = 0,
  calls = 0,
  removals = 0,
  attempts = 0,
  updates = 0;
const access = new Set(),
  clientErrors = [];
const verify = (condition) => {
  if (!condition) clientErrors.push("Unexpected Plaid request");
};
const sdk = {
  async linkTokenCreate(body) {
    managing = !!body.update?.account_selection_enabled;
    verify(body.user.client_user_id === process.env.FIN_TRIAL_USER_ID && Object.keys(body.user).length === 1);
    verify(
      !body.webhook && !body.redirect_uri && !body.optional_products && !body.required_if_supported_products,
    );
    if (body.access_token) {
      verify(access.has(body.access_token) && !body.products);
      if (managing) {
        const existing = byAccess.get(body.access_token);
        verify(existing.institution === institution);
        const filters =
          existing.selected[0].type === "investment"
            ? { investment: { account_subtypes: ["all"] } }
            : { depository: { account_subtypes: ["all"] }, credit: { account_subtypes: ["all"] } };
        verify(JSON.stringify(body.account_filters) === JSON.stringify(filters));
        verify(!body.transactions);
      } else verify(!body.update && !body.account_filters);
      updates++;
    } else {
      attempts++;
      const type = selected[0].type;
      const invests = type === "investment";
      verify(body.products?.join() === (invests ? "investments" : "transactions"));
      verify(invests ? !body.transactions : body.transactions?.days_requested === 730);
      const filters = invests
        ? { investment: { account_subtypes: ["all"] } }
        : { depository: { account_subtypes: ["all"] }, credit: { account_subtypes: ["all"] } };
      verify(JSON.stringify(body.account_filters) === JSON.stringify(filters));
    }
    if (failKey)
      throw {
        response: { data: { error_code: "INVALID_API_KEYS", error_message: privateConfig.PLAID_SECRET } },
      };
    return {
      data: {
        link_token: "link-production-" + randomUUID(),
        expiration: new Date(Date.now() + 60000).toISOString(),
      },
    };
  },
  async linkTokenGet({ link_token }) {
    sessionLookups++;
    verify(omitCallbackAccounts && link_token.startsWith("link-production-"));
    if (missingSession) return { data: { link_token, link_sessions: [] } };
    return {
      data: {
        link_token,
        link_sessions: [
          {
            results: {
              item_add_results: [
                {
                  public_token: link_token.replace(/^link-/, "public-"),
                  accounts: selected.map((a) => ({
                    id: a.account_id,
                    type: a.type,
                    subtype: a.subtype,
                    name: a.name,
                  })),
                  institution: { institution_id: institution },
                },
              ],
            },
          },
        ],
      },
    };
  },
  async itemPublicTokenExchange({ public_token }) {
    verify(public_token.startsWith("public-production-"));
    const access_token = "access-production-" + randomUUID();
    access.add(access_token);
    byAccess.set(access_token, { institution, selected });
    exchanges++;
    return { data: { access_token, item_id: randomUUID() } };
  },
  async itemGet({ access_token }) {
    verify(access.has(access_token));
    return { data: { item: { institution_id: byAccess.get(access_token).institution } } };
  },
  async institutionsGetById({ institution_id }) {
    return { data: { institution: { name: institution_id } } };
  },
  async accountsGet({ access_token }) {
    verify(access.has(access_token));
    accountReads++;
    if (loginRequired) throw { response: { data: { error_code: "ITEM_LOGIN_REQUIRED" } } };
    const existing = byAccess.get(access_token);
    if (existing.institution === institution && previousAccountsOnce) {
      const accounts = previousAccountsOnce;
      previousAccountsOnce = undefined;
      return { data: { accounts } };
    }
    return { data: { accounts: existing.institution === institution ? returned : existing.selected } };
  },
  async investmentsHoldingsGet({ access_token, options }) {
    const accounts = byAccess.get(access_token).selected;
    verify(access.has(access_token) && accounts.every((a) => a.type === "investment"));
    verify(
      options.account_ids.slice().sort().join() ===
        accounts
          .map((a) => a.account_id)
          .sort()
          .join(),
    );
    return {
      data: {
        accounts,
        securities: [security, { ...security, security_id: "unused" }],
        holdings: accounts.map((a) => ({
          account_id: a.account_id,
          security_id: "security",
          quantity: 2,
          institution_price: 236,
          institution_value: 472,
          iso_currency_code: "USD",
        })),
      },
    };
  },
  async investmentsTransactionsGet({ access_token, start_date, end_date, options }) {
    const accounts = byAccess.get(access_token).selected;
    verify(access.has(access_token) && accounts.every((a) => a.type === "investment"));
    verify(
      options.account_ids.slice().sort().join() ===
        accounts
          .map((a) => a.account_id)
          .sort()
          .join(),
    );
    const days = (Date.parse(end_date) - Date.parse(start_date)) / 86400000;
    verify(
      (investmentsSeen.has(access_token) ? days === 29 : [730, 731].includes(days)) && options.offset === 0,
    );
    investmentsSeen.add(access_token);
    return {
      data: {
        accounts,
        securities: [security],
        total_investment_transactions: accounts.length,
        investment_transactions: accounts.map((a) => ({
          account_id: drift ? extra.account_id : a.account_id,
          investment_transaction_id: "trade-" + a.account_id,
          security_id: "security",
          date: end_date,
          type: "buy",
          amount: 12,
          iso_currency_code: "USD",
        })),
      },
    };
  },
  async transactionsSync({ access_token, options, cursor }) {
    const expected = byAccess.get(access_token).selected.find((a) => a.account_id === options?.account_id);
    verify(cursor === cursors.get(expected.account_id));
    verify(
      access.has(access_token) &&
        options?.account_id === expected.account_id &&
        expected.type !== "investment",
    );
    calls++;
    const a = pollExtra ? extra : expected;
    if (!pollExtra) cursors.set(a.account_id, "cursor-" + calls);
    return {
      data: {
        accounts: [a],
        added: [
          {
            account_id: a.account_id,
            transaction_id: "entry-" + a.account_id,
            name: "Synthetic store",
            amount: 28,
            date: today(),
            pending: false,
            iso_currency_code: "USD",
          },
        ],
        modified: [],
        removed: [],
        next_cursor: "cursor-" + calls,
        has_more: false,
        transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
      },
    };
  },
  async itemRemove({ access_token }) {
    verify(access.has(access_token));
    removals++;
    if (failRemove) throw { response: { data: { error_code: "INVALID_ACCESS_TOKEN" } } };
    access.delete(access_token);
    return { data: { removed: true } };
  },
};
const port = 4398,
  origin = "http://127.0.0.1:" + port;
let app, browser, user;
const request = async (path, body, method = body ? "POST" : "GET", token = user) =>
  fetch(origin + "/api" + path, {
    method,
    redirect: "error",
    headers: {
      origin,
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body && JSON.stringify(body),
  });
async function startTestApp() {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  // No real provider methods remain reachable, even on a failing test.
  const plaid = module.get(PlaidService);
  plaid.client = new Proxy(sdk, {
    get(target, key) {
      if (!(key in target)) {
        clientErrors.push("Forbidden product");
        throw Error("Unexpected product");
      }
      return target[key];
    },
  });
  app = module.createNestApplication({ bodyParser: false, rawBody: false });
  applyHardening(app);
  applyLocalRoutes(app, port, resolve(home, "dist-local"));
  await app.listen(port, "127.0.0.1");
  for (const key of Object.keys(privateConfig)) {
    assert.equal(Object.hasOwn(process.env, key), false, "A private key reached the API environment");
  }
  return app.get(PrismaOwnerService);
}
try {
  let db = await startTestApp();
  const [privileges] = await db.$queryRaw`
    SELECT has_table_privilege(current_user,'accounts','INSERT') AS add,
           has_column_privilege(current_user,'accounts','plaid_account_id','UPDATE') AS repin,
           has_column_privilege(current_user,'plaid_items','access_token_ciphertext','UPDATE') AS swap,
           has_table_privilege(current_user,'liabilities','SELECT') AS debt,
           has_table_privilege(current_user,'recurring_streams','SELECT') AS recurring`;
  assert.deepEqual(privileges, { add: false, repin: false, swap: false, debt: false, recurring: false });
  assert.equal(await db.plaidItem.count(), 0);
  const sessionPost = (headers, body = "{}") =>
    fetch(origin + "/api/local/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
      redirect: "error",
    });
  assert.equal((await sessionPost({})).status, 403);
  assert.equal((await sessionPost({ origin: "https://example.invalid" })).status, 403);
  assert.equal((await sessionPost({ origin, "Content-Type": "text/plain" })).status, 415);
  assert.equal((await sessionPost({ origin, "Content-Encoding": "gzip" })).status, 415);
  assert.equal((await sessionPost({ origin }, JSON.stringify({ test: "a".repeat(4200) }))).status, 413);
  const badJson = await sessionPost({ origin }, '{"password":"synthetic-canary"');
  assert.equal(badJson.status, 400);
  assert.ok(!(await badJson.text()).includes("synthetic-canary"));
  assert.equal((await request("/accounts")).status, 401);
  assert.equal((await request("/local/session", { workspace: "sample" })).status, 401);
  assert.equal(
    (await request("/local/session", { workspace: "personal", password: randomUUID() })).status,
    401,
  );
  user = (await (await request("/local/session", { workspace: "personal", password: code })).json()).token;
  assert.equal((await request("/local/session", { workspace: "personal", password: code })).status, 401);
  assert.equal((await request("/local/activity", {})).status, 204);
  for (const path of [
    "/plaid/link-token",
    "/plaid/exchange",
    "/plaid/webhook",
    "/local/backup",
    "/local/ai",
  ]) {
    assert.equal((await request(path, path.startsWith("/plaid") ? {} : undefined)).status, 404);
  }

  const previous = user;
  browser = await chromium.launch({
    channel: existsSync("/Applications/Google Chrome.app") ? "chrome" : undefined,
  });
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 } });
  context.on("page", (p) => p.on("pageerror", () => clientErrors.push("Page error")));
  await context.route("**/*", async (route) => {
    const u = new URL(route.request().url());
    if (u.href === "https://cdn.plaid.com/link/v2/stable/link-initialize.js") {
      verify(new URL(route.request().frame().url()).origin !== origin);
      const script =
        'if(window.opener || location.hash || sessionStorage.length || localStorage.length) throw Error("Invalid Link window");' +
        "window.Plaid={create(opts){return{open(){" +
        (pickerShown ? 'opts.onEvent("TRANSITION_VIEW",{view_name:"SELECT_ACCOUNT"});' : "") +
        (managing ? "opts.onSuccess(null," : 'opts.onSuccess(opts.token.replace(/^link-/,"public-"),') +
        JSON.stringify({
          institution: { institution_id: institution },
          accounts: omitCallbackAccounts
            ? undefined
            : selected.map((a) => ({ id: a.account_id, name: a.name, subtype: a.subtype, mask: "9876" })),
        }) +
        ")}}}}";
      return route.fulfill({ contentType: "application/javascript", body: script });
    }
    if (u.hostname === "127.0.0.1") return route.continue();
    clientErrors.push("Unexpected request");
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("request", (r) => {
    if (r.url().startsWith(origin + "/api/") && r.headers().authorization)
      user = r.headers().authorization.slice(7);
  });
  const response = await page.goto(origin + "/sign-in");
  assert.match(response.headers()["content-security-policy"], /connect-src 'self'/);
  assert.match(response.headers()["content-security-policy"], /form-action 'none'/);
  assert.match(response.headers()["content-security-policy"], /frame-ancestors 'none'/);
  assert.ok(
    response
      .headers()
      ["content-security-policy"].includes("worker-src " + origin + "/statement-pdf.worker.mjs;"),
  );
  const worker = await fetch(origin + "/statement-pdf.worker.mjs");
  assert.equal(worker.status, 200);
  assert.match(worker.headers.get("content-security-policy"), /connect-src 'none'/);
  assert.match(worker.headers.get("content-security-policy"), /worker-src 'none'/);
  await worker.body.cancel();
  assert.equal(response.headers()["x-frame-options"], "DENY");
  assert.equal(response.headers()["referrer-policy"], "no-referrer");
  assert.match(response.headers()["permissions-policy"], /camera=\(\)/);
  assert.equal(response.headers()["cache-control"], "no-store");
  const browserCode = randomBytes(12).toString("base64url");
  app.get(LocalSessions).replaceTrialCode(createHash("sha256").update(browserCode).digest("hex"));
  await page.getByLabel("Temporary Fin code").fill(browserCode);
  await expect(page.getByText(/sign back in within 5 minutes/)).toBeVisible();
  await expect(page.getByText("Explore with sample data")).toHaveCount(0);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const start = button("Link bank accounts and cards");
  await expect(start).toBeVisible();
  await expect(button("Sync all")).toHaveCount(0);
  await expect(page.getByText(/Fin stops after 5 minutes locked/)).toBeVisible();
  await expect(button("Link investments")).toBeVisible();

  assert.notEqual(user, previous);
  assert.equal((await request("/items", undefined, "GET", previous)).status, 401);
  assert.equal(await page.evaluate(() => sessionStorage.getItem("fin.local")), null);
  await start.click();
  await expect(page.getByText(/Plaid rejected the key pair/)).toBeVisible();
  assert.ok(!(await page.locator("body").innerText()).includes(privateConfig.PLAID_SECRET));
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  failKey = false;
  async function link(label = "Link bank accounts and cards") {
    await button(label).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText(
        selected[0].type === "investment" ? /24 months of investment activity/ : /730 days of transactions/,
      ),
    ).toBeVisible();
    await dialog.getByRole("link", { name: "Open Plaid" }).click();
  }
  await link();
  await expect(page.getByText(/Revocation failed/)).toBeVisible({ timeout: 12000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  const pending = await db.plaidItem.findFirstOrThrow();
  assert.equal(await db.account.count(), 0);
  assert.equal(access.has(pending.accessTokenCiphertext), false);
  assert.equal((await request("/items/" + pending.id + "/refresh", {})).status, 409);
  assert.equal((await request("/local/link", { kind: "bank" })).status, 409);
  assert.equal(calls, 0);
  failRemove = false;
  await page.getByRole("link", { name: /Review and disconnect/ }).click();
  await button("Disconnect").click();
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByText(/No connected accounts yet/)).toBeVisible();
  assert.equal(access.size, 0);
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  async function add(label, name, rows) {
    institution = name;
    selected = rows;
    returned = [...rows].reverse();
    const oldCount = exchanges;
    await link(label);
    if (rows.length > 1 && (!pickerShown || omitCallbackAccounts)) {
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Review shared accounts")).toBeVisible({ timeout: 12000 });
      await expect(dialog.getByRole("listitem")).toHaveCount(rows.length);
      const list = await dialog.innerText();
      for (const row of rows) {
        assert.ok(list.includes(row.name));
        assert.ok(!list.includes(row.account_id));
      }
      assert.equal(exchanges, oldCount);
      await button("Connect " + rows.length + " accounts").click();
      await expect(dialog).toHaveCount(0);
    }
    for (const row of rows)
      await expect(page.getByText(row.name, { exact: true })).toBeVisible({ timeout: 12000 });
    const item = await db.plaidItem.findFirstOrThrow({ where: { institutionName: name } });
    assert.ok(!access.has(item.accessTokenCiphertext));
    await expect
      .poll(async () => (await db.plaidItem.findUniqueOrThrow({ where: { id: item.id } })).lastSyncedAt, {
        timeout: 16000,
      })
      .not.toBeNull();
    return item;
  }
  // Exercise a successful institution return that omitted the account picker
  // metadata. Only a matching, unambiguous server result permits exchange.
  omitCallbackAccounts = true;
  const first = await add("Link investments", "Trial Securities", investments);
  omitCallbackAccounts = false;
  assert.equal(sessionLookups, 1);
  await expect(button("Link investments")).toBeVisible();
  assert.equal(await db.holding.count(), investments.length);
  assert.equal(await db.security.count(), 1);
  await link("Link investments");
  await expect(page.getByText(/This institution is already linked/)).toBeVisible({ timeout: 12000 });
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  assert.equal(exchanges, 2);
  assert.equal(access.size, 1);
  pickerShown = true;
  const pair = await add("Link investments", "Trial Investments", [second, roth]);
  assert.equal(await db.holding.count(), investments.length + 2);
  assert.equal(await db.investmentTransaction.count(), investments.length + 2);
  assert.equal(calls, 0);
  const pairRefresh = () => request("/items/" + pair.id + "/refresh", {});
  returned = [second];
  assert.equal((await pairRefresh()).status, 400);
  returned = [roth, second];
  drift = true;
  assert.equal((await pairRefresh()).status, 201);
  const currentPair = () => db.plaidItem.findUniqueOrThrow({ where: { id: pair.id } });
  await expect.poll(async () => (await currentPair()).status, { timeout: 16000 }).toBe("error");
  assert.equal((await currentPair()).investmentSyncVersion, 1);
  drift = false;
  assert.equal((await pairRefresh()).status, 201);
  await expect.poll(async () => (await currentPair()).investmentSyncVersion, { timeout: 16000 }).toBe(2);
  assert.equal(await db.holding.count(), investments.length + 2);
  assert.equal(await db.investmentTransaction.count(), investments.length + 2);
  pickerShown = false;
  const credit = await add("Link bank accounts and cards", "Wells Fargo Trial", mixed);
  const bankCount = mixed.length + 1;
  const accountCount = investments.length + 2 + bankCount;
  const item = await add("Link bank accounts and cards", "Trial Bank", [bank]);
  const currentBank = () => db.plaidItem.findUniqueOrThrow({ where: { id: item.id } });
  const refresh = () => request("/items/" + item.id + "/refresh", {});
  assert.equal(await db.plaidItem.count(), 4);
  assert.equal(await db.account.count(), accountCount);
  assert.equal(await db.transaction.count(), bankCount);
  assert.equal(attempts, 7);
  assert.deepEqual(clientErrors, []);
  returned = [bank, extra];
  assert.equal((await refresh()).status, 400);
  returned = [extra];
  assert.equal((await refresh()).status, 400);
  returned = [bank];
  pollExtra = true;
  assert.equal((await refresh()).status, 201);
  await expect.poll(async () => (await currentBank()).status, { timeout: 16000 }).toBe("error");
  assert.equal(await db.account.count(), accountCount);
  assert.equal((await currentBank()).transactionsCursor, "cursor-" + bankCount);
  assert.equal(await db.transaction.count(), bankCount);
  pollExtra = false;
  loginRequired = true;
  await page.getByRole("link", { name: /Connection settings/ }).click();
  await expect(button("Sync all")).toBeVisible();
  await expect(page.getByText(/^Last Fin sync /)).toHaveCount(4);
  await button("Refresh").first().click();
  await expect(button("Reconnect").first()).toBeVisible({ timeout: 12000 });
  loginRequired = false;
  await button("Reconnect").first().click();
  await page.getByRole("link", { name: "Open Plaid" }).click();
  await expect.poll(async () => (await currentBank()).status, { timeout: 16000 }).toBe("good");
  await expect.poll(() => calls, { timeout: 16000 }).toBeGreaterThanOrEqual(bankCount + 2);
  assert.equal(exchanges, 5);
  assert.equal(updates, 1);
  await expect(page.getByText(/Transactions · Synced/).first()).toBeVisible({ timeout: 16000 });
  const before = calls;
  await button("Refresh").first().click();
  await expect.poll(() => calls, { timeout: 16000 }).toBeGreaterThan(before);
  await expect
    .poll(async () => (await currentBank()).transactionsCursor, { timeout: 16000 })
    .toBe("cursor-" + calls);
  assert.equal(await db.transaction.count(), bankCount);
  assert.equal(await db.account.count(), accountCount);
  await expect(page.getByText(/Investments · Synced/)).toHaveCount(2);
  await expect(button("Refresh")).toHaveCount(4);
  await button("Disconnect all").first().click();
  await expect(page.getByRole("dialog").getByText(/all 3 accounts under this login/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  assert.equal(access.size, 4);
  await button("Disconnect").click();
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(button("Refresh")).toHaveCount(3);
  await expect(button("Disconnect all")).toHaveCount(3);
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  const manage = button("Manage accounts in Plaid");
  const closeNotice = async () =>
    page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  async function changeAccounts(item, index, rows, providerRows = rows, remove) {
    institution = item.institutionName;
    selected = rows;
    returned = [...providerRows].reverse();
    const stored = [...byAccess.values()].find((i) => i.institution === institution && i.selected.length);
    const previousUpdates = updates;
    if (remove) {
      const controls = button("Manage " + remove.name);
      if ((await controls.getAttribute("aria-expanded")) === "false") await controls.click();
      await button("Disconnect " + remove.name + " in Plaid").click();
    } else await manage.nth(index).click();
    const dialog = page.getByRole("dialog");
    if (remove) await expect(dialog.getByText(/deselect only/)).toBeVisible();
    await expect(dialog.getByText(/permanently deletes the history/)).toBeVisible();
    assert.equal(updates, previousUpdates + 1);
    assert.equal(managing, true);
    stored.selected = providerRows;
    await dialog.getByRole("link", { name: "Open Plaid" }).click();
  }
  // Removing one investment in Plaid preserves the other accounts, the
  // existing encrypted token, and the user's local IDs. No new exchange.
  const kept = investments.slice(1);
  const retainedBefore = await db.account.findFirstOrThrow({ where: { plaidAccountId: kept[0].account_id } });
  const firstItem = () => db.plaidItem.findUniqueOrThrow({ where: { id: first.id } });
  pickerShown = true;
  // Link has the new list, but the first read still shows the previous one.
  // Only repeat the read, without making the user authorize a second time.
  const readsBeforeRemoval = accountReads;
  const updatesBeforeRemoval = updates;
  previousAccountsOnce = [...investments].reverse();
  await changeAccounts(first, 2, kept, kept, broker);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  assert.equal(accountReads, readsBeforeRemoval + 2);
  assert.equal(updates, updatesBeforeRemoval + 1);
  await expect.poll(async () => (await firstItem()).investmentSyncVersion, { timeout: 16000 }).toBe(3);
  assert.ok((await firstItem()).accessTokenCiphertext === first.accessTokenCiphertext);
  assert.equal(await db.account.count({ where: { id: retainedBefore.id } }), 1);
  assert.equal(await db.account.count({ where: { plaidAccountId: broker.account_id } }), 0);
  assert.equal(await db.holding.count(), kept.length + 2);
  assert.equal(await db.investmentTransaction.count(), kept.length + 2);
  assert.equal(exchanges, 5);
  assert.equal(access.size, 3);
  pickerShown = false;
  // Only synthetic inputs and our isolated trial model may participate.
  const trialModel = app.get(TrialModel);
  if (trialModel.enabled) {
    const guarded = await request("/advisor", {
      scope: "finance",
      question: "My password is synthetic-canary. Show my profile.",
    });
    assert.equal((await guarded.json()).engine, "Built-in");
    assert.equal(trialModel.runner, undefined);
    await page.getByRole("link", { name: "Ask Fin", exact: true }).first().click();
    async function askLocal(question) {
      const response = page.waitForResponse(
        (r) => r.url() === origin + "/api/advisor" && r.request().method() === "POST",
        { timeout: 90000 },
      );
      await page.getByLabel("Question", { exact: true }).fill(question);
      await button("Send question").click();
      const r = await response;
      assert.equal(r.status(), 200);
      const answer = await r.json();
      assert.equal(answer.engine, "Qwen 3.5 9B");
      assert.ok(answer.narrative?.length > 25);
      assert.ok(!answer.routing && !answer.narrative.includes("synthetic-canary"));
      await expect(page.getByText(answer.narrative, { exact: true }).last()).toBeVisible();
      return answer;
    }
    const actual = await askLocal("How concentrated is my portfolio and what risk does that create?");
    await page.getByText("View calculations and sources", { exact: true }).first().click();
    await expect(page.getByText(actual.answer, { exact: true }).first()).toBeVisible();
    await askLocal("Can you explain that in simpler terms with an analogy?");
    await expect(page.getByText("Qwen 3.5 9B · On this Mac")).toBeVisible();
    assert.ok(trialModel.runner?.child.pid);
    console.log(
      "Verified signed local Qwen answers, private follow-up and inspectable financial calculations in the trial browser.",
    );
  }
  const tokenBeforeReload = user;
  await page.reload();
  await expect(page.getByLabel("Temporary Fin code")).toBeVisible();
  await expect.poll(() => !!trialModel.runner).toBe(false);
  await expect
    .poll(async () => (await request("/items", undefined, "GET", tokenBeforeReload)).status)
    .toBe(401);
  assert.equal(
    (await request("/local/session", { workspace: "personal", password: browserCode })).status,
    401,
  );
  // A single stale connection with three accounts should reuse all three
  // cursors. Fresh investments must not be polled on the same unlock.
  const syncURL = origin + "/api/items/sync-all";
  const checkSync = async (response, trigger, queued, recent) => {
    assert.deepEqual(response.request().postDataJSON(), { trigger });
    assert.equal(response.status(), 202);
    assert.deepEqual(await response.json(), { queued, recent, busy: 0, needsAttention: 0, failed: 0 });
  };
  const stale = new Date(Date.now() - 6 * 3600_000);
  await db.plaidItem.update({
    where: { id: credit.id },
    data: { lastSyncedAt: stale },
    select: { id: true },
  });
  const creditTime = async () =>
    (await db.plaidItem.findUniqueOrThrow({ where: { id: credit.id } })).lastSyncedAt;
  const readsBeforeUnlock = accountReads;
  const callsBeforeUnlock = calls;
  // Auto-lock must also work if a user blocks browser storage after sign-in.
  const idlePage = await context.newPage();
  await idlePage.clock.install();
  await idlePage.goto(origin + "/sign-in");
  const idleCode = randomBytes(12).toString("base64url");
  app.get(LocalSessions).replaceTrialCode(createHash("sha256").update(idleCode).digest("hex"));
  await idlePage.getByLabel("Temporary Fin code").fill(idleCode);
  const login = idlePage.waitForResponse(origin + "/api/local/session");
  const automatic = idlePage.waitForResponse(syncURL);
  await idlePage.getByRole("button", { name: "Unlock workspace" }).click();
  const idleToken = (await (await login).json()).token;
  assert.ok(idleToken);
  await checkSync(await automatic, "unlock", 1, 2);
  await expect.poll(async () => +(await creditTime()), { timeout: 16000 }).toBeGreaterThan(+stale);
  assert.equal(accountReads, readsBeforeUnlock + 1);
  assert.equal(calls, callsBeforeUnlock + mixed.length);
  assert.equal(await db.transaction.count(), mixed.length);
  const unlockedAt = (await creditTime()).toISOString();
  await expect(idlePage.locator(`time[datetime="${unlockedAt}"]`).first()).toBeVisible({ timeout: 16000 });
  assert.equal((await firstItem()).investmentSyncVersion, 3);
  assert.equal((await currentPair()).investmentSyncVersion, 2);
  // Keep an old successful timestamp when preflight fails. The automatic
  // attempt must survive an API and database restart independently of it.
  const lease = app.get(LocalSessions).trialLease();
  await db.plaidItem.update({
    where: { id: pair.id },
    data: { lastSyncedAt: stale },
    select: { id: true },
  });
  const readAccounts = sdk.accountsGet;
  sdk.accountsGet = async () => {
    throw Error("synthetic-canary");
  };
  try {
    const failed = await app.get(ItemsService).syncAll(lease, "unlock");
    assert.deepEqual(failed, { queued: 0, recent: 2, busy: 0, needsAttention: 0, failed: 1 });
    assert.equal((await currentPair()).status, "error");
    assert.equal(+(await currentPair()).lastSyncedAt, +stale);
  } finally {
    sdk.accountsGet = readAccounts;
  }
  await expect(idlePage.getByRole("button", { name: "Link investments", exact: true })).toBeVisible();
  await idlePage.evaluate(() => {
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new DOMException("Blocked", "SecurityError");
      },
    });
  });
  await idlePage.clock.fastForward(10 * 60_000 + 1000);
  await expect(idlePage.getByLabel("Temporary Fin code")).toBeVisible();
  await expect.poll(async () => (await request("/items", undefined, "GET", idleToken)).status).toBe(401);
  await idlePage.close();
  // Simulate a delayed job waking up after lock. No provider read can run
  // even though the encrypted connection and its worker are still present.
  const readsAtLock = calls;
  await app.get(QueueService).enqueueSync(credit.id, lease.unlockId);
  await expect
    .poll(
      async () =>
        (
          await db.plaidItem.findUniqueOrThrow({
            where: { id: credit.id },
            select: { syncProgress: true },
          })
        ).syncProgress.transactions.state,
      { timeout: 16000 },
    )
    .toBe("partial");
  assert.equal(calls, readsAtLock);
  assert.equal((await creditTime()).toISOString(), unlockedAt);
  // A fresh API and PostgreSQL restart must recover the encrypted token
  // without using another Link session, even when multiple Items are saved.
  await app.close();
  app = undefined;
  execFileSync(
    "pg_ctl",
    ["-D", resolve(home, "postgres"), "-l", resolve(home, "pg.log"), "-w", "-m", "fast", "restart"],
    {
      env: { PATH: process.env.PATH, LANG: "en_US.UTF-8" },
      stdio: "ignore",
    },
  );
  assert.ok(privateConfig.ENCRYPTION_KEY === Buffer.from(read("encryption-key"), "hex").toString("base64"));
  db = await startTestApp();
  assert.equal((await request("/items")).status, 401);
  const restartCode = randomBytes(12).toString("base64url");
  app.get(LocalSessions).replaceTrialCode(createHash("sha256").update(restartCode).digest("hex"));
  assert.equal((await request("/local/session", { workspace: "personal", password: code })).status, 401);
  user = (await (await request("/local/session", { workspace: "personal", password: restartCode })).json())
    .token;
  assert.equal((await (await request("/items")).json()).length, 3);
  const repeat = await app.get(ItemsService).syncAll(app.get(LocalSessions).trialLease(), "unlock");
  assert.deepEqual(repeat, { queued: 0, recent: 3, busy: 0, needsAttention: 0, failed: 0 });
  assert.equal(accountReads, readsBeforeUnlock + 1);
  assert.equal(+(await currentPair()).lastSyncedAt, +stale);
  console.log("Verified failed sync cooldown across restart and no provider reads after lock.");
  const creditRefresh = () => request("/items/" + credit.id + "/refresh", {});
  const savedCursors = async () =>
    (await db.plaidItem.findUniqueOrThrow({ where: { id: credit.id } })).transactionsCursor;
  const oldCursors = await savedCursors();
  assert.equal(Object.keys(JSON.parse(oldCursors).cursors).length, mixed.length);
  const callsBeforeResume = calls;
  assert.equal((await creditRefresh()).status, 201);
  await expect.poll(savedCursors, { timeout: 16000 }).not.toBe(oldCursors);
  assert.equal(calls, callsBeforeResume + mixed.length);
  assert.equal(await db.transaction.count(), mixed.length);
  assert.deepEqual(clientErrors, []);
  assert.equal((await request("/items/" + first.id + "/refresh", {})).status, 201);
  await expect
    .poll(
      async () => (await db.plaidItem.findUniqueOrThrow({ where: { id: first.id } })).investmentSyncVersion,
      { timeout: 16000 },
    )
    .toBe(4);
  assert.equal((await pairRefresh()).status, 201);
  await expect.poll(async () => (await currentPair()).investmentSyncVersion, { timeout: 16000 }).toBe(3);
  assert.equal(await db.holding.count(), kept.length + 2);
  assert.equal(await db.investmentTransaction.count(), kept.length + 2);
  assert.equal(exchanges, 5);
  assert.equal(attempts, 7);
  console.log(
    "Trial restart verified. Old session rejected and existing investments refreshed without another Link.",
  );
  const manageCode = randomBytes(12).toString("base64url");
  app.get(LocalSessions).replaceTrialCode(createHash("sha256").update(manageCode).digest("hex"));
  await page.goto(origin + "/sign-in");
  await page.getByLabel("Temporary Fin code").fill(manageCode);
  const readsBeforeFresh = accountReads;
  const fresh = page.waitForResponse(syncURL);
  await button("Unlock workspace").click();
  await checkSync(await fresh, "unlock", 0, 3);
  assert.equal(accountReads, readsBeforeFresh);
  await expect(manage).toHaveCount(3);
  await expect(page.getByText(/^Last Fin sync /)).toHaveCount(3);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button("Sync all")).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/^Last Fin sync /)).toHaveCount(3);
  await page.setViewportSize({ width: 1280, height: 850 });
  const lastCreditTime = await creditTime();
  const manual = page.waitForResponse(syncURL);
  await button("Sync all").click();
  await checkSync(await manual, "manual", 3, 0);
  await expect.poll(async () => (await currentPair()).investmentSyncVersion, { timeout: 16000 }).toBe(4);
  await expect.poll(async () => (await firstItem()).investmentSyncVersion, { timeout: 16000 }).toBe(5);
  await expect.poll(async () => +(await creditTime()), { timeout: 16000 }).toBeGreaterThan(+lastCreditTime);
  await expect(button("Sync all")).toBeEnabled({ timeout: 16000 });
  for (const current of await db.plaidItem.findMany({ select: { lastSyncedAt: true } })) {
    await expect(
      page.locator(`time[datetime="${current.lastSyncedAt.toISOString()}"]`).first(),
    ).toBeVisible();
  }
  assert.equal(accountReads, readsBeforeFresh + 3);
  assert.equal(await db.transaction.count(), mixed.length);
  assert.equal(await db.investmentTransaction.count(), kept.length + 2);
  assert.equal(exchanges, 5);
  assert.equal(attempts, 7);
  assert.deepEqual(clientErrors, []);
  console.log(
    "Verified stale-only unlock sync, fresh restart, manual Sync all, saved timestamps and no new Links.",
  );
  // Neither an empty success callback nor a mismatch may remove or add anything.
  pickerShown = true;
  for (const callback of [[], [mixed[1]]]) {
    const readsBefore = accountReads;
    await changeAccounts(credit, 0, callback, mixed);
    const detail = callback.length ? /previous account list/ : /didn’t return a list/;
    await expect(
      page.getByText(/couldn’t verify the new selection/).filter({ hasText: detail }),
    ).toBeVisible();
    assert.equal(accountReads - readsBefore, callback.length ? 3 : 0);
    await closeNotice();
    assert.equal(await db.transaction.count(), mixed.length);
  }
  // If OAuth skipped the picker, even a removal-only change needs review.
  // Cancel must preserve all local history, even if the institution changed.
  pickerShown = false;
  await changeAccounts(credit, 0, [mixed[1]]);
  await expect(button("Apply changes")).toBeVisible();
  await expect(page.getByText(/Applying this list deletes history/)).toBeVisible();
  assert.equal(await db.transaction.count(), mixed.length);
  await button("Cancel").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  assert.equal(await db.account.count({ where: { itemId: credit.id } }), mixed.length);
  assert.equal(await db.transaction.count(), mixed.length);
  // Confirm only checking from an Item that used to include savings and a card.
  const previousCalls = calls;
  await changeAccounts(credit, 0, [mixed[1]]);
  await button("Apply changes").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(savedCursors, { timeout: 16000 }).toBe("cursor-" + (previousCalls + 1));
  assert.equal(await db.transaction.count(), 1);
  assert.equal(await db.account.count({ where: { itemId: credit.id } }), 1);
  assert.equal(await db.account.count({ where: { plaidAccountId: mixed[1].account_id } }), 1);
  pickerShown = false;
  await changeAccounts(credit, 0, [mixed[1]]);
  await expect(page.getByText(/Plaid returned the same accounts/)).toBeVisible();
  await closeNotice();
  assert.equal(await db.transaction.count(), 1);
  await changeAccounts(credit, 0, [mixed[1], mixed[2]]);
  await expect(button("Apply changes")).toBeVisible();
  await button("Cancel").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  assert.equal(await db.account.count({ where: { itemId: credit.id } }), 1);
  // Restore a second account using the same token. Its stream starts from scratch.
  cursors.delete(mixed[2].account_id);
  pickerShown = true;
  await changeAccounts(credit, 0, [mixed[1], mixed[2]]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => await db.transaction.count(), { timeout: 16000 }).toBe(2);
  assert.equal(Object.keys(JSON.parse(await savedCursors()).cursors).length, 2);
  pickerShown = false;
  assert.equal(exchanges, 5);
  assert.equal(access.size, 3);
  await expect(button("Disconnect all")).toHaveCount(3);
  await button("Disconnect all").last().click();
  await page.getByRole("dialog").getByRole("button", { name: "Disconnect all", exact: true }).click();
  await expect(manage).toHaveCount(2);
  assert.equal(await db.holding.count(), 2);
  assert.equal(await db.investmentTransaction.count(), 2);
  assert.equal(await db.transaction.count(), 2);
  assert.equal(access.size, 2);
  console.log(
    "Verified native account selection, deleting one investment, checking-only sync, membership changes without re-linking, cancel and full revocation.",
  );
  await checkHistory({ api, app, db, sdk, byAccess, request, page, credit, pair, savedCursors, mixed });
  for (const existing of [credit, pair]) {
    const del = await request("/items/" + existing.id, undefined, "DELETE");
    assert.ok(del.ok);
  }
  assert.equal(access.size, 0);
  assert.equal(removals, 6);
  for (const model of [
    db.plaidItem,
    db.account,
    db.transaction,
    db.balanceSnapshot,
    db.holding,
    db.investmentTransaction,
  ])
    assert.equal(await model.count(), 0);
  // A completed popup alone must not authorize an exchange. Test a missing
  // list on both sides and cancellation of a multiple-account review.
  const retryCode = randomBytes(12).toString("base64url");
  app.get(LocalSessions).replaceTrialCode(createHash("sha256").update(retryCode).digest("hex"));
  await page.goto(origin + "/sign-in");
  await page.getByLabel("Temporary Fin code").fill(retryCode);
  await button("Unlock workspace").click();
  selected = [broker];
  omitCallbackAccounts = true;
  missingSession = true;
  await link("Link investments");
  await expect(page.getByText(/Plaid didn’t confirm which accounts/)).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
  assert.equal(sessionLookups, 2);
  omitCallbackAccounts = false;
  missingSession = false;
  selected = [broker, second, roth];
  await link("Link investments");
  await expect(button("Connect 3 accounts")).toBeVisible();
  await expect(page.getByRole("dialog").getByText(/••9876/)).toHaveCount(3);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  assert.equal(exchanges, 5);
  assert.equal(await db.plaidItem.count(), 0);
  assert.equal(await db.account.count(), 0);
  selected = [bank];
  const handoff = await (await request("/local/link", { kind: "bank" })).json();
  const bridge = new URL(handoff.url);
  assert.equal(bridge.hostname, "127.0.0.1");
  assert.equal((await fetch(bridge.origin)).status, 200);
  assert.equal((await request("/local/lock", {})).status, 204);
  assert.equal((await request("/items")).status, 401);
  assert.equal(
    await fetch(bridge.origin).then(
      () => false,
      () => true,
    ),
    true,
  );
  assert.equal(sessionLookups, 2);
  console.log(
    "Trial controls verified. One-use codes, private runtime settings, browser isolation, idle and reload revocation, missing selection verification and pending Link cleanup passed.",
  );
  assert.deepEqual(clientErrors, []);
  console.log(
    "Trial browser verified four investments on the first Link, paired brokerage and Roth IRA, mixed checking/savings/card, single bank, no extra products, failed revocation recovery, scope drift, reconnect, repeat refresh, disconnect and lock.",
  );
} finally {
  await browser?.close();
  await app?.close();
}
