# Fin on TestFlight

Use one build for two separate profiles. The owner signs in with the same Google account that received the Mac migration. A friend signs in with their own account and gets an empty workspace with Plaid Sandbox. Neither person needs a Mac to use the installed app.

**Signing in retrieves connection access. Financial history stays on the device.** A new installation needs the owner's encrypted `.finphone` file to restore the Mac history and match the existing accounts. Keep the original Mac vault and the backup until the physical iPhone has been checked.

The unsigned arm64 iPhone Release build compiled locally for iOS 17 and later. The remaining steps below include enrollment, signing and testing on an actual phone. No build has been uploaded.

## 1. Before paying Apple

1. Read [App Review Guidelines 3.2.1(viii) and 5.1.1(ix)](https://developer.apple.com/app-store/review/guidelines/). Apple has submission rules for money management, regulated services and sensitive data. Ask [Apple Developer Support](https://developer.apple.com/contact/) which seller and documentation are appropriate for Fin before buying an individual membership. Describe the actual features, including investment analysis and any recommendations.
2. A useful message for Apple is “Fin is a personal budgeting and portfolio tracking app. It uses Plaid to read linked accounts and stores history on the user's iPhone. It does not execute trades, move money or hold funds. We want an invite-only TestFlight pilot followed by a public release. Which enrollment type, authorizations and documentation do you require for this use case?”
3. The standard [Apple Developer Program](https://developer.apple.com/programs/enroll/) is **US$99 per membership year**, with regional pricing. Your friend can install TestFlight and accept an email invitation without purchasing a developer membership.

## 2. Enroll and register Fin

1. Enable two-factor authentication on your Apple Account. Use [Enroll](https://developer.apple.com/programs/enroll/) in a browser or the Apple Developer app. Complete identity checks, accept the agreement and pay only after choosing the appropriate seller.
2. An individual seller uses their legal name. For an organization, prepare the legal entity details, D‑U‑N‑S number, work email, website and proof of authority. See [Apple’s enrollment checklist](https://developer.apple.com/help/account/membership/program-enrollment/).
3. Once Apple activates the account, sign in to [Membership details](https://developer.apple.com/account/) and note the team name and Team ID. Sign in to Xcode under **Settings → Accounts**. Keep passwords, verification codes and signing keys private.
4. In [Identifiers](https://developer.apple.com/account/resources/identifiers/list), register an explicit App ID for the Release build. Also register Debug if using it with Apple sign-in. Confirm availability before relying on these IDs. Enable [Sign in with Apple](https://developer.apple.com/help/account/identifiers/enable-app-capabilities/) for each ID that will use it.

| Target | Bundle ID | Supabase Google return URL |
| --- | --- | --- |
| Fin, Release for TestFlight | `com.krishkothari.fin` | `com.krishkothari.fin://auth/finish` |
| Fin Dev, Debug | `com.krishkothari.fin.dev` | `com.krishkothari.fin.dev://auth/finish` |

If Apple requires a different ID, change Xcode, Supabase's return URL allowlist, Apple provider Client IDs and any associated domains together. Keep the same Supabase project and owner identity.

In [App Store Connect](https://appstoreconnect.apple.com/), accept pending agreements. Go to **Apps → + → New App**. Choose iOS, an available name, primary language, the **Release** bundle ID, a private SKU such as `fin-ios-001` and appropriate team access. [Create the app record before uploading](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app/).

## 3. Finish the release build before an external beta

- **Login.** Google is implemented. Add native Sign in with Apple as the equivalent privacy-preserving option for [Guideline 4.8](https://developer.apple.com/app-store/review/guidelines/#login-services). Add the capability in Xcode. In [Supabase Auth providers](https://supabase.com/dashboard/project/mzpnqhqgclmqddktbcvf/auth/providers), enable Apple and list the approved bundle IDs as Client IDs. Use a per-request nonce and exchange the Apple identity token through Supabase. Native-only sign-in can skip web OAuth configuration. See [Supabase’s native Apple setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple). Test Hide My Email and explicit identity linking before using Apple for the migrated owner. Keep using the original Google login for the first restore.
- **Account control.** Implement in-app account deletion, live Plaid disconnect, lost-device recovery, local erasure and confirmation of server cleanup. Keep account deletion separate from signing out. Include Apple token revocation if Apple sign-in is enabled. See [Apple’s deletion requirements](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion).
- **Review access.** Prepare an isolated, fully usable review profile or a full demo flow that Apple can review. Verify the sample entry point covers the features described in the beta. Never share the owner's login, export, tokens, real bank details or passcode with a reviewer.
- **Privacy and security.** Publish privacy and support pages. Describe Supabase authentication and encrypted connection storage, Plaid processing, on-device history, backup, retention and deletion. Review [Apple’s collection definitions](https://developer.apple.com/app-store/app-privacy-details/) for each SDK and provider. Check app and SDK privacy manifests, required-reason APIs, logging, the old Mac local-network declaration and release entitlements. Verify a signed build on a physical phone.
- **Banks.** The owner can reuse existing connections after restore. Keep other users on test banks for this build. Real signup for a friend requires separate production approval, limits, enrollment, update mode, disconnect and return-flow work. Set up the iOS app in Plaid, an HTTPS redirect, Associated Domains and a matching apple-app-site-association file for [institution OAuth](https://plaid.com/docs/link/ios/). The Google return URLs above serve a different purpose. Reuse the original Item for [bank reauthorization](https://plaid.com/docs/link/update-mode/).

## 4. Sign, archive and upload

1. Use the repo's Node 24 toolchain and a supported Xcode with the [required iOS SDK](https://developer.apple.com/support/upcoming-requirements/). From the project root run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm ios:sync
pnpm ios:open
```

2. Confirm the private `apps/web/ios/App/Connected.xcconfig` points to the existing Fin project and contains only the project reference and publishable key for Auth. See [Google setup](./IOS-DEVELOPMENT.md#google-login-and-profile-isolation). Never include a Supabase service key, Plaid secret or Apple private key in the build.
3. In **App → Signing & Capabilities** select the enrolled team with automatic signing. Choose the **App** scheme. Verify Release uses the production bundle ID. The checked-in marketing version is `0.1.0` and the initial build is `1`. Increment **Current Project Version** for every subsequent upload.
4. For a direct Xcode test, connect and trust the iPhone and enable Developer Mode when prompted. Check sign-in, background lock, offline access, file restore, account isolation and sync. Debug and Release have separate app storage.
5. Select a physical or generic iOS device destination. Use **Product → Archive**. In Organizer validate, then **Distribute App → App Store Connect → Upload**. Check the team, version and signing details. Select the regular distribution path so this same build can reach your friend. Builds marked **TestFlight Internal Only** cannot go to external testers. See [Apple's distribution instructions](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) and [internal build restrictions](https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers/).
6. Wait for [build processing](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/). Complete the [export compliance questions](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/). Fin uses TLS, Keychain and password-encrypted backups using Web Crypto AES-GCM and PBKDF2. Confirm the implementation and distribution countries before declaring an exemption or setting an Info.plist answer.

## 5. Install on your iPhone first

1. In **App Store Connect → Fin → TestFlight → Internal Testing**, create an owner group, add the build and invite yourself. Install [TestFlight](https://apps.apple.com/app/testflight/id899247664) on the phone. Accept the invitation and install **Fin**.
2. AirDrop your encrypted `.finphone` file from `~/Library/Application Support/Fin iPhone Backups/` to **Files → On My iPhone**. Keep the password in your password manager. Use your newest backup if you have edited records in the simulator since migrating.
3. Sign in with the original Google account. Select **Restore a backup** or **More → Settings → Backup & restore**. Choose the file, enter its password and tap **Restore and lock**. This replaces the current profile's saved data. Export any edits on the destination first.
4. Unlock Fin and leave it open through the first sync. The Mac can be off. Go to **More → Settings → Bank connections** and check every account. If Fin offers a test bank, verify the Google account and project. If a bank needs attention, preserve the connection. Do not disconnect or link it a second time.
5. Compare the original transaction history, investment activity, edits and holdings. Counts can change as banks refresh. Confirm the latest activity and export another encrypted backup. The simulator and phone do not automatically share later local edits. Pick the physical phone as the primary copy after checking it.

## 6. Invite your friend

1. In TestFlight complete the [beta information](https://developer.apple.com/help/app-store-connect/test-a-beta-version/provide-test-information/), feedback email, review contact, test instructions and demo access. A useful test is “Sign in with your own account. Confirm the empty Home screen. Connect a test bank, edit a transaction, lock and reopen Fin, then check that the edit remains.”
2. Create a private **External Testing** group, add the build, fill in **What to Test** and submit for TestFlight review. The first external build receives review. After it clears, [invite your friend by email](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers/). Your friend needs no project access.
3. Your friend installs TestFlight, accepts the invitation and signs into Fin with a different Google profile. They should see no owner data and no production connections. Use **Connect test bank** to practice. Never send them the owner's backup.
4. [A TestFlight build lasts up to 90 days](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/). Ship an updated build before expiry. Public App Store publication is a later submission with screenshots, description, age rating, privacy details, territories, review notes and a release choice.
