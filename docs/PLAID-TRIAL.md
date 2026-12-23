# Plaid Trial on this Mac

Double-click [Open Plaid Trial.command](../Open%20Plaid%20Trial.command). Keep that Terminal window private and open. The launcher starts the database, API and browser together at [127.0.0.1:4397](http://127.0.0.1:4397/sign-in). The ordinary app on port 4387 can keep running in Sandbox. The two copies do not share databases, passwords, Plaid credentials or browser sessions.

## Quick start and restart

From the project directory, use the command for the action you want.

| Action                      | What to do                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------- |
| Start when stopped          | `"./Open Plaid Trial.command"`                                                         |
| Check from another Terminal | `pnpm local:trial:status`                                                              |
| Unlock a running trial      | Press Return in its original Terminal to get a new one-time code, then enter it in Fin |
| Stop                        | Press Control+C in the original Terminal or run `pnpm local:trial:stop` in another one |
| Restart to load an update   | Stop, wait for **Trial volume ejected**, then run the start command once               |

The launcher selects an installed supported Homebrew Node version. On an already configured shell, `pnpm local:trial` also starts the trial. Use one method. Restarting reopens the existing encrypted workspace. No database reset or new bank connection is needed for saved accounts.

The vault passphrase unlocks the local disk image. The Plaid keys let Fin talk to Plaid. The temporary code unlocks Fin in the browser. Plaid and the institution handle bank login and approval separately.

Before asking for the vault passphrase, a new launch checks the dependency list against npm security advisories. A warning or failed check appears in Terminal and `pnpm local:trial:status`. No packages are changed. See [dependency monitoring](SECURITY.md#dependency-monitoring).

## Remembering Production keys

On a launch with saved keys, **press Return** at the keys prompt to use them. You can also type `replace` to save a new pair, `once` to use a different pair for one run, or `forget` to remove the saved copy and exit. Use the same Plaid team for saved connections. Removing the key file does not revoke bank access or rotate the secret at Plaid.

The launcher creates `workspace/.env.local` inside the encrypted trial volume with owner-only permissions. This file is readable by your Mac account while the volume is mounted, even when the browser is locked. Stop Fin to eject the volume. The launcher reads only the three Plaid fields after the build and passes them to the API through a private pipe. Never paste keys into a project or web app env file or a `VITE_` variable. The launcher ignores project env files for trial credentials.

## Choose the connection

The [Plaid Trial plan](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan) uses Production keys for real institutions. Check the team, product access, institution availability and billing in the [Plaid Dashboard](https://dashboard.plaid.com/). A Sandbox key works only with fictional institutions. Trial allows 10 Production Items in total. An Item generally represents one institution login and can include multiple accounts. Removing an Item does not restore a slot. A duplicate or revoked link can still use one.

In **Accounts**, choose which data to sync. Use **Open Plaid**, select your institution, then select the USD accounts to share. Multiple accounts under one login can be connected together, including several of the same type on the first connection. The [product filter](https://plaid.com/docs/api/link/#link-token-create-request-account-filters) determines which accounts Plaid can offer.

| Choose in Fin                | Select in Plaid                                                                               | What Fin requests                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Link investments             | One or more investment accounts, including brokerages and IRAs                                | Investments for balances, holdings and up to 24 months of activity |
| Link bank accounts and cards | One or more deposit or credit accounts, including checking, savings and credit cards together | Transactions for balances and up to 730 days of initial history   |

Search Plaid for an eligible US institution. Fin sends the product and account types above without preselecting any institution. [Institution Select](https://plaid.com/docs/link/customization/) controls which logos appear first. Its Automatic setting personalizes the suggestions. Account Select controls which accounts you share after choosing the institution.

Check sharing permissions before authorizing. If Plaid returns several accounts without reporting an account selection screen, Fin shows the list for review before requesting an access token. Choose **Connect** to approve the whole list or **Cancel** to stop. Changing the list requires selecting different permissions in Plaid or at your institution. Canceling here cannot undo consent already granted to the institution.

Fin supports one connection per institution in this workspace. When Plaid supplies the institution ID, Fin [checks for an existing connection before exchanging the token](https://plaid.com/docs/link/duplicate-items/). **Refresh** updates data and **Reconnect** restores an expired login. Neither changes the saved selection.

## Keeping accounts up to date

Fin checks for due connections when you unlock and about every six hours while unlocked. Each connection waits at least six hours after its last saved sync or automatic attempt. If the trial is locked or closed when a connection becomes due, Fin checks the next time you unlock.

Choose **Sync all** in **Accounts** or **Settings → Connected Accounts** to check now, even after a recent sync. **Refresh** still checks one institution. Fin skips imports, ongoing syncs and connections that need reauthorization. Use **Reconnect** if prompted. Locking Fin stops further reads from the batch.

**Last Fin sync** shows when Fin last saved Plaid’s available data in your local time. A queued check or a failed read leaves the timestamp at the last successful sync. Purchases and balances can stay older until Plaid receives an update from the institution. Capital One sends posted transactions only. [Plaid on Capital One transactions](https://support.plaid.com/hc/en-us/articles/25286986638231-Are-pending-transactions-returned-for-Capital-One-accounts) · [Plaid on transaction update timing](https://support.plaid.com/hc/en-us/articles/15373384920599-Do-the-transactions-get-and-transactions-sync-endpoints-provide-real-time-data)

## Change account permissions

Go to **Accounts** in Fin. Plaid or the institution presents the account choices. When you change sharing at an [OAuth institution](https://plaid.com/docs/link/update-mode/), expect to return to the institution for approval. It may recognize your signed-in session or ask you to log in again. Restarting Fin and refreshing an active connection use the saved authorization.

- **Manage accounts in Plaid** opens [Account Select in update mode](https://plaid.com/docs/link/update-mode/#using-update-mode-to-request-new-accounts) for the existing login. Leave only the accounts you want selected. For example, you can keep checking and deselect savings. You can also add another eligible account under that login.
- **Disconnect in Plaid** on an individual row starts the same flow for a specific removal. Deselect just that account. Fin verifies that the selected list and the accounts now available from Plaid match, and that no other accounts changed. A successful removal permanently deletes the removed account’s local history, holdings, transaction edits and notes. Other accounts keep their local IDs and history.
- **Disconnect all** revokes the entire institution login and deletes all of its linked accounts in Fin. A login with one account uses **Disconnect**. Both require confirmation. Hiding or excluding a row from totals leaves its permissions intact.
- If the picker never appears, check the institution’s connected-app permissions. If Plaid returns a different list without reporting a picker, Fin asks you to review the accounts to keep before importing accounts or deleting local history. Cancel leaves local records intact. It cannot undo an institution-side change. If Plaid returns the same list, Fin keeps the existing selection. An empty or inconsistent result never triggers a mass deletion. Use **Manage accounts in Plaid** again to reconcile changes made at the institution.

## Ask Fin on this Mac

On an Apple silicon Mac with Fin's signed Ollama installation and Qwen 3.5 9B present, **Ask Fin** and **Portfolio chat** can generate explanations on the device. The first question starts the model. It can use three recent exchanges along with a limited summary of the current calculations. Questions, results and conversation context stay local. [Ollama cloud features](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) and the app’s cloud model routes are disabled.

Use **View calculations and sources** to check the figures, filters and supporting records. Model explanations can be wrong, especially when account history is incomplete. Fin labels built-in results when it cannot generate a supported answer. It cannot trade, move money or fetch live quotes. Keep passwords, keys, account numbers and codes out of chat.

## Start and verify

1. Use the launcher above. The first time, create a unique vault passphrase of at least 16 characters. Keep it in a password manager. There is no recovery service. Hidden prompts do not echo what you type or paste.
2. After unlocking the vault, type just `save` and press Return to remember your Production keys. Choose `once` for a single run. Input stays hidden, including the word you type. Enter the client ID and matching Production secret from [Developers → Keys](https://dashboard.plaid.com/developers/keys) at their separate prompts. Press Return after each one. If you mistype the choice, Fin asks again. Keep all keys out of chat, screenshots, browser forms, shell arguments and clipboard history.
3. Enter the **temporary Fin code** from Terminal in the trial tab. Each code works once for up to five minutes. Press **Return** in the same Terminal window to replace it. Keep that window private. Anyone with access to it can request a new code.
4. Choose the account type, then **Open Plaid**. A successful Link request confirms the configuration was accepted. Your institution can still decline the connection. Allow the [desktop OAuth pop-up](https://plaid.com/docs/link/oauth/) if needed. Keep the original Fin tab open. Enter institution credentials and MFA only in the Plaid or institution flow. Fin allows up to 20 minutes for the handoff. An earlier lock or provider expiration ends it.
5. In **Settings → Connected Accounts**, look for the expected count and **Investments · Synced** or **Transactions · Synced**. History can arrive in stages. Privately compare the balance, holdings or several posted amounts with your institution. Use **Refresh** once and check for duplicates before adding another institution.

## Stop and return

- The browser session stays in memory. Fin locks on reload, after 10 minutes without activity in the Fin tab, or after 30 minutes total. Opening a new session invalidates the previous one. A lock also cancels any pending Link handoff. If sign-in at an institution takes a long time, check permissions and Connected Accounts before trying Link again.
- **After a lock, sign back in within 5 minutes** to keep the trial running. Press Return in the original Terminal and use a fresh code. Requesting the code alone does not extend this window. Fin then stops the API and database and asks macOS to eject the vault. The normal idle path is 10 minutes to lock and 5 more minutes to shut down. If setup or the first sign-in is left unattended, Fin also stops after about 15 minutes from mount.
- The launcher checks elapsed time after wake. A late timeout does not grant another 5 minutes. If the browser quits without signaling a lock, the API’s existing session deadline applies. Check the time left with `pnpm local:trial:status`. While the vault is still open, lock your Mac whenever you step away.
- Press **Ctrl+C** in Terminal or run `pnpm local:trial:stop`. Wait for **Trial volume ejected**. Stopping or locking Fin leaves the authorization active. Any applicable billing can continue.
- Relaunch with the same vault passphrase, press Return to reuse the saved keys or enter the same team's keys, then use the new temporary code. The [connection token](https://plaid.com/docs/quickstart/glossary/) is stored encrypted. Use **Refresh** for an existing connection. Use **Reconnect** if it requires a new login or consent. A restart does not require a new Link for each account.
- To revoke access and delete linked local history, confirm **Disconnect all** (or **Disconnect** for one account) in **Settings → Connected Accounts**. This asks Plaid to [remove the entire Item](https://plaid.com/docs/api/items/#itemremove), including every account shared through that login. Verify the entry disappears and review the institution's connected apps. Deleting local files does not revoke access.

## When something goes wrong

- The [developer login](https://dashboard.plaid.com/) is separate from [Plaid Passport](https://plaid.com/docs/link/returning-user/). Fin sends a random user ID without supplying a phone number or email. For an unexpected notification, check [Plaid Portal](https://my.plaid.com/) directly and [review Plaid’s guidance](https://support-my.plaid.com/hc/en-us/articles/22323647272215-Why-did-I-receive-a-text-or-email-from-Plaid-about-connecting-my-financial-institution-to-an-app). Keep all codes private.
- If Link cannot start, check Production approval, product access and the credentials' team and environment. Restart and choose `replace` to save a different key pair. No secrets are needed for `pnpm local:trial:status`. It reports the last general step of this run after startup, without balances, account names or tokens.
- **Every box is checked and disabled.** Cancel if you want to share only some accounts. The developer can check [Customize → Link → Account Select](https://dashboard.plaid.com/link/account-select) in a fresh tab. Fin requests the `default` customization with US English. [Require all](https://plaid.com/docs/link/customization/#account-select) locks the choices. To allow individual selection, choose **Multi select**, review any other pending edits and use **Publish changes**. Check the saved setting in a fresh tab. This applies to other sessions that use the same profile. It does not remove accounts by itself. Open a new **Manage accounts in Plaid** session for the existing connection. Creating another connection can consume a Trial slot.
- **No account picker** can be normal when [Plaid relies on the institution's authorization flow](https://plaid.com/docs/link/customization/#account-select). Review the permissions there. Cancel if you cannot confirm which accounts will be shared.
- **Fin couldn’t verify the new selection** means Fin kept your local accounts and history. Permissions may already have changed at the institution. If Plaid still reports exactly the previous accounts, Fin checks the list up to twice more without reopening sign-in. If the message persists, review sharing with **Manage accounts in Plaid**. If the correct accounts already appear after a successful retry, there’s nothing else to do.
- **Missing or unexpected selection** means Fin stopped before requesting an access token. If the browser omits the list, Fin checks [the same Link session](https://plaid.com/docs/api/link/#linktokenget) once. It requires a single result with the same tokens, a confirmed institution and exactly the requested types and IDs. A missing, duplicate or conflicting account ID stops the import. Fin never silently picks the first account. Check the institution's connected apps and [Plaid's Link events](https://plaid.com/docs/account/activity/) before trying again. The institution may still show consent. Keep logs, identifiers and tokens private.
- If Plaid returns the wrong accounts **after exchange**, Fin rejects the import and attempts revocation. If removal fails, an encrypted record with no accounts remains for **Disconnect**. If an exchange or disconnect is interrupted, check Fin, the [Plaid Dashboard](https://dashboard.plaid.com/), [Plaid Portal](https://my.plaid.com/) and the bank's connected apps before retrying. Revoke at the bank or through Plaid if necessary. Keep the vault until you confirm removal. For a suspected key leak, rotate the key at Plaid and restart with the replacement.
- **The Fin vault is still in use** means macOS has not released the disk image. Fin briefly retries the encryption check before asking for the vault passphrase. Check `pnpm local:trial:status`. If the previous trial is shutting down, wait for **Trial volume ejected**. If Fin is stopped and the vault is still busy, open Disk Utility, choose [View → Show All Devices](https://support.apple.com/guide/disk-utility/view-all-devices-or-only-volumes-dskud6b39edb/mac) and eject only the disk image for **Fin Trial**. If you cannot identify it or macOS says it is busy, save your work and restart the Mac. Reopen the same launcher. Keep `Fin.asif` and your existing passphrase.
- If the volume stays mounted, first use `pnpm local:trial:stop`. Close files on the trial volume. Once the trial app and its database are stopped, eject only that volume with `/usr/sbin/diskutil eject "$HOME/Library/Application Support/Fin Plaid Trial/vault"`. Never force eject or delete database files. Restart the Mac if you cannot verify a clean stop.
- After a clean stop you can review the encrypted file in `~/Library/Application Support/Fin Plaid Trial/Fin.asif`. It is separate from normal Fin backups. The image can retain security descriptions and residual database pages even after logical deletion. Keep it protected. Only discard it after confirming revocation and deciding you no longer need the records.

## Older account history

Use the updated launcher and sign in to the trial. Keep that tab open. In a second Terminal in this checkout, preview the rolling 24 months through today in New York time. The preview reads local counts only.

```sh
pnpm -s local:trial:backfill
```

To fetch missing activity for all saved Plaid connections, run this once. Run it again after a partial response or an extended gap between investment refreshes.

```sh
pnpm -s local:trial:backfill --apply
```

The command uses the existing authorizations. It never opens Link, requests a paid refresh, adds a product, or changes sharing. It does not use a model. It reports counts and dates only. Pass `--json` for a single compact machine-readable report. Exit 0 means the operation finished, 1 means it could not run or was interrupted, and 2 means some connections need attention. A successful check cannot guarantee complete history. Dates describe the first and last local records across each account type. Accounts with no activity are counted separately.

Fin reads each connection completely before inserting missing posted transactions or investment activity. Existing records, notes, holdings, current balances and normal sync cursors are preserved. If an account changes during a request or a page is incomplete, that connection can be retried. Locking Fin stops further work. Earlier committed connections stay saved. A preview after unlocking shows what is present. Navigate to **Transactions** or **Investments → Activity** to check the results. Reloading the tab signs you out.

- **Banks and cards.** Fin [replays each account’s available transaction history](https://plaid.com/docs/api/products/transactions/#transactionssync) without moving its normal cursor. Earlier trial connections began with 30 days of history. New connections request up to 730 days. Plaid [fixes the original history window](https://plaid.com/docs/api/link/#link-token-create-request-transactions-days-requested) when the product is added. **Do not disconnect to extend it.** This deletes the local records and [does not restore the Trial slot](https://support.plaid.com/hc/en-us/articles/39994173227159-What-is-the-Plaid-Trial-plan).
- **Investments.** Initial sync and the script request [up to 24 months of activity](https://plaid.com/docs/api/products/investments/#investmentstransactionsget). Availability varies by institution. Ordinary refresh checks the latest 30 days.
- **Balances.** The script never estimates past balances from transactions or today’s holdings. Historical valuations require actual observations.

### Check data completeness

Go to **Accounts → Check history** and choose a month to compare accounts. The window starts on the calendar anniversary two years ago and can touch 25 calendar months.

- **Posted activity** shows counts by source and lists pending transactions separately. Statement coverage shows how many days have been verified. A month without posted records may be quiet, predate the account or have missing records.
- **Latest balance** shows the value and date of the most recent saved balance through the end of the selected period. A balance from an earlier month is labeled **Carried forward**. An account with no earlier observation shows **Balance missing**.
- For eligible bank and card accounts, check the displayed import dates before downloading files. Plaid's original request sets a protected date range even if the institution returned less data. **Add transactions** and **Add balances** open the existing account's import preview. Checking coverage and [reviewing transfers](IMPORTS.md#monthly-reconciliation) read saved data without opening Link.

### Fill gaps with private statements

In **Accounts**, use **Add history** next to the existing linked account. Check the institution and account before selecting a file. Keep exports out of chat and the repository. Importing into a second account can double-count its balance.

1. For a bank or card, choose **Transactions** after the first sync completes. Use CSV with a header or a supported OFX/QFX export of posted transactions. Choose the purchase sign for CSV. Fin only accepts dates in the last 24 months before both the original request window and the earliest Plaid record. Include each day in a single file. A later file with overlapping dates can skip legitimate additional purchases on those dates to avoid double-counting.
2. For bank, card or investment accounts, choose **Balance history** and supply a CSV with `Date,Balance` columns. Investment accounts open directly in this mode. Use one actual daily or monthly closing value per date through yesterday. Enter debt owed as positive. Existing observations are never overwritten.
3. Choose **Preview import**. Verify the eligible dates, skipped rows, direction of cash flow, amounts and target account before confirming. The limit is 5,000 rows and 1.5 MB of import data at a time. Disconnecting the account also deletes its imported history.

**Wells Fargo checking and savings.** Download original monthly statements from [Statements & Documents](https://www.wellsfargo.com/help/online-banking/statement-faqs/). In the private trial, select the matching account, then choose up to 26 PDFs together (5 MB and 40 pages per file, 60 MB per batch). Use the original US Letter, English, text-based PDFs. Scans, locked PDFs and other layouts may require a CSV or QFX export.

- Choose **Transactions** for posted entries. Use **Balance history** separately with the same files for the actual statement closing balances. Repeat for each account on a combined statement.
- When the oldest statement straddles the rolling 24-month cutoff, Fin includes its earlier postings too. This exception applies to a checked Wells Fargo or Capital One transaction statement. The completeness report still shows the rolling two years. The original Plaid date range stays protected.
- Fin requires one match for the linked account's last four digits in each PDF. It checks the statement totals, printed daily balances and consecutive closing and opening amounts. Duplicate or overlapping statement periods block the batch. A gap between periods is flagged in the preview.
- Only the first description line is retained. Fin masks long digit strings, but descriptions can still contain personal information. Check the results before saving.
- The browser reads the PDFs. Preview sends extracted rows and, for activity, statement dates and row counts to the local server. Fin never saves the source PDF or requests the Plaid Statements product. Downloads remain wherever you saved them, outside Fin's encrypted volume.
- Confirming records the eligible dates of matched periods, including days with no activity. Use **Save coverage** for a statement with no new rows. Conflicting periods receive no new coverage. **Dates without checked statements** lists remaining intervals for this account. CSV, OFX and QFX entries appear as activity only. They do not verify the surrounding dates.

**Offline Wells Fargo batch import**

For several months or combined checking and savings PDFs, use the local command below. In a private Terminal at the project root, type the command followed by a space, drag only the original statement PDFs into Terminal, then press Return. Replace the example paths with your files.

```sh
pnpm local:trial:wells --check "/path/to/first.pdf" "/path/to/second.pdf"
pnpm local:trial:wells "/path/to/first.pdf" "/path/to/second.pdf"
pnpm local:trial:wells --apply "/path/to/first.pdf" "/path/to/second.pdf"
```

1. `--check` verifies the files without opening the vault. The reader checks printed totals, daily balances and the opening and closing balances of adjacent periods. A gap in the files is reported. It never invents transactions for missing days.
2. For a preview or import, close Fin and let the trial volume eject. The second command unlocks the existing vault for a preview. Use the original vault passphrase in Terminal. There is no bank login, Plaid call, AI request or intermediate CSV file.
3. `--apply` inserts eligible historical activity, checks the saved results again and verifies a repeat would add no rows. It compares month-end balances without editing them. To also add missing eligible historical closes, include `--fill-closes` immediately after `--apply`. Existing balances and current values stay unchanged. The command stops its database and ejects the vault.

Only uniquely matched, linked Wells Fargo USD accounts with the same type and last four digits receive transactions. Check each account's status. `verified` means all the statement postings match one for one by posting date and signed amount. `alreadyImported`, `plaid` and `added` separate earlier imports, provider postings and new rows. Check `balances.missing` separately. `partial` lists months with outstanding activity, including dates protected for Plaid. A mismatch, ambiguity or unavailable connection leaves that account untouched. Check the original statement and Fin's saved entries before retrying.

**Capital One credit cards**

Open **Accounts → Add history → Transactions** for the linked card. Select the original statement PDFs and optionally one matching transaction CSV together. The [upload guide](IMPORTS.md#capital-one-card-statements-on-a-mac) describes the supported layout, safety checks and the separate personal workspace path for a card without Plaid. Keep the existing connection. The importer uses the saved account, leaves provider dates protected and requires no new products or Link sessions.

For an offline batch, drag the same files into a private Terminal after the command. The first command checks the files without unlocking the vault. The second previews the existing account. The last applies eligible activity and missing balances. Omit the CSV path when only PDFs are available.

```sh
pnpm local:trial:capital-one --check "/path/to/first.pdf" "/path/to/second.pdf" "/path/to/export.csv"
pnpm local:trial:capital-one "/path/to/first.pdf" "/path/to/second.pdf" "/path/to/export.csv"
pnpm local:trial:capital-one --apply --fill-closes "/path/to/first.pdf" "/path/to/second.pdf" "/path/to/export.csv"
```

For either vault command, close Fin first and wait for the encrypted volume to eject. The offline command requires one existing matching linked USD Capital One credit card. It reads only the specified files and checks the printed totals before the unlock prompt. The upload and offline paths use the same parser. The command records no raw statements, calls no Plaid or AI services and ejects the volume when finished. A repeat check runs before commit. A failed verification rolls the batch back.

Check `matched`, `pdfOnly` and `csvOnly` to understand the sources. The verification counts separate imports from Plaid postings. Review `missingMonths`, `balances.missing` and `balances.conflicts` separately. Omit `--fill-closes` to skip balance changes. Only the actual statement closing dates are used. Fin never estimates a calendar month-end value.

When only posting dates differ in the protected Plaid window, the offline importer can still add the earlier history. It requires equal counts of each signed USD amount, dates within seven days and a complete match for every eligible earlier entry after import. It verifies that saved Plaid postings and live balances stayed unchanged. In the receipt, `protectedWindow.differentDates` counts differences still open for review. A `partial` result can indicate that all eligible history was saved while exact dates remain unresolved. Leave the protected transactions alone. `review-overlap` means the import stopped without writing.

## Scope and checks

This trial needs macOS with FileVault, `diskutil image` support for encrypted ASIF, Node 22.12+ or 24, pnpm, the repo dependencies and PostgreSQL 16. The local app uses port 4397, its dedicated database uses 55449 and Link uses a temporary loopback port. No public tunnel, webhook or hosted service is required.

- Run `pnpm local:trial:check` for a disposable encrypted startup check on separate ports 4398 and 55450. Run `pnpm test:trial` for the additional simulated browser and worker tests. Neither uses live Plaid credentials or opens a real bank connection.
- For banks and cards the trial requests [Transactions with up to 730 days of initial history](https://plaid.com/docs/api/link/#link-token-create-request-transactions-days-requested). The history setting cannot be increased on an existing Item. The initial window limits the request. Additional updates can accumulate. Each [sync](https://plaid.com/docs/api/products/transactions/#transactionssync) uses a separate account ID and cursor for each selected account. The trial does not request Liabilities, Recurring Transactions or paid refreshes. Cloud AI and external error reporting are off.
- For investments Fin requests [holdings and investment activity](https://plaid.com/docs/api/products/investments/) with the selected account IDs, using a 24-month initial query and a 30-day refresh query. The institution and Plaid may retain additional data. Refresh can return cached data.
- The app checks the Link selection against Plaid's account response before storing any account. The provider can return more information than requested. The checks prevent importing additional accounts, but they cannot undo consent already given to a bank.
- Terminal passes the Plaid keys to the API through a private pipe. The launcher keeps them out of command arguments and process environment variables. Only `save` and `replace` write keys to the vault. The access token is encrypted separately with AES-256-GCM inside the encrypted volume. Database records and their local keys are accessible to a sufficiently privileged process while mounted. Use a trusted, updated Mac and browser without untrusted extensions. This is a personal trial without an independent security audit.
