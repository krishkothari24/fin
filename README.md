# Fin

Fin brings bank and card activity, investments, debts and manually tracked assets into a monthly view on your Mac. Try it with fictional accounts. Bank sync and cloud AI are optional.

## Try Fin on a Mac

1. Choose **Code → Download ZIP** on GitHub. Unzip it in a local folder you can write to.
2. Install Node.js 22.12+ (22.x) or 24.x and PostgreSQL 16 tools. If you use Homebrew, run `brew install node@22 postgresql@16` in Terminal. Fin starts its own database.
3. Double-click **Open Fin.command** in Finder. The first run downloads dependencies and builds the app. Keep Terminal open until the browser opens.
4. Stay in **Sample data** and try the [five-minute walkthrough](docs/MAC-PREVIEW.md). No bank connection, keys or personal statements are needed. Double-click **Stop Fin.command** when finished.

Keep the extracted folder private once you run Fin. To share a fresh copy, send the GitHub link. [Release plan](PLAN.md) · [Credential guide](docs/CREDENTIALS.md)

## Start from Terminal

Use Node 22.12+ or Node 24, pnpm 10.11 and a regular OS account. Fin starts its own loopback database. If you don’t have supported PostgreSQL tools on your PATH, run `pnpm local:postgres` once to build a private copy of [PostgreSQL 16.16](https://www.postgresql.org/ftp/source/v16.16/). On macOS this requires the Xcode command line tools. For an existing PostgreSQL 14 or 15 workspace see [private database tools and upgrades](docs/SECURITY.md#private-database-tools-and-upgrades).

```sh
pnpm install --frozen-lockfile
pnpm local:start
```

Open [Fin on this computer](http://127.0.0.1:4387). On a Mac with dependencies installed, you can also double-click [Open Fin.command](Open%20Fin.command) in Finder to start offline and open your browser. Run `pnpm local:status` to check the running mode and model configuration without starting any services. The background launcher lets you close the terminal. Stop it with `pnpm local:stop` in this checkout. Relaunch with `pnpm local:start` after a restart. For foreground logs, use `pnpm local` and keep that terminal open until you press Ctrl+C. The app uses an isolated PostgreSQL cluster, applies migrations, seeds a fictional profile once and serves the production-built UI and API from the same loopback origin.

1. Explore **Sample data** first. Try **Ask Fin** with “How am I doing this month?” or “Show Blue Bottle purchases at 8:42 am last month”. Follow the linked evidence.
2. Choose **Use my data** and create a password of at least 12 characters. This opens a separate, empty personal workspace. The sample profile is shared on this device. Keep sensitive details out of it.
3. Open **Import data → Add account** for each institution and account. Enter the current USD balance. A positive debt is the amount owed. Add purchases, trades or holdings by hand or use the downloadable CSV examples. For a [multi-account CSV](docs/IMPORTS.md#statements-with-multiple-accounts), pick the source account before previewing its rows. Bank and card statements can also be imported from OFX and QFX files. **Balance history** accepts past daily or month-end balances for any imported account. [The import guide](docs/IMPORTS.md) covers signs, duplicates, dates, tax lots and statement reconciliation.
4. Check **Spending** and open a merchant or category to see the exact amounts counted. Expand a transaction to add a note, tags, a category or a split. Use **Merchant rules** to categorize repeated entries on one account. Set spending limits in **Budgets**, link savings goals in **Goals**, and track other property and debt in **Manual assets**.
5. In **Investments**, check balances against positions including cash, verify each account’s tax treatment, set your own target weights, then model a contribution. Use **Returns** to separate investment gains from deposits and withdrawals. Select lots in **Tax review** to model gross losses by holding period, review overlapping purchases and exclude selected tickers from a contribution. Check [recent sales](docs/IMPORTS.md#check-a-recent-sale) for repurchases, including securities you sold completely. **Ask portfolio** stays within investment tools. Try “How did my investments perform last month?” or “Allocate $300 while skipping tickers with taxable losses”.
6. Open **Monthly report** from Overview. Choose any month to see changes, a rolling 12-month summary and your statement checks. **Print or save PDF** opens the browser print dialog. Store any saved copy securely. Select the Overview bell or **Settings → Alerts** to check due dates, budget use, low bank balances and stale prices.
7. Use **Lock workspace** when finished. A new login expires after 12 hours. Restarting the server invalidates every session. To change the local password and lock all personal tabs, use **Settings → Profile**. There is no password reset by email.

Open **Reports → Bills & subscriptions** for upcoming due dates and estimated payments left this month. Select an item to see its charges, correct its schedule or mark a due date paid. Fin keeps corrections when the same payment is detected again.

Open **Planning → Cash forecast** to compare your lowest projected checking balance over 30 days with and without a hypothetical brokerage transfer. Include any card or loan bills you pay from the selected checking account.

Open **Reports → Monthly close**, or ask Fin to review the monthly close. Unverified statement dates link to account history and transactions. Review both sides of suggested transfers and approve duplicates one at a time. Duplicate exclusions can be restored from the review.

## Optional bank sync

**To test a real US account on this Mac**, use [Open Plaid Trial.command](Open%20Plaid%20Trial.command) or `pnpm local:trial`. Follow the [private trial checklist](docs/PLAID-TRIAL.md). Port 4397 uses a separate encrypted volume, optional vault storage for Plaid credentials and an initial request for up to two years of activity. For existing links, [preview and backfill the last 24 months](docs/PLAID-TRIAL.md#older-account-history) with `pnpm -s local:trial:backfill`. Type `save` once to remember the keys there. On future launches, unlock the vault and press Return to reuse them. Choose investments or bank accounts and cards, then select any number of eligible USD accounts under the same login in Plaid. For an existing login, use **Manage accounts in Plaid** to change the shared accounts. **Disconnect all** revokes the whole login. Check product access and fees first. Stopping the app leaves the authorization in place. Ask Fin can run Qwen 3.5 9B on this Mac with cloud AI disabled.

### General connected mode

To test Plaid or connect real institutions with a client ID and matching secret, follow [Which keys does Fin need?](docs/CREDENTIALS.md). Run `pnpm local:plaid` in a private terminal, then `pnpm local:stop` and `pnpm local:connected`. The local password unlocks a separate set of test records in Sandbox and your personal records in Production. Select **Accounts → Link bank or card** or **Link brokerage**. For updates, open **Settings → Connected Accounts → Refresh**. The local server stays private and accepts no Plaid webhooks. Return to offline mode with `pnpm local:stop` and `pnpm local:start`.

## What the numbers mean

- The reporting day follows America/New_York. Current-month comparisons use the same number of days of the previous month, capped at its end. Prior months use full calendar months. Account balances and investment positions show the latest records even when reviewing a past month.
- Use **Accounts → Check history** to inspect the past 24 months of activity and balance records by account. **Accounts → Review transfers** checks for transfers between your banks, card payments and brokerage cash movements. [Review each suggested pair](docs/IMPORTS.md#monthly-reconciliation) before excluding it from reports.
- Reports include posted USD activity on visible accounts. The ledger replaces split parents with the matching lines. Explicit categories take priority. Categorized refunds reduce expenses. Use **Cash Flow → Review transfers** for a selected month. Check unclassified deposits and loan payments manually. Download the month's CSV to reconcile the numbers line by line.
- Net worth includes visible USD bank and investment balances, less credit and loan balances, plus manual assets less manual debt. Balance history carries forward the last known value of each account. The monthly history includes the number of contributing accounts and the change from the preceding recorded month. Manual assets have no daily snapshots. Account contributions, withdrawals and onboarding additional accounts can all change this chart. Use [investment returns](docs/IMPORTS.md#investment-returns) for a Modified Dietz estimate based on closing balances and recorded funding. Missing deposits or stale prices can distort returns.
- Investment allocations use priced USD long holdings. Unknown basis stays unknown. Gains cover known basis only. Share prices come from statements, manual edits or the latest institution sync. [Update prices](docs/IMPORTS.md#update-prices-without-replacing-holdings) reprices matching tickers across your imported accounts from individual entries or a two-column CSV. There is no streaming quote feed.
- The loss screen is a U.S. planning aid. It looks for same-ticker purchases around a hypothetical sale, including loaded retirement accounts. It cannot determine every substantially identical security, future purchase, or transaction in another account. FIFO estimates depend on complete trade histories. Reconcile with your broker and a qualified tax professional before acting. See [IRS Publication 550](https://www.irs.gov/publications/p550). Fin cannot trade, move funds or file taxes.

## Local questions

Try “How am I doing overall financially?”, “What needs my attention?”, or “Tell me about the purchase on December 13 at 8:42 am”. You can follow up with “Which account was that on?”. The **Ask portfolio** view restricts the assistant to investment lookups and simulations.

Built-in query rules work offline. To add Qwen on an Apple silicon Mac, run `pnpm local:ai` once while Fin is stopped, then `pnpm local`. This installs a checksum-verified portable Ollama binary and downloads the model under `.fin-local/ollama`. It needs several GB of free space. The model files are excluded from Git and backups.

To choose a different installed model, stop Fin and start it with `OLLAMA_MODEL=<model-tag> pnpm local:start`. Fin uses its portable runtime when that tag is installed in the portable store. Otherwise it uses a self-managed offline Ollama server on loopback port 11434. Disable cloud features on a self-managed runtime. Use `FIN_AI=off pnpm local` to force the built-in rules.

The model receives the question, date, scope and prior filters. Questions themselves can include financial details. [Structured output](https://docs.ollama.com/capabilities/structured-outputs) proposes a read operation. The API validates it, scopes the lookup to the signed-in user and computes every amount from stored records. A model failure falls back to built-in rules. Inspect the interpreted filters and evidence for ambiguous requests. Chats live in the current view and clear when you leave.

On this Mac, the managed model is Qwen 3.5 9B. The two assistants share [a read-only tool registry](apps/api/src/advisor/skills.ts). Try “What did I spend on groceries vs dining last month?” or “How much can I invest and how would I allocate it?” In the portfolio view try “If I sell 10 shares of AMD at a 20% tax rate, what happens?” Check the cited records, holding dates and assumptions. Memory changes require approval. Pinned questions persist.

Optional OpenAI routing is available in **Personal → Settings → AI & memory**. Local only is the default. Automatic keeps routine lookups in Fin, uses Luna for ambiguous questions, Terra for comparisons and Sol for complex planning. [Read what leaves the device and how to set a budget](docs/CREDENTIALS.md#optional-openai). The assistant can model scenarios and explain records. It cannot move money or submit trades.

## Storage and recovery

Treat the entire `.fin-local/` directory as sensitive. The app password protects browser access. Anyone with access to your OS account or the database keys can read local records. Use full-disk encryption, avoid shared devices and keep the workspace out of unprotected sync folders. See [Security and recovery](docs/SECURITY.md).

From the personal workspace, select **Settings → Profile → Create encrypted backup** or run `pnpm local:backup` while Fin is running. Both save an encrypted archive under `.fin-local/backups` and test a restore into a temporary, isolated PostgreSQL cluster. Keep a protected copy of the archive and a **separate** protected copy of `.fin-local/backup-key`. Both are required for recovery, along with the original password to unlock the restored workspace.

## Development and deployment

| Command | Result |
| --- | --- |
| `pnpm build` | Build shared types, NestJS/Prisma and the hosted React app |
| `pnpm lint` | Run TypeScript checks and frontend lint with warnings treated as errors |
| `pnpm security:check` | Check the locked runtime and build dependencies against npm advisories. High and critical findings or an unavailable report fail the command. |
| `pnpm test:security` | Run the launcher timer and dependency checker tests offline |
| `pnpm security:review` | Run the dependency check, lint, tests and disposable encrypted trial on macOS. See the [independent review guide](docs/TRIAL-SECURITY-REVIEW.md). |
| `pnpm test` | Unit tests for banking, imports, planning, Plaid contracts and safeguards |
| `pnpm exec playwright install chromium` | Install the test browser if Chrome is unavailable |
| `pnpm test:ai` | Optional check against a running local model and the original fictional profile. Compares multi-turn replies, links and simulations with the underlying records and fails if the model falls back to rules. |
| `pnpm test:local` | Build and exercise the stack with a temporary database, synthetic accounts, Chrome or Chromium, simulated hosted sign-in, isolated local and hosted Plaid Link, actual sync workers and an isolated backup restore |
| `pnpm hosted:check` | Validate hosted URLs, credentials and private/public separation offline |
| `pnpm api:dev` and `pnpm --filter @fin/web dev` | Run the hosted variant in development after configuring the two environment files |

Running `pnpm local:start` again while the app is open reports its address. To pick up code or configuration changes, stop it first. The local launcher uses ports 4387 and 55439 plus 11731 for portable Ollama. Tests use 4388 and 55440. Recovery uses 55441. Use the same major PostgreSQL version for an existing data directory. For a supported upgrade, use [the upgrade and recovery instructions](docs/SECURITY.md#private-database-tools-and-upgrades). Avoid running builds that replace static files while another person is using the same checkout.

The [hosted runbook](docs/DEPLOYMENT.md) covers credentials, migrations, Plaid OAuth, health checks, release gates and rollback. [Technical history](docs/STATE.md) records prior decisions. The web UI is under `apps/web`, domain services and migrations under `apps/api`, and API contracts under `packages/shared`.
