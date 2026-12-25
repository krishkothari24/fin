// Only called by plaid-trial-browser on the disposable vault with fake SDK data.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { wellsPdf } from "./wells-statement-fixture.mjs";

export async function checkCoverageAndTransfers({
  api,
  app,
  runtime,
  userId,
  request,
  page,
  linked,
  investment,
  savings,
}) {
  const { historyWindow, plusDays } = api("./dist/calendar");
  const { AccountsService } = api("./dist/accounts/accounts.service");
  const { ReconciliationService } = api("./dist/transactions/reconciliation");
  const { start, end } = historyWindow();
  const year = Number(end.slice(0, 4)) - 1;
  const coverage = "/accounts/history-coverage",
    review = "/transactions/transfer-review";
  const put = "/transactions/transfer-candidates";
  const get = async (url) => {
    const res = await request(url);
    assert.equal(res.status, 200, url);
    return res.json();
  };
  const getAccount = async (account) =>
    (await get(coverage)).accounts.find((r) => r.accountId === account.id);
  const historyUrl = (account) => "/imports/" + account.id + "/history";
  const data = await get(coverage);
  assert.equal(data.start, start);
  assert.equal(data.end, end);
  assert.equal(data.accounts.length, 5);
  assert.doesNotMatch(
    JSON.stringify(data),
    /Wells|Synthetic|Checking|Library|plaidAccountId|access_token|amount|description/,
  );
  const before = await getAccount(linked);
  assert.equal(before.months.length, 25);
  assert.equal(before.months[0].start, start);
  assert.equal(before.months.at(-1).end, end);
  assert.equal(
    before.months.reduce((n, m) => n + m.imported, 0),
    2,
  );
  assert.equal(before.statements.requestedDays, 30);
  assert.equal(before.statements.ready, true);
  assert.equal(before.statements.eligible.end, plusDays(end, -31));
  assert.deepEqual(before.statements.unchecked, [before.statements.eligible]);
  const portfolio = await getAccount(investment);
  assert.equal(portfolio.statements, null);
  assert.ok(portfolio.months[0].posted > 0);
  const closeDate = plusDays(end, -100);
  const closeMonth = portfolio.months.findIndex((m) => m.start <= closeDate && closeDate <= m.end);
  const carried = portfolio.months[closeMonth + 1];
  assert.deepEqual(portfolio.months[closeMonth].balance, {
    date: closeDate,
    value: "490.7500",
    carriedForward: false,
  });
  assert.deepEqual(carried.balance, { date: closeDate, value: "490.7500", carriedForward: true });
  for (const url of [coverage, review])
    assert.equal((await request(url, undefined, "GET", null)).status, 401);
  for (const query of ["?page=-1", "?month=2025-00", "?view=something", "?accountId=" + linked.id])
    assert.equal((await request(review + query)).status, 400);

  const panel = page.getByRole("region", { name: "Data completeness" });
  const dialog = page.getByRole("dialog");
  const close = () => dialog.getByRole("button", { name: "Close", exact: true }).click();
  const upload = dialog.locator("input[type=file]");
  const inspectButton = (a) => page.getByRole("button", { name: new RegExp("Check history for " + a.name) });
  const inspect = (account) => panel.locator(inspectButton(account));
  const accountRow = (account) => panel.getByRole("listitem").filter({ has: inspectButton(account) });
  await panel.getByRole("button", { name: "Check history", exact: true }).click();
  const picker = panel.getByRole("combobox", { name: "History month" });
  await picker.selectOption(carried.start);
  await expect(accountRow(investment).getByText("$490.75")).toBeVisible();
  await expect(accountRow(investment).getByText(/Carried forward/)).toBeVisible();
  await expect(accountRow(investment).locator("time")).toHaveAttribute("datetime", closeDate);
  await inspect(linked).click();
  await expect(panel.getByText(/Plaid initially requested up to 30 days/)).toBeVisible();
  await panel.getByRole("button", { name: "Add transactions" }).click();
  await upload.setInputFiles([wellsPdf(year, true), wellsPdf(year)]);
  await dialog.getByRole("button", { name: "Preview import" }).click();
  await expect(dialog.getByText(/Add 61 days of statement coverage/)).toBeVisible();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Import rows" }).click();
  await expect(dialog.getByRole("status")).toContainText("61 days of statement coverage added");
  await close();
  const april = year + "-04-01";
  await picker.selectOption(april);
  await expect(accountRow(linked).getByText("Statement verified")).toBeVisible();
  await expect(accountRow(linked).getByText("0 Plaid · 2 from files")).toBeVisible();
  await expect(panel.getByRole("link", { name: "View transactions" })).toHaveAttribute(
    "href",
    "/transactions?account=" + linked.id + "&start=" + year + "-04-01&end=" + year + "-04-30",
  );
  const after = await getAccount(linked);
  assert.deepEqual(after.statements.covered, [{ start: year + "-04-01", end: year + "-05-31" }]);
  assert.deepEqual(after.statements.unchecked, [
    { start, end: year + "-03-31" },
    { start: year + "-06-01", end: before.statements.eligible.end },
  ]);
  const closeApril = () => get("/transactions/monthly-close?month=" + year + "-04");
  const verified = (await closeApril()).statements.find((statement) => statement.accountId === linked.id);
  assert.deepEqual(verified.uncovered, []);
  assert.equal(verified.missingDays, 0);
  const unverifiedSavings = (await closeApril()).statements.find((statement) => statement.accountId === savings.id);
  assert.equal(unverifiedSavings.missingDays, 30);
  const desktop = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize(desktop);
  await inspect(savings).click();
  await panel.getByRole("button", { name: "Add transactions" }).click();
  await upload.setInputFiles(wellsPdf(year));
  await dialog.getByRole("button", { name: "Preview import" }).click();
  await expect(dialog.getByText(/0 of 0 rows/)).toBeVisible();
  const save = dialog.getByRole("button", { name: "Save coverage" });
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await save.click();
  await expect(dialog.getByRole("status")).toContainText("30 days of statement coverage added");
  await close();
  await expect(accountRow(savings).getByText("0 Plaid · 0 from files")).toBeVisible();
  await expect(accountRow(savings).getByText("Statement verified")).toBeVisible();
  const verifiedSavings = (await closeApril()).statements.find((statement) => statement.accountId === savings.id);
  assert.deepEqual(verifiedSavings.uncovered, []);
  assert.equal(verifiedSavings.missingDays, 0);
  const quiet = {
    kind: "transactions",
    csv: "Date,Description,Amount",
    periods: [{ start: year + "-04-01", end: year + "-04-30", entries: 0 }],
  };
  const repeat = await (await request(historyUrl(savings), quiet)).json();
  assert.equal(repeat.changes, 0);
  assert.equal(repeat.history.addedDays, 0);
  assert.equal(
    (await request(historyUrl(savings), { ...quiet, confirmation: repeat.confirmation })).status,
    409,
  );
  const conflict = await (await request(historyUrl(linked), quiet)).json();
  assert.equal(conflict.history.conflictingPeriods, 1);
  for (const patch of [{ entries: 1 }, { end: year + "-04-31" }, { extra: "not allowed" }])
    assert.equal(
      (await request(historyUrl(savings), { ...quiet, periods: [{ ...quiet.periods[0], ...patch }] })).status,
      400,
    );
  await inspect(investment).click();
  await panel.getByRole("button", { name: "Add balances" }).click();
  await expect(dialog.getByText(/actual daily or monthly closing balances/)).toBeVisible();
  await close();
  await panel.getByRole("button", { name: "Hide history" }).click();
  console.log(
    "Verified local coverage, checked and quiet statement periods, conflicts, protected dates and mobile layout.",
  );

  const importCsv = async (a, rows) => {
    const path = historyUrl(a);
    const body = { kind: "transactions", csv: ["Date,Description,Amount", ...rows].join("\n") };
    const preview = await (await request(path, body)).json();
    assert.equal(preview.changes, rows.length);
    assert.equal((await request(path, { ...body, confirmation: preview.confirmation })).status, 201);
  };
  await importCsv(linked, [
    year + "-08-31,Online transfer to savings,-473.91",
    year + "-09-05,To brokerage,-324.14",
    year + "-09-08,Online,-18",
    year + "-09-11,Online,-19",
    year + "-09-15,Online,-20",
  ]);
  await importCsv(savings, [
    year + "-09-01,XFER from bank,473.91",
    year + "-09-08,Refund,18",
    year + "-09-11,From checking,19",
    year + "-09-11,Duplicate possibility,19",
  ]);
  const onUser = (fn) => runtime.withUserContext(userId, fn);
  const investmentRow = {
    accountId: investment.id,
    plaidInvestmentTransactionId: "fixture-deposit",
    name: "Brokerage cash deposit",
    date: new Date(year + "-09-06"),
    amount: "-324.14",
    type: "cash",
    subtype: "deposit",
    currency: "USD",
  };
  await onUser(async () => {
    await runtime.investmentTransaction.createMany({
      data: [
        investmentRow,
        {
          ...investmentRow,
          plaidInvestmentTransactionId: "fixture-removed",
          amount: "-20",
          date: new Date(year + "-09-15"),
          removedAt: new Date(),
        },
      ],
    });
    await runtime.transaction.create({
      data: {
        accountId: savings.id,
        name: "Pending counterpart",
        plaidTransactionId: "history:fixture-pending",
        amount: "-20",
        currency: "USD",
        date: new Date(year + "-09-15"),
        pending: true,
      },
    });
    await runtime.balanceSnapshot.create({
      data: { accountId: savings.id, date: new Date(year + "-09-12"), current: null },
    });
  });
  const september = (r) => r.months.find((m) => m.start === year + "-09-01");
  const s = september(await getAccount(savings));
  assert.deepEqual([s.posted, s.imported, s.pending, s.balances], [4, 4, 1, 0]);
  assert.equal(september(await getAccount(investment)).posted, 1);
  const reviewBefore = await get(review);
  assert.equal(reviewBefore.pending, 2);
  assert.equal(reviewBefore.dismissed, 0);
  const transfer = reviewBefore.matches.find((p) => p.incoming.accountId === savings.id);
  const funding = reviewBefore.matches.find((p) => p.incoming.accountId === investment.id);
  assert.equal(transfer.evidence, "description");
  assert.equal(funding.evidence, "funding");
  const input = (p, action) => ({
    month: p.out.date.slice(0, 7),
    out: p.out.id,
    incoming: p.incoming.id,
    confirmation: p.confirmation,
    action,
  });
  for (const action of [null, "discard", "authorize"])
    assert.equal((await request(put, input(transfer, action), "PUT")).status, 400);
  assert.equal((await request(put, input(transfer, "restore"), "PUT")).status, 409);
  await runtime.withUserContext(randomUUID(), async () => {
    const own = await app.get(AccountsService).coverage(userId, true);
    assert.equal(own.accounts.length, 0);
    const unseen = await app.get(ReconciliationService).review(userId, { view: "pending", page: 1 });
    assert.equal(unseen.pending, 0);
  });
  const totals = async (month) => (await get("/aggregations/review?month=" + year + "-" + month)).current;
  const aug = await totals("08"),
    sep = await totals("09");
  const open = () => panel.getByRole("button", { name: "Review transfers" }).click();
  const bankPair = dialog.locator("section").filter({ hasText: "Online transfer to savings" });
  const brokerPair = dialog.locator("section").filter({ hasText: "Brokerage cash deposit" });
  await open();
  await expect(bankPair).toBeVisible();
  await expect(brokerPair).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await page.setViewportSize(desktop);
  await bankPair.getByRole("button", { name: "Keep separate" }).click();
  await expect(dialog.getByRole("status")).toContainText("Kept separate");
  await close();
  assert.deepEqual(await totals("08"), aug);
  assert.deepEqual(await totals("09"), sep);
  assert.equal((await get(review)).dismissed, 1);
  assert.equal((await request(put, input(transfer, "confirm"), "PUT")).status, 409);
  await open();
  await dialog.getByRole("button", { name: "Kept separate · 1" }).click();
  await bankPair.getByRole("button", { name: "Return to review" }).click();
  await expect(dialog.getByRole("status")).toContainText("Moved back to review");
  await dialog.getByRole("button", { name: "To review · 2" }).click();
  await bankPair.getByRole("button", { name: "Confirm and exclude" }).click();
  await expect(bankPair).toHaveCount(0);
  await brokerPair.getByRole("button", { name: "Confirm and exclude" }).click();
  await expect(dialog.getByText(/No unambiguous matches/)).toBeVisible();
  await close();
  const now = await get(review);
  assert.equal(now.pending + now.dismissed, 0);
  assert.deepEqual((await get(review + "?month=2199-12")).matches, []);
  assert.equal((await request(put, input(funding, "confirm"), "PUT")).status, 409);
  assert.equal(Math.round((Number(aug.outflow) - Number((await totals("08")).outflow)) * 100), 47391);
  assert.equal(Math.round((Number(sep.outflow) - Number((await totals("09")).outflow)) * 100), 32414);
  assert.equal(Math.round((Number(sep.income) - Number((await totals("09")).income)) * 100), 47391);
  await onUser(async () => {
    assert.equal(
      (
        await runtime.investmentTransaction.findUniqueOrThrow({ where: { id: funding.incoming.id } })
      ).amount.toString(),
      "-324.14",
    );
    assert.equal(await runtime.transactionDetail.count({ where: { transactionId: funding.incoming.id } }), 0);
  });
  console.log(
    "Verified account isolation, cross-month and brokerage transfer review, decisions, stale requests and exact cash-flow changes.",
  );

  const batch = Array.from({ length: 8 }, (_, index) => 600 + index + ".11");
  await importCsv(
    linked,
    batch.map((amt, i) => year + "-10-01,Online " + i + ",-" + amt),
  );
  await importCsv(
    savings,
    batch.map((amt, i) => year + "-10-02,Deposit " + i + "," + amt),
  );
  const first = await get(review),
    last = await get(review + "?page=2");
  assert.deepEqual([first.pending, first.pages, first.matches.length, last.matches.length], [8, 2, 6, 2]);
  assert.equal(new Set([...first.matches, ...last.matches].map((p) => p.out.id)).size, 8);
  assert.deepEqual((await get(review + "?page=200")).matches, last.matches);
  await open();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.getByText("2 / 2")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Confirm and exclude" })).toHaveCount(2);
  await close();
  const [edited, split, ruled, concurrent] = first.matches;
  const txn = (pair) => "/transactions/" + pair.out.id;
  const edit = { categoryOverride: "GENERAL_SERVICES" };
  assert.equal((await request(txn(edited), edit, "PATCH")).status, 200);
  const splits = [{ amount: "0.11" }, { amount: split.out.amount.split(".")[0] }];
  assert.equal((await request(txn(split) + "/splits", { splits }, "PUT")).status, 200);
  assert.equal((await request(txn(ruled), { ...edit, useMerchantRule: true }, "PATCH")).status, 200);
  for (const changed of [edited, split, ruled])
    assert.equal((await request(put, input(changed, "confirm"), "PUT")).status, 409);
  const annotation = { note: "Keep this note", tags: ["fixture"] };
  assert.equal((await request(txn(concurrent), annotation, "PATCH")).status, 200);
  const double = await Promise.all([1, 2].map(() => request(put, input(concurrent, "confirm"), "PUT")));
  assert.deepEqual(double.map((res) => res.status).sort(), [200, 409]);
  const remaining = await get(review + "?page=2");
  assert.deepEqual([remaining.page, remaining.pending], [1, 4]);
  await onUser(async () => {
    const detail = await runtime.transactionDetail.findUniqueOrThrow({
      where: { transactionId: concurrent.out.id },
    });
    assert.equal(detail.note, annotation.note);
    assert.deepEqual(detail.tags, annotation.tags);
    assert.equal(detail.categoryOverride, "TRANSFER_OUT");
  });
  console.log(
    "Verified transfer pagination, category edits, merchant rules, splits, annotations and concurrent confirmations.",
  );
}
