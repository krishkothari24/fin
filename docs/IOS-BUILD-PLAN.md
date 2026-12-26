# Fin for iPhone

Fin is an iPhone app. The phone stores financial history, balances, edits, budgets, investments and preferences. Standalone bank sync works with Plaid Sandbox while the Mac is off. [Development notes](./IOS-DEVELOPMENT.md)

## Checkpoint · 26 December 2026

- **Working locally** — The iPhone simulator runs the shared finance screens, sample data and a separate personal workspace with device authentication and local storage. A password-protected Mac export can restore history and edits on the phone. A synthetic transfer matched 25 Mac queries. The export excludes Plaid access tokens.
- **Bank transfer draft** — The local transfer code checks the six existing Plaid Items and original account IDs together. Two focused tests with fake data passed, including rejection of changed accounts and the wrong owner. The API type check passed. No real connection has been moved, removed or recreated. The device-wide Mac pairing is disabled for signed-in profiles to protect account isolation.
- **Login checkpoint** — The Google sign-in screen is installed on the iPhone 17 simulator. Google and new signups are enabled in the existing Fin Supabase project. The app uses the system authentication sheet, PKCE and a device-only Keychain session. Each Supabase user has a separate local database. Sign out before switching users on the same phone.
- **Isolation verified with test identities** — The simulator saved different accounts and balances, signed out between users, reopened both profiles and confirmed each could see only its own data. The test used simulated Google and Supabase responses with real Keychain, passcode and SQLite operations.
- **Google sign-in verified** — [Fin’s Supabase settings](https://supabase.com/dashboard/project/mzpnqhqgclmqddktbcvf/auth/url-configuration) allow the exact Debug and Release return URLs. Existing web settings are unchanged. After the owner completed Google sign-in on the iPhone simulator, Supabase recorded a confirmed Google identity and an active session from the iOS app. Both callback URLs also passed a cancellation check. See [login setup](./IOS-DEVELOPMENT.md). Apple remains disabled.
- **Standalone Plaid Sandbox verified** — The iPhone simulator linked a test checking account through Fin’s Supabase function. After two refreshes its local database held one $110 balance and 18 distinct transactions. A second signed-in test user had an empty profile and could neither sync nor disconnect the first user’s bank. The native Plaid Link sheet opened and the app locked on backgrounding. The full connection test used Plaid’s one-tap Sandbox API. Interactive bank authorization and production OAuth remain unverified. The six existing connections and Mac export were untouched.
- **iPhone interface verified in Simulator** — Fin now has a sail icon, illustrated sign-in and unlock screens, a first-account guide, a customizable Home screen and five navigation tabs. The walkthrough used test profiles and sample accounts. A separate layout check covered 17 routes in small portrait, dark portrait and landscape. Physical-device and full accessibility checks remain open. See [the UI walkthrough](./IOS-DEVELOPMENT.md#iphone-interface).
- **Later checkpoints** — With explicit owner approval, transfer the six existing Items and privately restore the Mac export, then verify counts and edits before retiring the Mac. Confirm signing, provider configuration, privacy disclosures and device behavior before TestFlight. No upload or paid setup has occurred.

The release checklist below describes the target. The checkpoint above records what has been verified.

## iOS app and navigation

- [x] Add Capacitor and an Xcode project with Debug and Release configurations, provisional bundle IDs, an app icon, and versioning. Document simulator and iPhone build and debug steps.
- [ ] Register the production bundle ID, configure signing and required entitlements, and verify the signed build on an iPhone.
- [ ] Audit the existing React screens for touch targets, navigation, safe areas, keyboard behavior, text resizing, VoiceOver, dark mode, and small-screen layouts. Adapt imports, exports, and share actions to the native file picker and share sheet.
- [x] Add sample and personal workspace entry points, device authentication, local lock and expiry, and development relay pairing and sync states.
- [ ] Complete connected-service onboarding and audit offline, loading, error, and relink states across all screens.
- [x] Set iOS 17 as the minimum deployment target.
- [ ] Test signed installs, upgrades, cold starts, and OAuth returns on physical iPhones.

## Device storage and financial features

- [ ] Map the Postgres schema and Prisma-backed queries to a versioned SQLite schema and on-device queries. Reuse portable calculation logic and port server-bound operations with fixture comparisons. Keep sample and personal data isolated.
- [ ] Move accounts, transaction history, balances, categories, notes, tags, splits, merchant rules, and user edits into the device ledger. Preserve transaction deduplication, currency and precision rules, and transfer handling.
- [x] Port the current Overview, monthly cash flow and category spending, budgets, manual assets and liabilities, and current net worth.
- [ ] Port forecasts, goals, bills and subscriptions, alerts, linked liability details, and net-worth history. Reconcile monthly reports and close checks against source statements.
- [x] Add CSV, OFX, and QFX imports into manual accounts with preview, account mapping, duplicate detection, and atomic writes.
- [ ] Port linked-account statement reconciliation and validate transfer of an existing Mac workspace to iPhone.
- [x] Port investment positions, activity, and available tax lots through the development relay.
- [ ] Port investment returns, target allocations, and portfolio analysis. Validate live brokerage sync, product access, costs, and reconciliation before the pilot.
- [ ] Implement schema migrations, interrupted-write recovery, and reliable upgrades. Decide whether the database is excluded from iCloud backups, and verify the behavior on a device. Build a protected export and tested restore path for phone replacement.
- [ ] Add an on-device reset and account-deletion flow. Explain how device loss or uninstall affects local data and how users can disconnect a bank afterward.

## Backend and Plaid

- [ ] Inventory which current endpoints remain relevant. Keep authentication, connection management, AI, and usage or purchase records on the backend. Keep financial queries and reports on the phone.
- [ ] Implement sign-up, sign-in, recovery, sign-out, session revocation, and account deletion. Store app credentials in Keychain. Verify authenticated ownership on every connection, usage, and entitlement request. Keep invite-only beta access configurable.
- [ ] Isolate Sandbox and Production configuration. Register the iOS app and Universal Links with Plaid, integrate native LinkKit, and verify institution OAuth, cancellation, token exchange, and relinking. Confirm approved products, institutions, and applicable pricing before using real connections.
- [x] Implement initial sync, sync on open, and manual refresh through the Mac development relay. Apply bank deltas, removals, and cursors atomically, preserve edits when pending transactions post, and replace investment activity only for complete windows.
- [ ] Verify retry, relink, and interrupted-sync recovery against live institutions on a physical iPhone. Integrate the same sync behavior with the standalone relay.
- [ ] Store Plaid access tokens encrypted on the backend. Stream financial payloads to the authorized phone. Verify that response caching, queue storage, logs, crash reports, analytics, and support tooling never persist raw financial payloads.
- [ ] Implement disconnect and account deletion through Plaid and Fin, including retry and reconciliation when revocation fails. Give users a recovery path if their phone or local database is gone.
- [ ] Decide whether later versions need background refresh. If added, use the agreed webhook and job model, and verify sync behavior under iOS background limits without creating a central transaction store.

## Ask Fin, usage, and payments

- [ ] Run financial lookups and calculations against the local ledger. Keep built-in analysis available offline, and verify the AI path proposes scoped, read-only queries and displays supporting records on the device.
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

Fin’s proposed design keeps the permanent financial ledger on the phone. The relay still processes financial data, and retained Plaid tokens still grant access to linked accounts. Protecting those credentials, restricting access, and making consent and deletion clear are part of the product. Standard OpenAI API terms differ from Monarch’s reported provider agreements. Verify applicable retention settings before making any promise about AI data retention. [Plaid iOS Link](https://plaid.com/docs/link/ios/), [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)
