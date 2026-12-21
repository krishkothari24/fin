# Fin local release and hosted pilot plan

**Release goal** · Fin should work well on this Mac with manual imports, a capable on-device model and no API keys. The financial tool harness validates every request, runs read-only skills against the signed-in workspace and computes amounts from source records. Keep a built-in route for deterministic answers and fallback. Offer OpenAI as an opt-in local setting for questions where it demonstrably improves results, with a per-request receipt and a monthly budget.

**Release order** · Start with the fictional profile on this Mac, then reconcile one closed month in Personal and do a longer local trial. After the local trial passes, validate a separate hosted staging environment with fictional data. Start the private pilot with imports, built-in analysis, invitations and MFA. Expand access only after the pilot works well enough to support more people. Supabase and Render are the current staging targets.

Open [Fin locally](http://127.0.0.1:4387). The initial local trial needs no API keys, hosted account or subscription.

[Credential inventory](docs/CREDENTIALS.md) · [Imports and reconciliation](docs/IMPORTS.md) · [Security and recovery](docs/SECURITY.md) · [Deployment runbook](docs/DEPLOYMENT.md)

## 1. What works today

| Area | Implemented and exercised | Remaining evidence |
| --- | --- | --- |
| Local app | Loopback web app, private PostgreSQL, personal lock, sample isolation, encrypted backup and disposable restore | Your own statement formats, balances and recovery on a second installation |
| Monthly finances | Accounts, cards, debts, CSV and OFX/QFX imports, transfers, merchant rules, splits, budgets, recurring bills, goals, alerts, net worth and reports | Reconcile against actual statements, especially refunds, card payments, transfers and late postings |
| Investing | Brokerage and retirement holdings, prices, contributions, estimated returns, allocations, scenarios, lots, realized gains and loss-sale warnings | Broker-specific basis, missing history, corporate actions, dividends and real transfer treatment |
| Assistants | Ask Fin and portfolio chat, 25 read-only financial tools plus help, follow-ups, multiple steps, evidence, planning preferences, saved prompts, forecasts, debt payoff and sale comparisons | User judgment of usefulness, ambiguity handling and real-source completeness |
| Local inference | Managed Qwen 3.5 9B on this Mac, rules fallback, optional personal OpenAI routing and encrypted key storage | Usefulness and latency with personal statement history. Actual OpenAI access, cost and invoice reconciliation if enabled |
| Hosted code | Render static site, API and separate worker, restricted Postgres logins, member allowlist, TOTP, signed webhook handler, cloud consent and budget ledger | Deployment, managed permissions, TLS, actual email, MFA, provider callbacks, monitoring and recovery |

### Release verification on December 19, 2026

- [x] Clean install in a temporary copy of the working tree with Node 24 and PostgreSQL 16. Build and lint passed. The dependency audit reported no known vulnerabilities.
- [x] 488 unit tests across 27 suites, plus HTTP hardening checks.
- [x] 10 Playwright tests covering desktop and phone-width use, imports, reconciliation, isolation and encrypted recovery. A separate phone-width Chrome check exercised keyboard navigation, a receipt linked from live Qwen and workspace lock. Simulated connected and hosted browser flows, role checks and ten synthetic diagnostics passed.
- [x] Qwen 3.5 9B passed 27 live Sample turns with a 1.9-second p95 on the final run on this Mac. Three additional checks covered blocked requests and clarifications. In the planner-only benchmark it selected the expected tool on 34 of 36 prompts and returned valid structured output on all 36. The application handled the two planner misses in deterministic regression tests.
- [x] Simulated OpenAI verified credential handling, consent and concurrent budget reservations. Synthetic hosted checks verified first-factor rejection, two-member HTTP isolation, immediate rejection of an old token after allowlist removal and worker readiness recovery.
- [ ] Owner statement reconciliation, independent review and live OpenAI, Supabase, Render, email and Plaid Production verification remain release gates for their respective phases.

## 2. Local release and usefulness trial

**Owner** · You verify the statements and usefulness. Engineering fixes discrepancies and adds anonymized regression fixtures. Keep original statements, passwords, keys and screenshots containing private data out of Git and chat.

1. Run `pnpm local:status`. If stopped, run `pnpm local:start`. The private app uses port 4387. For code changes run `pnpm local:stop` before restarting. Keep bank sync off and routing on Local only.
2. Use the following prompts on Sample data. Check both the answer and the records it opens.

| Try | What to check |
| --- | --- |
| “How am I doing this month?” | Income, spending and cash flow agree with the monthly report |
| “What did I spend on groceries vs dining last month?” | Two distinct totals, visible classifications and links to receipts |
| “How much can I invest and how would I allocate it?” | Reserve, bills and savings assumptions are visible. Any modeled deposit stays within the calculated capacity |
| “Project $300 a month at 5% for 10 years”, then “What about 7%?” | Same deposits and horizon. Only the assumed rate changes |
| In Ask portfolio, “If I sell 10 shares of AMD at a 20% tax rate, what happens?” | The original sample shows FIFO gain of $195 and highest-basis loss of $290. No order is placed |

3. In Personal, set a unique password and create an encrypted backup. Start with one closed month of checking and one card. Verify the preview, amount signs, posted dates, pending activity and opening/closing balances. Import the same file again to check duplication. Pair transfers and confirm the card payment does not count as new spending.
4. Add brokerage and Roth separately. Check symbols, shares, prices and as-of dates, cash, lots and account type. Reconcile market values and net contributions. Missing basis or price history should show uncertainty. Keep a list of unmatched records using synthetic identifiers.
5. Extend to the previous three full months so the app has history for recurring expenses and surplus estimates. Review one monthly report start to finish. Set your actual reserve and savings assumptions in Memory. Leave unsupported tax rates blank.
6. Create another verified backup. Keep the archive and recovery key separately. Confirm a restore in an isolated installation following the [recovery instructions](docs/SECURITY.md). Never test restore against your working directory.

**Pass when** every included statement balance and monthly total reconciles to the cent or has a documented timing or rounding explanation. Reimport creates no duplicates. Transfers are counted once in each account and excluded from spending. The five prompts produce traceable results or a useful request for missing data. Stop and correct any unexplained discrepancy before hosting.

### Model routing and skills

- Use Qwen 3.5 9B as the local baseline. A replacement must pass the same structured-output, live answer and source-record checks on this Mac. Measure answer accuracy, missing-data handling and end-to-end latency. Use `pnpm test:ai` for the seeded workflow and `pnpm benchmark:ai <model-tag>` for the planner-only comparison.
- Treat model output as a proposal for an allowed, read-only skill. Keep identity, dates, account resolution, calculations and citation targets in the application. Clarify invalid dates, unsupported currencies and ambiguous named accounts. Use posting dates for spending totals and purchase dates as an additional match for receipt lookup.
- Keep common requests on the local path. Send a question to OpenAI only with current consent and an available budget. Use the lowest tier appropriate to the request. Keep aggregate sharing independently opt-in and retain the local path for timeouts, malformed output and exhausted budgets.
- Record results by model and route with synthetic identifiers. Compare costs only for routes that actually call a paid provider. Preserve a small held-out prompt set when changing routing rules or skills.

## 3. Engineering gates before the hosted pilot

| Priority | Work and code area | Acceptance test |
| --- | --- | --- |
| P0 | Capture failures from the local trial in import, aggregation and advisor tests. Review account, date, currency and merchant ambiguity | Redacted regression fixture for every failure. No silent substitution of another period, user or account |
| P0 | Complete hosted account lifecycle. Document and exercise invitation, removal, lost authenticator recovery, session revocation, export, deletion and retention. Include `fin_private.routing`, queued jobs and upstream Plaid revocation | Remove one synthetic member. Their old token loses access, their sync stops, their data follows the deletion policy and a second user remains unaffected |
| P0 | Review grants, user scoping, job payloads and logs. Restrict dashboard access and require MFA for operators. Verify rate limits behind the actual proxy | Both test users try each other’s record IDs, chat, saved questions, exports and account actions. Anonymous, uninvited and first-factor-only requests fail. No private payloads reach logs |
| P0 | Document key custody and rotation, including re-encrypting active Plaid tokens before retiring an old key. Configure managed backups, separate recovery material and a restore drill | Recover a test database into isolation, check RLS and reconcile sample balances. Record restore time, data loss window and responsible operator |
| P0 | Add actionable alerts for readiness, queue failures, sync age, missed snapshots, database capacity and bills. Agree on support contact, privacy notice and incident steps | Simulate a stopped worker, failed sync and broken deployment. Confirm alerts, recovery and a compatible rollback |
| P1 | Expand AI evaluation with held-out paraphrases, adversarial inputs, incomplete data and realistic multi-turn conversations. Track tool choice, numerical accuracy, links, disclosure, elapsed time and estimated cost by route | All critical privacy, isolation, arithmetic and no-write cases pass. Compare with the same questions on Qwen before enabling cloud by default for any test user |
| P1 | Validate mobile layouts, keyboard navigation, consent copy, expired sessions, invitation links and empty states on the browsers friends actually use | A new tester can sign in, configure MFA, import, inspect a receipt, lock or sign out and return without help |

P0 items block private financial data. P1 items should be completed for the features included in the pilot. OpenAI and Plaid can stay disabled until their respective checks pass.

## 4. Hosted staging — fictional data only

**Prerequisites** · Choose a private repository and a deployment revision. Review the full working tree for accidental secrets, generated output and personal fixtures. Confirm the combined monthly cost of Supabase, two always-on Render processes, email, backups and optional providers. Do not pay for additional infrastructure without a demonstrated need.

- [ ] Create one dedicated staging Supabase project. Disable public registration, anonymous logins and direct browser data access. Enable asymmetric JWTs and TOTP. Configure a verified SMTP sender, exact URLs and two invited test users.
- [ ] Run the [database provisioning steps](docs/DEPLOYMENT.md#2-provision-database-roles-before-application-startup). Apply migrations followed by [the restricted role script](scripts/hosted-roles.sql). Set three unique passwords. Keep the owner connection in a private release shell.
- [ ] Configure [Render](render.yaml) with `FIN_BANK_SYNC=off`, `VITE_BANK_SYNC=off`, no OpenAI key and two UUIDs in `FIN_MEMBER_IDS`. Verify the worker first, then API and static site. Check that the managed pooler accepts each role and validates TLS. The worker and API must agree on bank mode.
- [ ] Run `pnpm hosted:check` with the API and web values. In the clean checkout with both bank sync flags off, the checker reported the missing API and web configuration. Start from the API and web examples for the import-only pilot. Inspect the live site’s headers, CSP, SPA redirects, cookies/storage, CORS, proxy rate limits and deployed bundle for leaked values.
- [ ] Check `/api/health/ready` for 200, unauthenticated `/api/accounts` for 401 and `/api/local/status` for 404. Stop the staging worker and confirm readiness fails after heartbeat expiry, then recovers. Verify daily snapshots after a full scheduled cycle.
- [ ] Repeat the local reconciliation with synthetic statements for both members. Complete the P0 drills above and record redacted results alongside the tested revision.

**Pass when** the live platform matches the local fixtures and every isolation, recovery and release check passes. Keep local and hosted databases independent. There is no automatic migration of personal workspaces. Reimport selected statements deliberately.

## 5. Optional integrations — separate decisions

### OpenAI

Local inference stays available without a key. Automatic routing uses Fin for routine questions, Luna for unclear requests, Terra for comparisons and Sol for complex planning. A manual override is available. Hosted built-in mode uses deterministic code without a connection to your Mac.

- [ ] Create a restricted [OpenAI project key](https://platform.openai.com/api-keys). For a local trial, use Personal → Settings → AI & memory. Start with a session-only key, a small limit and totals sharing off. Test with fictional records in an isolated personal workspace. For hosting, use a different project key on the API only.
- [x] The configured Luna, Terra and Sol model IDs support the Responses API and Structured Outputs. The expense estimator matches the published Standard short-context rates as of December 19, 2026. [OpenAI pricing](https://developers.openai.com/api/docs/pricing) · [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) · [Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra) · [Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol)
- [ ] Verify model access for the chosen project, strict response schema, failure fallback and receipts. Test optional aggregate ranking separately. Compare the estimates with provider usage and review the project's configured data controls. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
- [ ] Check simultaneous requests, exhausted budgets, stale permissions, invalid keys and timeouts. Default hosted allowance is $2 per person per UTC month, or $10–20 for five to ten continuously active members. This is an estimate. Add a global cap if a firm group budget is required.
- [ ] Keep cloud inference disabled unless the same difficult questions show a meaningful improvement over local answers at an acceptable cost.

### Plaid

- [x] Configured the [Plaid Sandbox credentials](https://dashboard.plaid.com/developers/keys) locally with `pnpm local:plaid` and started Fin with `pnpm local:connected`.
- [x] [Private Production trial](docs/PLAID-TRIAL.md) exercised on this Mac with a disposable encrypted volume and simulated provider. Verified four investments on the first connection, a brokerage and Roth IRA together, checking and savings with a credit card, and a single checking account. Tested cancellation before token exchange when the picker was skipped, a restricted worker, invalid keys, rejection of unselected accounts, failed revocation recovery, duplicate detection, account checks during refresh and sync, reconnect, restart with saved connections, idempotent updates and disconnect. These tests used simulated accounts.
- [x] Verified changing the selected accounts on a simulated Plaid connection, including removing one investment, keeping the other accounts and rejecting unexpected changes. The same isolated trial exercised local Qwen answers, follow-up questions and saved dummy credentials. Actual account selection screens vary by institution.
- [x] Live local Sandbox test with First Platypus Bank on December 19, 2026. Browser Link synced 14 fictional accounts, 391 transactions and 13 holdings. Transactions, investments, liabilities and recurring activity reached current. Repeat refresh preserved counts, the Sample workspace could not see the connection, a forced login expiration recovered through Reconnect, and disconnect removed test data and revoked access at Plaid. The disposable test workspace was removed after verification.
- [x] Ask Fin passed 14 evaluations with Qwen 3.5 9B and the same 14 with the local model deliberately unavailable. Both final runs used Sandbox fixtures with 14 accounts, 391 transactions and 13 holdings. Checks covered monthly reconciliation, receipt citations and follow-ups, account and ticker resolution, missing data, contribution math, scope restrictions and workspace isolation. The 12 Qwen calls in the final run had a 1.7-second p95. Fin revoked the test connections and the disposable workspace was removed.
- [ ] Validate live investment-only Link, OAuth return and cancellation, and disconnect during an active refresh. Exercise signed webhook delivery, pagination, pending replacement and repeat delivery on hosted Sandbox using the flags and callbacks in the [runbook](docs/DEPLOYMENT.md#4-enable-integrations-independently).
- [ ] Before real linking, confirm Production approval, institution coverage, requested products, billing and applicable privacy obligations. Use independent Production credentials and an isolated database. Start with the owner’s account, compare with a statement and revoke it once to prove the disconnect path.

## 6. Private launch and stop conditions

1. Repeat the approved staging runbook on a separate production project. Use fresh secrets. Start with the owner, then one willing friend, then expand to five and at most ten. Explain data access, AI consent, retention, deletion and support before onboarding.
2. Run one monthly review with the first tester before widening access. Record discrepancies, whether questions were useful, support requests, failed syncs and actual operating costs. Keep integrations opt-in.
3. If data crosses users, stop access immediately and preserve sanitized evidence. For a provider issue, disable the affected route, stop affected jobs and revoke compromised credentials. A bank sync toggle alone does not revoke Plaid access. Roll back to a schema-compatible build. Validate recovery before reopening.
4. Defer live quotes, fund look-through, corporate-action automation, broker tax-form reconciliation, additional AI providers, self-service signup and scaling work until the pilot identifies a concrete need. Money movement and trade execution remain outside this product.

## 7. Repeatable verification

Run from the repository root with Node 22.12+ or 24, pnpm 10.11 and PostgreSQL 16 tooling. Use Chrome or install Chromium with `pnpm exec playwright install chromium`.

```sh
pnpm install --frozen-lockfile
pnpm audit --audit-level low
pnpm build
pnpm lint
pnpm test
pnpm test:local
pnpm local:status
# Start the local app if it is stopped, with the original sample and Qwen installed.
pnpm test:ai
# Run separately when staging settings exist.
pnpm hosted:check
```

Keep a record of the revision, environment, test counts, unresolved failures and release decision. Store no secrets or real transaction data in that record.
