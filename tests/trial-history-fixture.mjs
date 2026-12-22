import { strict as assert } from "node:assert";
import { expect } from "@playwright/test";
import { summary } from "../scripts/trial-history.mjs";
import { checkWellsPdf } from "./wells-statement-fixture.mjs";
import { checkOfflineCard, makeTestCard } from "./card-db-fixture.mjs";
import { checkOfflineWells } from "./wells-db-fixture.mjs";
import { checkCoverageAndTransfers } from "./coverage-transfer-fixture.mjs";

// Called only after synthetic accounts have been linked in --trial-check.
export async function checkHistory({
  api,
  app,
  db,
  sdk,
  byAccess,
  request,
  page,
  credit,
  pair,
  savedCursors,
  mixed,
}) {
  const { TrialHistoryService } = api("./dist/sync/trial-history.service");
  const { PrismaService } = api("./dist/prisma/prisma.service");
  const { historyWindow, plusDays } = api("./dist/calendar");
  const { start, end } = historyWindow();
  const service = app.get(TrialHistoryService);
  const runtime = app.get(PrismaService);
  const oldCursor = await savedCursors();
  const item = await db.plaidItem.findUniqueOrThrow({ where: { id: credit.id } });
  assert.equal(item.transactionsDaysRequested, 730);
  const balances = () =>
    db.account.findMany({
      orderBy: { id: "asc" },
      select: { id: true, currentBalance: true, updatedAt: true },
    });
  const before = await balances();
  const snapshot = () => db.holding.findMany({ orderBy: { id: "asc" } });
  const positions = await snapshot();
  const initial = await db.plaidItem.findUniqueOrThrow({ where: { id: pair.id } });
  // Simulate the original trial bank connection without relinking it.
  await runtime.withUserContext(credit.userId, () =>
    runtime.plaidItem.update({
      where: { id: credit.id },
      data: { transactionsDaysRequested: null },
    }),
  );
  const original = {
    transactionsSync: sdk.transactionsSync,
    investmentsTransactionsGet: sdk.investmentsTransactionsGet,
  };
  const checks = [];
  let broken = true;
  let supersede = false;
  let calls = 0;
  try {
    sdk.investmentsTransactionsGet = async ({ access_token, start_date, end_date, options }) => {
      const accounts = byAccess.get(access_token).selected;
      calls++;
      checks.push(
        start_date === start &&
          end_date === end &&
          options.count === 500 &&
          accounts
            .map((a) => a.account_id)
            .sort()
            .join() === options.account_ids.slice().sort().join(),
      );
      const a = accounts[options.offset];
      if (supersede && options.offset === 1) {
        // A regular refresh won the race between the first and last page.
        await db.plaidItem.update({
          where: { id: pair.id },
          data: { investmentSyncVersion: { increment: 1 } },
        });
      }
      return {
        data: {
          accounts: accounts.map((a) => ({ ...a, balances: { ...a.balances, current: 999 } })),
          securities: [
            { security_id: "security", name: "Historical quote", close_price: 999 },
            { security_id: "old-only", name: "Sold security" },
          ],
          total_investment_transactions: accounts.length,
          investment_transactions: [
            {
              account_id: broken && !supersede && options.offset ? "unapproved" : a.account_id,
              investment_transaction_id: "historic-" + a.account_id,
              security_id: options.offset ? "old-only" : "security",
              type: "buy",
              amount: 7,
              date: start,
              iso_currency_code: "USD",
            },
          ],
        },
      };
    };
    sdk.transactionsSync = async ({ access_token, options, cursor }) => {
      calls++;
      const accounts = byAccess.get(access_token).selected;
      const a = accounts.find((p) => p.account_id === options.account_id);
      checks.push(!!a && (cursor === undefined || cursor === "history-next"));
      const row = {
        account_id: a.account_id,
        date: plusDays(end, -14),
        amount: 23,
        pending: false,
        name: "Synthetic history",
        transaction_id: "older-" + a.account_id,
        iso_currency_code: "USD",
      };
      return {
        data: {
          accounts: [a],
          transactions_update_status:
            broken && a === accounts.at(-1) ? "INITIAL_UPDATE_COMPLETE" : "HISTORICAL_UPDATE_COMPLETE",
          added: cursor
            ? []
            : [
                row,
                { ...row, transaction_id: "entry-" + a.account_id, amount: 998 },
                { ...row, transaction_id: "pending-" + a.account_id, pending: true },
                { ...row, transaction_id: "old-" + a.account_id, date: plusDays(start, -1) },
                { ...row, transaction_id: "void-" + a.account_id },
              ],
          modified: cursor ? [{ ...row, amount: 24 }] : [],
          removed: cursor ? [{ transaction_id: "void-" + a.account_id }] : [],
          next_cursor: cursor ? "never-publish-me" : "history-next",
          has_more: !cursor,
        },
      };
    };
    const plan = summary(await service.run(false));
    assert.equal(calls, 0);
    assert.equal(plan.state, "preview");
    assert.equal(plan.limited, 2);
    assert.equal(plan.bank.accounts, 2);
    assert.equal(plan.investments.accounts, 2);
    const cancelled = service.run(true, () => calls > 0);
    assert.deepEqual(await service.run(true), { state: "busy" });
    assert.deepEqual(await cancelled, { state: "interrupted" });
    assert.equal(calls, 1);
    assert.equal(await db.investmentTransaction.count(), 2);
    const partial = summary(await service.run(true));
    assert.equal(partial.failed, 1);
    assert.equal(partial.waiting, 1);
    assert.equal(partial.checked, 0);
    assert.equal(await db.transaction.count(), 2);
    assert.equal(await db.investmentTransaction.count(), 2);
    supersede = true;
    const stale = summary(await service.run(true));
    assert.equal(stale.checked, 0);
    assert.equal(stale.failed, 1);
    assert.equal(stale.waiting, 1);
    assert.equal(await db.investmentTransaction.count(), 2);
    assert.equal(await db.transaction.count(), 2);
    supersede = false;
    broken = false;
    const report = summary(await service.run(true));
    assert.equal(report.checked, 2);
    assert.equal(report.bank.added, 2);
    assert.equal(report.investments.added, 2);
    assert.equal(report.investments.earliest, start);
    assert.equal(report.bank.earliest, plusDays(end, -14));
    assert.equal(report.bank.rows, 4);
    assert.equal(report.investments.rows, 4);
    const repeat = summary(await service.run(true));
    assert.equal(repeat.checked, 2);
    assert.equal(repeat.bank.added + repeat.investments.added, 0);
    assert.ok(checks.length && checks.every(Boolean));
    assert.equal(await db.investmentTransaction.count(), 4);
    assert.equal(await db.transaction.count(), 4);
    assert.equal(await db.transaction.count({ where: { amount: 24 } }), 2);
    assert.equal(await db.transaction.count({ where: { amount: 998 } }), 0);
    assert.equal(await db.security.count({ where: { closePrice: 999 } }), 0);
    assert.equal(await db.security.count({ where: { plaidSecurityId: "old-only" } }), 1);
    assert.equal(
      (await db.plaidItem.findUniqueOrThrow({ where: { id: pair.id } })).investmentSyncVersion,
      initial.investmentSyncVersion + 1,
    );
    assert.equal(await savedCursors(), oldCursor);
    assert.deepEqual(await balances(), before);
    assert.deepEqual(await snapshot(), positions);
    assert.ok(!JSON.stringify(report).includes("Synthetic"));
    console.log(
      "Verified 24-month history, multipage replay, cancellation, concurrent refresh, partial failure and idempotent reruns.",
    );
  } finally {
    Object.assign(sdk, original);
  }

  const linked = await db.account.findUniqueOrThrow({ where: { plaidAccountId: mixed[1].account_id } });
  const path = "/imports/" + linked.id + "/history";
  // Keep this CSV separate from the April/May statement fixtures year-round.
  const exportDate = Number(end.slice(0, 4)) - 1 + "-07-12";
  const csv = [
    "Date,Description,Amount,ID",
    exportDate + ",Library,-9.50,abc",
    exportDate + ",Library,-9.50,def",
    plusDays(start, -1) + ",Too old,-11,early",
    plusDays(end, -5) + ",Inside Plaid,-12,new",
  ].join("\n");
  const body = { kind: "transactions", csv };
  assert.equal((await request(path, { ...body, adjustBalance: true })).status, 400);
  assert.equal(
    (
      await request(path, {
        ...body,
        csv: "Date,Description,Amount,Status\n" + exportDate + ",Store,-1,Pending",
      })
    ).status,
    400,
  );
  assert.equal((await request(path, { ...body, kind: "balances" })).status, 400);
  const investment = await db.account.findFirstOrThrow({ where: { itemId: pair.id } });
  assert.equal((await request("/imports/" + investment.id + "/history", body)).status, 404);
  assert.equal((await request("/imports/" + linked.id, body)).status, 404);
  const preview = await (await request(path, body)).json();
  assert.equal(preview.changes, 2);
  assert.equal(preview.history.outside, 2);
  assert.equal(
    (await request(path, { ...body, confirmation: preview.confirmation, expensesPositive: true })).status,
    409,
  );
  assert.equal(await db.transaction.count(), 4);
  await page.getByRole("button", { name: "Add history for " + linked.name }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Balance history")).toHaveCount(1);
  await checkWellsPdf(page, dialog, end);
  await dialog.getByLabel("Choose Wells Fargo PDFs or a CSV, OFX or QFX file").setInputFiles({
    name: "history.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await dialog.getByRole("button", { name: "Preview import" }).click();
  await expect(dialog.getByText(/2 of 4 rows/)).toBeVisible();
  await expect(dialog.getByText(/Skipped 2 outside/)).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Import rows" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await confirm.click();
  await expect(dialog.getByText("2 rows imported")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  assert.equal((await request(path, { ...body, confirmation: preview.confirmation })).status, 409);
  assert.equal((await (await request(path, body)).json()).duplicates, 2);
  const overlap = await (
    await request(path, { ...body, csv: "Date,Description,Amount\n" + exportDate + ",Different,-9.50" })
  ).json();
  assert.equal(overlap.changes, 0);
  assert.equal(overlap.history.overlap, 1);
  assert.equal(await db.transaction.count(), 6);
  assert.equal(await db.transaction.count({ where: { accountId: linked.id, amount: 9.5 } }), 2);
  const asOf = plusDays(end, -100);
  const closeCsv = "Date,Balance\n" + asOf + ",490.75\n" + plusDays(start, -1) + ",25";
  const closes = "/imports/" + investment.id + "/history";
  await page.getByRole("button", { name: "Add history for " + investment.name }).click();
  await expect(dialog.getByText(/actual daily or monthly closing balances/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Transactions" })).toHaveCount(0);
  await dialog.getByLabel("Choose a CSV file").setInputFiles({
    name: "history.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(closeCsv),
  });
  await dialog.getByRole("button", { name: "Preview import" }).click();
  await expect(dialog.getByText(/1 of 2 rows/)).toBeVisible();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Import balances" }).click();
  await expect(dialog.getByText("1 row imported")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  const conflict = await (
    await request(closes, { kind: "balances", csv: closeCsv.replace("490.75", "555") })
  ).json();
  assert.equal(conflict.changes, 0);
  assert.equal(conflict.history.overlap, 1);
  const closing = await db.balanceSnapshot.findUniqueOrThrow({
    where: { accountId_date: { accountId: investment.id, date: new Date(asOf) } },
  });
  assert.equal(closing.current.toString(), "490.75");
  const card = await makeTestCard(runtime, credit.userId);
  await checkCoverageAndTransfers({
    api,
    app,
    runtime,
    userId: credit.userId,
    request,
    page,
    linked,
    investment,
    savings: await db.account.findUniqueOrThrow({ where: { plaidAccountId: mixed[2].account_id } }),
  });
  await checkOfflineCard({
    card,
    page,
    api,
    runtime,
    userId: credit.userId,
    year: Number(end.slice(0, 4)) - 1,
    request,
    linked,
  });
  await checkOfflineWells(api, runtime, credit.userId, Number(end.slice(0, 4)) - 1);
  assert.deepEqual(await snapshot(), positions);
  assert.equal(await savedCursors(), oldCursor);
  assert.deepEqual(await balances(), before);
  assert.equal(
    (await db.plaidItem.findUniqueOrThrow({ where: { id: credit.id } })).lastSyncedAt.getTime(),
    item.lastSyncedAt.getTime(),
  );
  console.log(
    "Verified linked activity and closing balances, protected snapshots, date bounds, stale previews and overlap handling.",
  );
}
