# CLAUDE.md

Guidance for Claude Code working in this repo. Keep it short; deep detail lives in
[docs/STATE.md](docs/STATE.md) (ground-truth of what exists and why) and
[docs/SECURITY.md](docs/SECURITY.md) (threat model + go-live checklist).

## What this is

Fin is a local-first, multi-tenant personal finance application. Start with [README.md](README.md).
The API serves a private loopback stack with fictional and personal profiles. Hosted mode
uses Supabase Auth and Plaid. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

- Read-only financial integrations. No trade execution or money movement.
- Local Ollama may propose typed, read-only question filters. All totals, categories,
  evidence and simulations stay deterministic. Never send database rows to the model.
- Every private record belongs to a user. Use the request-scoped Prisma client for user reads and writes.

Phases 1–13 are complete. See STATE.md §2 (phases 1–8), §22–25 (phases 9–12: manual
assets/liabilities, budgets, transaction notes/tags/splits, goals), and §27 (phase 13: go-live
hardening — global auth guard, fail-fast prod secrets, frontend CSP, RLS as a real backstop).

## Layout

pnpm workspace monorepo. `apps/api` (`@fin/api`) and `apps/web` (`@fin/web`) both depend on
`packages/shared` (`@fin/shared`, the API-contract types) via `workspace:*`.

- `apps/api/src/<domain>/` — one NestJS module per domain (controller + service + mappers/DTOs).
  Modules: `plaid items sync accounts transactions aggregations dashboard investments
  liabilities recurring manual-assets budgets goals local imports advisor alerts` plus infra (`config crypto auth prisma
  health observability`).
- See `apps/web/CLAUDE.md` for frontend-specific conventions (new pages, dashboard widgets, forms).

## Commands (run from repo root)

```bash
pnpm local:start      # offline background mode, stop with pnpm local:stop
pnpm local:status     # active local mode, database and model configuration
pnpm local:backup     # encrypted archive and isolated restore verification
pnpm local:postgres   # optional private PostgreSQL 16 tools
pnpm local:upgrade    # stopped local 14/15 to private 16, see SECURITY.md
pnpm local:plaid      # interactive credential setup, see CREDENTIALS.md
pnpm local:connected  # explicitly opt into Plaid, separate Sandbox user
pnpm local            # foreground Postgres + API + web, no .env needed
pnpm test:ai          # optional live on-device model checks on the sample profile
pnpm test:local       # disposable database + Playwright + recovery test
pnpm api:build        # builds @fin/shared FIRST, then @fin/api  (always use this order)
pnpm api:dev          # watch mode → http://localhost:3000/api/health
pnpm --filter @fin/web dev               # Vite dev server → http://localhost:5173
pnpm --filter @fin/api test              # Jest unit tests (mappers + DTOs)
pnpm --filter @fin/api prisma:generate   # regen client after schema edit (no DB)
pnpm --filter @fin/api prisma:migrate    # create + apply a migration (touches DB)
pnpm --filter @fin/api prisma:deploy     # apply existing migrations (prod/deploy) — also the
                                          # workaround for Gotcha 8 (shadow-DB migrate dev bug)
pnpm --filter @fin/api e2e:<phase>       # sandbox|sync|read|dashboard|rls|hardening|investments
                                          # |liabilities-recurring|manual-assets|budgets
                                          # |transaction-details|goals
```

## Gotchas that will bite you (read before touching DB / Plaid / types)

1. **Sandbox blocks Prisma/Plaid subprocesses.** Any command that touches the DB or calls
   Plaid must run with `dangerouslyDisableSandbox: true`. If you see Prisma `P1001`
   ("can't reach database") but `psql`/`nc` to the same host works, it's the dev-shell
   sandbox silencing Prisma's spawned query engine — **not** a real DB/`.env` problem. (STATE.md §8)

2. **Rebuild `@fin/shared` before `@fin/api` sees new types.** Shared compiles to `dist/`
   and is consumed via the workspace symlink. After editing `packages/shared`, run
   `pnpm api:build` (it builds shared first). Editing shared without rebuilding = stale types.

3. **Money is `DECIMAL(20,4)`, never float; it crosses the wire as `string`.** Every money
   field in the DTOs is `string`. Do math in `Prisma.Decimal`, never `parseFloat`.

4. **Plaid sign convention: positive = money OUT of the account.** `amount > 0` is spending,
   `< 0` is income. For recurring streams we store **positive magnitudes** and let
   `direction` (inflow/outflow) carry the sign (Plaid signs inflows negative). Get this
   backwards and every number inverts — the E2Es assert it.

5. **Two DB URLs.** `DATABASE_URL` = Supabase pooler (:6543) for app queries;
   `DIRECT_URL` = direct (:5432) for migrations **and pg-boss** (needs session features).
   Get both from Supabase → Connect → ORM → Prisma. (STATE.md §7.5)

6. **Prisma pinned to v6.** v7 drops `url = env(...)` and forces a driver-adapter setup.
   Keep `prisma` and `@prisma/client` on `^6` together — never bump one without the other.

7. **First runtime (non-type) import of a new `@fin/shared` export into `apps/web`?
   Check it actually resolves.** `@fin/shared` is a workspace-linked CJS build (`tsc`, not
   bundled). Vite serves linked packages' source as-is over `/@fs/` by default, skipping the
   CJS→ESM interop it normally does via esbuild's dependency pre-bundler — so a named *value*
   import (a runtime const, not an `interface`/`type`) can silently fail to resolve (blank
   page, `does not provide an export named 'X'`) even though `tsc` and `pnpm api:build` are
   completely green. Fixed once via `optimizeDeps.include: ["@fin/shared"]` in
   `apps/web/vite.config.ts` — if a *different* new export breaks the same way, something
   regressed that fix, not the export itself.

8. **`prisma migrate dev` fails on a fresh shadow DB with `schema "auth" does not exist`.**
   The original `phase6_rls` migration guards its `DO $$` block on `pg_roles rolname =
   'authenticated'` only — but on this Supabase project, Postgres roles are cluster-wide, so
   a freshly-created shadow DB *does* have the `authenticated` role even though it lacks the
   `auth` schema/`auth.uid()` function, and the guard passes when it shouldn't. Migrations
   from `phase8` onward guard on *both* `pg_namespace nspname = 'auth'` AND the role, which is
   the fix — but `phase6_rls` itself is already applied live and editing it now would create a
   checksum mismatch. **Don't run `prisma migrate dev`** (it replays the whole history through
   a shadow DB and hits this every time); hand-write the migration SQL and apply it with
   `prisma migrate deploy` instead (no shadow DB involved) — see any `phase9`+ migration folder
   for the exact guarded-RLS-block template to copy.

9. **Testing a signed-in flow.** Run `pnpm test:local` first. It covers browser sign-in with a temporary signing key and mock identity provider, authenticated API calls, private local workspaces and database role checks. For approved live staging work use a dedicated test identity. The optional [administrator utility](docs/CREDENTIALS.md#optional-developer-utility) is separate from the application. Keep keys and passwords out of logs and command-line arguments. Supabase identity deletion does not cascade into application profiles. Follow the data-deletion agreement below.

## Conventions

- **`SupabaseJwtGuard` is global (default-deny)** — every route needs a valid JWT unless marked
  `@Public()`. Reads the user via `@CurrentUser()`; **every query is scoped by `userId`** in the
  service layer (layer-1 authz). (SECURITY.md)
- **Two Prisma clients, not one.** `PrismaService` (request-scoped, `DATABASE_URL`) is wrapped
  per-HTTP-request in a transaction with Postgres's `app.user_id` GUC set
  (`UserContextInterceptor`) — every table has `FORCE ROW LEVEL SECURITY` keyed on that GUC, a
  real backstop against a service-layer authz bug, not just documentation of intent.
  `PrismaOwnerService` (`DIRECT_URL`, owner role, bypasses RLS) is for the handful of call sites
  that interleave a **Plaid API call** with DB writes — `ItemsService`, the four pg-boss sync
  engines, `SnapshotService`, the webhook controller. Wrapping those in the per-request
  transaction caused **real deadlocks** under concurrent access (proven live) because Postgres
  transactions can't safely span slow network I/O. **Rule of thumb: if a service method calls
  `PlaidService` or runs as a pg-boss job, inject `PrismaOwnerService`; everything else
  (pure DB read/write, user-input-driven queries) injects `PrismaService`.** Controllers whose
  service layer uses `PrismaOwnerService` must be marked `@SkipUserContext()`. (STATE.md §27.4)
- **Aggregations exclude hidden accounts** (`Account.isHidden`). Note `isHidden` (a column,
  changes totals) is distinct from `DashboardConfig.hiddenAccountIds` (a visual preference only).
- **Plaid access tokens are AES-256-GCM encrypted at rest**, decrypted only in-method. Never
  log or return them.
- **Secrets live in gitignored `apps/api/.env`** (`.env.example` documents keys). Never commit
  or paste secrets. Rotating/losing `ENCRYPTION_KEY` makes every stored token undecryptable.
- **Sync patterns:** snapshot data (holdings, liabilities, recurring streams) is **replaced
  wholesale** (`deleteMany`+`createMany` in one `$transaction`); append data (transactions,
  investment txns) is **upserted on the Plaid id** (idempotent). Each product has its own
  pg-boss queue, enqueued on connect and on the relevant webhook. Best-effort: skippable Plaid
  codes (`PRODUCT_NOT_READY`, `NO_*_ACCOUNTS`, `PRODUCTS_NOT_SUPPORTED`) are caught, not failed.
- **New read endpoint → add a matching `WidgetId`** to `packages/shared/src/index.ts`
  (`WidgetId` union + `WIDGET_IDS` array + `DEFAULT_DASHBOARD_CONFIG`, disabled/opt-in by default).
- **User-owned tables that aren't Plaid-synced** (`manual_assets`, `budgets`, `goals`) carry a
  **direct `userId` column** + `onDelete: Cascade` to `Profile`, unlike Plaid-synced tables
  (`Liability`, `RecurringStream`, …) which scope transitively through `Account → PlaidItem`
  and never denormalize `userId`. Every mutation that can create the *first* row for a user
  must call the same `ensureProfile()` upsert `dashboard.service.ts` uses — a user can create
  a manual asset or goal before ever connecting a Plaid item, so `profiles` may not have a row
  yet.
- **A field that must survive a Plaid resync goes on a separate child table, never on the
  synced table itself.** `sync.service.ts`'s upsert `update` payload is built exclusively from
  its mapper's narrow return shape (e.g. `transaction.mapper.ts`'s `TransactionRecord`) — any
  column *not* in that mapper is structurally immune to being clobbered, which is exactly how
  `transaction_details`/`transaction_splits` coexist with resyncs. Never add a user-editable
  field into a Plaid mapper's return type.

## Working agreements

- Commits go **directly to `main`** (repo convention across all phases). Commit/push only when
  asked. End commit messages with:
  `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`
- **Destructive DB deletes require explicit user authorization** — don't delete rows the user
  didn't ask you to touch; surface them and ask.
- When you add a feature, keep the docs current: STATE.md (new §), SECURITY.md (if security
  surface changes), TODO.md (check the item off).
