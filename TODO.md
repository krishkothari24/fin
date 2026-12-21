# TODO / Backlog

Use [PLAN.md](PLAN.md) for the current release sequence, remaining engineering work, provider setup and acceptance checks. This file tracks the earlier backlog.

Running list of things to do later. Add freely — newest ideas at the bottom of a
section is fine. See [docs/STATE.md](docs/STATE.md) for what already exists and
[the deployment runbook](docs/DEPLOYMENT.md) for the release checklist.

## Frontend (`apps/web`)

- [x] **Use Intl formatters.** Done — `formatMoney`/`formatDate` in
      [apps/web/src/lib/format.ts](apps/web/src/lib/format.ts) use
      `Intl.NumberFormat`/`Intl.DateTimeFormat` and are the only formatting path used
      across routes/widgets.
- [x] Optional Google sign-in for hosted deployments. Configure the provider in Supabase and enable `VITE_GOOGLE_SIGN_IN` in the hosted build. See [credentials](docs/CREDENTIALS.md). The local workspace has its own password.

## Product / Plaid

- [x] **Investments** — ✅ done (Phase 7). Plaid Investments product enabled:
      holdings (positions, securities, cost basis, gain/loss) + investment
      transactions, with `GET /investments/holdings` and `/investments/transactions`.
      See [docs/STATE.md](docs/STATE.md) §20.
- [x] **Liabilities** — ✅ done (Phase 8). Plaid Liabilities product enabled:
      credit/student/mortgage detail (APR, statement/due dates, minimum payment),
      with `GET /liabilities`. See [docs/STATE.md](docs/STATE.md) §21.
- [x] **Recurring Transactions** — ✅ done (Phase 8). Plaid's recurring streams →
      inflow/outflow subscriptions view with monthly run-rate, `GET /recurring`.
      See [docs/STATE.md](docs/STATE.md) §21.
- [x] **Manual Assets & Liabilities** — ✅ done (Phase 9). User-entered off-platform
      net worth (real estate, vehicles, cash, crypto, manual debts), included in
      `netWorth()`, `GET/POST/PATCH/DELETE /manual-assets`. See
      [docs/STATE.md](docs/STATE.md) §22.
- [x] **Budgets** — ✅ done (Phase 10). Monthly spend limit per Plaid category vs.
      actual spend, `GET /budgets`, `PUT/DELETE /budgets/:category`. See
      [docs/STATE.md](docs/STATE.md) §23.
- [x] **Transaction notes/tags/category overrides/splits** — ✅ done (Phase 11).
      `PATCH /transactions/:id`, `PUT/DELETE /transactions/:id/splits`. See
      [docs/STATE.md](docs/STATE.md) §24.
- [x] **Goals** — ✅ done (Phase 12). Savings-target / debt-payoff tracking,
      optionally linked to a live account balance. `GET/POST /goals`,
      `PATCH/DELETE /goals/:id`. See [docs/STATE.md](docs/STATE.md) §25.
- [x] **In-app alerts**. Settings controls bill and payment windows, budget thresholds, low bank balances and investment price ages. The Overview bell and Ask Fin use those same checks. Email and push delivery are outside the local app.

## Backend and deployment

- [x] Use a restricted `app_runtime` role for local and hosted requests. Test user isolation, browser grants, signed webhooks, provider failure handling and database restoration with disposable databases.
- [x] Keep browser settings separate from API secrets. `pnpm hosted:check` checks both files together. The local launcher needs neither file.
- [x] Add the [Render staging blueprint](render.yaml) with `/api/health/ready`, the [Vercel SPA config](apps/web/vercel.json) and a [CI workflow](.github/workflows).
- [ ] Provision restricted and owner credentials, backups and recovery tests on a dedicated hosted project. Follow [the runbook](docs/DEPLOYMENT.md) before launch.
- [ ] Run staging with real Sandbox credentials. Confirm provider-specific consent, revocation, webhooks and a refresh while disconnecting. Recheck the historical concurrent-removal issue described in [the technical history](docs/STATE.md).
- [ ] Check Plaid Production approval, product coverage and billing for the intended institutions. Verify OAuth and a signed webhook end to end on the selected host.
- [ ] Configure operational monitoring and incident response. Sentry is optional. Review hosting plans and worker availability before relying on unattended sync.
- [ ] Before inviting other users, review signup settings, privacy notices, deletion and retention requirements and supplier agreements.

### Local portfolio and assistant

- [x] Allocation by security type and ticker, account filters and no-sale contribution modeling.
- [x] Review taxable loss lots, recent purchase matches and FIFO estimates from available activity.
- [x] Add an offline, read-only advisor with typed local model output, deterministic fallback and evidence links.
- [x] Add a portfolio-only chat, account and statement editors, a guarded local stack, encrypted recovery and browser tests.
- [ ] Optional future integrations include licensed live quotes, sector look-through, corporate actions and reconciliation against broker tax forms.
- [ ] Validate live credentials, institution-specific OAuth, webhooks and recovery in staging before release. See [DEPLOYMENT.md](docs/DEPLOYMENT.md).
