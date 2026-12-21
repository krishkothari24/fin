# Security and recovery

## Local installation

`pnpm local` serves only `http://127.0.0.1:4387` and binds its own SCRAM-protected PostgreSQL instance to loopback. It refuses inherited or hosted database URLs, blocks unexpected Host and Origin headers, blocks hosted Link and webhook routes and serves application assets from `dist-local`. API responses use `Cache-Control: no-store`. Keep the host firewall and OS account secure. Never forward these ports or expose the workspace through a development file server.

Setup creates one shared fictional user and a separate single-user personal workspace. The first person to initialize the personal workspace sets its password. Create it on a trusted machine. The server stores a salted scrypt verifier using the [OWASP scrypt parameters](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt) with N = 131072, r = 8 and p = 1. Existing legacy verifiers upgrade on successful login. Random bearer tokens live in server memory for up to 12 hours. The browser stores its token in session storage. A duplicated tab can inherit the opener’s token. Lock each tab or stop the process when you are done. The password lock controls app access only. A process with filesystem access can obtain database keys. Use full-disk encryption and restrict the OS login.

`.fin-local/` holds the database, owner and runtime keys, password verifier, optional local model files and logs. The launcher ignores hosted environment files, disables Sentry and binds the optional portable Ollama service to loopback. Questions may include sensitive details. The structured planner receives the prompt, date and prior filters. Plain database rows and database credentials stay outside model input. Model output is validated against a closed schema, routes to read-only operations and cannot supply a tenant identity or execute SQL. The API opens a fresh scoped transaction after planning. The chat UI renders text and application links without executing model markup. Never use a cloud-backed model alias on a self-managed runtime.

To change the password, unlock the personal workspace and open **Settings → Profile**. Supply the current password and confirm the new one. Fin invalidates all personal tokens. Take a fresh backup. Previous archives still require the password that was active at backup time.

### Optional connected mode

For the [private Production trial](PLAID-TRIAL.md), use `pnpm local:trial`. It uses a separate encrypted macOS volume and loopback ports 4397 and 55449. The shared workspace, stored credentials and backup instructions below apply to the general launcher.

- Each Terminal code expires after five minutes or one use. Press Return in the private Terminal window to replace it. Anyone who can use that window can obtain a fresh code. Protect the Mac login and stop the trial when finished.
- The trial browser keeps a single session in memory. Both Fin and the API enforce [idle and absolute time limits](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) of 10 and 30 minutes respectively. Only interaction in Fin reports activity, without key values or pointer locations. Polling and background sync cannot extend the session. A page reload drops the browser session and attempts server revocation. If the browser exits abruptly the server timeout remains in effect. Locking cancels a pending Link handoff. Bank authorization stays in place.
- The launcher receives only the next lock time or a lock signal for the inactivity timer. After 5 minutes locked, or about 15 minutes from mounting without a first login, it stops Fin and requests normal ejection of the encrypted volume. A successful sign-in during the grace period starts a fresh session. The timer checks wall time after sleep. A busy volume, a crash or a terminated launcher can prevent ejection. Check Terminal for **Trial volume ejected** and follow [the recovery instructions](PLAID-TRIAL.md#when-something-goes-wrong) if it fails.
- The launcher offers optional Production key storage in `workspace/.env.local` inside the encrypted trial volume. The file uses owner-only permissions and is readable to the Mac user while mounted. Only the launcher parses it, with a field allowlist and separate checks for file ownership, permissions, size and links. It is never sourced as a script. Keep Production keys out of project env files and [Vite client variables](https://vite.dev/guide/env-and-mode#env-variables).
- The trial API receives its Plaid credentials, restricted database URLs, code digest and encryption key through a private pipe. They stay out of the API environment. Short-lived database administration and migration tools still receive local database credentials. The launcher checks SCRAM authentication, loopback binding, restricted SQL logging and database grants before the API starts. The trial worker cannot add accounts, replace a pinned account ID, overwrite a Plaid access token or read debt and recurring-stream tables.
- In the trial, a model request can start only the dedicated local Qwen 3.5 9B runner. Fin checks the macOS signing identity of its Ollama executable and verifies that the new process owns its loopback listener. Model weights come from the local installation. The runner gets a separate home inside the encrypted volume, cloud mode disabled, disk prompt caching disabled and no inherited Plaid credentials, proxy configuration or database URLs. Fin stops the runner when the session is revoked. Other software running as this Mac user remains in the trust boundary.
- The model can suggest a read-only query and explain a bounded subset of the results. Record fields are untrusted data. The model cannot perform writes, open URLs, generate SQL for execution or change sharing permissions. A numeric consistency check can catch unsupported figures but cannot guarantee correctness. Check the calculation before acting.
- The [history script](PLAID-TRIAL.md#older-account-history) uses the owner-only launcher socket. While the trial is unlocked, other processes running as that Mac user can also request the bounded preview or backfill. The API checks the same active session during pagination and before commit. Only aggregate counts, dates and fixed status codes reach the CLI. The script does not extend the session. Linked statement previews and confirmations use the authenticated browser, with database row-level security and a file- and account-specific confirmation.
- State-changing requests to the trial API require the exact local origin. The app blocks third-party scripts, framing, cross-origin API requests and compressed request bodies. Sign-in and connection requests have a 4 KiB JSON limit. Server-side authorization remains necessary because native programs can supply their own headers. These measures cannot protect an unlocked Mac from a compromised user session, extension or administrator.

Use the [credential guide](CREDENTIALS.md) to enable local bank sync. Only `pnpm local:connected` reads the owner-only `.fin-local/plaid.env` and passes the credentials to the API. The anonymous sample profile cannot use them. Plaid Sandbox uses a third database tenant with the same password as the personal profile. Pending jobs check the active environment and user before calling Plaid. A job skipped after an offline restart can be requested again through **Settings → Connected Accounts → Refresh**. The local installation has no public inbound webhook endpoint.

A Link request starts a separate temporary loopback origin. The new tab has no opener, access to Fin's session storage or API credentials. Its URL fragment supplies a single-use ticket, removed from the address bar before the [Plaid SDK](https://plaid.com/docs/link/web/) is loaded. The listener checks Host, Origin, ticket and session. The original authenticated Fin session performs the exchange. Exiting, canceling or completing Link closes the listener. Unfinished attempts expire within 20 minutes. Keep both tabs private and the original tab open. Closing the Fin launcher does not revoke a bank connection. Use Disconnect while connected to revoke and remove its history.

### Private database tools and upgrades

Use `pnpm local:postgres` to build [PostgreSQL 16.16](https://www.postgresql.org/ftp/source/v16.16/) under `.fin-tools/`. This checks the source archive against the pinned upstream SHA-256 before building. It needs make, a C toolchain, curl, tar and shasum. The launcher prefers this installation for new or matching clusters. The system installation, user PATH and system database remain unchanged. Check the [PostgreSQL support schedule](https://www.postgresql.org/support/versioning/) when maintaining the installation. PostgreSQL 14 reached end of support on November 12, 2026.

An existing Fin cluster on 14 or 15 needs its original major version's tools on PATH until the export finishes. Keep adequate free space for a second cluster, the archive and temporary files. Use this only with a Fin-managed database.

1. With Fin running and idle, use `pnpm local:backup` and save the verified archive and key separately. Run `pnpm local:postgres`.
2. Stop Fin with `pnpm local:stop`. Close external database clients. Run `pnpm local:upgrade`. The launcher authenticates the original server, takes an encrypted pre-upgrade backup, and restores it with the private tools. It compares row counts and hashes of every public table, then retires the original cluster as `.fin-local/postgres-v<major>-<timestamp>`. The old copy remains sensitive and becomes stale after the next write. The queue is recreated. Refresh any pending sync manually.
3. Run `pnpm local:start`, verify balances and access, then run `pnpm local:backup` again. Keep the old directory and key until you have independently verified recovery.
4. If `upgrade-in-progress` exists after an interruption, the launcher refuses to initialize an empty database. Preserve the entire private directory before investigating. Inspect `postgres/PG_VERSION` and the `retained` and `recovered` paths in the marker. Leave the marker and original data intact. Recover the pre-upgrade archive into a separate fresh checkout with the private 16 tools and the backup key as described below. Never start a cluster using a different major version's server binary.

### Backup and restore

1. While the local stack is running, select **Settings → Profile → Create encrypted backup** in the personal workspace or run `pnpm local:backup` from another terminal. This creates a [PostgreSQL custom archive](https://www.postgresql.org/docs/current/app-pgdump.html) of the public schema in memory. It packages the verifier and token encryption key, encrypts the contents with AES-256-GCM and a randomly generated backup key, then verifies a restore in a fresh cluster using [pg_restore](https://www.postgresql.org/docs/current/app-pgrestore.html). The archive includes all profiles and encrypted access tokens. The queue, Plaid client credentials, active sessions, downloaded models and logs are excluded. The helper targets a personal database and limits the compressed dump to 256 MiB.
   The browser can request creation only in the personal workspace. The API runs a fixed local command and reports the most recent verified filename, size and verification time. It never sends the key or archive through the browser. Opening Profile checks that the file still has its recorded size and modification time. Run `pnpm local:verify` to repeat a full restore check.
2. Copy the resulting `.finbackup` file to protected backup storage. Store a separate protected copy of `.fin-local/backup-key` in a password manager or offline key store. Losing either file prevents recovery. Anyone with both can decrypt your records. Keep your original personal password to unlock the recovered workspace.
3. To rehearse recovery without modifying active data, run `pnpm local:verify /absolute/path/fin.finbackup /absolute/path/backup-key`. Port 55441 must be free. Use PostgreSQL tools at least as new as the source dump. Only restore trusted archives.
4. To recover, use a fresh checkout without `.fin-local`, install dependencies, and run `pnpm local:restore /absolute/path/fin.finbackup /absolute/path/backup-key`. Recovery refuses an existing workspace. It verifies authentication before calling PostgreSQL and stages the new database separately. Stop the old server before running `pnpm local` in the recovered checkout. Check account totals, transactions and tax lots. Preserve the old checkout until recovery is verified.

## Hosted deployment

Follow [the deployment runbook](DEPLOYMENT.md) before connecting a real account. The NestJS API verifies hosted access tokens against the Supabase project’s JWKS, issuer and authenticated audience. It encrypts Plaid access tokens and handles all accounting queries. The SPA uses only public Supabase configuration.

## Controls in place

| Control | Threat it addresses | Where |
|---|---|---|
| **AES-256-GCM** token encryption at rest | DB dump / backup leak exposes bank tokens | `crypto/` |
| **Supabase JWT** verification, global default-deny | unauthenticated access to user data, a future route shipping without auth | `auth/supabase-jwt.guard.ts`, `app.module.ts` (`APP_GUARD`) |
| **Service-layer authz** (`user_id` scoping) | user A reading user B's data via the API | every `*.service.ts` |
| **Postgres RLS, forced for `app_runtime`** (Phase 13) | a bug in service-layer `userId` filtering leaking cross-user data | migration `…_phase13_force_rls_app_runtime`, `prisma/prisma.service.ts` |
| **Postgres RLS for `authenticated`/`anon`** (Phase 6+) | direct DB access via the Supabase `anon`/`authenticated` keys | migration `…_phase6_rls` |
| **Fail-fast prod secret check** | a misconfigured deploy silently booting with a missing secret | `config/env.validation.ts` |
| **Webhook signature verify** (ES256 JWT) | forged Plaid webhooks | `sync/webhook-verification.service.ts` |
| **Rate limiting** (per-IP, `@nestjs/throttler`) | brute force / abuse / accidental floods | `app.module.ts`, `@Throttle`/`@SkipThrottle` |
| **helmet** headers, `x-powered-by` stripped | clickjacking, MIME sniffing, fingerprinting | `bootstrap.ts` |
| **Sanitizing exception filter** | leaking stack traces / SQL / Prisma internals | `observability/all-exceptions.filter.ts` |
| **CORS allowlist** | hostile browser origins calling the API | `bootstrap.ts` (opt-in via `CORS_ORIGINS`) |
| **Frontend CSP + security headers** | XSS exfiltrating the Supabase session token (stored in `sessionStorage`) | `apps/web/vite.config.ts`, `render.yaml` |
| **Structured logs + request ids** | no audit trail / uncorrelated errors | `observability/*` |
| **Sentry** (gated on `SENTRY_DSN`) | errors going unnoticed in prod | `observability/error-reporter.ts` |

## Access checks

The global guard protects all API routes except `GET /api/health`, `GET /api/health/ready`, the signature-verified `POST /api/plaid/webhook`, and the status and sign-in endpoints at `/api/local`. Those local endpoints return 404 outside a private installation. Local sessions expire on restart. The password verifier, configured Plaid credentials and any explicitly remembered encrypted AI key persist on disk. Production refuses local configuration, missing secrets, unsafe runtime roles and unsuccessful worker initialization.

## Hosted database boundaries

The hosted installation requires [hosted-roles.sql](../scripts/hosted-roles.sql) after Prisma migrations. The global JWT guard verifies issuer, audience, asymmetric signing key, expiration, authenticated role, `aal2` and the subject UUID allowlist. Supabase enrollment and verification occur before normal app views render. Disable public registration. Browser sessions use sessionStorage. XSS can still read a live session.

- All user queries use `app_runtime`. The API sets `app.user_id` transaction-locally under forced RLS. Plaid lifecycle operations open short scoped transactions around database work. Provider calls stay outside. This protects against missing query filters. A compromised server can set another identity and remains a critical risk.
- The dispatcher can look up Plaid identifiers, mark login-required status, record webhook audits and enqueue jobs. It cannot select encrypted tokens or transactions. The separate worker has explicit cross-user sync privileges and can decrypt tokens. Treat worker access as sensitive. The secondary Prisma client retains its historical class name. Production must never supply a migration URL.
- Hosted provisioning removes browser privileges on Fin tables, including otherwise user-scoped reads. This prevents direct API access from bypassing the membership and MFA gate. Keep the Supabase Data API disabled for this project. Review default grants when adding tables.
- Cloud routing and usage live in a separate RLS table. The provider receives no keys except its own authorization credential. See [AI disclosure and controls](CREDENTIALS.md#optional-openai). The model has no SQL or write capability. Local keys are excluded from backups. Chat is transient unless the user pins a question. Treat pins and exported files as private.
- The worker records its last heartbeat. API readiness requires a matching bank mode and a recent heartbeat. This does not measure job success. Monitor backlog and failed jobs separately.
- Revoking a login or removing a member does not revoke a bank connection. Disconnect first when possible. For a suspected compromise block access immediately, stop affected sync, revoke sessions and provider tokens and rotate affected credentials. Preserve the old encryption key until all active tokens are re-encrypted or revoked.

## Dependency monitoring

Each new Production trial launch runs a [pnpm advisory check](https://pnpm.io/10.x/cli/audit) before unlocking. The launcher checks again every 24 hours while running, or in an hour after an unavailable result. The last result and time appear in Terminal and `pnpm local:trial:status`. No monitor runs after shutdown. Status, stop and disposable trial commands do not start a registry check.

The check uses a private temporary directory, an anonymous manifest, a copy of the lockfile and a minimal environment. The public npm registry receives dependency metadata. The checker has no application credentials in its environment. It does not load project scripts, account data or the vault to make the request. The launcher reports counts and never applies dependency changes. Like other programs running as the same Mac user, the package manager itself must be trusted.

Run `pnpm security:check` for a fresh result. High or critical findings return exit code 1. A timeout, unreadable lockfile or incomplete response returns 2. Both fail the CI check on a push or pull request where this workflow is installed. A local launch warns and continues so the owner can still manage access. Use `pnpm audit` to review package details, apply a compatible update and retest. This covers advisories for packages in the pnpm lockfile. Separately maintain macOS, Node, pnpm, PostgreSQL, the browser and Ollama. A clean report cannot rule out new or undisclosed issues.

## Verification and limits

Before sharing this trial with other users, follow the [independent review guide](TRIAL-SECURITY-REVIEW.md). Automated checks provide evidence for that review. An independent reviewer must evaluate the actual release separately.

Run `pnpm test` and `pnpm test:local` for HTTP protections, real PostgreSQL policies, isolation, simulated providers and backup recovery. Use `pnpm test:ai` with the running sample profile. Real cloud controls and disaster recovery require the [staging checks](../PLAN.md). This is an implementation under test, without an independent security audit.
