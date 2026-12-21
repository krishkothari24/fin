# Hosted deployment

This targets a dedicated Supabase project and the three services in [render.yaml](../render.yaml). It is a staging runbook. No cloud resources are created by local tests. The [implementation plan](../PLAN.md) records remaining release blockers.

## 1. Start with isolated staging

Use the [credential inventory](CREDENTIALS.md). Create an empty staging project. Keep real records off staging. Disable new signups, anonymous sign-in and the Data API. Use asymmetric JWT signing (ES256 or RS256), enable [authenticator enrollment and verification](https://supabase.com/docs/guides/auth/auth-mfa/totp), set the exact site URL and allow the web origin plus `/sign-in` for auth redirects. Configure [SMTP](https://supabase.com/docs/guides/auth/auth-smtp) and invite two test identities. Copy the UUIDs into the API allowlist. Use a unique project and independent credentials for production.

## 2. Provision database roles before application startup

Use Node 24, pnpm 10.11 and psql. Run from the repository root in a private, temporary release shell. Protect connection strings from shell history, process listings and CI logs. Read the migration administrator session-pooler URL into `DIRECT_URL` from a secret store. For Prisma CLI only, set `DATABASE_URL` to the same value within this shell. Use a separate psql connection with `PGHOST`, `PGPORT=5432`, `PGDATABASE=postgres`, `PGUSER=postgres.<project-ref>`, certificate verification and an interactive password prompt or protected password file.

```sh
pnpm install --frozen-lockfile
pnpm --filter @fin/api prisma:deploy
pnpm --filter @fin/api exec prisma migrate status
psql -X -v ON_ERROR_STOP=1 -f scripts/hosted-roles.sql
psql -X
```

On first provisioning, in psql set three independent random passwords from your password manager. Preserve existing service passwords on future releases unless deliberately rotating.

```text
\password app_runtime
\password fin_dispatch
\password fin_worker
\q
```

Close the release shell. Reapply the role script after future migrations and expand its list when adding tables. Stop if any grant, policy, TLS validation or role creation fails. Never substitute the administrator URL in a deployed service. Service connection examples are in [apps/api/.env.example](../apps/api/.env.example). Replace the login prefix only, preserving the project suffix for Supavisor. Each role needs a separate password. Verify the managed project's actual connection and role restrictions on staging.

## 3. Deploy in dependency order

Use the [Render Blueprint](https://dashboard.render.com/blueprints) from this repo. Confirm all names, regions, URLs, service plans and total cost before applying. Place both servers near Supabase. Manual deployments are intentional. The Blueprint starts with bank sync off and uses the same backend build for both roles.

1. **Worker** — set `FIN_PROCESS_ROLE=worker`, its own `QUEUE_DATABASE_URL` for `fin_worker`, and the environment’s `ENCRYPTION_KEY`. Do not set `DATABASE_URL`, `DIRECT_URL` or an AI key. It initializes pg-boss in `fin_jobs`, grants producer access and updates its heartbeat. Check startup and snapshot scheduling. It serves no HTTP port.
2. **API** — set `FIN_PROCESS_ROLE=api`, the `app_runtime` transaction URL, the `fin_dispatch` queue URL, encryption key, Supabase origin, allowed user UUIDs and exact browser origin. Confirm proxy depth for rate limiting. The API expects the worker to have initialized the schema. If Render builds both at once and API startup fails, retry the API after the worker is ready. Check `/api/health/ready`. Keep Sentry and cloud AI unset initially.
3. **Static site** — supply only the public variables in [apps/web/.env.example](../apps/web/.env.example). Use full HTTPS URLs. Confirm the SPA rewrite, security headers and generated CSP against deployed URLs. Never deploy `dist-local`. Rebuild after public setting changes.
4. Run `pnpm hosted:check` with API and web settings in the ignored environment files or exported in an isolated shell. This checks format and matching origins offline. Worker settings are validated on worker startup. Check logs for errors without collecting access tokens or request bodies.

## 4. Enable integrations independently

- **OpenAI** — add a restricted staging project key only to the API. Set a small budget and verify opt-in, per-user estimates, revocation and fallback with fictional data. Removing the key and redeploying disables the hosted route. Verify the provider dashboard separately.
- **Plaid** — before changing environments check there are no active Items from a different environment. Use separate projects and secrets for Sandbox and Production. Change both backend `FIN_BANK_SYNC` settings and the web `VITE_BANK_SYNC` to `on` in the Blueprint for that environment. Add matching `PLAID_ENV`, `PLAID_CLIENT_ID` and `PLAID_SECRET` to both backends, and the HTTPS webhook and registered OAuth redirect to the API. Redeploy worker, API and static site. Verify the CSP and the true OAuth round trip. Avoid silently changing flags on a later Blueprint sync.

## 5. Release and rollback

1. On staging, check that unauthenticated `GET /api/accounts` returns 401 and the local status route returns 404. Test sign-in, sign-out and absent cross-user data with two test subjects.
2. Test bank, credit card and investment-only Link with Sandbox. Validate OAuth return and cancellation, webhook signature checks, initial sync, cursor retries, reauthentication, refresh and item revocation. Verify that current balances, dates and known basis reconcile to a statement. Do not use Sandbox totals as evidence of a specific production institution's support.
3. Verify daily snapshots, worker retry and failure alerts, restore a staging backup and review consent/deletion procedures. Confirm no financial payloads reach telemetry.
4. Promote an immutable tested build with production credentials only after access is approved. Monitor 401s, 5xx, sync age, worker failures and time to restore service. If a build is faulty, roll back to a compatible application version and keep the database intact. For data corruption, halt writes, preserve evidence, restore to a separate database and reconcile changes before switching traffic. Test rollback on staging first.

The standalone checks under `apps/api/scripts` are opt-in. `pnpm test:local` exercises the ten Sandbox diagnostics with fictional responses and a disposable database. To exercise the actual provider on an isolated staging project, use a development shell with `NODE_ENV=development`, `PLAID_ENV=sandbox`, the two migrated staging database URLs, Sandbox credentials and a staging token encryption key. Start with `pnpm --filter @fin/api e2e:sandbox`, then `e2e:sync` and the product checks in [the API package](../apps/api/package.json). These commands create and remove synthetic connections. The dashboard check runs a daily snapshot over that staging project. Use a separate environment for the production-format preflight and the hosted process. Only the optional [test identity helper](CREDENTIALS.md#optional-developer-utility) uses an administrative API key.

## 6. Member lifecycle drill

Run this with two fictional members before inviting anyone to the pilot. Record the retention period for active records, operator logs and backups, who approves an export or deletion, and how requests reach that person.

1. Invite the first test identity and add its UUID to the API allowlist. Exercise the email link, enroll TOTP and confirm that the first-factor token is rejected. Repeat with a second identity. Create distinctive fictional account and transaction data for each.
2. Export a requested month through the member's Transactions view. Check totals and confirm the export contains only that member's records. A full account export still needs an audited operator procedure covering imports, investments, account settings, pinned questions and routing preferences.
3. Practice authenticator recovery with a verified synthetic identity. Remove the UUID from the API allowlist and deploy the change to every API instance before restoring identity access. Revoke existing Supabase sessions and reset the authenticator in the identity provider. Add the member back only after TOTP enrollment and a fresh sign-in have been tested.
4. For removal, disconnect any Plaid Items while a verified member can still use the UI. Confirm provider revocation. If there is a suspected compromise, remove access first and pause affected sync until the operator confirms revocation. Remove the UUID from every API instance and revoke Supabase sessions. Test a previously issued token against account, statement export, chat and settings endpoints. Confirm the retained member still sees their data.
5. Rehearse the data deletion on staging with an authorized release operator. Account for profile cascades, the separate `fin_private.routing` row, sanitized `webhook_events` keyed by Plaid Item ID and pg-boss jobs keyed by the internal Item ID. Identify affected Item IDs before deleting anything. Drain in-flight work and verify the affected jobs cannot resume. Apply the retention policy to provider and operator records and protected backups, then verify the live tables for both test identities. Prevent an old backup restore from reactivating a removed member.

## 7. Recovery and monitoring drill

- Use separate operator and application logins. Record who controls the migration role, database backups and `ENCRYPTION_KEY`. Keep recoverable key material in a secret store separate from backups. A token key change requires a staged re-encryption or verified upstream revocation before retiring the old key. The runtime uses a single configured token key.
- Check readiness externally and wire notifications for stale worker heartbeat, terminal job failures, overdue sync, missed daily snapshots, exhausted database capacity and spend. Use redacted test events to confirm each signal reaches the pilot operator. Record detection, response and recovery time.
- Restore a protected backup into a new staging database. Before connecting services, test grants and RLS, apply the current membership list, disable integrations and reconcile both synthetic workspaces. Record the recovery time and the latest included data. Confirm a schema-compatible application rollback on staging.
