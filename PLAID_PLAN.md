# Fin desktop sync

## Goal

Check existing connections on a six-hour schedule while unlocked, with a catch-up check on unlock. Show when Fin last saved Plaid’s data and keep **Sync all** available for an immediate check. The initial unlock-only design and its verification are recorded below.

## Six-hour sync update

- The existing US Transactions and Investments connections use their cached reads and incremental cursors. The Products section showed both configured for US Production and Sandbox. Existing authorization covers the change. Plaid workflow `wf_9d38bfa7e65cb245` (SELECT-001, SELECT-009, TXN-002, INV-006).
- The private API checks local due times every five minutes. Each connection uses a six-hour cooldown based on its last saved sync and its last automatic attempt. Both scheduled and unlock checks require the current trial session. Scheduled work borrows the current unlock, so idle expiry and explicit lock still stop provider reads (GUIDE-003, ITEM-003).
- The app remains on loopback with no public webhook receiver. The owner requested periodic polling for the private trial. For a future hosted deployment, register and verify signed webhooks and test replay handling before enabling hosted automatic sync (TXN-003, WEBHOOK-005). Hosted setup and registration are outside this change.
- The disposable browser test verified the six-hour unlock cutoff with an overdue bank and two recent investment connections, saved sync timestamps, and persisted failure cooldowns. Focused API tests verified the scheduler, idle expiry, both automatic triggers, and cursor handling. Live Sandbox tested a synthetic card’s initial six rows and empty incremental replay, as well as a separate investment connection’s holdings and activity. Both Sandbox Items were removed.

## Scope

- **Transactions** keeps checking, savings and credit card activity current using existing per-account cursors (SELECT-001, TXN-001, TXN-002).
- **Investments** reads holdings and activity for previously selected brokerage and retirement accounts (INV-001, INV-006).
- **Platform** is the private US desktop trial, with React and TypeScript on loopback, a NestJS API and local PostgreSQL. Use disposable fixtures for this change. Leave existing authorizations untouched.
- The user confirmed the two existing products and no verification needs. The bank and brokerage flows each request their own product. This change creates no Link session or additional consent. A combined PFM consent flow (SELECT-005, INV-015) would change existing sharing. Liabilities and Recurring Transactions would add products. The user excluded both (SELECT-007, SELECT-011, SELECT-015).
- Use cached `/accounts/get`, `/transactions/sync`, `/investments/holdings/get` and `/investments/transactions/get`. Exclude [per-request refresh and live Balance calls](https://plaid.com/docs/account/billing/) (SELECT-009, TXN-010, INV-006). Actual terms depend on the Plaid account.

## Human tasks

| Task | Why it matters | Where | State |
| --- | --- | --- | --- |
| Check US Transactions and Investments availability | The two products must be available to existing connections. Both appear in the authorized US Production configuration and Sandbox. | [Products](https://dashboard.plaid.com/) | verified |
| Verify the company profile and security questionnaire before a wider rollout | The read-only setup check cannot establish completion or launch approval. | [Dashboard → Compliance Center](https://dashboard.plaid.com/) | cannot_verify |
| Review registration and disclosure requirements for each institution before a wider rollout | Configured products alone do not guarantee institution access. | [Dashboard](https://dashboard.plaid.com/) | cannot_verify |
| Register a redirect URI or Android package name if a future client needs it | The current desktop flow uses a popup without a redirect. | [Dashboard](https://dashboard.plaid.com/) | not_applicable to this desktop flow |
| Before hosting continuous sync, migrate to signed webhook delivery and test replay protection | The owner chose an unlock-only check for the private desktop. There is no public receiver. | [Dashboard](https://dashboard.plaid.com/) and [Transactions webhooks](https://plaid.com/docs/transactions/webhooks/) | not_applicable while local only |

## Implementation checklist

- [x] Require the current local trial session and keep credentials on the server (GUIDE-001 through GUIDE-004).
- [x] Check saved progress per connection, reserve a daily attempt, skip unverified and login-required accounts, and reuse the normal queue (ITEM-003).
- [x] Tie queued batch work and its delayed follow-ups to one unlock. Recheck before fetching another page.
- [x] Show the saved timestamp and sync status on Accounts and Settings. Allow the user to bypass the daily limit with **Sync all**.
- [x] Verify in an isolated browser, database and worker with synthetic US bank, card and investment accounts.

## Acceptance

Verified on December 21, 2026. The [previous review](docs/PLAID-INTEGRATION-REVIEW.md) covers the baseline live Link UI. The new tests cover the following flows.

- The Plaid MCP review passed 12 checks and rated two inapplicable. CHECK-009 is unresolved. Before a wider launch, verify business details, the security questionnaire and any required institution registrations in the Dashboard.
- `pnpm lint` and `pnpm test` passed, including 609 API tests, 12 security tests and HTTP hardening.
- `pnpm test:trial` passed with a disposable encrypted database and a simulated Plaid client. A bank with three linked accounts was due at 24 hours. Two investment connections were still recent. Unlock queued only the bank. A subsequent manual sync advanced all three saved timestamps without exchanges or duplicate activity. After a preflight error, the previous timestamp and daily cooldown survived a restart. A job waking up after lock made no provider request.
- `pnpm test:local` passed with 10 browser tests and additional isolated checks. The sample and ordinary Sandbox profiles received 404 for the private batch route.
- The separate live backend check used the Sandbox public-token helper (SANDBOX-003) in place of Link UI and Fin’s server-side SDK methods. The dynamic bank fixture returned 59 transactions and zero new entries on cursor replay. The investment fixture returned 3 holdings and 9 recent activities. Both temporary Sandbox Items were removed. No Production data was used.

## Maintenance

Use Plaid MCP guidance when changing the integration. Repeat the acceptance checks on the exact revision under review. No credentials, access tokens or account details belong in this plan.

## How to test

### Automatic and manual sync

1. Run `pnpm test:trial` on the development Mac. The script starts its own empty encrypted volume, issues its own test codes and replaces the Plaid client with synthetic responses.
2. Check that a bank synced six hours ago advances on unlock and two recently synced investment connections keep their timestamps. A second unlock within the six-hour window should issue no provider requests.
3. Verify **Sync all** advances the saved timestamps using the original connections and preserves account and transaction counts.
4. Run `pnpm --filter @fin/api test --runInBand trial-sync-scheduler.spec.ts` to exercise the timer with an unlocked session and verify that idle expiry stops it. The test generates its own local credentials.

To see the change in an existing Fin trial, open **Open Plaid Trial.command** and enter the temporary code from its Terminal in Fin. When the connection is due, its **Last Fin sync** time advances after the automatic sync. Open **Settings → Connected Accounts** to see the time and connection status.

## Decisions made

- The owner requested on-unlock checks and an explicit override and declined webhooks. Revisit TXN-003 before offering continuous hosted updates.
- The internal app route `POST /items/sync-all` accepts only an unlock or a manual trigger. The server selects connections and computes freshness. No external API or Link customization change is needed (GUIDE-020).
- The read-only Dashboard review found the default Link customization, no redirect URIs, Android package names, Layer templates or webhooks, and no separate trial grant listed for these products. This does not determine the billing plan.

## Open questions

No additional product decisions are needed for the desktop change.

## December 22 statement follow-up

- Statement imports use local files and existing account scopes. They add no provider calls or Link sessions (SELECT-001, SELECT-005).
- Local statements supply posted rows and dated balances for this task. Plaid Statements and on-demand Balance calls would add provider requests. Identity verification and money movement are outside the confirmed scope (SELECT-006, SELECT-011, BAL-001).
- The disposable browser verified the month picker, posting counts, verified statement coverage and a dated carried-forward balance. It also verified statement import and replay against synthetic accounts. The runner stalled after assertions and its disposable volume was ejected after stopping it.
- Guided acceptance is pending (CHECK-009, CHECK-012, CHECK-015). Verify one-to-one matches, repeat imports and unchanged provider records with synthetic fixtures. Keep individual account reconciliation results outside this repository.
