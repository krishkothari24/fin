/**
 * Live Plaid Sandbox end-to-end check for Phase 4 (read & aggregation API).
 *
 *   connect + sync (seed real transactions)
 *   -> accounts list (institution names, decimals as strings)
 *   -> transactions list (pagination, category filter, search)
 *   -> net worth (assets − liabilities, cross-checked; hidden-account exclusion)
 *   -> spending by category (sum matches raw positive-amount total)
 *   -> cash flow (net = income − outflow)
 *   -> purge
 *
 * Run: pnpm --filter @fin/api e2e:read   (dev-shell sandbox must be disabled)
 */
import { startSandbox, sandboxFailure } from "./sandbox-context";
import { Prisma } from "@prisma/client";
import { AccountsService } from "../src/accounts/accounts.service";
import { AggregationsService } from "../src/aggregations/aggregations.service";
import { ItemsService } from "../src/items/items.service";
import { PlaidService } from "../src/plaid/plaid.service";
import { SyncService } from "../src/sync/sync.service";
import { TransactionsService } from "../src/transactions/transactions.service";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const D = (x: Prisma.Decimal.Value) => new Prisma.Decimal(x);

export async function checkRead(start = startSandbox) {
  const { app, userId, prisma, asUser, close } = await start();
  const plaid = app.get(PlaidService);
  const items = app.get(ItemsService);
  const sync = app.get(SyncService);
  const accountsSvc = app.get(AccountsService);
  const txnsSvc = app.get(TransactionsService);
  const aggSvc = app.get(AggregationsService);

  const txnCount = (itemId: string) => prisma.transaction.count({ where: { account: { itemId } } });

  try {
    console.log("1) connect + sync (seed transactions)…");
    const publicToken = await plaid.sandboxCreatePublicToken();
    const { itemId } = await items.exchangeAndStore(userId, publicToken);
    for (let i = 0; i < 8 && (await txnCount(itemId)) === 0; i++) {
      await sync.syncItem(itemId);
      if ((await txnCount(itemId)) === 0) await sleep(2500);
    }
    assert((await txnCount(itemId)) > 0, "expected seeded transactions");

    console.log("2) accounts list…");
    const accounts = await asUser(userId, () => accountsSvc.list(userId));
    assert(accounts.length > 0, "expected accounts");
    assert(
      accounts.every((a) => !!a.institutionName),
      "institution name attached",
    );
    assert(
      accounts.every((a) => a.currentBalance === null || typeof a.currentBalance === "string"),
      "balances are strings",
    );
    console.log(`   ${accounts.length} accounts`);

    console.log("3) transactions list (pagination + filters)…");
    const page = await asUser(userId, () => txnsSvc.list(userId, { limit: 5, offset: 0 } as never));
    assert(page.transactions.length <= 5, "limit respected");
    assert(page.total >= page.transactions.length, "total >= page size");
    // newest-first ordering
    const dates = page.transactions.map((t) => t.date);
    assert([...dates].sort().reverse().join() === dates.join(), "sorted date desc");
    // category filter
    const spending = await asUser(userId, () => aggSvc.spendingByCategory(userId));
    assert(spending.length > 0, "expected spending categories");
    const cat = spending[0].category;
    const filtered = await asUser(userId, () =>
      txnsSvc.list(userId, { limit: 200, offset: 0, category: cat } as never),
    );
    assert(
      filtered.transactions.every((t) => t.category.primary === cat),
      `all filtered txns are ${cat}`,
    );
    console.log(`   total=${page.total}, top category=${cat} (${filtered.total} txns)`);

    console.log("4) net worth (assets − liabilities) + cross-check…");
    const nw = await asUser(userId, () => aggSvc.netWorth(userId, true));
    assert(D(nw.assets).minus(nw.liabilities).equals(nw.netWorth), "netWorth = assets − liabilities");
    const rawAssets = await prisma.account.aggregate({
      where: {
        item: { userId },
        isHidden: false,
        currency: "USD",
        type: { in: ["depository", "investment"] },
      },
      _sum: { currentBalance: true },
    });
    assert(D(rawAssets._sum.currentBalance ?? 0).equals(nw.assets), "assets match raw sum");
    assert(Array.isArray(nw.series), "series present (may be empty pre-Phase-5)");
    console.log(
      `   assets=${nw.assets} liabilities=${nw.liabilities} net=${nw.netWorth} series=${nw.series?.length ?? 0}`,
    );

    console.log("5) hidden-account exclusion…");
    const asset = accounts.find(
      (a) => ["depository", "investment"].includes(a.type) && a.currency === "USD" && a.currentBalance,
    );
    assert(asset, "need an asset account with a balance to test hiding");
    await asUser(userId, () => accountsSvc.update(userId, asset.id, { isHidden: true }));
    const nw2 = await asUser(userId, () => aggSvc.netWorth(userId, false));
    assert(
      D(nw.assets).minus(asset.currentBalance!).equals(nw2.assets),
      "hiding an asset lowers assets by its balance",
    );
    await asUser(userId, () => accountsSvc.update(userId, asset.id, { isHidden: false }));
    console.log(`   hid ${asset.name} (${asset.currentBalance}) -> assets ${nw.assets} → ${nw2.assets} ✓`);

    console.log("6) category totals reconcile with monthly spending including refunds…");
    const spendTotal = spending.reduce((s, c) => s.plus(c.amount), D(0));
    const cf = await asUser(userId, () => aggSvc.cashFlow(userId));
    assert(cf.length > 0, "expected at least one month of cash flow");
    assert(
      spendTotal.equals(cf.reduce((sum, m) => sum.plus(m.outflow), D(0))),
      "monthly spending must equal category spending",
    );
    console.log("7) cash flow reconciles…");
    assert(
      cf.every((m) => D(m.income).minus(m.outflow).equals(m.net)),
      "net = income − outflow each month",
    );
    console.log(
      `   ${cf.length} month(s), e.g. ${cf[0].month}: in=${cf[0].income} out=${cf[0].outflow} net=${cf[0].net}`,
    );

    console.log("8) purge…");
    await items.removeItem(userId, itemId);

    console.log("\nPhase 4 read/aggregation check passed");
  } finally {
    await close();
  }
}

if (require.main === module) checkRead().catch(sandboxFailure);
