import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readCapitalOneBatch } from "../scripts/statement-batch.mjs";
import { cardPdf, cardCsv } from "./card-fixture.mjs";

export async function makeTestCard(runtime, userId) {
  return runtime.withUserContext(userId, async () => {
    const item = await runtime.plaidItem.create({
      data: {
        userId,
        plaidItemId: randomUUID(),
        institutionName: "Capital One",
        accessTokenCiphertext: "fixture",
        institutionId: randomUUID(),
        transactionsDaysRequested: 30,
        lastSyncedAt: new Date(),
        syncProgress: { transactions: { state: "current", checkedAt: new Date().toISOString() } },
      },
    });
    return runtime.account.create({
      data: {
        name: "Synthetic card",
        plaidAccountId: randomUUID(),
        itemId: item.id,
        mask: "1234",
        type: "credit",
        subtype: "credit card",
        currentBalance: "85.75",
      },
    });
  });
}

// Only called inside the isolated encrypted trial test. Exercise both the
// local API preview and the offline command against the same disposable card.
export async function checkOfflineCard({ api, runtime, userId, year, request, linked, card, page }) {
  const { importStatementBatch } = api("./dist/local/statement-import");
  const scoped = (fn) => runtime.withUserContext(userId, fn);
  const files = [cardPdf(year, { second: true }), cardCsv(year), cardPdf(year)].map((f) => {
    const path = join(process.env.FIN_LOCAL_DIR, f.name);
    writeFileSync(path, f.buffer, { flag: "wx", mode: 0o600 });
    return path;
  });
  let batch, only;
  try {
    batch = await readCapitalOneBatch(files);
    only = await readCapitalOneBatch([files[0], files[2]]);
  } finally {
    files.forEach((file) => rmSync(file));
  }
  const run = (input, apply = false, fillCloses = true) =>
    importStatementBatch(runtime, userId, input, { apply, fillCloses });
  assert.equal((await run([{ ...batch[0], suffix: "8888" }], true))[0].status, "unmatched");
  const [job] = batch;
  const { id, itemId } = card;
  try {
    const initial = await scoped(() => runtime.balanceSnapshot.findMany({ where: { accountId: id } }));
    assert.equal(initial.length, 1);
    const path = "/imports/" + id + "/history";
    const body = {
      kind: "transactions",
      csv: job.csv,
      cardStatements: job.periods.map((p, i) => ({ ...p, ...job.closes[i] })),
      fillCloses: true,
    };
    await page.getByRole("button", { name: "Add history for " + card.name }).click();
    const dialog = page.getByRole("dialog");
    const input = dialog.getByLabel("Choose Capital One PDFs and an optional CSV");
    const show = dialog.getByRole("button", { name: "Preview import" });
    await input.setInputFiles(cardPdf(year, { suffix: "7777" }));
    await expect(dialog.getByRole("alert")).toContainText("card endings");
    await expect(show).toBeDisabled();
    await input.setInputFiles(cardCsv(year, { suffix: "7777" }));
    await expect(dialog.getByRole("alert")).toContainText("ending digits differ");
    await input.setInputFiles([cardPdf(year), cardCsv(year), cardPdf(year, { second: true })]);
    await expect(dialog.getByText(/3 in both sources counted once/)).toBeVisible();
    await show.click();
    await expect(dialog.getByText(/10\s*To add/)).toBeVisible();
    await expect(dialog.getByText("Already in Fin", { exact: false })).toContainText("0");
    await expect(dialog.getByText(/2 new statement balances/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Import transactions and balances" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    const first = await request(path, body);
    assert.equal(first.status, 201);
    const preview = await first.json();
    assert.deepEqual([preview.changes, preview.closes.changes, preview.history.addedDays], [10, 2, 62]);
    assert.equal((await request("/imports/" + linked.id + "/history", body)).status, 400);
    assert.equal(
      (await request(path, { ...body, fillCloses: false, confirmation: preview.confirmation })).status,
      409,
    );
    assert.equal((await request(path, { ...body, csv: body.csv.replace("5.00,", "5.01,") })).status, 400);
    assert.equal((await request(path, { ...body, periods: job.periods })).status, 400);
    const unbalanced = structuredClone(batch);
    unbalanced[0].closes[1].closing++;
    await assert.rejects(run(unbalanced, true));
    const before = await run(batch);
    assert.deepEqual([before[0].eligible, before[0].balances.missing.length], [10, 2]);
    const [saved] = await run(batch, true);
    assert.deepEqual(
      [saved.status, saved.added, saved.balances.added, saved.missing],
      ["verified", 10, 2, 0],
    );
    assert.equal((await request(path, { ...body, confirmation: preview.confirmation })).status, 409);
    const [repeat] = await run(only, true);
    assert.deepEqual(
      [repeat.added, repeat.alreadyImported, repeat.balances.matched, repeat.balances.added],
      [0, 10, 2, 0],
    );
    assert.doesNotMatch(JSON.stringify(repeat), /1234|Capital|Cafe|4100|history:|fixture/);
    await scoped(async () => {
      const stored = await runtime.account.findUniqueOrThrow({ where: { id } });
      assert.equal(stored.currentBalance.toString(), "85.75");
      const payments = await runtime.transaction.count({
        where: { accountId: id, pfcPrimary: "CREDIT_CARD_PAYMENT" },
      });
      assert.equal(payments, 2);
      const dates = await runtime.balanceSnapshot.findMany({
        where: { accountId: id },
        orderBy: { date: "asc" },
      });
      // The database captures today's live snapshot when creating a linked
      // account. Prove the importer left the entire original row alone.
      assert.deepEqual(dates.slice(2), initial);
      assert.deepEqual(
        dates.slice(0, 2).map((d) => d.date.toISOString().slice(0, 10)),
        [year + "-01-14", year + "-02-14"],
      );
      assert.deepEqual(
        dates.slice(0, 2).map((d) => d.current.toString()),
        ["41", "42"],
      );
    });
    console.log(
      "Verified card reconciliation, stale preview, closing dates, unchanged current balance and replay with different merchant labels.",
    );
  } finally {
    await scoped(() => runtime.plaidItem.delete({ where: { id: itemId } }));
  }
  // A shift in one provider posting must not block the preceding cycle.
  // Verify the second cycle stays byte-for-byte unchanged on apply and replay.
  const other = await makeTestCard(runtime, userId);
  try {
    const { cardRows } = api("./dist/imports/card-statements");
    const rows = cardRows(
      job.csv,
      job.periods.map((p, i) => ({ ...p, ...job.closes[i] })),
    );
    const provider = rows
      .filter((r) => r.date >= job.periods[1].start)
      .map((r) => ({
        accountId: other.id,
        plaidTransactionId: randomUUID(),
        date: new Date(r.date.endsWith("-02-07") ? year + "-02-08" : r.date),
        authorizedDate: new Date(r.authorizedDate),
        name: r.name,
        amount: r.amount,
        currency: "USD",
      }));
    await scoped(() => runtime.transaction.createMany({ data: provider }));
    const read = () =>
      scoped(() =>
        runtime.transaction.findMany({
          where: {
            accountId: other.id,
            plaidTransactionId: { in: provider.map((r) => r.plaidTransactionId) },
          },
          orderBy: { id: "asc" },
        }),
      );
    const original = await read();
    const [result] = await run(batch, true);
    assert.deepEqual([result.added, result.plaid, result.missing, result.balances.added], [5, 4, 1, 2]);
    assert.deepEqual(result.protectedWindow, { rows: 5, exact: 4, differentDates: 1, maxDays: 1 });
    const [replay] = await run(batch, true);
    assert.deepEqual([replay.added, replay.balances.added], [0, 0]);
    assert.deepEqual(await read(), original);
    console.log("Verified earlier card history import with protected posting differences and clean replay.");
  } finally {
    await scoped(() => runtime.plaidItem.delete({ where: { id: other.itemId } }));
  }
}
