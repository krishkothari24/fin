# Fin for iPhone development

See the [build plan](./IOS-BUILD-PLAN.md) for checkpoint status and the [TestFlight guide](./TESTFLIGHT.md) for enrollment, signing, backup recovery and external testers.

## iPhone interface

Choose **Explore sample data** on the sign-in or unlock screen to preview Fin without using a bank connection. The sample resets when you leave. Home opens with net worth and cash flow for new profiles. Existing layouts keep their saved widget order and visibility.

- Tap or drag the net worth chart. The selected balance remains visible until you clear it or change the range. Tap **Net worth** to compare months. The sliders icon on Home changes the starting range and widget order.
- Tap **Find** to search, or tap a charge under **Recent activity**. Choose **Category** and save to edit just that charge. Check the merchant box only to make a rule. **Activity → Rules** manages rules.
- **Cash flow** opens spending by category. Select a category for the matching activity. Use **Flow map** or **Trends** for other views.
- **Accounts → Refresh** checks linked banks. Tap the sync status to manage connections. **More** groups planning, reports, imports and settings.
- Signed-in users can open **More → Settings → Backup & restore**. Select **Save a copy** or **Restore**. A returning owner's **Restore a backup** link opens the restore form directly.

After `pnpm ios:sync`, use `node --test --test-name-pattern='Pro Max sample' tests/ios-device.mjs` for the bundled large-text flow. For a native walkthrough on an isolated Pro Max simulator named with the prefix `Fin QA `, choose the **App** scheme and run `FinUITests/testDailyPhoneFlow`. This opens the built-in sample and captures five screens. The existing login fixture test is separate.

## Ask Fin on device

On a compatible iPhone running iOS 26 or newer with Apple Intelligence ready, **Ask Fin** and **Portfolio chat** use Apple’s on-device model for ambiguous questions. Direct lookups keep the built-in path. Select **Built-in only** to disable model assistance for the chat. **How it works** shows availability without leaving the conversation.

The model receives the current question and scope. Each call starts a fresh session. Fin checks the suggested report against a fixed list and accepts merchant names only when they appear in the question. Fin computes amounts and selects evidence inside the active workspace. Locking cancels the native task. A refusal, timeout, invalid suggestion or unavailable model falls back locally. No hosted model or user API key is needed.

After `pnpm ios:sync`, run `node --test --test-name-pattern='Ask Fin on iPhone' tests/ios-device.mjs` for sample report parity, scope, follow-up and failure checks. Prefix that command with `FIN_IOS_MODEL_CHECK=1` on a Mac with Apple Intelligence ready to replace the fixed suggestions with actual output from the app’s Swift interpreter. This exercises the phone engine with fictional questions. The iOS 27.2 simulator rejects model inference, so `FinUITests/testAskFinOnDevice` checks the built-in path in an isolated Fin QA simulator.

On a physical phone, choose **Explore sample data** and ask “Did I come out ahead last month?” Look for **Interpreted with Apple Intelligence** and compare the result with “Show my cash flow last month.” Repeat in airplane mode and check that **Built-in only** still answers direct questions. Model versions and interpretations can vary by OS.

## Google login and profile isolation

The native app uses the existing Fin Supabase project for Google sign-in. The system authentication sheet returns a one-time code to the originating app. The app exchanges the code with PKCE, stores the resulting session in the device-only Keychain and uses device authentication before opening any personal data.

The ignored file `apps/web/ios/App/Connected.xcconfig` supplies `FIN_SUPABASE_REF` (the project reference) and `FIN_SUPABASE_KEY` (the publishable key beginning with `sb_publishable_`). The same configuration is included by Debug and Release. Never include a service-role key, OAuth client secret or Plaid credential. Without this file only the offline sample is available.

Fin’s [Supabase URL Configuration](https://supabase.com/dashboard/project/mzpnqhqgclmqddktbcvf/auth/url-configuration) includes both exact redirect URLs below. Keep the existing Site URL and omit trailing slashes on these app redirects.

| Build | Allowed redirect |
| --- | --- |
| Fin Dev | `com.krishkothari.fin.dev://auth/finish` |
| Fin | `com.krishkothari.fin://auth/finish` |

Google's OAuth client continues to use the Supabase callback. The app-specific URLs belong in Supabase. See [native redirects](https://supabase.com/docs/guides/auth/native-mobile-deep-linking) and [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow).

- Every signed-in Supabase UUID has its own protected SQLite file under the project directory. Local financial records stay on that iPhone. The common internal profile ID in a portable backup is scoped to one file.
- **Lock Fin** closes the account data, invalidates the unlock identifier and keeps the sign-in. The app also locks on backgrounding or after five minutes of inactivity. Previously signed-in users can open saved data offline with the device passcode.
- **Sign out** in Profile, or **Sign out to switch accounts** on the lock screen, removes the local credentials, requests revocation for this device and retains that profile's data. On a shared phone sign out before handing it over. Anyone who can unlock the device can reopen the current signed-in profile.
- Existing unassigned `personal.sqlite` data and the old device-wide Mac pairing are never adopted by the first Google user. The backend selects the bank environment for the verified user. Current backups and native saves carry the owner's Supabase UUID. A restore rejects a mismatched owner. Legacy exports without this tag require explicit file selection and decryption.
- Accounts with a verified Supabase second factor are blocked pending native second-factor support. This is separate from Google's own two-step verification.

### Login smoke check

Use the App scheme with a normal Debug build, sign in via Google and unlock. Save a manual account, sign out, then repeat with another Google account. Each profile should see only its own account on return. Use a second phone or a second Google account to check signup. No Plaid connection is necessary.

The focused automated test uses a disposable passcode-equipped `Fin QA ` simulator. It substitutes only Google and Supabase responses. A compile flag isolates the test namespace from real sessions. The fixture is unavailable in normal builds and on physical devices.

```sh
xcodebuild -project apps/web/ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination "platform=iOS Simulator,id=$FIN_QA_SIMULATOR" -parallel-testing-enabled NO \
  'OTHER_SWIFT_FLAGS=$(inherited) -DFIN_LOGIN_FIXTURES -DDEBUG' \
  -only-testing:FinUITests/FinUITests/testUserIsolation test
```

### Apple login prerequisites

Use the owner's Apple Developer team, register the production App ID and the development App ID if testing both, and enable Sign in with Apple for each. Add the matching capability in Xcode. Then enable Apple in Supabase Auth and allow those bundle IDs as Client IDs. Native iOS sign-in and server-side token revocation for future account deletion have separate setup requirements. See [Supabase's Apple setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple) and [Apple's guide to account deletion](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple).

## Standalone Plaid Sandbox

With a new test profile, open **Connect test bank** on Home or **Accounts → Bank connections → Connect test bank**. This creates a single Sandbox checking account through [Plaid's test API](https://plaid.com/docs/api/sandbox/#sandboxpublic_tokencreate). No Mac, pairing code, or real bank credentials are needed. The same profile reuses its active test connection. **Refresh** on Accounts, **Sync now** in Settings and unlocking refresh the saved balance and activity. Disconnect stops sync. Remove the saved account separately to erase its local data.

For the native Link sheet, expand **Choose a bank in Plaid Link** and select **Open Plaid Link**. Use [Plaid’s Sandbox test credentials](https://plaid.com/docs/sandbox/test-credentials/) with First Platypus Bank. Institution OAuth and new Production links require separate setup. Do not connect an existing bank or restore a real backup for this check.

### Backend

The `fin-sandbox` function calls only the Sandbox host. It validates the bearer with Supabase Auth, checks the session in Postgres and scopes every connection lookup to that user. The private `fin_sandbox` schema stores connection references, short-lived Link handoff digests and request limits. Supabase Vault stores the Sandbox client credentials and per-connection grants. The iPhone keeps transaction history, balances and sync cursors. The function processes financial data in transit.

The existing Fin project is configured. To reproduce in a separate project, apply the Sandbox migration, then use the dashboard's Vault editor to create `fin_sandbox_plaid_v1` with a JSON object containing the Sandbox `client_id` and `secret` fields. Never put the values in a migration, app settings, logs or source control. Leave `supabase/drafts` unapplied.

Build both Edge bundles with `pnpm ios:sandbox` before deploying either function. Each generated `bank.js` is ignored. Deploy `fin-live` as well as `fin-sandbox` before using the current connected app. The function uses the platform's built-in Supabase URL, anonymous key and database URL. The handler validates the signed-in user itself because the gateway's legacy JWT verifier is disabled.

### Focused simulator check

The isolated `testSandboxBank` and `testSandboxLinkSheet` UI tests use the same Debug-only QA flags as the login test. Supply two disposable, confirmed Supabase test users in the QA app's cache file `fin-sandbox-qa.json` as an array of two objects with `owner` (the user's UUID) and `access` (a short-lived access token). Keep this file out of the checkout. The tests substitute the Google callback and use the live Sandbox function. Use fresh profiles, disconnect the test bank, remove the fixture users and delete the cache file after the check. The regular app never reads this file.

## Standalone sync for existing Plaid connections

When you unlock or refresh, the native client checks the session through `fin-live`. The function verifies the Supabase access token and the active session, then chooses the environment from the authenticated owner. It returns the Sandbox route for a user without a completed transfer. A connection error leaves the phone's data intact. An outage cannot silently send a migrated user into a new test connection.

- The private `fin_live` schema holds the owner, login references, an Item digest, import state, rate counters and references to encrypted grants in [Supabase Vault](https://supabase.com/docs/guides/database/vault). Phone roles have no direct table grants. Keep the Vault and database administrator roles tightly restricted.
- The Production function supports existing accounts and read-only batches. It checks the original account selection, institution login and previously active product before reading. New links, exchanges, forced balance refreshes, disconnects and new product activation are absent from this path.
- An Item is a bank login. One Item can contain several bank or investment accounts. The [Plaid Trial counter](https://plaid.com/docs/account/billing/) can include duplicate or previously removed Items. Use the saved grants and their selected account IDs to count the live transfer. Never create a replacement to reconcile a dashboard count.
- The phone applies one account at a time. Its cursor, data and revision commit together. The production service formats fractional quantities and prices at the same precision as the Mac database before the phone validates the batch. The device retains edits, transactions, investments and history. The function handles response data in memory. Failed account updates retain their prior checkpoint. Live sync requires the original local account IDs. A fresh phone should display **Restore a backup**.
- On a replacement device follow [the owner restore steps](./TESTFLIGHT.md#5-install-on-your-iphone-first). Use the same Google profile. The original one-time transfer authorization is consumed. Do not rerun a bank migration to install another phone.

### One-time operator transfer

This path was built for an explicitly approved, existing Mac vault and an empty Google profile on an iPhone 17 simulator. It is separate from normal app startup. It never pairs the iPhone with the Mac.

1. Verify the signed-in simulator profile against the confirmed Google identity and active Supabase session. Check for existing Sandbox or live connections. Obtain the number of saved Production Items independently of the number of selected accounts.
2. Prepare a private, expiring import request outside the repository. The owner-only JSON file contains `project`, `owner`, `simulator`, `expected`, `expires` in Unix milliseconds and a local `proof` consisting of `fin-move-` followed by 32 random bytes in hexadecimal. Only the SHA-256 digest of the proof belongs in a matching unconsumed `fin_live.imports` row with the same owner, expected Item count and short expiry. Keep credentials and the proof out of command arguments, logs, SQL history and chat.
3. From a private interactive Terminal run `node scripts/local.mjs --trial --to-ios /private/path/to/request.json`. Use the existing vault passphrase and create a separate backup password. The operator checks the empty destination, clones the stopped database inside the encrypted volume, upgrades only the clone and enforces the normal account isolation rules. The normal Mac server and sync worker stay off.
4. The operator reads the personal financial tables under row security, preserves account cursors and compares the restored rows and reports. It encrypts a `.finphone` file, decrypts it for verification, and submits only existing credentials and their account mapping to the approved project. The server checks the full set before consuming the import authorization in one transaction. The simulator update refuses a changed revision or nonempty profile.
5. Verify the private receipt, active counts and volume ejection. Remove the consumed local request. On a timeout check server state before considering another attempt. If the server committed but device installation failed, restore the verified backup in the app. Do not resubmit credentials or reconnect. Remove any unused authorization on cancellation.
6. Unlock with the Mac trial closed. Verify every selected account saved a fresh checkpoint, the existing transaction details are present and identifiers remain unique. Keep private totals and bank identifiers outside version control.

For a focused local backend check, build the Edge code with `pnpm ios:sandbox` and run `node --test tests/ios-existing.mjs`. It uses a private disposable database and fictional responses. It checks account selection, concurrent submission, replay, another user's access, per-account investment and bank batches, and revoked sessions.

### Admin spending

**More → Admin → Spending** becomes available after `fin-spending` verifies the signed-in session and matches its user UUID to the `fin_spending_owner_v1` Vault entry. Set this entry to the confirmed operator's Supabase Auth UUID in the intended project. Deploy `fin-spending` after running `pnpm ios:sandbox`. The report reads registered live Items from `fin_live.connections` and uses the team's Pay-as-you-go rates. Actual invoices are available through the provider billing links.

## Build for Simulator

Use macOS with Xcode 27 or later, an installed iOS simulator runtime, Node 24 or later, and the pnpm version declared at the root. The app targets iPhone on iOS 17 and later. The Xcode project uses Swift Package Manager.

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm ios:sync
pnpm ios:open
```

Use the **App** scheme, select an iPhone simulator, and press Run. Repeat `pnpm ios:sync` after changing React or Capacitor configuration. The web app still builds separately with `pnpm web:build`.

For a command-line simulator build:

```sh
xcodebuild -project apps/web/ios/App/App.xcodeproj -scheme App \
  -configuration Debug -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath apps/web/ios/DerivedData CODE_SIGNING_ALLOWED=NO build
```

Run the standalone ledger checks on macOS with Xcode's Swift compiler:

```sh
test_dir=$(mktemp -d -t fin-ledger-test)
swiftc apps/web/ios/App/App/{BankSyncBatch,InvestmentSyncBatch,LedgerStore}.swift tests/ios-ledger.swift -o "$test_dir/ledger-test"
"$test_dir/ledger-test"
```

## Run on an iPhone

1. In Xcode, open **Settings → Accounts** and sign in with the Apple Account that will build Fin.
2. Under **App → Signing & Capabilities**, choose the team and leave automatic signing enabled. Debug uses `com.krishkothari.fin.dev` and displays **Fin Dev**. Release uses `com.krishkothari.fin` and displays **Fin**. These bundle IDs are provisional until the owner registers them.
3. Connect and trust the iPhone, enable Developer Mode when prompted, select the device in Xcode, and run the **App** scheme.
4. Use Xcode’s console for native messages. For WebKit debugging, enable Web Inspector on the phone and select the app’s web view from Safari’s **Develop** menu on the Mac.

The Xcode project uses marketing version `0.1.0` and build number `1`. Increment **Current Project Version** for each App Store Connect upload. The shared scheme archives the Release configuration. Release signing and capabilities depend on the registered app and its team.

## Remaining release work

- Use the [Apple and TestFlight checklist](./TESTFLIGHT.md) for signing, native Apple login, review access, privacy, account deletion and a physical iPhone restore.
- Before offering additional real connections, implement institution OAuth, reauthorization, revocation and lost-device recovery. Check supported products, capacity and pricing. Keep Sandbox available to other beta users.
- Walk through sign-in, backup recovery, edits, sync, accessibility, offline operation and upgrades on a physical device. Compare results after restoring the encrypted copy to a clean install.
- Keep the current local Ask Fin route available offline. Cloud models, usage billing and StoreKit are separate future features. They are outside the scope of the initial free test.
