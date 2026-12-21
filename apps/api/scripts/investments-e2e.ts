/**
 * Live end-to-end check for Phase 7 (Plaid Investments).
 *
 *   connect a sandbox item (with Investments) -> sync holdings + investment txns
 *   -> assert securities/holdings/txns landed
 *   -> read API: holdings totals cross-check + investment-transactions page
 *   -> hidden-account exclusion drops that account's holdings + value
 *   -> idempotency: re-sync doesn't duplicate (holdings replaced, txns upserted)
 *   -> purge
 *
 * Run: pnpm --filter @fin/api e2e:investments   (dev-shell sandbox must be disabled)
 */
import { startSandbox, sandboxFailure } from "./sandbox-context";
import { Prisma } from "@prisma/client";
import { InvestmentsService } from "../src/investments/investments.service";
import { InvestmentsSyncService } from "../src/investments/investments-sync.service";
import { ItemsService } from "../src/items/items.service";
import { PlaidService } from "../src/plaid/plaid.service";

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function checkInvestments(start = startSandbox) {
  const { app, userId, prisma, asUser, close } = await start();
  const plaid = app.get(PlaidService);
  const items = app.get(ItemsService);
  const invSync = app.get(InvestmentsSyncService);
  const invRead = app.get(InvestmentsService);

  try {
    console.log("1) connect a sandbox item (Transactions + Investments)…");
    const publicToken = await plaid.sandboxCreatePublicToken();
    const { itemId } = await items.exchangeAndStore(userId, publicToken);

    console.log("2) sync investments (retry until holdings + investment txns are ready)…");
    let last = { securities: 0, holdings: 0, investmentTransactions: 0 } as Awaited<
      ReturnType<InvestmentsSyncService["syncItem"]>
    >;
    for (let i = 0; i < 12; i++) {
      last = await invSync.syncItem(itemId);
      if (last.holdings > 0 && last.investmentTransactions > 0) break;
      await sleep(3000);
    }
    console.log(
      `   synced: ${last.securities} securities, ${last.holdings} holdings, ${last.investmentTransactions} investment txns`,
    );
    assert(last.holdings > 0, "expected holdings from the sandbox item");
    assert(last.securities > 0, "expected securities");
    assert(last.investmentTransactions > 0, "expected investment transactions");

    console.log("3) DB matches the sync result…");
    const dbHoldings = await prisma.holding.count({
      where: { account: { item: { userId } } },
    });
    const dbInvTxns = await prisma.investmentTransaction.count({
      where: { account: { item: { userId } } },
    });
    assert(dbHoldings === last.holdings, `holdings ${last.holdings} != db ${dbHoldings}`);
    assert(
      dbInvTxns === last.investmentTransactions,
      `txns ${last.investmentTransactions} != db ${dbInvTxns}`,
    );

    console.log("4) read API: holdings totals cross-check…");
    const holdingsResp = await asUser(userId, () => invRead.listHoldings(userId));
    assert(holdingsResp.holdings.length === dbHoldings, "holdings DTO count mismatch");
    // Totals omit unpriced, short and non-USD holdings. Gain uses known basis only.
    const priced = await prisma.holding.findMany({
      where: {
        account: { isHidden: false, item: { userId } },
        currency: "USD",
        quantity: { gte: 0 },
        institutionValue: { gte: 0 },
      },
      select: { institutionValue: true, costBasis: true },
    });
    const rawValue = priced.reduce((sum, h) => sum.plus(h.institutionValue!), new Prisma.Decimal(0));
    const rawGain = priced.reduce(
      (sum, h) => (h.costBasis === null ? sum : sum.plus(h.institutionValue!).minus(h.costBasis)),
      new Prisma.Decimal(0),
    );
    assert(new Prisma.Decimal(holdingsResp.totals.value).equals(rawValue), "priced value mismatch");
    assert(new Prisma.Decimal(holdingsResp.totals.gainLoss).equals(rawGain), "known-basis gain mismatch");
    assert(
      holdingsResp.totals.unknownBasis === priced.filter((h) => h.costBasis === null).length,
      "unknown basis count mismatch",
    );
    console.log(
      `   portfolio value=${holdingsResp.totals.value} costBasis=${holdingsResp.totals.costBasis} gain/loss=${holdingsResp.totals.gainLoss}`,
    );

    console.log("5) read API: investment transactions page…");
    const txnPage = await asUser(userId, () =>
      invRead.listInvestmentTransactions(userId, { limit: 200, offset: 0 } as never),
    );
    assert(txnPage.total === dbInvTxns, `txn page total ${txnPage.total} != db ${dbInvTxns}`);
    assert(txnPage.transactions.length > 0, "expected some investment transactions in the page");
    console.log(`   ${txnPage.total} investment transactions; first: ${txnPage.transactions[0]?.name}`);

    console.log("6) hidden-account exclusion drops its holdings + value…");
    const acctWithHolding = await prisma.holding.findFirst({
      where: {
        account: { isHidden: false, item: { userId } },
        currency: "USD",
        quantity: { gte: 0 },
        institutionValue: { gt: 0 },
      },
      select: { accountId: true, institutionValue: true },
    });
    assert(acctWithHolding, "expected at least one held account");
    await prisma.account.update({
      where: { id: acctWithHolding!.accountId },
      data: { isHidden: true },
    });
    const afterHide = await asUser(userId, () => invRead.listHoldings(userId));
    assert(
      afterHide.holdings.every((h) => h.accountId !== acctWithHolding!.accountId),
      "hidden account's holdings should be excluded",
    );
    assert(
      new Prisma.Decimal(afterHide.totals.value).lessThan(holdingsResp.totals.value),
      "hiding a held account should reduce the portfolio value",
    );
    await prisma.account.update({
      where: { id: acctWithHolding!.accountId },
      data: { isHidden: false },
    });
    console.log("   hidden account excluded; value dropped, then restored ✓");

    console.log("7) idempotency: re-sync doesn't duplicate…");
    const again = await invSync.syncItem(itemId);
    const dbHoldings2 = await prisma.holding.count({ where: { account: { item: { userId } } } });
    const dbInvTxns2 = await prisma.investmentTransaction.count({
      where: { account: { item: { userId } } },
    });
    assert(dbHoldings2 === dbHoldings, `re-sync changed holdings count ${dbHoldings} -> ${dbHoldings2}`);
    assert(dbInvTxns2 === dbInvTxns, `re-sync changed txn count ${dbInvTxns} -> ${dbInvTxns2}`);
    assert(again.holdings === last.holdings, "re-sync holdings snapshot should be stable");

    console.log("8) purge…");
    await items.removeItem(userId, itemId);
    // securities are shared/global (not user-scoped) — intentionally left in place.

    console.log("\nPhase 7 investments check passed");
  } finally {
    await close();
  }
}

if (require.main === module) checkInvestments().catch(sandboxFailure);
