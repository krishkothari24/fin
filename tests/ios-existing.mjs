// Local-only integration. Rehearse real SQL and the compiled Edge handler
// with a disposable cluster, fake Vault, fake Auth and six fictional Items.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { build } from "esbuild";

test("existing Items are all-or-nothing, read-only and isolated by session", async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "fin-live-"));
  const dir = join(tmp, "store");
  const bin = resolve(".fin-tools/pgsql-16.16/bin");
  const run = (tool, ...args) =>
    execFileSync(join(bin, tool), args, { encoding: "utf8", env: { PATH: process.env.PATH, LC_ALL: "C" } });
  const port = "55507";
  const api = createRequire(resolve("apps/api/package.json"));
  const pg = api("postgres");
  let started = false;
  const db = pg({
    path: join(tmp, ".s.PGSQL." + port),
    port: Number(port),
    username: "postgres",
    database: "postgres",
  });
  t.after(async () => {
    await db.end({ timeout: 1 });
    if (started) run("pg_ctl", "-D", dir, "-m", "fast", "-w", "stop");
    rmSync(tmp, { force: true, recursive: true });
  });
  run("initdb", "-D", dir, "-A", "trust", "--no-locale", "-E", "UTF8", "-U", "postgres");
  run(
    "pg_ctl",
    "-D",
    dir,
    "-l",
    join(tmp, "log"),
    "-o",
    "-k " + tmp + " -p " + port + " -c listen_addresses=''",
    "-w",
    "start",
  );
  started = true;
  await db.unsafe(`create schema auth;create schema vault;create schema fin_sandbox;
    create role anon; create role authenticated; create role service_role;
    create table auth.users(id uuid primary key,email_confirmed_at timestamptz default now(),deleted_at timestamptz);
    create table auth.identities(user_id uuid,provider text default 'google');
    create table auth.sessions(id uuid,user_id uuid,not_after timestamptz);
    create table fin_sandbox.connections(owner uuid);
    create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, decrypted_secret text);
    create view vault.decrypted_secrets as select * from vault.secrets;
    create function vault.create_secret(text) returns uuid language sql as
      $$insert into vault.secrets(decrypted_secret) values($1) returning id$$;`);
  const migrations = "supabase/migrations";
  await db.unsafe(
    readFileSync(
      join(
        migrations,
        readdirSync(migrations).find((s) => s.endsWith("_fin_live_import.sql")),
      ),
      "utf8",
    ),
  );
  // Reuse an isolated Unix-socket client in place of the hosted pooler.
  async function loadHandler(target, name) {
    const { outputFiles: [built] } = await build({
      stdin: {
        contents: readFileSync(`supabase/functions/${target}/bank.js`, "utf8")
          .replace(/import postgres from "npm:postgres@[^"]+";/, "const postgres=()=>globalThis.testDb;")
          .replaceAll(/"npm:zod@[^"]+"/g, '"zod"'),
        resolveDir: resolve("apps/api"),
      },
      bundle: true,
      platform: "node",
      write: false,
      format: "cjs",
    });
    const mod = { exports: {} };
    globalThis.testDb = db;
    try {
      new Function("module", "exports", "require", built.text)(mod, mod.exports, api);
      return mod.exports[name]({ url: "https://auth.invalid", anon: "test", database: "local" });
    } finally {
      delete globalThis.testDb;
    }
  }
  const handler = await loadHandler("fin-live", "live");
  const spending = await loadHandler("fin-spending", "spending");
  const owner = randomUUID(),
    other = randomUUID(),
    session = randomUUID(),
    neighbor = randomUUID();
  await db`insert into auth.users(id) values(${owner}),(${other})`;
  await db`insert into auth.sessions values(${session},${owner},null),(${neighbor},${other},null)`;
  await db`insert into auth.identities(user_id) values(${owner})`;
  const proof = "fin-move-" + randomBytes(32).toString("hex");
  const verifier = createHash("sha256").update(proof).digest("hex");
  await db`insert into fin_live.imports(owner,expected,verifier,expires_at) values(${owner},6,${verifier},now()+interval '10 minutes')`;
  const bearer = (sub, session_id) =>
    "e30." +
    Buffer.from(JSON.stringify({ sub, session_id, role: "authenticated" })).toString("base64url") +
    ".xx";
  const token = bearer(owner, session),
    otherToken = bearer(other, neighbor);
  const grants = Array.from({ length: 6 }, (_, i) => ({
    id: randomUUID(),
    item: "item-" + i,
    token: "access-production-fake-" + i,
    kind: i === 5 ? "brokerage" : "bank",
    pins: [
      {
        id: randomUUID(),
        plaidAccountId: "account-" + i,
        type: i === 5 ? "investment" : "depository",
        subtype: i === 5 ? "ira" : "checking",
      },
    ],
  }));
  // A Plaid Item is a login, not an account. Exercise two separate
  // account-filtered bank cursors and two holdings feeds under shared logins.
  for (const i of [1, 5])
    grants[i].pins.push({ ...grants[i].pins[0], id: randomUUID(), plaidAccountId: "sibling-" + i });
  const payload = {
    action: "adopt",
    owner,
    keys: { client_id: "fake_client_id", secret: "fake_test_secret" },
    grants,
  };
  const send = (auth, body) =>
    handler(
      new Request("https://example.invalid", {
        method: "POST",
        headers: { Authorization: "Bearer " + auth },
        body: JSON.stringify(body),
      }),
    );
  const calls = [];
  let changed = true;
  const realFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = realFetch;
  });
  globalThis.fetch = async (url, options) => {
    if (url === "https://auth.invalid/auth/v1/user") {
      const id = options.headers.Authorization === "Bearer " + token ? owner : other;
      return Response.json({ id, email_confirmed_at: new Date().toISOString() });
    }
    assert.equal(new URL(url).origin, "https://production.plaid.com");
    const path = new URL(url).pathname;
    calls.push(path);
    const body = JSON.parse(options.body);
    const g = grants.find((g) => g.token === body.access_token);
    const pinId = body.options?.account_id ?? body.options?.account_ids?.[0];
    const accounts = g.pins
      .filter((p) => !pinId || p.plaidAccountId === pinId)
      .map((p) => ({
        name: "Mock",
        account_id: changed && g === grants[2] ? "different" : p.plaidAccountId,
        type: p.type,
        subtype: p.subtype,
        balances: { iso_currency_code: "USD", current: 18, available: 14.35 },
      }));
    if (path === "/item/get")
      return Response.json({
        item: { item_id: g.item, billed_products: [g.kind === "bank" ? "transactions" : "investments"] },
        status: { transactions: { last_successful_update: "2026-12-28T03:00:00-05:00" } },
      });
    if (path === "/accounts/get") return Response.json({ accounts });
    if (path === "/transactions/sync") {
      assert.equal(accounts.length, 1);
      assert.equal(body.options.account_id, accounts[0].account_id);
      return Response.json({
        accounts,
        added: [{ account_id: pinId, transaction_id: "coffee-" + pinId, pending: true,
          name: "Coffee", date: "2026-12-28", amount: 3.65, iso_currency_code: "USD" }],
        modified: [],
        removed: [],
        next_cursor: "next",
        has_more: false,
        transactions_update_status: "HISTORICAL_UPDATE_COMPLETE",
      });
    }
    assert.equal(accounts.length, 1);
    assert.deepEqual(body.options.account_ids, [accounts[0].account_id]);
    if (path === "/investments/holdings/get")
      return Response.json({
        accounts,
        holdings: [
          {
            account_id: pinId,
            security_id: "test-fund",
            quantity: 1e-8,
            institution_price: 12.345678901,
            institution_value: 0.30000000000000004,
            cost_basis: 0.00005,
          },
        ],
        securities: [{ security_id: "test-fund", close_price: 9.123456789 }],
      });
    if (path === "/investments/transactions/get")
      return Response.json({
        accounts,
        investment_transactions: [
          {
            account_id: pinId,
            investment_transaction_id: "test-" + pinId,
            type: "buy",
            quantity: 1.123456789,
            amount: -0.00005,
            price: 2.00000001,
            date: body.end_date,
          },
        ],
        total_investment_transactions: 1,
        securities: [],
      });
    assert.fail(path);
  };
  assert.equal((await send(token, payload)).status, 400);
  assert.equal((await send(proof, { ...payload, owner: other })).status, 409);
  assert.equal((await send(proof, { ...payload, grants: grants.slice(1) })).status, 409);
  assert.equal(calls.length, 0);
  assert.equal((await send(proof, payload)).status, 422);
  assert.equal((await db`select * from vault.secrets`).length, 0);
  changed = false;
  const concurrent = await Promise.all([send(proof, payload), send(proof, payload)]);
  assert.equal(concurrent.filter((r) => r.ok).length, 1);
  assert.equal((await send(proof, payload)).status, 403);
  assert.equal((await db`select * from vault.secrets`).length, 7);
  const status = await (await send(token, { action: "status" })).json();
  assert.equal(status.realm, "production");
  assert.equal(status.connections.length, 6);
  assert.deepEqual(await (await send(otherToken, { action: "status" })).json(), { realm: "sandbox" });
  assert.equal((await send(otherToken, { action: "accounts" })).status, 403);
  assert.equal((await send(proof, { action: "accounts" })).status, 403);
  const report = (bearer) => spending(new Request("https://edge.invalid", {
    method: "POST",
    headers: bearer ? { Authorization: `Bearer ${bearer}` } : {},
  }));
  assert.equal((await report()).status, 401);
  assert.equal((await report(token)).status, 403);
  await db`insert into vault.secrets(name, decrypted_secret) values('fin_spending_owner_v1', ${owner})`;
  assert.equal((await report(otherToken)).status, 403);
  const ownerReport = await report(token);
  assert.equal(ownerReport.status, 200);
  assert.match(ownerReport.headers.get("Cache-Control"), /no-store/);
  const reportBody = await ownerReport.json();
  assert.equal(reportBody.monthlyCents, 185);
  assert.deepEqual(reportBody.connections.map(({ id }) => id).sort(), grants.map(({ id }) => id).sort());
  for (const connection of reportBody.connections) {
    assert.deepEqual(Object.keys(connection).sort(), ["id", "kind", "monthlyCents"]);
  }
  for (const action of ["exchange", "link", "disconnect", "demo"])
    assert.equal((await send(token, { action })).status, 400);
  const accounts = await (await send(token, { action: "accounts" })).json();
  assert.equal(accounts.accounts.length, 8);
  assert.ok(accounts.accounts.every((a) => a.requireExisting));
  assert.deepEqual(
    new Set(accounts.accounts.map((a) => a.id)),
    new Set(grants.flatMap((g) => g.pins.map((p) => p.id))),
  );
  assert.doesNotMatch(JSON.stringify(accounts), /access-production|plaidAccountId|secret/);
  for (const { connection, id } of accounts.accounts) {
    const input = { action: "batch", connection, id, cursor: null };
    assert.equal((await send(otherToken, input)).status, 403);
    assert.equal((await send(token, { ...input, id: randomUUID() })).status, 404);
    const reply = await send(token, input);
    assert.equal(reply.status, 200);
    const batch = await reply.json();
    assert.equal(batch.state, "ready");
    assert.equal(batch.account.id, id);
    if (batch.transactions) {
      assert.equal(batch.feedUpdatedAt, "2026-12-28T08:00:00.000Z");
      assert.equal(batch.account.balance, "18");
      assert.equal(batch.account.available, "14.35");
      assert.equal(batch.transactions[0].pending, true);
      assert.equal(batch.transactions[0].amount, "3.65");
    } else {
      assert.equal(batch.feedUpdatedAt, null);
    }
    if (batch.holdings) {
      const [row] = batch.holdings;
      assert.equal(row.quantity, "0.00000001");
      assert.equal(row.value, "0.3");
      assert.equal(row.institutionPrice, "12.345679");
      assert.equal(row.costBasis, "0.0001");
      assert.equal(row.security.closePrice, "9.123457");
      assert.equal(batch.history.transactions[0].quantity, "1.12345679");
      assert.equal(batch.history.transactions[0].amount, "-0.0001");
    }
  }
  await db`delete from auth.sessions where user_id=${owner}`;
  assert.equal((await report(token)).status, 403);
  assert.equal((await send(token, { action: "accounts" })).status, 401);
  assert.deepEqual([...new Set(calls)].sort(), [
    "/accounts/get",
    "/investments/holdings/get",
    "/investments/transactions/get",
    "/item/get",
    "/transactions/sync",
  ]);
});

test("operator restore refuses a nonempty simulator or a changed revision", async () => {
  const { emptyProfile } = await import("../scripts/ios-transfer.mjs");
  const saved = { version: 1, tables: { profiles: "[{}]", accounts: "[]", transactions: "[]" }, sync: "[]" };
  function verify(data, revision = 1) {
    const row = { revision, payload: JSON.stringify(data) };
    return emptyProfile({ prepare: () => ({ get: () => row }) });
  }
  assert.equal(verify(saved).revision, 1);
  assert.throws(() => verify(saved, 2));
  assert.throws(() => verify({ ...saved, sync: "[{}]" }));
  assert.throws(() => verify({ ...saved, tables: { ...saved.tables, accounts: "[{}]" } }));
  assert.throws(() =>
    verify({
      ...saved,
      tables: { ...saved.tables, profiles: JSON.stringify([{ allocation: { fund: 100 } }]) },
    }),
  );
});
