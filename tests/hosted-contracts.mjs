// Exercise the hosted auth and bank boundaries in a disposable stack. The
// synthetic issuer and provider live in this process. No live tokens or keys.
import { strict as assert } from "node:assert";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";

assert.equal(process.env.NODE_ENV, "test");
const home = process.env.FIN_LOCAL_DIR;
assert.match(home, /\/fin-test-[a-zA-Z0-9]+$/);
const expected =
  "postgresql://fin_owner:" +
  readFileSync(resolve(home, "db-key"), "utf8").trim() +
  "@127.0.0.1:55440/postgres";
if (process.env.DIRECT_URL !== expected)
  throw Error("Synthetic tests require the isolated PostgreSQL instance.");
const api = createRequire(new URL("../apps/api/package.json", import.meta.url));
const { generateKeyPair, exportJWK, SignJWT } = api("jose");
const { SupabaseJwtGuard } = api("./dist/auth/supabase-jwt.guard");
const { SnapshotService } = api("./dist/sync/snapshot.service");
const { SyncService } = api("./dist/sync/sync.service");
const { InvestmentsSyncService } = api("./dist/investments/investments-sync.service");
const { InvestmentsService } = api("./dist/investments/investments.service");
const { PrismaOwnerService } = api("./dist/prisma/prisma-owner.service");
const { PrismaService } = api("./dist/prisma/prisma.service");
const { CryptoService } = api("./dist/crypto/crypto.service");
const { AggregationsService } = api("./dist/aggregations/aggregations.service");

async function testSignedWebhook() {
  const { WebhookVerificationService } = api("./dist/sync/webhook-verification.service");
  const { PlaidWebhookController } = api("./dist/sync/plaid-webhook.controller");
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const now = Math.floor(Date.now() / 1000);
  const kid = randomUUID();
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid,
    alg: "ES256",
    use: "sig",
    created_at: now - 60,
    expired_at: null,
  };
  const payload = {
    item_id: "test",
    webhook_type: "TRANSACTIONS",
    webhook_code: "SYNC_UPDATES_AVAILABLE",
    other: "sensitive",
  };
  const body = Buffer.from(JSON.stringify(payload));
  const digest = createHash("sha256").update(body).digest("hex");
  const signed = (ts) =>
    new SignJWT({ request_body_sha256: digest })
      .setIssuedAt(ts)
      .setProtectedHeader({ alg: "ES256", kid })
      .sign(privateKey);
  const token = await signed(now);
  let keyLoads = 0;
  const verifier = new WebhookVerificationService({
    getWebhookVerificationKey: async (id) => {
      keyLoads++;
      assert.equal(id, kid);
      return jwk;
    },
  });
  const events = [],
    jobs = [];
  const controller = new PlaidWebhookController(
    verifier,
    { enqueueSync: async (id) => jobs.push(id) },
    {
      plaidItem: {
        findUnique: async ({ where }) =>
          where.plaidItemId === "test" && where.source === "plaid" ? { id: "local-item" } : null,
      },
      webhookEvent: { create: async ({ data }) => events.push(data) },
    },
  );
  assert.deepEqual(await controller.handle({ rawBody: body }, token, payload), { ok: true });
  assert.deepEqual(
    await controller.handle({ rawBody: Buffer.concat([body, Buffer.from(" ")]) }, token, payload),
    { ok: false },
  );
  assert.deepEqual(await controller.handle({ rawBody: body }, await signed(now - 360), payload), {
    ok: false,
  });
  assert.equal(keyLoads, 1);
  assert.deepEqual(jobs, ["local-item"]);
  assert.equal(events.length, 1);
  assert.equal(JSON.stringify(events).includes("sensitive"), false);
  const expired = new WebhookVerificationService({
    getWebhookVerificationKey: async () => ({ ...jwk, expired_at: now - 10 }),
  });
  assert.equal(await expired.verify(token, body), false);
  const down = new WebhookVerificationService({
    getWebhookVerificationKey: async () => {
      throw new Error("provider unreachable");
    },
  });
  await assert.rejects(down.verify(token, body), (e) => e.getStatus() === 503);
  console.log(
    "Verified signed Plaid webhook, raw payload, freshness, key expiry, retry and sanitized audit event.",
  );
}
async function testIdentity() {
  const { privateKey, publicKey } = await generateKeyPair("ES256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "fixture", alg: "ES256", use: "sig" };
  const issuer = createServer((req, res) => {
    if (req.url !== "/auth/v1/.well-known/jwks.json") {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  issuer.listen(0, "127.0.0.1");
  await once(issuer, "listening");
  const url = "http://127.0.0.1:" + issuer.address().port;
  const guard = new SupabaseJwtGuard(
    { get: (k) => (k === "SUPABASE_URL" ? url : k === "FIN_MEMBER_IDS" ? user : undefined) },
    { getAllAndOverride: () => false },
  );
  const user = randomUUID();
  async function verify(
    iss = url + "/auth/v1",
    aud = "authenticated",
    expiry = "5 min",
    sub = user,
    aal = "aal2",
    role = "authenticated",
  ) {
    const jwt = new SignJWT({ sub, aal, role })
      .setIssuer(iss)
      .setAudience(aud)
      .setProtectedHeader({ alg: "ES256", kid: "fixture" });
    if (expiry !== null) jwt.setExpirationTime(expiry);
    const token = await jwt.sign(privateKey);
    const req = { headers: { authorization: "Bearer " + token } };
    const context = { getHandler() {}, getClass() {}, switchToHttp: () => ({ getRequest: () => req }) };
    await guard.canActivate(context);
    return req.user.id;
  }
  try {
    assert.equal(await verify(), user);
    await assert.rejects(verify(undefined, undefined, undefined, randomUUID()), /Invalid or expired/);
    await assert.rejects(verify(undefined, undefined, undefined, user, "aal1"), /Invalid or expired/);
    await assert.rejects(
      verify(undefined, undefined, undefined, user, "aal2", "service_role"),
      /Invalid or expired/,
    );
    await assert.rejects(verify(url + "/wrong"), /Invalid or expired/);
    await assert.rejects(verify(undefined, "anon"), /Invalid or expired/);
    await assert.rejects(verify(undefined, undefined, 1), /Invalid or expired/);
    await assert.rejects(verify(undefined, undefined, null), /Invalid or expired/);
    await assert.rejects(verify(undefined, undefined, "5 min", "invalid-user"), /Invalid or expired/);
  } finally {
    issuer.close();
    issuer.closeAllConnections();
  }
  console.log("Verified signed JWT, issuer, audience and expiration against a temporary JWKS endpoint.");
}

async function testBank() {
  const owner = new PrismaOwnerService();
  const runtime = new PrismaService();
  const crypto = new CryptoService({ get: (key) => process.env[key] });
  const userId = randomUUID(),
    other = randomUUID(),
    symbolId = randomUUID();
  try {
    const [dir] = await owner.$queryRawUnsafe("SHOW data_directory");
    assert.equal(realpathSync(dir.data_directory), realpathSync(resolve(home, "postgres")));
    const make = async (user, kind) => {
      const account_id = randomUUID();
      await owner.profile.create({ data: { id: user } });
      const item = await owner.plaidItem.create({
        data: {
          userId: user,
          plaidItemId: randomUUID(),
          accessTokenCiphertext: crypto.encrypt("fake-access"),
          accounts: { create: { name: "My name", type: kind, plaidAccountId: account_id } },
        },
        include: { accounts: true },
      });
      return { itemId: item.id, id: item.accounts[0].id, account_id };
    };
    const primary = await make(userId, "depository");
    const secondary = await make(other, "investment");
    const account = {
      account_id: primary.account_id,
      type: "depository",
      name: "Original",
      balances: { current: 350, iso_currency_code: "USD" },
    };
    const pending = {
      account_id: primary.account_id,
      transaction_id: randomUUID(),
      name: "Bakery",
      amount: 4,
      date: "2025-04-17",
      iso_currency_code: "USD",
      pending: true,
    };
    const unrelated = await owner.transaction.create({
      data: {
        accountId: secondary.id,
        plaidTransactionId: randomUUID(),
        name: "Other",
        amount: 1,
        date: new Date("2025-04-17"),
      },
    });
    const page = {
      added: [],
      removed: [],
      modified: [],
      accounts: [account],
      has_more: false,
      next_cursor: "one",
    };
    const read = async (user) => runtime.withUserContext(user, () => runtime.transaction.findMany());
    const sync = (fn) => new SyncService(owner, { transactionsSync: fn }, crypto).syncItem(primary.itemId);
    let attempts = 0;
    const cursors = [];
    await sync(async (token, cursor) => {
      assert.equal(token, "fake-access");
      cursors.push(cursor);
      if (cursor === undefined) return { ...page, has_more: true, added: [pending] };
      if (attempts++ === 0)
        throw { response: { data: { error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" } } };
      return { ...page, next_cursor: "two", removed: [{ transaction_id: unrelated.plaidTransactionId }] };
    });
    assert.deepEqual(cursors, [undefined, "one", undefined, "one"]);
    assert.equal((await read(other)).length, 1);
    assert.equal((await read(userId)).length, 1);
    const snapshots = await runtime.withUserContext(userId, () => runtime.balanceSnapshot.findMany());
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0].current.toString(), "350");
    const nightly = new SnapshotService(owner);
    await owner.balanceSnapshot.delete({ where: { id: snapshots[0].id } });
    assert.ok((await nightly.snapshotAllBalances()).accounts > 0);
    assert.equal((await nightly.snapshotAllBalances()).accounts, 0);
    const restored = await runtime.withUserContext(userId, () => runtime.balanceSnapshot.findMany());
    assert.equal(restored.length, 1);
    assert.equal(restored[0].current.toString(), "350");
    assert.equal(await runtime.withUserContext(other, () => runtime.balanceSnapshot.count()), 0);
    await runtime.withUserContext(userId, () =>
      runtime.merchantRule.create({
        data: { accountId: primary.id, merchant: "Bakery", category: "FOOD_AND_DRINK" },
      }),
    );
    assert.equal(await runtime.withUserContext(other, () => runtime.merchantRule.count()), 0);
    await assert.rejects(
      runtime.withUserContext(other, () =>
        runtime.merchantRule.create({
          data: { accountId: primary.id, merchant: "Cafe", category: "FOOD_AND_DRINK" },
        }),
      ),
    );
    assert.equal(await runtime.account.count(), 0);
    assert.equal((await owner.account.findUniqueOrThrow({ where: { id: primary.id } })).name, "My name");
    const [original] = await read(userId);
    await runtime.withUserContext(userId, () =>
      runtime.transactionDetail.create({ data: { transactionId: original.id, note: "keep this" } }),
    );
    const posted = {
      ...pending,
      pending: false,
      transaction_id: randomUUID(),
      pending_transaction_id: pending.transaction_id,
      date: "2025-04-18",
    };
    await assert.rejects(
      sync(async (_token, cursor) => {
        if (cursor === "two")
          return {
            ...page,
            added: [posted],
            removed: [{ transaction_id: pending.transaction_id }],
            has_more: true,
            next_cursor: "partial",
          };
        throw Error("temporary outage");
      }),
      /sync failed/,
    );
    assert.equal((await read(userId))[0].pending, true);
    assert.equal(
      (await owner.plaidItem.findUniqueOrThrow({ where: { id: primary.itemId } })).transactionsCursor,
      "two",
    );
    const finish = () =>
      sync(async () => ({
        ...page,
        added: [posted],
        removed: [{ transaction_id: pending.transaction_id }],
        next_cursor: "three",
      }));
    await Promise.all([finish(), finish()]);
    const [row] = await read(userId);
    assert.equal(row.id, original.id);
    assert.equal(row.pending, false);
    assert.equal(
      (await owner.transactionDetail.findUniqueOrThrow({ where: { transactionId: row.id } })).note,
      "keep this",
    );
    const summary = await runtime.withUserContext(userId, () =>
      new AggregationsService(runtime).review(userId, "2025-04"),
    );
    assert.equal(Number(summary.current.outflow), 4);
    await assert.rejects(
      sync(async () => ({ ...page, modified: [{ ...posted, account_id: "missing" }], next_cursor: "bad" })),
      /sync failed/,
    );
    assert.equal(
      (await owner.plaidItem.findUniqueOrThrow({ where: { id: primary.itemId } })).transactionsCursor,
      "three",
    );
    const brokerage = {
      ...account,
      account_id: secondary.account_id,
      type: "investment",
      subtype: "brokerage",
    };
    const security = {
      security_id: symbolId,
      ticker_symbol: "XYZ",
      name: "Synthetic",
      type: "equity",
      iso_currency_code: "USD",
    };
    const holding = {
      security_id: symbolId,
      account_id: secondary.account_id,
      quantity: 2,
      institution_price: 12,
      institution_price_as_of: "2025-01-02",
      institution_value: 24,
      cost_basis: 26,
      iso_currency_code: "USD",
      tax_lots: [
        {
          quantity: 2,
          position_type: "LONG",
          original_purchase_datetime: "2022-03-01T11:20:00Z",
          cost_basis: 26,
          current_value: 24,
        },
      ],
    };
    const market = {
      investmentsHoldings: async () => ({
        accounts: [brokerage],
        securities: [security],
        holdings: [holding],
      }),
      investmentsTransactions: async () => ({
        accounts: [brokerage],
        securities: [security],
        investment_transactions: [],
        total_investment_transactions: 0,
      }),
    };
    const investments = new InvestmentsSyncService(owner, market, crypto);
    await investments.syncItem(secondary.itemId);
    const [h] = await runtime.withUserContext(other, () => runtime.holding.findMany());
    assert.equal(h.taxLots[0].basis, "26");
    assert.equal(h.institutionValue.toString(), "24");
    assert.equal(await runtime.withUserContext(userId, () => runtime.holding.count()), 0);
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const flow = {
      date: day,
      account_id: secondary.account_id,
      investment_transaction_id: randomUUID(),
      iso_currency_code: "USD",
      type: "cash",
      subtype: "deposit",
      name: "Deposit",
      amount: -125.35,
    };
    const dividend = {
      ...flow,
      security_id: symbolId,
      investment_transaction_id: randomUUID(),
      amount: null,
      subtype: "dividend",
      name: "Incomplete dividend",
    };
    let activity = [flow, dividend];
    const pages = async (_access, _start, _end, offset) => ({
      accounts: [brokerage],
      securities: [security],
      investment_transactions: activity.slice(offset, offset + 1),
      total_investment_transactions: activity.length,
    });
    market.investmentsTransactions = pages;
    const service = new InvestmentsService(runtime);
    const query = () =>
      runtime.withUserContext(other, () =>
        service.listInvestmentTransactions(other, { offset: 0, limit: 30 }),
      );
    const returns = () => runtime.withUserContext(other, () => service.performance(other, day, day));
    await investments.syncItem(secondary.itemId);
    const events = await query();
    assert.equal(events.total, 2);
    assert.equal(events.transactions.find((t) => t.name === dividend.name).amount, null);
    const flowId = events.transactions.find((t) => t.name === flow.name).id;
    assert.equal((await returns()).netFunding, "125.35");
    assert.equal(await runtime.withUserContext(userId, () => runtime.investmentTransaction.count()), 0);
    // A missing second page or a repeated provider identifier must never publish
    // a changed account, holding or activity from the first page.
    const fresh = (value, units = 2) => ({
      accounts: [{ ...brokerage, balances: { ...brokerage.balances, current: value } }],
      securities: [security],
      holdings: [{ ...holding, institution_value: value, quantity: units }],
    });
    market.investmentsHoldings = async () => fresh(100);
    market.investmentsTransactions = async (...args) => {
      const page = await pages(...args);
      return args[3] ? { ...page, investment_transactions: [] } : page;
    };
    await assert.rejects(investments.syncItem(secondary.itemId), /pagination/);
    market.investmentsTransactions = pages;
    activity = [flow, flow];
    await assert.rejects(investments.syncItem(secondary.itemId), /Duplicate/);
    const positions = () => runtime.withUserContext(other, () => service.listHoldings(other));
    assert.equal((await positions()).totals.value, "24");
    assert.equal((await query()).total, 2);

    // A provider collision with another profile must roll back all writes,
    // including old records being marked absent by a complete replacement.
    const foreignId = randomUUID();
    await owner.investmentTransaction.create({
      data: {
        accountId: primary.id,
        date: new Date(day),
        name: "Private",
        amount: -655,
        type: "cash",
        subtype: "deposit",
        plaidInvestmentTransactionId: foreignId,
      },
    });
    activity = [{ ...flow, investment_transaction_id: foreignId }];
    await assert.rejects(investments.syncItem(secondary.itemId), /scope mismatch/);
    assert.equal((await positions()).totals.value, "24");
    assert.equal((await query()).total, 2);
    assert.equal(
      (await runtime.withUserContext(userId, () => runtime.investmentTransaction.findFirst())).name,
      "Private",
    );

    // A complete response can remove an event and later restore that link.
    activity = [dividend];
    market.investmentsHoldings = async () => fresh(25, null);
    await investments.syncItem(secondary.itemId);
    assert.equal((await query()).total, 1);
    assert.equal((await returns()).fundingCount, 0);
    assert.equal((await positions()).holdings[0].quantity, null);
    assert.equal((await positions()).totals.excluded, 1);
    assert.equal((await runtime.withUserContext(other, () => service.review(other))).excluded, 1);
    activity = [{ ...flow, amount: null }, dividend];
    await investments.syncItem(secondary.itemId);
    assert.equal((await query()).transactions.find((t) => t.id === flowId).amount, null);
    assert.equal((await returns()).unknownCount, 1);

    // Finish a slower request after the new refresh. Only the latest complete
    // payload can become visible.
    let signal, release;
    const started = new Promise((done) => {
      signal = done;
    });
    const delayed = new Promise((done) => {
      release = done;
    });
    market.investmentsHoldings = async () => {
      signal();
      await delayed;
      return fresh(15);
    };
    const slow = investments.syncItem(secondary.itemId);
    await started;
    activity = [flow];
    market.investmentsHoldings = async () => fresh(75);
    try {
      await investments.syncItem(secondary.itemId);
    } finally {
      release();
    }
    assert.equal((await slow).skipped, "superseded");
    assert.equal((await positions()).totals.value, "75");
    assert.equal((await query()).transactions[0].id, flowId);
    assert.equal((await returns()).netFunding, "125.35");
    assert.equal(
      (await owner.account.findUnique({ where: { id: secondary.id } })).currentBalance.toString(),
      "75",
    );
    market.investmentsHoldings = async () => ({
      accounts: [brokerage],
      securities: [],
      holdings: [{ ...holding, security_id: randomUUID() }],
    });
    await assert.rejects(investments.syncItem(secondary.itemId));
    assert.equal(await runtime.withUserContext(other, () => runtime.holding.count()), 1);
    console.log(
      "Verified simulated bank pagination, pending settlement, rollback, cross-user isolation and atomic brokerage refreshes with removals and stale responses in PostgreSQL.",
    );
  } finally {
    await owner.profile.deleteMany({ where: { id: { in: [userId, other] } } });
    await owner.security.deleteMany({ where: { plaidSecurityId: symbolId } });
    await owner.$disconnect();
    await runtime.onModuleDestroy();
  }
}
await testIdentity();
await testSignedWebhook();
await testBank();
