import { lastDay } from "../src/calendar";
import { PLAID_PRIMARY_CATEGORIES } from "@fin/shared";
/**
 * Live end-to-end check for Phase 10 (Budgets).
 *
 *   connect a sandbox item + sync transactions -> pick a category with known spend
 *   -> set a budget on it -> GET reflects spent/remaining/percentUsed exactly
 *   -> a category with a budget but no spend this month shows spent=0
 *   -> update the limit (upsert) -> delete -> disappears from the list -> purge
 *
 * Run: pnpm --filter @fin/api e2e:budgets   (dev-shell sandbox must be disabled)
 */
import { startSandbox, sandboxFailure } from "./sandbox-context";
import { Prisma } from "@prisma/client";
import { AggregationsService } from "../src/aggregations/aggregations.service";
import { BudgetsService } from "../src/budgets/budgets.service";
import { ItemsService } from "../src/items/items.service";
import { PlaidService } from "../src/plaid/plaid.service";
import { SyncService } from "../src/sync/sync.service";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function checkBudgets(start = startSandbox) {
  const { app, userId, prisma, asUser, close } = await start();
  const plaid = app.get(PlaidService);
  const items = app.get(ItemsService);
  const sync = app.get(SyncService);
  const budgets = app.get(BudgetsService);
  const aggSvc = app.get(AggregationsService);

  const txnCount = () => prisma.transaction.count({ where: { account: { item: { userId } } } });

  try {
    console.log("1) connect a sandbox item + sync transactions…");
    const publicToken = await plaid.sandboxCreatePublicToken();
    const { itemId } = await items.exchangeAndStore(userId, publicToken);
    for (let i = 0; i < 8 && (await txnCount()) === 0; i++) {
      await sync.syncItem(itemId);
      if ((await txnCount()) === 0) await sleep(2500);
    }
    assert((await txnCount()) > 0, "expected synced transactions");

    console.log("2) pick this month's biggest spend category from the raw aggregation…");
    // Sandbox items can arrive without a purchase in the current month.
    const months = await asUser(userId, () => aggSvc.cashFlow(userId));
    const listMonth = months.reverse().find((m) => new Prisma.Decimal(m.outflow).gt(0))?.month;
    assert(listMonth, "expected a month with positive spending");
    const spend = await asUser(userId, () =>
      aggSvc.spendingByCategory(userId, listMonth + "-01", lastDay(listMonth)),
    );
    const top = spend.find(
      (row) =>
        new Prisma.Decimal(row.amount).gt(0) && PLAID_PRIMARY_CATEGORIES.some((c) => c === row.category),
    );
    assert(top, "expected at least one budgetable spending category");
    console.log("3) set a budget on double the actual spend…");
    const limit = new Prisma.Decimal(top.amount).times(2).toFixed(2);
    await asUser(userId, () => budgets.upsert(userId, top.category, limit));

    console.log("4) GET reflects spent/remaining/percentUsed exactly…");
    const list1 = await asUser(userId, () => budgets.list(userId, listMonth));
    const row = list1.budgets.find((b) => b.category === top.category);
    assert(row, "expected the budgeted category in the list");
    assert(
      new Prisma.Decimal(row!.spent).equals(top.amount),
      `spent ${row!.spent} != raw spend ${top.amount}`,
    );
    assert(
      new Prisma.Decimal(row!.remaining).equals(new Prisma.Decimal(limit).minus(top.amount)),
      "remaining should equal limit - spent",
    );
    assert(Math.abs(row!.percentUsed - 50) < 0.01, `expected ~50% used, got ${row!.percentUsed}`);
    console.log(
      `   spent=${row!.spent} remaining=${row!.remaining} percentUsed=${row!.percentUsed.toFixed(2)}%`,
    );

    console.log("5) a budgeted category with zero spend this window shows spent=0…");
    const emptyCategory = PLAID_PRIMARY_CATEGORIES.find((c) => !spend.some((row) => c === row.category));
    assert(emptyCategory, "expected one category with no spending");
    await asUser(userId, () => budgets.upsert(userId, emptyCategory, "100"));
    const list2 = await asUser(userId, () => budgets.list(userId, listMonth));
    const emptyRow = list2.budgets.find((b) => b.category === emptyCategory);
    assert(emptyRow, "expected the zero-spend category in the list");
    assert(Number(emptyRow.spent) === 0, "expected zero spending");

    console.log("6) upsert again (update the limit) — no duplicate row…");
    await asUser(userId, () => budgets.upsert(userId, top.category, "1"));
    const list3 = await asUser(userId, () => budgets.list(userId, listMonth));
    const matching = list3.budgets.filter((b) => b.category === top.category);
    assert(matching.length === 1, `expected exactly one row for ${top.category}, got ${matching.length}`);
    assert(
      matching[0].monthlyLimit === "1",
      `limit should have updated to 1, got ${matching[0].monthlyLimit}`,
    );

    console.log("7) delete both, list is empty…");
    await asUser(userId, () => budgets.remove(userId, top.category));
    await asUser(userId, () => budgets.remove(userId, emptyCategory));
    const list4 = await asUser(userId, () => budgets.list(userId, listMonth));
    assert(list4.budgets.length === 0, "expected an empty budget list after deleting both");

    console.log("8) purge…");
    await items.removeItem(userId, itemId);

    console.log("\nPhase 10 budgets check passed");
  } finally {
    await close();
  }
}

if (require.main === module) checkBudgets().catch(sandboxFailure);
