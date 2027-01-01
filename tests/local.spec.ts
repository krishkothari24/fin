import { readFile } from "node:fs/promises";
import { test, expect, type APIRequestContext } from "@playwright/test";
import { cardPdf, cardCsv } from "./card-fixture.mjs";
import { randomUUID } from "node:crypto";

const password = "testing-" + randomUUID();
const root = "/api";
const today = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
const month = today.slice(0, 7);
const csv =
  "Date,Description,Amount,Category,Time,ID\n" +
  [
    ["Coffee House", "-8.75", "Food", "08:42", 1],
    ["Northstar Payroll", "1500", "Income", "", 2],
    ["Transfer", "-600", "Transfer", "", 3],
    ["Coffee House", "2.50", "Food", "", 4],
    ["Visa", "-130", "Credit Card Payment", "", 5],
    ["Metro", "-20", "Transportation", "", 6],
  ]
    .map((fields) => [today, ...fields].join(","))
    .join("\n");
const positions =
  "Symbol,Name,Type,Quantity,Price,Cost Basis,Acquired\nABC,Example,stock,3,10,45,2020-01-01\nABC,Example,stock,2,10,10,2022-05-15\nZZZ,Missing Basis,etf,1,20,,";
test.beforeAll(() => {
  expect(process.env.FIN_TEST_ORIGIN).toBe("http://127.0.0.1:4388");
});
test.describe.configure({ mode: "serial" });

test("overview, chart controls, sample chat citations and portfolio", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (req) => {
    if (!req.url().startsWith(process.env.FIN_TEST_ORIGIN!)) errors.push("Unexpected remote request");
  });
  await page.goto("/");
  await expect(page.getByText("$123,749.50")).toBeVisible();
  await page.getByRole("button", { name: "Previous month" }).click();
  const sankey = page.getByRole("group", { name: "Cash flow Sankey" });
  await expect(sankey.getByRole("button", { name: /^Interest,/ })).toBeVisible();
  await sankey.getByRole("button", { name: /^Rent & utilities,/ }).click();
  const detail = page.getByRole("dialog", { name: "Rent & utilities" });
  await expect(detail.getByRole("link", { name: /Maple Street Apartments/ })).toBeVisible();
  await expect(detail.getByRole("link", { name: /View all/ })).toHaveAttribute("href", /category=RENT_AND_UTILITIES/);
  await page.keyboard.press("Escape");
  await page.getByLabel("Group cash flow").selectOption("merchant");
  await expect(sankey.getByRole("button", { name: /^Maple Street Apartments,/ })).toBeVisible();
  await page.getByRole("button", { name: "Expand cash flow" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Netflix,/ }).click();
  const merchantSheet = page.getByRole("dialog", { name: "Netflix" });
  await expect(merchantSheet.getByRole("link", { name: /View all/ })).toHaveAttribute("href", /merchant=Netflix/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Close expanded view" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "3M" }).click();
  await expect(page.getByRole("button", { name: "3M" })).toHaveAttribute("aria-pressed", "true");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("button", { name: "Reports", exact: true })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await page.locator("main").getByRole("link", { name: "Monthly report" }).click();
  await expect(page.getByRole("heading", { name: "Monthly report" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Monthly report", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("heading", { name: "Account changes" })).toBeVisible();
  await expect(page.getByText(/12 of 12 months with activity/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Estimated portfolio return/ })).toContainText("%");
  const monthShown = await page.getByLabel("Select month").inputValue();
  expect(monthShown).not.toBe(month);
  const pdf = await page.pdf({
    format: "Letter",
    margin: { top: "0.5in", bottom: "0.5in", left: "0.5in", right: "0.5in" },
  });
  expect(pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)?.length).toBe(2);
  await page.getByRole("link", { name: /Transfers or card payments excluded/ }).click();
  await expect(page.getByText("Transfers and credit card payments", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Search transactions" })).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "Current alerts" }).click();
  await page.getByLabel("Bank balance below").fill("10000");
  await page.getByRole("button", { name: "Save alerts" }).click();
  await expect(page.getByText("Balance below $10,000.00")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Bank balance below")).toHaveValue("10000");
  await page.getByRole("button", { name: "Restore defaults" }).click();
  await expect(page.getByLabel("Bank balance below")).toHaveValue("");
  await page.goto("/");
  await page.locator("main").getByText("Ask Fin").click();
  await page.getByLabel("Question", { exact: true }).fill("Show Blue Bottle purchases at 8:42 am last month");
  await page.getByLabel("Send question").click();
  await page.getByRole("link", { name: /Blue Bottle Coffee/ }).click();
  await expect(page.getByPlaceholder("Add a note…")).toBeVisible();
  await page.getByRole("link", { name: "Investments", exact: true }).click();
  await page.getByRole("button", { name: "Tax review" }).click();
  await expect(page.getByText(/Roth IRA · .*Retirement/)).toBeVisible();
  await page.getByRole("button", { name: "Select all" }).click();
  await expect(page.getByTestId("scenario-loss")).toHaveText("$1,319.00");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page.getByTestId("scenario-loss")).toHaveText("$0.00");
  await page.getByRole("button", { name: "Allocation", exact: true }).click();
  await page.getByLabel("New contribution").fill("500.05");
  await page.getByText("Calculate", { exact: true }).click();
  await expect(page.getByText("Modeled contribution $500.05")).toBeVisible();
  await page.getByRole("button", { name: "Tax review" }).click();
  await page.getByRole("button", { name: "Select all" }).click();
  await page
    .getByRole("button", {
      name: "Model contribution without selected tickers",
    })
    .click();
  await expect(page.getByRole("button", { name: "Include VXUS again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Include AMD again" })).toBeVisible();
  await expect(page.getByText("Modeled contribution $500.05")).toBeVisible();
  await page.getByRole("button", { name: "Include all", exact: true }).click();
  await expect(page.getByRole("button", { name: "Include AMD again" })).toHaveCount(0);
  await page.getByRole("button", { name: "Ask portfolio" }).click();
  await page.getByText("Review tax losses", { exact: true }).click();
  await expect(page.getByText(/\$1,319.00 of unrealized losses/)).toBeVisible();
  await page
    .getByLabel("Question", { exact: true })
    .fill("Allocate $300 while skipping tickers with taxable losses");
  await page.getByLabel("Send question").click();
  await page.getByRole("link", { name: /Open contribution scenario/ }).click();
  await expect(page.getByText("Modeled contribution $300.00")).toBeVisible();
  await expect(page.getByRole("button", { name: "Include VXUS again" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Open navigation").click();
  await page.getByRole("link", { name: "Overview" }).click();
  await expect(page.getByText("$123,749.50")).toBeVisible();
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Cash flow" }).click();
  await expect(page.getByRole("heading", { name: "Cash flow", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Previous month" }).click();
  await sankey.getByRole("button", { name: /^Rent & utilities,/ }).click();
  await expect(detail.getByRole("link", { name: /Maple Street Apartments/ })).toBeVisible();
  await detail.getByRole("button", { name: "Close details" }).click();
  await page.getByLabel("Open navigation").click();
  await nav.getByRole("button", { name: "Reports", exact: true }).click();
  await nav.getByRole("link", { name: "Spending", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Navigation" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Spending", level: 1, exact: true })).toBeVisible();
  await page.getByLabel("Open navigation").click();
  await nav.getByRole("link", { name: "Transactions", exact: true }).click();
  const filters = page.getByRole("button", { name: /^Filters/ });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await filters.click();
  await page.getByRole("button", { name: "This month", exact: true }).click();
  await expect(filters).toHaveAccessibleName("Filters (1)");
  await filters.click();
  await expect(page.getByRole("button", { name: "Clear filters" })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(filters).toHaveAccessibleName("Filters");
  expect(errors).toEqual([]);
});

test("first run creates private workspace, adds a card and imports transactions without sample data", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("link", { name: "Use my data", exact: true }).click();
  await page.getByLabel("Local password").fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.getByText("Start with one account")).toBeVisible();
  await page.getByText("Add an account", { exact: true }).first().click();
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await page.getByLabel("Account type").selectOption("credit card");
  await page.getByLabel("Institution").fill("Test Bank");
  await page.getByLabel("Account name").fill("Test Visa");
  await page.getByLabel("Current balance").fill("350.25");
  await page.getByLabel("Minimum due").fill("25");
  await page.getByLabel("APR").fill("18.25");
  await page.getByLabel("Next payment due").fill(today);
  await page.getByRole("button", { name: "Save account" }).click();
  await page.getByLabel("Or paste CSV").fill(csv);
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText(/6 of 6 rows/)).toBeVisible();
  await page.getByRole("button", { name: "Import rows", exact: true }).click();
  await expect(page.getByText(/6 rows imported/)).toBeVisible();
  await page.getByLabel("Open navigation").click();
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("$1,473.75", { exact: true })).toBeVisible();
  await expect(page.getByText("$123,749.50")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("$1,473.75", { exact: true })).toBeVisible();
  await page.goto("/settings?tab=connected");
  await expect(page.getByText("Test Visa", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText(/Remove Test Visa\? This permanently deletes/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.route("**/api/aggregations/review**", (r) =>
    r.fulfill({ status: 503, json: { message: "Try later" } }),
  );
  await page.goto("/");
  await expect(page.getByText(/Totals may be incomplete/)).toBeVisible();
  await page.unroute("**/api/aggregations/review**");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.getByText(/Totals may be incomplete/)).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("$1,473.75", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Lock workspace", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Unlock Fin" })).toBeVisible();
  await page.getByLabel("Local password").fill("bad-" + password);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await expect(page.getByRole("alert")).toHaveText("Incorrect password.");
});

// One API session per profile, separate from each browser. Reuse it until
// revoked so expanding the suite does not require weakening login limits.
const apiSessions = new Map<string, import("../apps/web/src/lib/local").LocalSession>();
async function signed(request: APIRequestContext, workspace = "personal") {
  if (!apiSessions.has(workspace)) {
    const session = await request.post(root + "/local/session", {
      data: { workspace, password },
    });
    expect(session.status()).toBe(201);
    apiSessions.set(workspace, await session.json());
  }
  const headers = { Authorization: "Bearer " + apiSessions.get(workspace)?.token };
  return async (method: string, path: string, data?: unknown, status?: number) => {
    const res = await request.fetch(root + path, { headers, method, data });
    if (res.status() === 401 || (path === "/local/lock" && res.ok())) apiSessions.delete(workspace);
    const json = await res.text();
    expect(res.status(), path + " " + json.slice(0, 300)).toBe(status ?? (method === "POST" ? 201 : 200));
    return json ? JSON.parse(json) : undefined;
  };
}

test("authentication, tenant isolation, import validation, splits, budgets and follow-up lookups", async ({
  request,
}) => {
  const api = await signed(request),
    sample = await signed(request, "sample");
  expect((await request.get("/api/health/ready")).status()).toBe(200);
  expect((await request.get("/api/accounts")).status()).toBe(401);
  await api("POST", "/local/link", { kind: "bank" }, 404);
  expect(
    (
      await request.get("/api/local/status", {
        headers: { origin: "https://example.com" },
      })
    ).status(),
  ).toBe(403);
  const [a] = await api("GET", "/accounts");
  const id = a.id;
  expect(a.name).toBe("Test Visa");
  expect((await api("GET", "/liabilities")).totals.totalDebt).toBe("350.25");
  await sample("PATCH", "/accounts/" + id, { isHidden: true }, 404);
  await sample("POST", "/imports/" + id, { kind: "transactions", csv }, 404);
  expect((await sample("GET", "/transactions?accountId=" + id)).total).toBe(0);
  expect((await api("GET", "/transactions")).total).toBe(6);
  const again = await api("POST", "/imports/" + id, {
    kind: "transactions",
    csv,
  });
  expect(again.duplicates).toBe(6);
  await api(
    "POST",
    "/imports/" + id,
    { kind: "transactions", csv: csv + "\n2026-02-30,Bad,-1,Food,,7" },
    400,
  );
  await api("POST", "/imports/" + id, { kind: "transactions", csv, confirmation: "0".repeat(64) }, 409);
  const tx = (await api("GET", "/transactions?search=Metro")).transactions[0];
  await api("PUT", "/transactions/" + tx.id + "/splits", { splits: [{ amount: "5" }, { amount: "5" }] }, 400);
  await api("PUT", "/transactions/" + tx.id + "/splits", {
    splits: [
      { amount: "5", category: "FOOD_AND_DRINK" },
      { amount: "15", category: "TRAVEL" },
    ],
  });
  await api("PATCH", "/transactions/" + tx.id, {
    note: "train",
    tags: ["bus"],
  });
  expect((await api("GET", "/transactions?search=bus")).total).toBe(1);
  await api("PUT", "/budgets/FOOD_AND_DRINK", { monthlyLimit: "10" });
  const budget = (await api("GET", "/budgets")).budgets[0];
  expect(budget.spent).toBe("11.25");
  const review = await api("GET", "/aggregations/review?month=" + month);
  const expenseQuery = "/transactions?report=expense&startDate=" + month + "-01&endDate=" + today;
  const food = await api("GET", expenseQuery + "&category=FOOD_AND_DRINK");
  expect(food.total).toBe(3);
  expect(food.reportTotal).toBe(budget.spent);
  expect(Number(food.transactions.find((t: { id: string }) => t.id === tx.id).matchedAmount)).toBe(5);
  expect((await api("GET", expenseQuery + "&merchant=Coffee%20House&limit=1")).reportTotal).toBe("6.25");
  expect((await api("GET", expenseQuery + "&merchant=Coffee")).total).toBe(0);
  expect((await api("GET", expenseQuery + "&offset=100")).transactions).toHaveLength(0);
  expect(Number((await api("GET", expenseQuery)).reportTotal)).toBe(Number(review.current.outflow));
  expect(Number((await api("GET", "/transactions?report=income")).reportTotal)).toBe(1500);
  expect(review.excludedTransfers).toBe(2);
  expect(review.current.net).toBe("1473.75");
  const monthly = await api("GET", "/aggregations/report?month=" + month);
  expect(monthly.current).toEqual(review.current);
  expect(monthly.rolling.net).toBe("1473.75");
  expect(monthly.budgets[0].remaining).toBe("-1.25");
  expect(monthly.balances.accounts).toHaveLength(1);
  expect(monthly.balances.change).toBeNull();
  expect(monthly.investments).toBeNull();
  for (const [report, count] of Object.entries({
    transfer: monthly.excludedTransfers,
    uncategorized: monthly.uncategorized,
    currency: monthly.excludedCurrency,
    pending: monthly.pending,
  })) {
    const results = await api("GET", expenseQuery.replace("expense", report));
    expect(results.total).toBe(count);
    expect(results.reportTotal).toBeUndefined();
  }
  await api("GET", "/aggregations/report?month=2199-02", undefined, 400);
  const assistantReview = await api(
    "POST",
    "/advisor",
    { scope: "finance", question: "Show me my monthly report" },
    200,
  );
  expect(assistantReview.evidence[0].href).toBe("/report?month=" + month);
  const fictionalReport = await sample("GET", "/aggregations/report?month=" + month);
  expect(fictionalReport.balances.accounts).toHaveLength(6);
  expect(fictionalReport.balances.closing).toBe("123749.50");
  const alerts = await api("GET", "/alerts");
  expect(alerts.alerts.some((a: { kind: string }) => a.kind === "budget")).toBe(true);
  const inApp = await api(
    "POST",
    "/advisor",
    { scope: "finance", question: "What needs my attention?" },
    200,
  );
  expect(inApp.evidence.some((line: { href: string }) => line.href.startsWith("/budgets"))).toBe(true);
  const prefs = {
    ...alerts.preferences,
    dueDays: null,
    budgetPercent: null,
    priceDays: null,
  };
  await api("PUT", "/alerts/preferences", { ...prefs, lowBalance: "10.0001" }, 400);
  await api("PUT", "/alerts/preferences", { ...prefs, userId: randomUUID() }, 400);
  await api("PUT", "/alerts/preferences", prefs);
  expect((await api("GET", "/alerts")).alerts).toHaveLength(0);
  expect((await sample("GET", "/alerts")).preferences).toEqual(alerts.preferences);
  await api("PUT", "/alerts/preferences", alerts.preferences);
  const chat = await api(
    "POST",
    "/advisor",
    {
      scope: "finance",
      question: "Tell me about my purchase today at 8:42 am",
    },
    200,
  );
  expect(chat.evidence[0].title).toBe("Coffee House");
  expect(chat.evidence[0].value).toBe("-$8.75");
  const other = await sample(
    "POST",
    "/advisor",
    { scope: "finance", question: 'Show "Coffee House" purchases today' },
    200,
  );
  expect(other.evidence).toHaveLength(0);
  await api("PATCH", "/accounts/" + id, { isHidden: true });
  expect((await api("GET", "/aggregations/review")).hasData).toBeFalsy();
  expect((await api("GET", "/aggregations/net-worth")).netWorth).toBe("0");
  await api("PATCH", "/accounts/" + id, { isHidden: false });
});

test("card statement preview keeps identifiers local and repeated QFX downloads skip posted entries", async ({
  page,
  request,
}) => {
  const api = await signed(request);
  const [card] = await api("GET", "/accounts");
  await page.goto("/sign-in");
  await page.getByLabel("Local password").fill(password);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await page.waitForURL("/");
  await page.goto("/import?account=" + card.id);
  const statement = {
    name: "test.qfx",
    mimeType: "application/x-ofx",
    buffer: Buffer.from(
      "<OFX><CCSTMTRS><CURDEF>USD<CCACCTFROM><ACCTID>1111222233334444</CCACCTFROM>" +
        "<BANKTRANLIST><STMTTRN><DTPOSTED>20240204<DTUSER>20240202092100<TRNAMT>-11.35<FITID>TEST-FITID-1<NAME>Test QFX books</STMTTRN>" +
        "<STMTTRN><DTPOSTED>20240205<TRNAMT>11.35<FITID>TEST-FITID-2<NAME>Test QFX refund</STMTTRN></BANKTRANLIST></CCSTMTRS></OFX>",
    ),
  };
  await page.getByLabel("How does your statement show purchases?").selectOption("true");
  const upload = page.getByLabel("Choose a CSV, OFX or QFX file");
  await upload.setInputFiles(statement);
  await expect(page.getByText("2 posted entries · Account ending in 4444")).toBeVisible();
  const preview = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/imports/" + card.id),
  );
  await page.getByRole("button", { name: "Preview import" }).click();
  const payload = (await preview).postDataJSON();
  expect(payload.csv).not.toMatch(/11112222|TEST-FITID|ACCTID/);
  expect(payload.expensesPositive).toBe(false);
  await expect(page.getByText(/2 of 2 rows/)).toBeVisible();
  await page.getByRole("button", { name: "Import rows", exact: true }).click();
  await expect(page.getByText("2 rows imported")).toBeVisible();
  await upload.setInputFiles(statement);
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByText(/0 of 2 rows to import · 2 duplicates skipped/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Import rows", exact: true })).toBeDisabled();
  expect((await api("GET", "/transactions?search=QFX")).total).toBe(2);
  expect((await api("GET", "/liabilities")).totals.totalDebt).toBe("350.25");
});

test("positions, wash window across a Roth, activity, target allocations and conservation of cents", async ({
  request,
}) => {
  const api = await signed(request);
  const create = async (kind: string) =>
    (
      await api("POST", "/imports/accounts", {
        kind,
        name: kind,
        institution: "Broker",
        balance: "0",
      })
    ).id;
  const brokerage = await create("brokerage"),
    roth = await create("roth");
  const upload = async (account: string, kind: string, csv: string) => {
    const path = "/imports/" + account;
    const preview = await api("POST", path, { kind, csv });
    return api("POST", path, { kind, csv, confirmation: preview.confirmation });
  };
  await upload(brokerage, "positions", positions);
  await upload(roth, "positions", "Symbol,Quantity,Price,Basis,Acquired\nABC,1,10,15," + today);
  const trades =
    "Date,Action,Symbol,Quantity,Price,Amount\n2020-01-02,buy,ABC,3,10,30\n" + today + ",sell,ABC,2,13,26";
  await upload(brokerage, "activity", trades);
  expect((await upload(brokerage, "activity", trades)).duplicates).toBe(2);
  const totals = (await api("GET", "/investments/holdings")).totals;
  expect(totals).toMatchObject({
    value: "80",
    unknownBasis: 1,
    gainLoss: "-10",
  });
  await api("PUT", "/investments/targets", { targets: { ABC: 25, ZZZ: 25 } }, 400);
  await api("PUT", "/investments/targets", {
    targets: { ABC: 50, ZZZ: 40, BND: 10 },
  });
  const r = await api("GET", "/investments/review?contribution=50.01");
  expect(r.losses).toHaveLength(1);
  expect(r.losses[0]).toMatchObject({
    loss: "15.00",
    term: "long",
    scope: "lot",
    purchases: [{ date: today, account: "roth", retirement: true }],
  });
  expect(r.realized).toMatchObject({ matched: 1, estimated: "6.00" });
  const realized = await api(
    "POST",
    "/advisor",
    { scope: "portfolio", question: "Show my realized gain on ABC this year" },
    200,
  );
  expect(realized.answer).toContain("$6.00");
  const past = await api(
    "POST",
    "/advisor",
    {
      scope: "portfolio",
      question: "What about last year?",
      previous: realized.plan,
    },
    200,
  );
  expect(past.answer).toContain("No matched taxable sales");
  await upload(
    brokerage,
    "activity",
    "Date,Action,Symbol,Amount,ID\n" +
      today +
      ",dividend,ABC,10.45,div1\n" +
      today +
      ",dividend,ABC,1.25,div2",
  );
  const dividends = await api(
    "POST",
    "/advisor",
    {
      scope: "portfolio",
      question: "How much in ABC dividends did I receive this year?",
    },
    200,
  );
  expect(dividends.answer).toContain("$11.70");
  expect(dividends.evidence).toHaveLength(2);
  expect(
    r.allocation.reduce(
      (sum: number, row: { contribution: string }) => sum + Math.round(Number(row.contribution) * 100),
      0,
    ),
  ).toBe(5001);
  const answer = await api(
    "POST",
    "/advisor",
    { scope: "portfolio", question: "What is my allocation?" },
    200,
  );
  const follow = await api(
    "POST",
    "/advisor",
    {
      scope: "portfolio",
      question: "What if I add $125?",
      previous: answer.plan,
    },
    200,
  );
  expect(follow.answer).toContain("$125.00");
  const avoiding = await api(
    "POST",
    "/advisor",
    {
      scope: "portfolio",
      question: "Skip tickers with taxable losses",
      previous: follow.plan,
    },
    200,
  );
  expect(avoiding.scenario).toEqual({
    contribution: "125",
    skipSymbols: ["ABC"],
  });
  expect(avoiding.detail).toContain("$42.50 remains unassigned");
  const simulated = await api("POST", "/investments/scenario", avoiding.scenario, 200);
  expect(simulated.unassigned).toBe("42.50");
  expect(simulated.allocation.find((a: { symbol: string }) => a.symbol === "ABC")).toMatchObject({
    contribution: "0.00",
    afterPercent: 29.27,
  });
  expect((await api("GET", "/investments/review?contribution=125")).unassigned).toBe("0.00");
  await api("POST", "/investments/scenario", { skipSymbols: ["bad ticker!"], contribution: "5" }, 400);
  expect(
    (await api("POST", "/advisor", { scope: "portfolio", question: "Show my bank transactions" }, 200)).plan
      .tool,
  ).toBe("help");
  await api("POST", "/advisor", { scope: "finance", question: "Show my data", userId: "sample" }, 400);
  await api("POST", "/local/lock", {}, 204);
  await api("GET", "/accounts", undefined, 401);
});

test("category drill-down, manual activity, position price edits and target changes in Chrome", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/sign-in");
  await page.getByLabel("Local password").fill(password);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await page.getByRole("button", { name: "Reports", exact: true }).click();
  await page.getByRole("link", { name: "Spending", exact: true }).click();
  await page.getByRole("link", { name: /Food & drink/i }).click();
  await expect(page.getByText("Net spending · Food & drink", { exact: true })).toBeVisible();
  await expect(page.getByText("$11.25", { exact: true })).toBeVisible();
  await expect(page.getByText("of $20.00", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Import data", exact: true }).click();
  await page.getByLabel("Import into").selectOption({ label: "Test Visa · Test Bank" });
  await page.getByRole("button", { name: "Add transaction" }).click();
  await page.getByLabel("Merchant or description").fill('Cafe, "K"');
  await page.getByLabel("Purchase time").fill("10:34");
  await page.getByLabel("Amount ($)").fill("10.50");
  await page.getByLabel("Category").selectOption("FOOD_AND_DRINK");
  await page.getByLabel("Apply to the current balance").check();
  await page.getByRole("button", { name: "Review transaction" }).click();
  await expect(page.getByText(/New balance \$360.75/)).toBeVisible();
  await page.getByRole("button", { name: "Save transaction" }).click();
  await page.getByRole("link", { name: "View transactions" }).click();
  await page.getByText('Cafe, "K"', { exact: true }).click();
  await page.getByPlaceholder("Add a note…").fill("Client lunch");
  await page.getByRole("combobox", { name: "Category", exact: true }).selectOption("FOOD_AND_DRINK");
  await page.getByLabel(/Apply to past and future entries/).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Client lunch")).toBeVisible();
  await expect(page.getByText("Merchant rule", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Merchant rules", exact: true }).click();
  const rules = page.getByRole("dialog");
  await expect(rules.getByText('Cafe, "K"', { exact: true })).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await rules.getByRole("button", { name: "Remove" }).click();
  await expect(rules.getByText(/To create a rule/)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Import data", exact: true }).click();
  await page.getByLabel("Import into").selectOption({ label: "brokerage · Broker" });
  await page.getByRole("button", { name: "Edit holdings" }).click();
  const price = page.getByLabel("Price per unit ($)");
  await expect(price).toHaveCount(3);
  await price.first().fill("11");
  await expect(price.nth(1)).toHaveValue("11");
  await expect(page.getByLabel("Total cost basis ($)").first()).toHaveValue("45");
  await page.getByRole("button", { name: "Review holdings" }).click();
  await expect(page.getByText(/The new balance will be \$75.00/)).toBeVisible();
  await page.getByRole("button", { name: "Save holdings" }).click();
  await page.getByRole("link", { name: "View investments" }).click();
  await expect(
    page.locator("tr").filter({ hasText: "Example" }).getByText("$55.00", { exact: true }).first(),
  ).toBeVisible();
  const prices = page.getByRole("dialog");
  await page.getByRole("button", { name: "Update prices" }).click();
  await prices.getByLabel("New price for ABC").fill("12");
  await prices.getByRole("button", { name: "Review prices" }).click();
  await expect(prices.getByText("$75.00 → $80.00")).toBeVisible();
  // Coming from a single account limits the preview to that account.
  await expect(prices.getByText("$10.00 → $12.00")).toHaveCount(0);
  await prices.getByRole("button", { name: "Close" }).click();
  await page.getByLabel("Brokerage account").selectOption({ label: "All accounts" });
  await page.getByRole("button", { name: "Update prices" }).click();
  await prices.getByLabel("New price for ABC").fill("12");
  await prices.getByRole("button", { name: "Review prices" }).click();
  await expect(prices.getByText("$75.00 → $80.00")).toBeVisible();
  await expect(prices.getByText("$10.00 → $12.00")).toBeVisible();
  await prices.getByRole("button", { name: "Save prices" }).click();
  await expect(prices).toHaveCount(0);
  await expect(
    page.locator("tr").filter({ hasText: "Example" }).getByText("$60.00", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Update prices" }).click();
  await prices.getByRole("button", { name: "CSV", exact: true }).click();
  await prices.getByLabel("Upload price CSV").setInputFiles({
    name: "closing.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Symbol,Price\nABC,11"),
  });
  await prices.getByRole("button", { name: "Review prices" }).click();
  await expect(prices.getByText("$80.00 → $75.00")).toBeVisible();
  await prices.getByRole("button", { name: "Save prices" }).click();
  await expect(prices).toHaveCount(0);
  await page.getByRole("button", { name: "Allocation", exact: true }).click();
  await page.getByRole("button", { name: "Edit targets" }).click();
  await page.getByLabel("ABC target").fill("45");
  await expect(page.getByRole("button", { name: "Save targets" })).toBeDisabled();
  await page.getByLabel("ZZZ target").fill("45");
  await page.getByRole("button", { name: "Save targets" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("cell", { name: "45%", exact: true })).toHaveCount(2);
  await page.reload();
  await expect(page.getByRole("cell", { name: "45%", exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page.getByRole("combobox", { name: "Account", exact: true }).selectOption({ label: "brokerage" });
  await page.getByRole("link", { name: "Record activity" }).click();
  await page.getByRole("combobox", { name: "Action", exact: true }).selectOption("dividend");
  await page.getByLabel("Activity ticker").fill("XYZ");
  await page.getByLabel("Settlement amount ($)").fill("12.34");
  await page.getByRole("button", { name: "Review activity" }).click();
  await page.getByRole("button", { name: "Save transaction" }).click();
  await page.getByRole("link", { name: "View activity" }).click();
  const row = page.locator("tr").filter({ hasText: "dividend XYZ" });
  await expect(row.getByText("$12.34")).toBeVisible();
  await page.getByLabel("Ticker", { exact: true }).fill("XYZ");
  await expect(page.getByText("1 transaction", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("No matching investment activity.")).toBeVisible();
  await page.getByRole("button", { name: "Planning", exact: true }).click();
  await page.getByRole("link", { name: "Goals", exact: true }).click();
  await page.getByRole("button", { name: /Add goal/ }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Name", { exact: true }).fill("Car fund");
  await form.getByLabel("Target amount").fill("100");
  await form.getByLabel("Current amount").fill("25");
  await form.getByLabel("Target date").fill(today);
  await form.getByLabel("Notes").fill("First payment");
  await form.getByRole("button", { name: "Add goal", exact: true }).click();
  await expect(page.getByText(/\$75.00 per month/)).toBeVisible();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await form.getByLabel("Target date").fill("");
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByText("First payment")).toBeVisible();
  await expect(page.getByText(/\$75.00 per month/)).toHaveCount(0);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("No goals yet.")).toBeVisible();
  await page.getByRole("link", { name: "Budgets", exact: true }).click();
  await page.getByRole("link", { name: /Food & drink/i }).click();
  await expect(page.getByText("$21.75", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Import data", exact: true }).click();
  await page.getByLabel("Import into").selectOption({ label: "Test Visa · Test Bank" });
  await page.getByRole("button", { name: "Balance history" }).click();
  await page.getByLabel("Or paste CSV").fill("Date,Balance\n2022-07-31,535.25\n2022-09-30,450.25");
  await page.getByRole("button", { name: "Preview import" }).click();
  await page.getByRole("button", { name: "Import balances", exact: true }).click();
  await page.getByRole("link", { name: "View net worth" }).click();
  await expect(page.locator("tr").filter({ hasText: "July 2022" }).getByText("-$535.25")).toBeVisible();
  await expect(page.locator("tr").filter({ hasText: "September 2022" }).getByText("+$85.00")).toBeVisible();
  expect(errors).toEqual([]);
});

test("stale draft protection, account ownership, and duplicate balance adjustments", async ({ request }) => {
  const api = await signed(request),
    other = await signed(request, "sample");
  const accounts = await api("GET", "/accounts");
  const broker = accounts.find((a: { name: string }) => a.name === "brokerage");
  const path = "/imports/" + broker.id;
  const draft = await api("GET", path + "/positions");
  expect(draft.rows.map((r: { basis: string }) => r.basis)).toEqual(["45", "10", ""]);
  await other("GET", path + "/positions", undefined, 404);
  await other(
    "GET",
    "/investments/performance?accountId=" + broker.id + "&start=2025-06-01&end=2025-06-30",
    undefined,
    404,
  );
  const roth = accounts.find((a: { name: string }) => a.name === "roth");
  const quote = {
    accountIds: [broker.id, roth.id],
    asOf: today,
    csv: "Symbol,Price\nABC,12",
  };
  await other("POST", "/imports/prices", quote, 404);
  await api("POST", "/imports/prices", { ...quote, asOf: "2023-01-01" }, 409);
  await api("POST", "/imports/prices", { ...quote, csv: "Symbol,Price\nUNKNOWN,1" }, 400);
  const proposal = await api("POST", "/imports/prices", quote);
  expect(proposal.change).toBe("6");
  await api("PUT", path + "/balance", { balance: "75.15" });
  await api("POST", "/imports/prices", { ...quote, confirmation: proposal.confirmation }, 409);
  expect((await api("GET", "/imports/" + roth.id + "/positions")).rows[0].price).toBe("11");
  const quotePreview = await api("POST", "/imports/prices", quote);
  const { balances: quoteBalances } = await api("POST", "/imports/prices", {
    ...quote,
    confirmation: quotePreview.confirmation,
  });
  expect(quoteBalances.find((b: { accountId: string }) => b.accountId === broker.id).after).toBe("80.15");
  const repriced = await api("GET", path + "/positions");
  expect(repriced.rows[0]).toMatchObject({
    basis: "45",
    price: "12",
    acquired: "2020-01-01",
  });
  expect(repriced.rows[2]).toMatchObject({ price: "20", basis: "" });
  expect((await api("GET", "/investments/review")).losses[0].loss).toBe("9.00");
  await api("POST", path, { kind: "positions", csv: positions, revision: draft.revision }, 409);
  const card = accounts.find((a: { name: string }) => a.name === "Test Visa");
  const input = {
    kind: "transactions",
    csv: "Date,Name,Amount,ID\n" + today + ",Transfer in,25.00,c-44",
    adjustBalance: true,
  };
  const cardPath = "/imports/" + card.id;
  const first = await api("POST", cardPath, input);
  expect(first.balanceAfter).toBe("335.75");
  await api("POST", cardPath, { ...input, adjustBalance: false, confirmation: first.confirmation }, 409);
  await api("POST", cardPath, { ...input, confirmation: first.confirmation });
  const duplicate = await api("POST", cardPath, input);
  expect(duplicate.balanceAfter).toBe("335.75");
  expect(duplicate.changes).toBe(0);
  const readonly = await api(
    "POST",
    "/advisor",
    { scope: "portfolio", question: "How much of my portfolio is ABC?" },
    200,
  );
  // Both the five taxable shares and the single Roth share now use $12.
  expect(readonly.answer).toContain("$72.00");
  expect(readonly.answer).toContain("Known basis $70.00");
  const specific = await api(
    "POST",
    "/advisor",
    { scope: "portfolio", question: "What is my ABC allocation?" },
    200,
  );
  expect(specific.answer).toContain("ABC makes up");

  await api("PATCH", "/accounts/bad-id", { name: "Invalid" }, 400);
  await api("GET", "/aggregations/spending?startDate=2026-02-30", undefined, 400);
  const goal = {
    kind: "savings",
    name: "Car",
    targetAmount: "200",
    currentAmountOverride: "50",
    targetDate: today,
  };
  await api("POST", "/goals", { ...goal, targetAmount: "0" }, 400);
  await api("POST", "/goals", { ...goal, targetDate: "2026-02-29" }, 400);
  await api("POST", "/goals", { ...goal, linkedAccountId: card.id }, 400);
  await other("POST", "/goals", { ...goal, linkedAccountId: card.id }, 404);
  const created = await api("POST", "/goals", goal);
  expect(created).toMatchObject({ progressPercent: 25, monthlyPace: "150.00" });
  await other("PATCH", "/goals/" + created.id, { name: "Other" }, 404);
  await api("PATCH", "/goals/" + created.id, { targetAmount: null }, 400);
  expect(
    await api("PATCH", "/goals/" + created.id, {
      kind: "debt_payoff",
      targetAmount: "400",
      linkedAccountId: card.id,
      targetDate: null,
    }),
  ).toMatchObject({ currentAmount: "64.25", monthlyPace: null });
  await api("DELETE", "/goals/" + created.id);
  const worth = () => api("GET", "/aggregations/net-worth?series=true");
  const balances = {
    kind: "balances",
    csv: "Date,Ending balance\n2022-07-31,535.25\n2022-09-30,435.25",
  };
  const changes = await api("POST", cardPath, balances);
  expect(changes).toMatchObject({ changes: 1, replaced: 1, duplicates: 1 });
  await api("POST", cardPath, {
    ...balances,
    confirmation: changes.confirmation,
  });
  await api("POST", cardPath, { ...balances, confirmation: changes.confirmation }, 409);
  await api("POST", cardPath, { kind: "balances", csv: "Date,Balance\n" + today + ",123" }, 400);
  await api("POST", cardPath, { ...balances, csv: balances.csv + "\n2022-09-30,420" }, 400);
  const brokerHistory = {
    kind: "balances",
    csv: "Date,Balance\n2022-08-31,1000.00",
  };
  const before = await api("POST", path, brokerHistory);
  await api("POST", path, {
    ...brokerHistory,
    confirmation: before.confirmation,
  });
  const old = await worth();
  expect(old.series.map((p: { netWorth: string }) => Number(p.netWorth)).slice(0, 3)).toEqual([
    -535.25, 464.75, 564.75,
  ]);
  expect(old.series[2].accounts).toBe(2);
  expect(Number(old.series[2].assets)).toBe(1000);
  expect(Number(old.series[2].liabilities)).toBe(435.25);
  expect(Number(old.netWorth)).toBeCloseTo(80.15 + 12 - 335.75, 2);
  const asset = {
    name: "Emergency cash",
    category: "cash",
    kind: "asset",
    currentValue: "350",
  };
  const saved = await api("POST", "/manual-assets", asset);
  await other("DELETE", "/manual-assets/" + saved.id, undefined, 404);
  const otherCurrency = await api("POST", "/manual-assets", {
    ...asset,
    currency: "EUR",
  });
  const loan = await api("POST", "/manual-assets", {
    kind: "liability",
    name: "Loan",
    category: "loan",
    currentValue: "50",
  });
  expect((await api("GET", "/manual-assets")).totals).toMatchObject({
    assetsValue: "350",
    liabilitiesValue: "50",
    currency: "USD",
  });
  expect(Number((await worth()).netWorth)).toBeCloseTo(Number(old.netWorth) + 300, 2);
  expect((await worth()).series).toEqual(old.series);
  for (const { id } of [saved, otherCurrency, loan]) await api("DELETE", "/manual-assets/" + id);
  expect((await worth()).netWorth).toBe(old.netWorth);
  const dates = [14, 7, 0].map((days) =>
    new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10),
  );
  const dues = {
    kind: "transactions",
    csv:
      "Date,Description,Amount,Category,ID\n" +
      dates.map((d, i) => [d, "Membership", "-21", "Entertainment", "dues" + i].join(",")).join("\n"),
  };
  const preview = await api("POST", cardPath, dues);
  await api("POST", cardPath, { ...dues, confirmation: preview.confirmation });
  const recurring = async () => (await api("GET", "/recurring")).outflows;
  expect(await recurring()).toMatchObject([
    {
      description: "Membership",
      monthlyEstimate: "91.00",
      frequency: "WEEKLY",
    },
  ]);
  const { id } = (await api("GET", "/transactions?search=Membership")).transactions[0];
  const txn = "/transactions/" + id;
  await api("PATCH", txn, { categoryOverride: "TRANSFER_OUT" });
  expect(await recurring()).toHaveLength(0);
  await api("PATCH", txn, { categoryOverride: null });
  expect(await recurring()).toHaveLength(1);
  await api("PUT", txn + "/splits", {
    splits: [
      { amount: "18", category: "TRANSFER_OUT" },
      { amount: "3", category: "FOOD_AND_DRINK" },
    ],
  });
  expect(await recurring()).toHaveLength(0);
  await api("DELETE", txn + "/splits");
  expect(await recurring()).toHaveLength(1);
  await api("DELETE", cardPath + txn);
  expect(await recurring()).toHaveLength(0);
  const search = "/transactions?search=Coffee%20House";
  const [purchase, refund] = (await api("GET", search)).transactions.sort(
    (a: { amount: string }, b: { amount: string }) => Number(b.amount) - Number(a.amount),
  );
  const change = "/transactions/" + purchase.id;
  await api("PATCH", change, { useMerchantRule: true, categoryOverride: "bad" }, 400);
  await api("PATCH", "/transactions/" + refund.id, {
    categoryOverride: "TRAVEL",
  });
  await api("PATCH", change, {
    useMerchantRule: true,
    categoryOverride: "ENTERTAINMENT",
    tags: ["rule"],
  });
  const rules = "/transactions/merchant-rules";
  const [rule] = await api("GET", rules);
  expect(rule).toMatchObject({
    accountId: card.id,
    category: "ENTERTAINMENT",
    merchant: "Coffee House",
  });
  expect(await other("GET", rules)).toHaveLength(0);
  await other("DELETE", rules + "/" + rule.id, undefined, 404);
  expect((await api("GET", search + "&category=ENTERTAINMENT&tags=rule")).transactions[0]).toMatchObject({
    id: purchase.id,
    ruleCategory: "ENTERTAINMENT",
    categoryOverride: null,
  });
  expect((await api("GET", search + "&category=TRAVEL")).transactions[0]).toMatchObject({
    id: refund.id,
    categoryOverride: "TRAVEL",
  });
  const fresh = {
    kind: "transactions",
    csv: "Date,Name,Amount,ID\n" + today + ",Coffee House,-4.40,extra",
  };
  await api("POST", cardPath, {
    ...fresh,
    confirmation: (await api("POST", cardPath, fresh)).confirmation,
  });
  expect((await api("GET", search + "&report=expense&category=ENTERTAINMENT")).reportTotal).toBe("13.15");
  expect((await api("GET", search + "&category=ENTERTAINMENT")).total).toBe(2);
  await api("DELETE", rules + "/" + rule.id);
  expect((await api("GET", search + "&category=FOOD_AND_DRINK")).total).toBe(1);
  expect((await api("GET", search + "&category=UNCATEGORIZED")).total).toBe(1);
  expect((await api("GET", search + "&category=TRAVEL")).total).toBe(1);
  expect((await api("GET", search + "&report=expense")).reportTotal).toBe("10.65");
  const reportPath = "/transactions/statement?month=" + month;
  expect((await api("GET", reportPath)).csv).toContain("Test Visa");
  expect((await other("GET", reportPath)).csv).not.toContain("Test Visa");
  await api("GET", "/transactions/statement?month=2025-13", undefined, 400);
});

test("multi-account uploads keep Roth and taxable rows separate and strip account identifiers", async ({
  page,
  request,
}) => {
  const api = await signed(request);
  const accounts = await api("GET", "/accounts");
  const broker = accounts.find((a: { name: string }) => a.name === "brokerage");
  const multi =
    "Account Number,Account Name,Routing Number,Date,Action,Symbol,Amount,Description,ID\n" +
    '1212123344,Individual,88990011,2024-02-01,dividend,MTAX,8.75,"Example, Inc.",t1\n' +
    "3434341122,Roth IRA,88990011,2024-02-01,dividend,MRTH,42.25,Other payout,r1";
  await api("POST", "/imports/" + broker.id, { kind: "activity", csv: multi }, 400);
  await page.goto("/sign-in");
  await page.getByLabel("Local password").fill(password);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await page.waitForURL("/");
  await page.goto("/import?account=" + broker.id);
  await page.getByRole("button", { name: "Trade history", exact: true }).click();
  const uploads: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/imports/" + broker.id))
      uploads.push(r.postDataJSON().csv);
  });
  await page.getByLabel("Choose a CSV file").setInputFiles({
    name: "broker.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(multi),
  });
  const select = page.getByLabel("Account in statement"),
    preview = page.getByRole("button", { name: "Preview import" });
  await expect(select).toContainText("••••3344");
  await expect(select).toContainText("Roth IRA");
  await expect(page.locator("body")).not.toContainText("1212123344");
  await expect(preview).toBeDisabled();
  expect(uploads).toHaveLength(0);
  await select.selectOption("0");
  await preview.click();
  await expect(page.getByText(/Example, Inc\./)).toBeVisible();
  await select.selectOption("1");
  await expect(page.getByRole("button", { name: "Import rows" })).toHaveCount(0);
  await select.selectOption("0");
  await preview.click();
  await page.getByRole("button", { name: "Import rows" }).click();
  await expect(page.getByText("1 row imported")).toBeVisible();
  expect(uploads).toHaveLength(3);
  for (const sent of uploads) {
    expect(sent).toContain('"Example, Inc."');
    expect(sent).not.toMatch(/Account|Routing|1212123344|3434341122|88990011|Roth IRA|MRTH|42.25/);
  }
  expect((await api("GET", "/investments/transactions?ticker=MRTH")).total).toBe(0);
  expect((await api("GET", "/investments/transactions?ticker=MTAX")).transactions).toMatchObject([
    { accountId: broker.id },
  ]);
});

test("closed positions still warn about recent taxable sales and Roth repurchases", async ({
  page,
  request,
}) => {
  const api = await signed(request);
  const accounts = await api("GET", "/accounts");
  async function trade(name: string, rows: string) {
    const account = accounts.find((a: { name: string }) => a.name === name);
    const path = "/imports/" + account.id;
    const input = {
      kind: "activity",
      csv: "Date,Action,Symbol,Quantity,Price,Amount,ID\n" + rows,
    };
    const preview = await api("POST", path, input);
    await api("POST", path, { ...input, confirmation: preview.confirmation });
  }
  await trade(
    "brokerage",
    "2021-01-01,buy,BND,2,90,180,opening-bnd\n" + today + ",sell,BND,2,70,140,closing-bnd",
  );
  await trade("roth", today + ",buy,BND,1,70,70,roth-bnd");
  const review = await api("GET", "/investments/review?contribution=400");
  expect(review.recentSales).toMatchObject([
    {
      symbol: "BND",
      grossLoss: "40.00",
      sold: today,
      purchases: [{ account: "roth", retirement: true, date: today }],
    },
  ]);
  const answer = await api(
    "POST",
    "/advisor",
    { scope: "portfolio", question: "Check recent wash-sale windows for BND" },
    200,
  );
  expect(answer.plan).toMatchObject({ tool: "recentSales", term: "BND" });
  expect(answer.evidence[0]).toMatchObject({
    href: "/investments?tab=tax",
    value: "−$40.00",
  });
  expect(answer.evidence[0].label).toContain("roth");
  const skipped = await api(
    "POST",
    "/advisor",
    { scope: "portfolio", question: "Allocate $400 while avoiding wash sales" },
    200,
  );
  expect(skipped.scenario.skipSymbols).toContain("BND");
  await page.goto("/sign-in");
  await page.getByLabel("Local password").fill(password);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await page.getByRole("link", { name: "Investments", exact: true }).click();
  await page.getByRole("button", { name: "Allocation", exact: true }).click();
  await page.getByLabel("New contribution").fill("400");
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.getByText(/This scenario buys .*BND/)).toBeVisible();
  await page.getByRole("button", { name: "Tax review" }).click();
  await expect(page.getByText("$40.00 estimated gross loss")).toBeVisible();
  await page.getByText("1 nearby purchase", { exact: true }).click();
  await expect(page.getByText(/roth · Retirement · /)).toBeVisible();
  await page.getByRole("button", { name: "Exclude recent sales from contribution" }).click();
  await expect(page.getByRole("button", { name: "Include BND again" })).toBeVisible();
  await expect(page.getByText("Modeled contribution $400.00")).toBeVisible();
});

// Exercise an unlinked card on the existing private session. Starting a new
// browser login for every fixture would trigger Fin's sign-in rate limit.
async function checkPersonalCardUpload(page: import("@playwright/test").Page, request: APIRequestContext) {
  const api = await signed(request);
  const { id } = await api("POST", "/imports/accounts", {
    kind: "credit card",
    name: "Personal card",
    institution: "Capital One",
    balance: "123",
  });
  const year = Number(today.slice(0, 4)) - 1;
  const pdf = cardPdf(year);
  const other = cardPdf(year, { second: true });
  await page.goto("/import?account=" + id);
  const file = page.getByLabel("Choose Capital One PDFs and an optional CSV");
  const preview = page.getByRole("button", { name: "Preview import" });
  const sent: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().endsWith("/imports/" + id)) sent.push(req.postData()!);
  });
  await file.setInputFiles([pdf, cardCsv(year, { suffix: "9999" })]);
  await expect(page.getByRole("alert")).toContainText("card endings");
  await expect(preview).toBeDisabled();
  await file.setInputFiles([pdf, cardCsv(year, { extra: true })]);
  await expect(page.getByRole("alert")).toContainText("CSV and PDF disagree");
  await file.setInputFiles([other, cardCsv(year), pdf]);
  await expect(page.getByText(/3 in both sources counted once/)).toBeVisible();
  expect(sent).toHaveLength(0);
  await expect(page.getByLabel(/Include missing balances/)).toBeChecked();
  await preview.click();
  await expect(page.getByText(/10 of 10 rows/)).toBeVisible();
  await expect(page.getByText(/2 new statement balances/)).toBeVisible();
  const save = page.getByRole("button", { name: "Import transactions and balances" });
  await expect(save).toBeDisabled();
  await page.getByLabel(/checked the account, dates/).check();
  await save.click();
  await expect(page.getByText(/10 rows imported/)).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[0]).not.toMatch(/%PDF|Private|999999999|1234|Person #/);
  const card = (await api("GET", "/accounts")).find((a: { id: string }) => a.id === id);
  expect(card.currentBalance).toBe("123");
  await file.setInputFiles([pdf, other]);
  await preview.click();
  await expect(page.getByText(/0 of 10 rows to import/)).toBeVisible();
  await expect(page.getByText(/0 new statement balances/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Import rows", exact: true })).toBeDisabled();
  await file.setInputFiles(cardCsv(year));
  await preview.click();
  await expect(page.getByText(/0 of 3 rows to import/)).toBeVisible();
  expect(JSON.parse(sent.at(-1)!).cardStatements).toEqual([]);
  const sample = await signed(request, "sample");
  await sample("POST", "/imports/" + id, JSON.parse(sent[0]), 404);
}

test("bills and subscriptions show amounts due, link charges, and preserve corrections through detection refresh", async ({ page, request }) => {
  const api = await signed(request);
  const sample = await signed(request, "sample");
  const card = (await api("GET", "/accounts")).find((a: { name: string }) => a.name === "Test Visa");
  const dates = [15, 8, 1].map((days) => new Date(Date.parse(today) - days * 86400000).toISOString().slice(0, 10));
  const input = {
    kind: "transactions",
    csv: "Date,Description,Amount,Category,ID\n" +
      dates.map((date, i) => `${date},Reading Membership,-12.50,Entertainment,reading-dues-${i}`).join("\n"),
  };
  const path = "/imports/" + card.id;
  const preview = await api("POST", path, input);
  await api("POST", path, { ...input, confirmation: preview.confirmation });
  const recurring = async () => (await api("GET", "/recurring/payments")) as import("@fin/shared").PaymentsResponse;
  const before = await recurring();
  const payment = before.payments.find((item) => item.name === "Reading Membership")!;
  const dollars = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  expect(payment.kind).toBe("subscription");
  const paymentPath = `/recurring/payments/${payment.accountId}/${payment.key}`;
  await sample("GET", paymentPath + "/charges", undefined, 404);
  await sample("PUT", paymentPath, { hidden: true }, 404);
  await api("PUT", paymentPath, { nextDate: "2026-02-30" }, 400);

  const samplePlan = (await sample("GET", "/recurring/payments")) as import("@fin/shared").PaymentsResponse;
  expect(samplePlan.payments).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Netflix", kind: "subscription" }),
    expect.objectContaining({ source: "liability", kind: "bill", amount: "41.00" }),
  ]));

  await page.setViewportSize({ width: 390, height: 844 });
  // Use this fixture's API session so the browser suite stays within the login rate limit.
  await page.addInitScript((session) => {
    sessionStorage.setItem("fin.local", JSON.stringify(session));
  }, apiSessions.get("personal"));
  await page.goto("/recurring");
  const subscriptions = page.getByRole("region", { name: "Subscriptions", exact: true });
  const bills = page.getByRole("region", { name: "Bills", exact: true });
  await subscriptions.getByRole("button", { name: /Reading Membership/ }).click();
  const detail = page.getByRole("dialog");
  await expect(detail.getByRole("heading", { name: "Charge history" })).toBeVisible();
  const charges = detail.getByRole("link", { name: /Reading Membership/ });
  await expect(charges).toHaveCount(3);
  await charges.first().click();
  await expect(page.getByPlaceholder("Add a note…")).toBeVisible();
  await page.goto("/recurring");
  await subscriptions.getByRole("button", { name: /Reading Membership/ }).click();
  await detail.getByRole("button", { name: "Correct detection" }).click();
  await detail.getByLabel("Display name").fill("Reading dues");
  await detail.getByRole("combobox", { name: "Type", exact: true }).selectOption("bill");
  await detail.getByRole("combobox", { name: "Frequency", exact: true }).selectOption("MONTHLY");
  await detail.getByLabel("Amount (USD)", { exact: true }).fill("19.50");
  await detail.getByLabel("Next due date").fill(today);
  await detail.getByRole("button", { name: "Save corrections" }).click();
  await expect(bills.getByRole("button", { name: /Reading dues.*Due today/ })).toBeVisible();
  await expect(bills.getByText(dollars(Number(before.remaining.bill) + 19.5), { exact: true }).first()).toBeVisible();
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();

  const history = await api("GET", paymentPath + "/charges");
  const txn = "/transactions/" + history.charges[0].id;
  await api("PATCH", txn, { categoryOverride: "TRANSFER_OUT" });
  expect((await recurring()).payments.some((item) => item.key === payment.key)).toBe(false);
  await api("PATCH", txn, { categoryOverride: null });
  expect((await recurring()).payments.find((item) => item.key === payment.key)).toMatchObject({
    name: "Reading dues", amount: "19.50", kind: "bill", remainingDates: [today],
  });

  await page.reload();
  await bills.getByRole("button", { name: /Reading dues/ }).click();
  await detail.getByRole("button", { name: "Mark due date paid" }).click();
  await expect(bills.getByText(dollars(Number(before.remaining.bill)), { exact: true }).first()).toBeVisible();
  await bills.getByRole("button", { name: /Reading dues/ }).click();
  await detail.getByRole("button", { name: "Correct detection" }).click();
  await detail.getByLabel("Hide this payment from upcoming totals").check();
  await detail.getByRole("button", { name: "Save corrections" }).click();
  await expect(bills.getByRole("button", { name: /Reading dues/ })).toHaveCount(0);
  await page.getByText(/Hidden, inactive & paid/).click();
  await page.getByRole("button", { name: /Reading dues/ }).click();
  await detail.getByRole("button", { name: "Correct detection" }).click();
  await detail.getByRole("button", { name: "Reset corrections" }).click();
  await expect(subscriptions.getByRole("button", { name: /Reading Membership/ })).toBeVisible();
  for (const charge of history.charges) {
    await api("DELETE", path + "/transactions/" + charge.id);
  }
});

async function importReviewRows(api: Awaited<ReturnType<typeof signed>>, accountId: string, rows: string[]) {
  const path = "/imports/" + accountId;
  const input = { kind: "transactions", csv: ["Date,Description,Amount,Category,Time,ID", ...rows].join("\n") };
  const draft = await api("POST", path, input);
  expect(draft.changes).toBe(rows.length);
  await api("POST", path, { ...input, confirmation: draft.confirmation });
}

async function removeReviewAccounts(api: Awaited<ReturnType<typeof signed>>, accountIds: string[]) {
  const accounts = (await api("GET", "/accounts")) as import("@fin/shared").AccountDto[];
  for (const account of accounts.filter(({ id }) => accountIds.includes(id))) {
    await api("DELETE", "/items/" + account.itemId);
  }
}

async function useReviewSession(page: import("@playwright/test").Page) {
  await page.addInitScript((session) => {
    sessionStorage.setItem("fin.local", JSON.stringify(session));
  }, apiSessions.get("personal"));
}

test("cash forecast projects checking activity and compares a movable $500 transfer", async ({ page, request }) => {
  const api = await signed(request);
  const sample = await signed(request, "sample");
  const at = (offset: number) => new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10);
  const checking = await api("POST", "/imports/accounts", { kind: "checking", name: "Forecast Checking", institution: "Forecast Fixture", balance: "1000" });
  const card = await api("POST", "/imports/accounts", { kind: "credit card", name: "Forecast Card", institution: "Forecast Fixture", balance: "300", minimum: "80", due: at(1) });
  const recurringRows = (dates: number[], name: string, amount: number, category: string) =>
    dates.map((offset, i) => [at(offset), name, amount, category, "", name + i].join(","));
  await importReviewRows(api, checking.id, [
    ...recurringRows([-19, -12, -5], "Trail Membership", -100, "ENTERTAINMENT"),
    ...recurringRows([-17, -10, -3], "Power Company", -50, "Utilities"),
    ...recurringRows([-38, -24, -10], "Forecast Payroll", 300, "INCOME"),
  ]);
  await importReviewRows(api, card.id, recurringRows([-19, -12, -5], "Card Membership", -250, "ENTERTAINMENT"));

  const path = "/recurring/cash-forecast?accountId=";
  await sample("GET", path + checking.id, undefined, 404);
  await api("GET", path + card.id, undefined, 404);
  const forecast = (await api("GET", path + checking.id)) as import("@fin/shared").CashForecastInputs;
  expect(forecast).toMatchObject({ start: today, end: at(29), startingBalance: "1000.00" });
  expect(forecast.scheduled.filter((event) => event.kind === "deposit").map((event) => event.date)).toEqual([at(4), at(18)]);
  expect(forecast.scheduled.filter((event) => event.kind === "subscription").map((event) => event.date))
    .toEqual([at(2), at(9), at(16), at(23)]);
  expect(forecast.scheduled.some((event) => event.name === "Card Membership")).toBe(false);
  expect(forecast.optionalBills).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Forecast Card", date: at(1), amount: "80.00" }),
  ]));

  await useReviewSession(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/cash-forecast");
  await page.getByLabel("Checking account").selectOption(checking.id);
  const baseline = page.getByRole("heading", { name: "Lowest projected balance" }).locator("..");
  const scenario = page.getByRole("heading", { name: "Lowest with transfer" }).locator("..");
  const lowDate = () => baseline.locator("time").getAttribute("datetime");
  await expect(baseline.getByText("$900.00")).toBeVisible();
  expect(await lowDate()).toBe(at(2));
  await expect(scenario.getByText("$400.00")).toBeVisible();
  await expect(page.getByText("Forecast Payroll", { exact: true }).first()).toBeVisible();
  await page.getByLabel("Transfer date").fill(at(18));
  await expect(scenario.getByText("$500.00")).toBeVisible();
  await expect(scenario.locator("time")).toHaveAttribute("datetime", at(25));
  await page.getByRole("checkbox", { name: /Forecast Card/ }).check();
  await expect(baseline.getByText("$820.00")).toBeVisible();
  await expect(scenario.getByText("$420.00")).toBeVisible();
  await page.getByLabel("Amount (USD)").fill("-500");
  await expect(page.getByRole("alert")).toContainText("Enter a dollar amount");
  await expect(scenario.getByText("—", { exact: true })).toBeVisible();
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  expect((await api("GET", path + checking.id)).startingBalance).toBe("1000.00");
  await removeReviewAccounts(api, [checking.id, card.id]);
});

test("monthly close flags gaps and transfers, then excludes and restores only the approved duplicate", async ({ page, request }) => {
  const api = await signed(request);
  const sample = await signed(request, "sample");
  const month = "2024-04";
  const checking = await api("POST", "/imports/accounts", { kind: "checking", name: "Close Checking", institution: "Close Fixture", balance: "2000" });
  const card = await api("POST", "/imports/accounts", { kind: "credit card", name: "Close Card", institution: "Close Fixture", balance: "600" });
  await importReviewRows(api, checking.id, [
    "2024-04-06,Card funds transfer,-250,Transfer,,funding",
    "2024-04-12,External transfer,-77,Transfer,,unmatched",
    "2024-04-08,April Market,-42.75,Groceries,09:15,market-a",
    "2024-04-08,April Market,-42.75,Groceries,18:30,market-b",
    "2024-04-08,April Market,42.75,Groceries,,refund",
    "2024-04-09,April Market,-42.75,Groceries,,other-day",
  ]);
  await importReviewRows(api, card.id, ["2024-04-07,Payment received,250,,,payment"]);
  const close = async () => (await api("GET", "/transactions/monthly-close?month=" + month)) as import("@fin/shared").MonthlyClose;
  const initial = await close();
  expect(initial.statements.find((account) => account.accountId === checking.id)).toMatchObject({
    missingDays: 30, uncovered: [{ start: "2024-04-01", end: "2024-04-30" }],
  });
  const duplicate = initial.duplicates.find((group) => group.rows[0].accountId === checking.id)!;
  expect(duplicate.rows.map((row) => row.time).sort()).toEqual(["09:15", "18:30"]);
  expect(initial.pairs).toEqual(expect.arrayContaining([
    expect.objectContaining({ out: expect.objectContaining({ accountId: checking.id }), incoming: expect.objectContaining({ accountId: card.id }) }),
  ]));
  expect(initial.unmatched).toEqual(expect.arrayContaining([
    expect.objectContaining({ row: expect.objectContaining({ accountId: checking.id, description: "External transfer" }), reviewed: false }),
  ]));

  const acted = duplicate.rows.find((row) => row.time === "18:30")!;
  const kept = duplicate.rows.find((row) => row.id !== acted.id)!;
  const approval = { month, action: "exclude", id: acted.id, keptId: kept.id, confirmation: duplicate.confirmation };
  await sample("PUT", "/transactions/monthly-close", approval, 409);
  const ask = await api("POST", "/advisor", { scope: "finance", question: "Review the monthly close for April 2024" }, 200);
  expect(ask.plan).toMatchObject({ tool: "monthlyClose", start: "2024-04-01" });
  expect(ask.evidence).toEqual(expect.arrayContaining([expect.objectContaining({ href: "/transactions?id=" + acted.id })]));

  const expenses = async () => (await api("GET", `/transactions?accountId=${checking.id}&startDate=2024-04-01&endDate=2024-04-30&report=expense`)).reportTotal;
  expect(await expenses()).toBe("85.5");
  await useReviewSession(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/monthly-close?month=" + month);
  const statements = page.getByRole("region", { name: "Statement coverage" });
  await expect(statements.getByText("Close Checking", { exact: true })).toBeVisible();
  await expect(statements.getByRole("link", { name: /Apr 1, 2024.*Apr 30, 2024/ }).first()).toBeVisible();

  const transfers = page.getByRole("region", { name: "Transfers", exact: true });
  await transfers.getByRole("button", { name: "Review match" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("link", { name: /Card funds transfer/ })).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Payment received/ })).toBeVisible();
  await dialog.getByRole("button", { name: "Approve transfer" }).click();
  await expect(transfers.getByRole("button", { name: "Review match" })).toHaveCount(0);
  await transfers.getByRole("button", { name: "Keep current category" }).click();
  await expect(transfers.getByText(/Reviewed unmatched transfers/)).toBeVisible();
  expect((await close()).unmatched.find(({ row }) => row.description === "External transfer")?.reviewed).toBe(true);

  const duplicates = page.getByRole("region", { name: "Possible duplicates", exact: true });
  await duplicates.getByRole("button", { name: "Keep all entries" }).click();
  await expect(duplicates.getByText(/Groups kept as separate entries/)).toBeVisible();
  await duplicates.getByText(/Groups kept as separate entries/).click();
  await duplicates.getByRole("button", { name: "Reopen group" }).click();
  await duplicates.getByRole("link", { name: /April Market.*18:30/ }).locator("..")
    .getByRole("button", { name: "Review this copy" }).click();
  await expect(dialog.getByRole("link", { name: /April Market.*18:30/ })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Open the record to keep" })).toHaveAttribute("href", "/transactions?id=" + kept.id);
  await dialog.getByRole("button", { name: "Approve exclusion" }).click();
  await expect(duplicates.getByText(/Approved duplicate decisions/)).toBeVisible();
  await api("PUT", "/transactions/monthly-close", approval, 409);
  expect(await expenses()).toBe("42.75");
  expect((await api("GET", "/transactions?id=" + acted.id)).total).toBe(1);
  expect((await api("GET", "/transactions?id=" + kept.id)).total).toBe(1);
  expect((await api("GET", "/aggregations/report?month=" + month)).excludedDuplicates).toBe(1);
  expect((await api("GET", "/transactions/statement?month=" + month)).csv).toContain('"duplicate","USD",-42.7500,0,0,0');
  await duplicates.getByText(/Approved duplicate decisions/).click();
  await duplicates.getByRole("button", { name: "Restore to totals" }).click();
  await expect(duplicates.getByRole("button", { name: "Keep all entries" })).toBeVisible();
  expect(await expenses()).toBe("85.5");
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await removeReviewAccounts(api, [checking.id, card.id]);
});

test("a transfer across months stays reviewable, a late-posted purchase remains searchable, and the CSV reconciles", async ({
  request,
  page,
}) => {
  const api = await signed(request);
  const bank = await api("POST", "/imports/accounts", {
    kind: "checking",
    name: "Main checking",
    institution: "Test Bank",
    balance: "500",
  });
  const card = (await api("GET", "/accounts")).find((a: { name: string }) => a.name === "Test Visa");
  const load = async (id: string, content: string) => {
    const body = { kind: "transactions", csv: content };
    const path = "/imports/" + id;
    const preview = await api("POST", path, body);
    return api("POST", path, { ...body, confirmation: preview.confirmation });
  };
  await load(
    bank.id,
    "Date,Name,Amount,Category\n2024-01-31,Online movement,-345.11,\n2024-01-12,Northstar Payroll,3000,Income",
  );
  await load(
    card.id,
    "Transaction Date,Posting Date,Name,Amount,Category,Time\n2024-01-31,2024-02-02,Teahouse,-12.50,Food,08:42\n2024-01-31,2024-02-01,Card settle,345.11,,",
  );
  const endpoint = "/transactions/transfer-candidates";
  const [candidate] = await api("GET", endpoint + "?month=2024-01");
  expect(candidate.out.account).toBe("Main checking");
  expect(candidate.incoming.account).toBe("Test Visa");
  const input = {
    month: "2024-01",
    out: candidate.out.id,
    incoming: candidate.incoming.id,
    confirmation: candidate.confirmation,
  };
  await api("PUT", endpoint, { ...input, confirmation: "0".repeat(64) }, 409);
  await api("PATCH", "/transactions/" + input.out, { note: "=TEST" });
  const evidence = await api(
    "POST",
    "/advisor",
    {
      scope: "finance",
      question: 'Show "Teahouse" purchases on 2024-01-31 at 8:42 AM',
    },
    200,
  );
  expect(evidence.answer).toContain("Posted 2024-02-02");
  expect(evidence.evidence[0].value).toBe("-$12.50");
  expect(Number((await api("GET", "/aggregations/review?month=2024-01")).current.outflow)).toBe(345.11);
  await page.goto("/sign-in");
  await page.getByLabel("Local password").fill(password);
  await page.getByRole("button", { name: "Unlock workspace" }).click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.goto("/cash-flow?month=2024-01");
  await page.getByRole("button", { name: /Review transfers/ }).click();
  await expect(page.getByText("Possible card payment")).toBeVisible();
  await page.getByRole("button", { name: "Confirm and exclude" }).click();
  await expect(page.getByText(/No unambiguous matches/)).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download 2024-01 CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("fin-2024-01.csv");
  const statement = await readFile(await file.path(), "utf8");
  expect(statement).toContain('"CREDIT_CARD_PAYMENT","transfer","USD",-345.1100,0,0,0,"\'=TEST"');
  expect(statement).toContain('"INCOME","income","USD",3000.0000,3000.0000,0,3000.0000');
  expect(statement).not.toContain("Teahouse");
  await api("PUT", endpoint, input, 409);
  expect(await api("GET", endpoint + "?month=2024-02")).toHaveLength(0);
  expect(Number((await api("GET", "/aggregations/review?month=2024-01")).current.outflow)).toBe(0);
  expect(Number((await api("GET", "/aggregations/review?month=2024-02")).current.outflow)).toBe(12.5);
  const receiptId = evidence.evidence[0].href.split("=")[1];
  await api("PATCH", "/transactions/" + receiptId, { tags: ["dining"] });
  const askSpending = (period: string) =>
    api(
      "POST",
      "/advisor",
      {
        scope: "finance",
        question: `What did I spend on dining in ${period} on my Test Visa?`,
      },
      200,
    );
  expect((await askSpending("January 2024")).evidence).toEqual([]);
  const rewards = await api("POST", "/imports/accounts", {
    kind: "credit card",
    name: "Test Visa Rewards",
    institution: "Test Bank",
    balance: "90",
  });
  await load(rewards.id, "Date,Name,Amount,Category\n2024-02-03,Sunset Cafe,-89,Food");
  const february = await askSpending("February 2024");
  expect(february.plan.account).toBe("Test Visa");
  expect(february.metric.value).toBe("12.5");
  expect(february.evidence.map((row: { href: string }) => row.href)).toEqual([
    "/transactions?id=" + receiptId,
  ]);
  const ambiguous = await api(
    "POST",
    "/advisor",
    {
      scope: "finance",
      question: "How much did I spend on my Main checking and Test Visa accounts in February 2024?",
    },
    200,
  );
  expect(ambiguous.answer).toMatch(/Which account/);
  expect(ambiguous.metric).toBeUndefined();
  expect((await api("GET", "/accounts")).find((a: { id: string }) => a.id === bank.id).currentBalance).toBe(
    "500",
  );

  // Check the full path from two statement types to an account-specific,
  // flow-adjusted return, the activity record and a manual correction.
  const portfolio = await api("POST", "/imports/accounts", {
    kind: "brokerage",
    name: "Performance account",
    institution: "Test Broker",
    balance: "135000",
  });
  const upload = async (kind: string, csv: string) => {
    const path = "/imports/" + portfolio.id;
    const preview = await api("POST", path, { kind, csv });
    return api("POST", path, { kind, csv, confirmation: preview.confirmation });
  };
  await upload("balances", "Date,Balance\n2025-05-31,100000\n2025-06-30,135000");
  const movements = "Date,Action,Amount\n2025-06-06,withdrawal,2000\n2025-06-11,deposit,20000";
  expect((await upload("activity", movements)).changes).toBe(2);
  expect(
    (
      await api("POST", "/imports/" + portfolio.id, {
        kind: "activity",
        csv: movements,
      })
    ).changes,
  ).toBe(0);
  const rp = "/investments/performance?accountId=" + portfolio.id + "&start=2025-06-01&end=2025-06-30";
  const otherBroker = (await api("GET", "/accounts")).find((a: { name: string }) => a.name === "brokerage");
  const grouped = await api("GET", rp.replace(portfolio.id, portfolio.id + "," + otherBroker.id));
  expect(grouped.accounts).toHaveLength(2);
  expect(grouped.returnPercent).toBeNull();
  await api("GET", rp.replace(portfolio.id, portfolio.id + "," + randomUUID()), undefined, 404);
  const result = await api("GET", rp);
  expect(result).toMatchObject({
    netFunding: "18000.00",
    gain: "17000.00",
    returnPercent: 15.31,
    unknownCount: 0,
    fundingCount: 2,
    provisional: false,
  });
  expect(result.movements.map((e: { amount: string }) => e.amount)).toEqual(["20000", "-2000"]);
  expect(await api("GET", rp.replace("2025-06-01", "2025-06-02"))).toMatchObject({
    opening: null,
    gain: null,
    returnPercent: null,
  });
  await api("GET", rp.replace("2025-06-30", "2025-06-31"), undefined, 400);
  const path = "/investments?tab=returns&start=2025-06-01&end=2025-06-30&account=" + portfolio.id;
  await page.goto(path);
  await expect(page.getByTestId("period-return")).toHaveText("+15.31%");
  await expect(page.getByTestId("period-gain")).toHaveText("$17,000.00");
  await page.getByRole("link", { name: /Withdrawal/ }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody tr")).toContainText("-$2,000.00");
  await page.goto(path);
  await page.getByRole("link", { name: "Import balances" }).click();
  await expect(page.getByRole("button", { name: "Balance history" })).toHaveAttribute("aria-pressed", "true");
  await page.goto(path);
  await page.getByRole("link", { name: "Record activity" }).click();
  await page.getByLabel("Activity date").fill("2025-06-30");
  await page.getByRole("combobox", { name: "Action", exact: true }).selectOption("contribution");
  await expect(page.getByLabel("Activity ticker")).toHaveCount(0);
  await page.getByLabel("Settlement amount").fill("500");
  await page.getByRole("button", { name: "Review activity" }).click();
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expect(page.getByRole("heading", { name: "Transaction recorded" })).toBeVisible();
  await page.goto(path);
  await expect(page.getByTestId("period-gain")).toHaveText("$16,500.00");
  await page.getByLabel("Return start").fill("2025-06-02");
  await page.getByRole("button", { name: "Apply dates" }).click();
  await expect(page.getByText(/Missing closing balances/)).toBeVisible();
  await expect(page.getByTestId("period-return")).toHaveText("—");
  await page.getByRole("button", { name: /Jun 2025/ }).click();
  await expect(page.getByTestId("period-gain")).toHaveText("$16,500.00");

  await checkPersonalCardUpload(page, request);
  await page.goto("/ask");
  const ask = async (text: string) => {
    await page.getByLabel("Question", { exact: true }).fill(text);
    await page.getByLabel("Send question").click();
  };
  await ask("Remember my emergency reserve is 5 months");
  await page.getByRole("button", { name: "Review memory change" }).click();
  expect((await api("GET", "/advisor/memory")).reserveMonths).toBe(3);
  await page.getByRole("button", { name: "Save memory" }).click();
  await expect.poll(async () => (await api("GET", "/advisor/memory")).reserveMonths).toBe(5);
  await ask("Project my investments for 5 years at 4% with $100 monthly");
  await expect(page.getByLabel("Projection month")).toBeVisible();
  await page.getByLabel("Projection month").press("Home");
  await page.getByRole("button", { name: "Pin question", exact: true }).last().click();
  await expect(page.getByRole("button", { name: "Unpin question", exact: true })).toBeVisible();
  await page.goto("/settings?tab=assistant");
  await page.getByLabel("Routing mode").selectOption("luna");
  const fake = "sk-test-" + "x".repeat(30);
  await page.locator('input[name="projectKey"]').fill(fake);
  await page.getByLabel(/I agree to send eligible/).check();
  await page.getByRole("button", { name: "Save AI settings" }).click();
  await expect(page.getByText("Key in this session")).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify([sessionStorage, localStorage]))).not.toContain(fake);
  await page.getByRole("button", { name: "Check model access" }).click();
  await expect(page.getByText(/Available models include/)).toBeVisible();
  await page.goto("/ask");
  await expect(page.getByLabel("Assistant route")).toHaveValue("luna");
  await ask("What is my net worth?");
  await expect
    .poll(
      async () =>
        await page.evaluate(async () => {
          const auth = JSON.parse(sessionStorage.getItem("fin.local")!);
          const r = await fetch("/api/local/ai", {
            headers: { Authorization: "Bearer " + auth.token },
          });
          return (await r.json()).usage.estimatedUsd;
        }),
    )
    .toBe("0.00017");
  await page.goto("/settings?tab=assistant");
  await page.getByRole("button", { name: "Remove key" }).click();
  await page.getByRole("button", { name: "Confirm removal" }).click();
  await expect(page.getByLabel("Routing mode")).toHaveValue("local");
  // Changing the password must evict a second loaded tab as well as the
  // separately authenticated API client. No additional tokens are issued.
  const tab = page.context().waitForEvent("page");
  await page.evaluate(() => {
    window.open("/settings?tab=profile", "_blank");
  });
  const profile = await tab;
  await expect(profile.getByText("No verified backup on record.")).toBeVisible();
  await profile.getByRole("button", { name: "Create encrypted backup" }).click();
  await expect(profile.getByText(/Last verified/)).toBeVisible({
    timeout: 30000,
  });
  const check = await api("GET", "/local/backup");
  expect(Object.keys(check).sort()).toEqual(["last", "running"]);
  expect(Object.keys(check.last).sort()).toEqual(["bytes", "filename", "verifiedAt"]);
  expect(check.last.filename).toMatch(/^fin-.*\.finbackup$/);
  expect(check.last.bytes).toBeGreaterThan(1024);
  await api("POST", "/local/backup", {}, 409);
  const sample = await signed(request, "sample");
  await sample("GET", "/local/ai", undefined, 404);
  expect((await sample("GET", "/advisor/memory")).reserveMonths).toBe(3);
  await sample("GET", "/local/backup", undefined, 404);
  await sample("POST", "/local/backup", {}, 404);
  await profile.getByLabel("Current password").fill(password);
  await profile.getByLabel("New password", { exact: true }).fill(password + "-revised");
  await profile.getByLabel("Confirm new password").fill(password + "-revised");
  await profile.getByRole("button", { name: "Change password and lock" }).click();
  for (const p of [profile, page]) await expect(p.getByRole("heading", { name: "Unlock Fin" })).toBeVisible();
  await api("GET", "/accounts", undefined, 401);
});
