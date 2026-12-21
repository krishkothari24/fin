# Which keys does Fin need?

| What you want | What to supply |
| --- | --- |
| Use this Mac with your own statements, manual entries, the sample workspace and local AI | Nothing. Choose a local password in the app. |
| Test a bank connection locally | A Plaid client ID and its **Sandbox** secret. |
| Real US accounts on this Mac | [Private trial](PLAID-TRIAL.md) with a client ID and matching **Production** secret in private Terminal prompts. |
| Connect real banks, cards and brokerages locally | A Plaid client ID with Production access and its **Production** secret. |
| Host a separate online copy | Supabase, Render, the service logins below and an email delivery method. Plaid is optional. Google login and Sentry are optional. |

Keep secrets out of chat, screenshots, Git, browser build variables and support logs. Enter them directly in the indicated tool. No bank password, Supabase service-role key or Render API token is needed by Fin.

## Optional OpenAI

Create a **project API key** in [OpenAI Platform](https://platform.openai.com/api-keys) with appropriate project billing and model access. Allow Responses write and, for the optional model check, Models read. Use separate keys for development and hosting. See [pricing](https://developers.openai.com/api/docs/pricing) and [data controls](https://developers.openai.com/api/docs/guides/your-data).

- **Local** — open Personal → Settings → AI & memory, choose Automatic or a specific model, paste the key, set the limit and confirm consent. Check model access to verify visibility. Session storage is in the API process until lock, expiry or restart. Remembering it instead saves an encrypted file on this Mac, outside Fin backups. Remove the key in Settings and revoke it in the provider dashboard if compromised. Sample and bank Sandbox profiles cannot use this route.
- **Hosted** — set `OPENAI_API_KEY` on the API service only. No friend enters a key. Each user opts in and can switch back to built-in calculations. `FIN_AI_BUDGET_CENTS=200` sets the per-person monthly estimate in cents. Ten active members at this setting imply a planning allowance of $20 per UTC month. This is an application estimate, not a guaranteed billing ceiling. Monitor the provider bill.
- Automatic can send the current question verbatim, including amounts and names you type, the previous tool name, date and assistant scope. The sensitive-text filter is incomplete. Never enter credentials or personal identifiers. A separate permission allows selected metrics and priority for a second ranking call. Fin sets `store:false`. Provider retention rules still apply. For no external inference leave cloud routing disabled.

## Connect on this Mac

For your first real US account, use the [separate trial launcher](PLAID-TRIAL.md). Type `save` in Terminal to remember the keys in the encrypted vault’s private `.env.local`, or `once` for one run only. Press Return, then enter each key at its own prompt. On subsequent launches, press Return to use saved keys. Use `replace` to update them, `once` for a temporary override or `forget` to remove the saved file. Do not put Production secrets in project env files. The general setup below stores credentials in a local file and can request additional products and accounts.

1. [Sign up for Plaid](https://dashboard.plaid.com/signup) or sign in, then open [Developers → Keys](https://dashboard.plaid.com/developers/keys). Copy the **client ID** (`PLAID_CLIENT_ID`) and **one** secret (`PLAID_SECRET`) matching your chosen environment (`PLAID_ENV`). [Plaid's quickstart](https://plaid.com/docs/quickstart/) explains the environments.
2. Start in **sandbox** for test institutions. For your own finances use **production** with approved access. Developers in the US or Canada without an existing Production or Limited Production account can check [Plaid Trial](https://dashboard.plaid.com/trial-plan). It includes the core products Fin uses, including Recurring Transactions and Investments. [Plaid's current terms](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan) limit the Trial to 10 Production Items. Linking the same institution again can consume another slot. Disconnecting does not restore that slot. Review your pricing and products in the dashboard before connecting.
3. Fin is configured for US institutions. Check access to [Transactions, Investments and Liabilities](https://plaid.com/docs/link/initializing-products/), including [Recurring Transactions](https://plaid.com/docs/api/products/transactions/#transactionsrecurringget) for subscriptions. Product and institution coverage varies. The brokerage button uses Investments directly. The bank button requests Transactions and requests Investments and Liabilities where supported.
4. In a private terminal in the project directory run the following commands. The first command uses hidden prompts for the environment, ID and secret. Leave the environment empty to select Sandbox.

   ```sh
   pnpm local:plaid
   pnpm local:stop
   pnpm local:connected
   ```

5. Open [Fin](http://127.0.0.1:4387). Choose **Use my data** from the sample or unlock with your local password. Sandbox uses the same password and separate test records. Only the Production setting opens the personal profile with linking enabled. Select **Accounts → Link bank or card** or **Link brokerage**, then **Open Plaid**. Keep Fin open. Complete the [Plaid Link](https://plaid.com/docs/link/web/) flow in the new tab. For a Sandbox institution follow the [test login instructions](https://plaid.com/docs/sandbox/test-credentials/). Only authorize real institutions when the dialog says Production.
6. Check the account list and reconcile against statements. Initial history can take time. Fin retries incomplete history reads after approximately 5, 30, 120 and 300 seconds while connected. Each product reports its status separately. The local app has no public webhook endpoint. Use **Settings → Connected Accounts → Refresh** for later updates or after the retries finish. If access expires, use **Reconnect** on the existing connection. Hide or reconcile overlapping imported accounts to avoid double-counting. Disconnect revokes the connection and deletes the associated local history, so back up first.
7. To go offline, run `pnpm local:stop` then `pnpm local:start`. Stored personal records remain readable. Future Plaid calls stop. To change environments or rotate credentials, run the setup commands again. Keep the same Plaid team for existing connections. Removing credentials or switching modes does not revoke previously authorized Items.

The setup command creates `.fin-local/plaid.env` with owner-only permissions. Its contents are plaintext on disk. Use a protected OS account and disk encryption. The launcher reads this file only in connected mode. The local encryption and database keys are generated automatically. After restoring a backup you must re-enter the matching Plaid credentials to resume sync. See [storage and recovery](SECURITY.md).

Local linking uses [desktop web OAuth](https://plaid.com/docs/link/oauth/) in a separate browser tab. Allow pop-ups from the Link tab if your bank requires one. No tunnel, callback registration, Supabase account, public webhook, domain or cloud deployment is required for this mode. Institution restrictions can still affect availability. The hosted option supports registered HTTPS redirects and webhooks.

## Only if you want to host Fin

Create a dedicated [Supabase project](https://supabase.com/dashboard/new) and use [Render Blueprints](https://dashboard.render.com/blueprints). The [runbook](DEPLOYMENT.md) covers the release order. Leave both bank sync flags off initially.

| Setting | Where to get it | Destination |
| --- | --- | --- |
| `SUPABASE_URL`, `VITE_SUPABASE_URL` | Supabase project → Connect, same HTTPS project origin | API, static build respectively |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | [Project settings → API Keys](https://supabase.com/dashboard/project/_/settings/api-keys), copy the publishable key | Static build only |
| `DIRECT_URL` | Supabase → [Connect](https://supabase.com/docs/guides/database/connecting-to-postgres), session pooler on 5432 with the project database password | Private migration shell only |
| `DATABASE_URL` | Transaction pooler on 6543 with the new `app_runtime` password and `pgbouncer=true` | API only after provisioning |
| `QUEUE_DATABASE_URL` | Two session pooler URLs on 5432 with independent generated passwords | API uses `fin_dispatch`. Worker uses `fin_worker` |
| `ENCRYPTION_KEY` | Run `openssl rand -base64 32` privately once per environment. Back up separately | Same value on that environment’s API and worker |
| `FIN_MEMBER_IDS` | Supabase → Authentication → Users → invited users’ UUIDs, comma separated, 1–10 | API only |
| SMTP host, port, username, password and sender | Your email provider’s SMTP settings. Verify the sender domain. [Supabase SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp) | Supabase Auth only, for sending links to friends |
| `CORS_ORIGINS`, `VITE_API_BASE_URL` | Render web origin without trailing slash and API origin plus `/api` | API and static build respectively |
| Optional `PLAID_ENV`, `PLAID_CLIENT_ID`, `PLAID_SECRET` | [Plaid keys](https://dashboard.plaid.com/developers/keys). Match the environment to the secret | Both backend services when enabled |
| Optional `PLAID_WEBHOOK_URL`, `PLAID_REDIRECT_URI` | API origin plus `/api/plaid/webhook`, web origin plus `/plaid/callback`. Register the redirect in Plaid | API when bank sync is enabled |

Use the real hostname and project suffix from Connect, URL-encode credentials and use `sslmode=require&sslaccept=strict` in service URLs. See [API](../apps/api/.env.example) and [web](../apps/web/.env.example) examples. Never reuse the owner password for a service login. The hosted services do not need an admin API key.

### Optional developer utility

The [Supabase Admin user-creation helper](../apps/api/scripts/create-test-user.ts) is independent of the app, CI and local tests. For a dedicated staging project only, this utility can use a temporary `SUPABASE_SECRET_KEY` from [Settings → API Keys](https://supabase.com/dashboard/project/_/settings/api-keys). Keep that key out of the web build and the deployed API. Run it from a private terminal, enter a separate test password when prompted, then delete the test identity and revoke the administrative key after testing. The [Admin API](https://supabase.com/docs/reference/javascript/auth-admin-createuser) creates a preconfirmed user. Normal hosted sign-in uses the publishable key.
