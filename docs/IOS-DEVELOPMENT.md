# Fin for iPhone development

## iPhone interface

Choose **Explore sample data** on the sign-in or unlock screen to preview Fin without using a bank connection. The sample resets when you leave. Home opens with net worth and cash flow for new profiles. Existing layouts keep their saved widget order and visibility.

- Drag across the chart to inspect a balance. Use the sliders icon on Home to reorder widgets or change the starting date range.
- Tap **Activity** for transactions. Tap **More** for reports, planning, imports and settings. Swipe down on the header or use the close button to dismiss it.
- Signed-in users can open **More → Settings → Backup & restore** to save or restore an encrypted copy. The first-account screen links to the same restore form.

For a focused visual check, run the [login smoke check](#login-smoke-check) command with `-only-testing:FinUITests/FinUITests/testPhoneInterface` on a disposable simulator. It captures six screens using sample accounts and an isolated test login. After `pnpm ios:sync`, `node --test --test-name-pattern='sample workspace navigation' tests/ios-device.mjs` checks the bundled phone routes at three viewport sizes.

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
- Existing unassigned `personal.sqlite` data and the old device-wide Mac pairing are never adopted by the first Google user. Standalone sync is limited to Plaid Sandbox. Restoring a password-protected file is an explicit per-profile action.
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

In a personal profile, open **Accounts → Bank sync and connections → Connect test bank**. This creates a single Sandbox checking account through [Plaid's test API](https://plaid.com/docs/api/sandbox/#sandboxpublic_tokencreate). No Mac, pairing code, or real bank credentials are needed. The same profile reuses its active test connection. **Sync now** and unlocking refresh the saved balance and activity. Disconnect stops sync. Remove the saved account separately to erase its local data.

For the native Link sheet, expand **Choose a bank in Plaid Link** and select **Open Plaid Link**. Use [Plaid’s Sandbox test credentials](https://plaid.com/docs/sandbox/test-credentials/) with First Platypus Bank. Institution OAuth and production transfers remain separate checkpoints. Do not connect an existing bank or restore a real backup for this check.

### Backend

The `fin-sandbox` function calls only the Sandbox host. It validates the bearer with Supabase Auth, checks the session in Postgres and scopes every connection lookup to that user. The private `fin_sandbox` schema stores connection references, short-lived Link handoff digests and request limits. Supabase Vault stores the Sandbox client credentials and per-connection grants. The iPhone keeps transaction history, balances and sync cursors. The function processes financial data in transit.

The existing Fin project is configured. To reproduce in a separate project, apply the Sandbox migration, then use the dashboard's Vault editor to create `fin_sandbox_plaid_v1` with a JSON object containing the Sandbox `client_id` and `secret` fields. Never put the values in a migration, app settings, logs or source control. Leave `supabase/drafts` unapplied.

Build the Edge bundle with `pnpm ios:sandbox` before deploying `fin-sandbox`. The generated `bank.js` is ignored. The function uses the platform's built-in Supabase URL, anonymous key and database URL. The handler validates the signed-in user itself because the gateway's legacy JWT verifier is disabled.

### Focused simulator check

The isolated `testSandboxBank` and `testSandboxLinkSheet` UI tests use the same Debug-only QA flags as the login test. Supply two disposable, confirmed Supabase test users in the QA app's cache file `fin-sandbox-qa.json` as an array of two objects with `owner` (the user's UUID) and `access` (a short-lived access token). Keep this file out of the checkout. The tests substitute the Google callback and use the live Sandbox function. Use fresh profiles, disconnect the test bank, remove the fixture users and delete the cache file after the check. The regular app never reads this file.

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

## Owner checklist for later


- **Apple Developer**. Review individual and organization enrollment, then sign in with the owner’s Apple Account. An individual membership displays the owner’s legal name as the seller. Apple verifies the legal entity and authority to represent it for organization enrollment. If a membership is needed, the owner completes Apple’s verification, agreement, and purchase. The Team ID is listed under Membership Details after enrollment. [Apple enrollment](https://developer.apple.com/help/account/membership/program-enrollment) · [Apple account and Team ID](https://developer.apple.com/help/account/basics/account-landing-page)
- **App Store Connect**. Register the bundle IDs and create the production app record under the chosen team. Complete Apple’s paid applications agreement, banking, and tax details for paid Ask Fin. Invite the small TestFlight group when the pilot is ready. [Apple account roles](https://developer.apple.com/help/account/access/roles/)
- **Plaid**. Use Fin’s existing integration and account. Set up the iOS redirect and associated domain once the app ID and domain are finalized. Confirm any account-side requirements when enabling live connections for the pilot. The Mac verification gives the baseline for account selection, sync, and reconnection. [Mac Plaid review](./PLAID-INTEGRATION-REVIEW.md) · [Plaid trial instructions](./PLAID-TRIAL.md)
- **OpenAI and Ask Fin**. Confirm the project and billing account when the server-side integration is ready. Choose the pilot price and allowance after estimating request costs. Keep provider credentials in the deployment secret store.
- **Device and backup policy**. Provide a physical iPhone for signing, Face ID or passcode, file picker, and recovery tests. Decide how phone replacement should work after testing both backup options.

## Remaining implementation

- Port splits, merchant rules, transfers, reconciliation, statement balances, and the remaining finance views against the on-device ledger.
- Add native Link for new connections and an independent mobile auth, connection, and revocation service for the standalone relay. Port linked statement reconciliation and the remaining Plaid products.
- Port investment returns and allocation targets, net-worth history, goals, recurring bills, forecasts, and the remaining reports.
- Add protected export and restore, local reset, and account deletion. Implement local Ask Fin queries, the opt-in cloud path, usage metering, and StoreKit entitlements.

## Remaining device checks

- Verify cold start, text sizing, focus order, VoiceOver, dark mode, rotation, and the safe areas on physical iPhones.
- Compare backup exclusion and protected iCloud device backup during a real replacement or restore before choosing a ledger backup policy.
- Verify signing, upgrade, Universal Links, and Plaid return flows against the registered production bundle ID.
