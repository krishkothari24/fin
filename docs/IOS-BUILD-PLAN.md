# Fin for iPhone

The iPhone keeps financial history, balances, edits, budgets, investments and preferences. Supabase handles Google sign-in, bank connection ownership and encrypted credentials. A sync passes through the server. The phone saves the results. Replacing a phone requires an encrypted export.

[Apple Developer and TestFlight guide](./TESTFLIGHT.md) · [Development notes](./IOS-DEVELOPMENT.md)

## Checkpoint status · 27 December 2026

| Area | Verified | Still open |
| --- | --- | --- |
| Login | Google sign-in on the iPhone 17 simulator with Supabase, a device-only Keychain session and a separate SQLite file per user. Two test profiles retained different records across sign-out and reopening. | Apple sign-in, account deletion and physical-device testing. |
| Standalone Sandbox | The simulator linked a test bank, refreshed twice without duplicates and denied a second user access. The native Link sheet opened. | Full institution OAuth on a real phone. New profiles stay in Sandbox. |
| Owner migration | All saved Plaid logins and their selected accounts were verified against Plaid, saved to Supabase Vault and matched to the confirmed Google profile. The Mac vault is closed. The encrypted backup was decrypted and compared before the signed-in simulator was restored. | Restore the latest encrypted backup to the physical iPhone. Preserve the source until recovery is verified. |
| Financial parity | All 18 financial tables and per-account sync positions matched. An investment review tied on loss amount had inconsistent ordering. A stable tie-breaker brought all 25 report comparisons into agreement on the original transfer snapshot. | Verify real-world imports, offline use, edits, upgrades and recovery on a signed device. |
| Live refresh | Every restored account committed a fresh update through Supabase with the Mac vault closed. Investment values now use the same numeric scales as the Mac. The refresh preserved all original transaction IDs, investment activity IDs and detail rows without duplicates. | Verify refresh and recovery on a physical iPhone. |
| Interface | Pro Max layout, direct search and editing, spending breakdown, balance history, refresh and restore paths. | Physical-device VoiceOver and first-time tester feedback. |
| Distribution | The updated simulator app is installed. The unsigned arm64 iPhone Release build compiled with the production bundle ID. | Apple program, release signing, TestFlight, privacy and review. No upload or purchase has taken place. |

## UI checkpoint · Pro Max

The walkthrough used fictional accounts. The existing signed-in simulator and live bank connections stayed separate.

| Task | Friction in the previous build | Revised path |
| --- | --- | --- |
| Start or restore | Restoring opened the backup creation form first. | New users get one primary action. Returning owners go directly to **Restore a backup**. The form explains replacement before asking for confirmation. |
| Correct a charge | Home sent the user to a single-item page with an expanded form. | **Home → Find** or **Recent activity → charge → Category → choose → Save changes**. The sheet closes on the original list. Merchant rules are opt-in. |
| Inspect spending | The diagram came first and required extra navigation to see purchases. | **Cash flow → category** opens the matching charges. **Flow map** and **Trends** keep both charts available. |
| Check balances | Releasing the chart lost the selected value. The monthly comparison required horizontal scrolling. | Tap or drag the chart to keep a date selected. Open **Net worth** and expand a month for the breakdown. |
| Refresh | Connection setup and refresh shared a Settings page. | **Accounts → Refresh**. Check the saved sync time per bank. On failure use **Retry** or open connection details. |

- [x] Check category changes, search, date selection, dark appearance, larger text and keyboard clearance with sample transactions.
- [x] Exercise new and returning profiles with a simulated bank service and a disposable encrypted backup. Check an incorrect password, cancellation, confirmed restore and failed refresh recovery.
- [ ] Confirm speech, focus order and the software keyboard on a physical Pro Max with VoiceOver enabled.

## iOS app and navigation

- [x] Add Capacitor and an Xcode project with Debug and Release configurations, provisional bundle IDs, an app icon, and versioning. Document simulator and iPhone build and debug steps.
- [ ] Register the production bundle ID, configure signing and required entitlements, and verify the signed build on an iPhone.
- [ ] Audit the existing React screens for touch targets, navigation, safe areas, keyboard behavior, text resizing, VoiceOver, dark mode, and small-screen layouts. Adapt imports, exports, and share actions to the native file picker and share sheet.
- [x] Add sample and personal workspace entry points, device authentication, local lock and expiry, and development relay pairing and sync states.
- [ ] Complete connected-service onboarding and audit offline, loading, error, and relink states across all screens.
- [x] Set iOS 17 as the minimum deployment target.
- [ ] Test signed installs, upgrades, cold starts, and OAuth returns on physical iPhones.

## Device storage and financial features

- [x] Persist versioned financial snapshots in protected SQLite storage. Use the shared finance services with an in-memory PostgreSQL engine on the phone and compare against Mac queries.
- [x] Transfer accounts, transactions, balances, categories, notes, tags, splits, merchant rules and edits with exact decimal precision. Preserve pending-to-posted edits and check retries.
- [x] Port the current Overview, monthly cash flow and category spending, budgets, manual assets and liabilities, and current net worth.
- [x] Run forecasts, goals, payments, alerts, linked liability reports, net-worth history, spending and monthly close locally.
- [ ] Reconcile calculations against live statements on the physical phone.
- [x] Add CSV, OFX, and QFX imports into manual accounts with preview, account mapping, duplicate detection, and atomic writes.
- [x] Port linked-account statement imports, duplicate checks, transfer review and reconciliation. Restore the Mac workspace in the signed-in simulator.
- [x] Port investment positions, activity, and available tax lots through the development relay.
- [x] Run investment returns, target allocations and portfolio analysis on-device.
- [ ] Reconcile live brokerage history and tax lots on a physical iPhone.
- [x] Support password-protected export, owner-bound restore, revision checks, rollback, legacy upgrade and local reset. The app marks the profile directory as excluded from iCloud backup.
- [ ] Verify device replacement, backup exclusion and interruption during an upgrade on a real iPhone.
- [ ] Add account deletion, revocation and recovery after loss or uninstall.

## Backend and Plaid

- [ ] Inventory which current endpoints remain relevant. Keep authentication, connection management, AI, and usage or purchase records on the backend. Keep financial queries and reports on the phone.
- [x] Support Google signup, sign-in, sign-out, device authentication, offline reopening and server-side session checks.
- [ ] Add native Apple sign-in, recovery and account deletion. Confirm the beta access policy.
- [x] Separate Sandbox links from a read-only service for migrated Production Items. Select the service on the authenticated backend.
- [ ] Register iOS Universal Links with Plaid and test new production Link sessions, cancellation, exchange, account selection and update mode. Confirm approved institutions, products and pricing before expanding real access.
- [x] Implement initial sync, sync on open, and manual refresh through the Mac development relay. Apply bank deltas, removals, and cursors atomically, preserve edits when pending transactions post, and replace investment activity only for complete windows.
- [ ] Verify retry, relink and interrupted-sync recovery against live institutions on a physical iPhone.
- [x] Protect connection grants in Supabase Vault, check the active user and session, and send account-scoped updates to the device.
- [ ] Audit logging, caching, crash diagnostics, analytics and support access for accidental retention.
- [ ] Implement disconnect and account deletion through Plaid and Fin, including retry and reconciliation when revocation fails. Give users a recovery path if their phone or local database is gone.
- [ ] Decide whether later versions need background refresh. If added, use the agreed webhook and job model, and verify sync behavior under iOS background limits without creating a central transaction store.

## Ask Fin, usage, and payments

- [x] Keep built-in Ask Fin lookups and calculations on-device. Verify offline answers with supporting records.
- [x] Add optional Apple Intelligence question interpretation for Ask Fin and portfolio chat. Validate report choices locally and fall back to built-in answers. [Run the focused checks](./IOS-DEVELOPMENT.md#ask-fin-on-device).
- [ ] Verify Apple Intelligence with sample data on a supported physical iPhone, including cold start, offline use and locking during a question.
- [ ] Verify scoped read-only planning before enabling any hosted model.
- [ ] Add explicit OpenAI opt-in and controls for shared context. Keep the API key server-side, send the minimum needed, and document prompt handling and provider retention. Validate structured model output before executing any local query.
- [ ] Extend existing per-user spend reservations into durable usage records with model, token counts, estimated cost, and request identifiers. Make retries idempotent, handle timeouts and reconciliation, and retain usage metadata without storing prompts or financial content.
- [ ] Set plan allowances and limits for users and the whole service. Expose remaining usage, handle exhausted allowances, and prevent concurrent requests from overspending. Reconcile recorded usage against provider invoices.
- [ ] If offering paid AI in the iOS release, implement StoreKit purchases, verified server-side entitlements, restore purchases, renewals, cancellations, refunds, and expiration. Test Sandbox purchases and decide how any web plan maps to iOS under the applicable storefront rules.

## Privacy, security, and support

- [ ] Write the data inventory and retention policy for the phone, Fin backend, Plaid, OpenAI, and payment systems. Describe telemetry, export, deletion, and backups in the privacy policy and in-app disclosures. Define what users can expect when they lose a device.
- [ ] Test on-device file protection, Keychain behavior, TLS, scoped permissions, token storage, secret rotation, and least-privilege operator access. Audit privileged access. Verify user isolation with at least two identities on physical devices.
- [ ] Test that disabling cloud AI keeps prompts off the network. Check log redaction and ensure diagnostic reports exclude raw financial data, secrets, and prompts.
- [ ] Monitor API availability, sync errors, revocation failures, capacity, and Plaid and AI spending with redacted events. Document support, incident response, rollback, and recovery for backend records.
- [ ] Test data export, lost-device revocation, disconnect, account deletion, and local wipe end to end. Confirm any retained payment, security, or support records follow the stated policy.

## TestFlight and App Store release

- [ ] Run unit tests for calculations and migrations, then device tests for offline use, network interruptions, auth, imports, sync, AI, and purchases. Reconcile totals and receipts to fixtures and verify that duplicate sync retries leave results unchanged.
- [ ] Validate in Sandbox first, then conduct an invite-only TestFlight pilot with approved live bank access. Test first sync, reconnection, device storage, export, and support workflows before widening access.
- [ ] Set up Apple Developer and App Store Connect, signing and release automation, screenshots, metadata, privacy labels and required manifests, support and privacy URLs, and reviewer access. Provide a review flow that can be exercised with sample data.
- [ ] Verify release-specific App Review requirements for account deletion, sign-in, financial functionality, and purchases. Submit the build, address review feedback, and verify the production install and upgrade path.
- [ ] Record any explicitly deferred desktop features in the release checklist. Release when the promised iOS flows work on supported devices and the data boundary has been verified.

## Data boundary

- **iPhone** stores account history, transactions, balances, categories, and user edits. Use iOS file protection and Keychain for app credentials. Define and test the backup policy before claiming that data stays on the device. Offer an explicit export before local deletion.
- **Fin backend** stores the minimum needed for authentication, encrypted Plaid access tokens and connection ownership, and AI usage and payment entitlements. Verify ownership before servicing any sync request. The backend receives Plaid payloads to relay to the phone, so keep raw financial payloads out of server storage, logs, crash reports, and analytics. Launch with sync on open and a manual Sync action.
- **AI provider** receives only the prompt and context needed for the task. Prefer sending a question and scope for query planning, then compute amounts on the device. Ask for consent before sending financial summaries. Keep the OpenAI key server-side and use the current usage-metering code as a starting point. Track model, tokens, and cost without logging prompts or answers.
- **Deletion** includes disconnecting the institution through Plaid, removing Fin’s connection record, and erasing local history when requested. Uninstalling the app cannot perform the server-side disconnect. Document how users can revoke a connection after losing or uninstalling the app.

## Why retain less than a hosted finance app

Monarch says it stores customer financial data in US-based data centers, encrypts it at rest and in transit, controls employee access, and has completed a SOC 2 Type 2 audit. Monarch uses financial data providers to connect accounts and says it does not see or store bank login credentials. Its AI providers operate under zero-data-retention agreements, while Monarch stores AI conversations by default. Its privacy policy describes retention after account closure and provides a separate path to request deletion of personal information. [Monarch security](https://www.monarch.com/security), [SOC 2 announcement](https://www.monarch.com/blog/announcing-our-soc2-compliance), [AI in Monarch](https://help.monarch.com/hc/en-us/articles/37526856682260-AI-in-Monarch), [Account deletion](https://help.monarch.com/hc/en-us/articles/4412388754708-Delete-a-Monarch-Account)

Fin keeps the financial history on each phone. The relay still processes financial data, and retained Plaid tokens still grant access to linked accounts. Protecting those credentials, restricting access, and making consent and deletion clear are part of the product. Standard OpenAI API terms differ from Monarch’s reported provider agreements. Verify applicable retention settings before making any promise about AI data retention. [Plaid iOS Link](https://plaid.com/docs/link/ios/), [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)
