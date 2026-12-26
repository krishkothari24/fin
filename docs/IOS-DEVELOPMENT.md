# Fin for iPhone development

The development build includes an offline sample and a separate personal workspace. The personal workspace uses device authentication and stores manual USD cash accounts, transactions, and statement imports in a protected SQLite database. The transaction history supports account filters and local category overrides, notes, and tags. The file picker accepts CSV, OFX, and QFX, with a source account picker, an import preview, and duplicate detection. CSV normalization, statement identity, and OFX parsing are shared with the Mac app. The first TestFlight pilot is scoped to the full iPhone feature set in the [iOS build plan](./IOS-BUILD-PLAN.md), including paid Ask Fin through StoreKit.

Fin locks the personal workspace on backgrounding or after five minutes without an authenticated ledger operation. The development ledger directory is provisionally excluded from backups. The release backup decision still depends on testing device replacement and implementing export and restore.

## Sync existing Mac connections

This development flow reuses the unlocked Mac app’s existing Production Plaid connections for USD checking, savings, credit, and brokerage accounts. The Mac uses its existing tokens and Plaid sync readers. The iPhone keeps its own bank transaction cursors and investment history coverage in SQLite. Locking Fin on the Mac or revoking access in Settings invalidates the pairing. Previously synced history stays available on the phone.

The Investments screen includes brokerages, holdings with tax lots, and paged activity. The first investment sync requests up to two years of available activity. Later syncs refresh positions, overlap the most recent 30 days, and fill gaps since the last completed sync. Only complete activity windows replace saved entries for those dates. Net Worth uses synced account balances, plus assets and liabilities entered on the phone. Monthly budgets use the same progress calculation as the Mac and the phone’s posted spending.

- In Mac Fin, open **Settings → Connected Accounts → Sync to iPhone** and generate a one-time code. In the iPhone app, open **Bank sync**, enter the relay address and the code, and choose **Pair and sync**. Later syncs run on workspace unlock and through **Sync now**. Reconnect a bank or brokerage from Mac Fin when requested.
- The iPhone simulator can use the Mac's loopback address in Debug, for example `http://127.0.0.1:4397` for the guided trial. A physical iPhone uses a private HTTPS endpoint forwarding only POST requests to `/api/local/iphone-sync/redeem`, `/api/local/iphone-sync/accounts`, `/api/local/iphone-sync/changes`, and `/api/local/iphone-sync/investments`. Preserve the loopback Host header upstream. Allow up to 165 seconds for an initial investment history request. Leave the existing Mac app bound to loopback.
- New connections from the iPhone and the standalone production relay are separate implementation work. Statement imports into linked accounts also require the Mac reconciliation rules to be ported. Manual cash accounts accept statement imports on the phone.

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
