# Fin’s local Plaid integration

**Baseline review, December 21, 2026.** The personal desktop flow worked for account selection, an initial sync and a second manual sync in Plaid Sandbox. **The wider launch checklist failed.** Plaid’s developer MCP evaluated evidence supplied for this review. It returned 11 passes, 2 failures and 2 inapplicable checks. The result gives no independent security certification or approval to launch. The [desktop sync plan](../PLAID_PLAN.md) tracks the subsequent change.

## What still needs attention

**Continuous updates.** Local Fin binds to this Mac and accepts no public webhook traffic. The owner chose [a daily check on unlock and Sync all](PLAID-TRIAL.md#keeping-accounts-up-to-date). Plaid’s available data can lag the bank. Before offering continuous hosted updates, set up and test [verified webhook delivery](https://plaid.com/docs/transactions/webhooks/) in a separately secured environment. Keep the desktop vault private.

**Launch requirements.** The developer tools could not verify business details, security questionnaire completion or institution registration. Review the Compliance Center before a wider launch. [Plaid defers OAuth registration on Trial](https://plaid.com/docs/link/oauth/) until a paid upgrade. Whether any requirements are outstanding depends on the plan and institutions.

## What the checks established

- **Dashboard.** US Transactions and Investments were configured for Production, and both were available in Sandbox. The default Link customization was present. The read-only snapshot did not establish pricing, the remaining Trial allowance or each institution’s picker behavior.
- **Desktop sign-in.** No redirect URI was registered. Fin uses the [desktop browser pop-up flow](https://plaid.com/docs/link/oauth/), which supports that configuration. An embedded mobile flow would need its own review. The webhook receiver and redirect-specific checks were inapplicable to this desktop configuration.
- **Live Sandbox.** In a temporary workspace, two selections out of 14 at one fictional institution yielded just checking and credit card accounts. A second institution yielded only the selected IRA. The backend stored both access tokens encrypted. After refreshing both connections, the saved sync times advanced and the counts held at 292 bank transactions, 3 holdings and 219 investment activities. No duplicate provider transaction IDs or account–security pairs appeared.
- **Scope.** The Sandbox bank flow permits extra supported test products. The private trial requests a single product per flow and checks account IDs before saving. Separate simulated browser tests covered trial-specific selection checks, reconnect, and statement and transfer review. No new real institution was linked for this assessment.
- **Cleanup.** The temporary server stopped before remote removal could be confirmed. Its key was held in memory. The local test database was stopped and its files removed. Two fictional [Sandbox Items](https://plaid.com/docs/sandbox/) may remain at Plaid. Neither consumes a Production Trial connection.

## Reading the sync status

The browser checks the local job status while Fin is open. The [worker](../apps/api/src/sync/product-status.ts) retries when Plaid says data is still being prepared, with delays of 5, 30, 120 and 300 seconds. After that, Fin can report partial history. A daily balance snapshot copies stored balances. It does not contact the bank. The displayed time can lag a completed background job.

Use [Reconnect](https://plaid.com/docs/link/update-mode/) if the institution requests another login. For missing older history, [import statements into the existing account](PLAID-TRIAL.md#fill-gaps-with-private-statements). The [original transaction request window](https://plaid.com/docs/api/link/#link-token-create-request-transactions-days-requested) cannot be increased on that connection.

Before a broader rollout, test provider rate-limit recovery, add narrowly scoped troubleshooting identifiers without logging credentials or account contents, and complete the [independent security review](TRIAL-SECURITY-REVIEW.md). Repeat these checks after changes to the integration.
