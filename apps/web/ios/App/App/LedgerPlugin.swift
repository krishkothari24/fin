import Capacitor
import LocalAuthentication
import SQLite3
import UIKit

@objc(FinLedgerPlugin)
final class LedgerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "FinLedgerPlugin"
    let jsName = "FinLedger"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "loginStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInWithGoogle", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInWithApple", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signOut", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "askStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "askAnswer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "interpretQuestion", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bank", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readWorkspace", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "commitWorkspace", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "touch", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resetWorkspace", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "printReport", returnType: CAPPluginReturnPromise)
    ]

    @MainActor private lazy var login = try? FinLogin(FinLoginConfiguration())
    private var unlockID: String?
    private var owner: UUID?
    private var link: SandboxLink?

    // Keep the authorization state and all access to the store on the main queue.
    private var store: LedgerStore?
    private var authentication: LAContext?
    // One automatic prompt per actual foreground visit. Face ID, permission
    // sheets, explicit lock and the idle timer must not rearm it.
    private var automaticUnlockPending = true
    private var idleTimer: Timer?
    private var questionTask: Task<FinQuestionModel.Match?, Never>?
    private var answerTask: Task<String, Error>?

    override func load() {
        let fm = FileManager.default
        for url in (try? fm.contentsOfDirectory(at: fm.temporaryDirectory, includingPropertiesForKeys: nil)) ?? []
            where url.lastPathComponent.hasPrefix("FinShare-") { try? fm.removeItem(at: url) }
        NotificationCenter.default.addObserver(
            self, selector: #selector(didEnterBackground),
            name: UIScene.didEnterBackgroundNotification, object: nil
        )
        NotificationCenter.default.addObserver(
            self, selector: #selector(didBecomeActive),
            name: UIApplication.didBecomeActiveNotification, object: nil
        )
    }

    @MainActor private func rejectLogin(_ call: CAPPluginCall, _ error: Error) {
        switch error {
        case LoginFailure.configuration:
            call.reject("This build is missing its Fin sign-in settings.", "CONFIGURATION")
        case LoginFailure.invalidSession:
            call.reject("Sign in again with your original account to open your history.", "SESSION_EXPIRED")
        case LoginFailure.cancelled:
            call.reject("Sign-in cancelled.", "CANCELLED")
        case LoginFailure.secondFactor:
            call.reject("This account needs a second factor. This build does not support it yet.", "MFA_REQUIRED")
        case LoginFailure.busy:
            call.reject("Finish the current sign-in first.", "BUSY")
        case LoginFailure.browser:
            call.reject("The Google sign-in window couldn’t finish. Reopen Fin and try again.", "BROWSER")
        case LoginFailure.apple:
            call.reject("Apple couldn’t finish signing in. Check your Apple Account in Settings and try again.", "APPLE_LOGIN")
        case LoginFailure.invalidCallback:
            call.reject("Google returned to Fin without a usable sign-in code. Try signing in again.", "CALLBACK")
        case LoginFailure.keychain:
            call.reject("Fin couldn’t access the iPhone Keychain. Unlock your phone and try again.", "KEYCHAIN")
        case LoginFailure.rateLimited:
            call.reject("Too many sign-in attempts. Wait a few minutes before trying again.", "RATE_LIMIT")
        case LoginFailure.invalidResponse:
            call.reject("Fin couldn’t verify the sign-in response. Please try again.", "AUTH_RESPONSE")
        case LoginFailure.rejected:
            call.reject("Fin’s sign-in service is unavailable. Try again shortly.", "AUTH_SERVICE")
        case let problem as URLError:
            let message: String
            switch problem.code {
            case .notConnectedToInternet, .dataNotAllowed:
                message = "Fin can’t get online. Check Wi-Fi or allow cellular data for Fin."
            case .cannotFindHost, .dnsLookupFailed, .cannotConnectToHost:
                message = "This network can’t reach Fin’s sign-in service. Try Wi-Fi or cellular data."
            case .timedOut, .networkConnectionLost:
                message = "The sign-in connection was interrupted. Try again on a stable network."
            case .secureConnectionFailed, .serverCertificateHasBadDate, .serverCertificateUntrusted,
                 .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid:
                message = "Fin couldn’t verify the secure connection. Check the iPhone date and network."
            default:
                message = "Fin couldn’t connect to its sign-in service. Please try again."
            }
            call.reject(message, "AUTH_NETWORK")
        default:
            call.reject("Fin couldn’t finish signing in. Please try again.", "UNAVAILABLE")
        }
    }

    @objc func loginStatus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let login = self.login else { self.rejectLogin(call, LoginFailure.configuration); return }
            do {
                let signedIn = try login.signedIn
                let automatic = signedIn && self.automaticUnlockPending &&
                    UIApplication.shared.applicationState == .active &&
                    self.authentication == nil && self.store == nil
                call.resolve(["signedIn": signedIn, "automatic": automatic, "apple": FinLogin.appleEnabled])
            }
            catch { self.rejectLogin(call, error) }
        }
    }

    @objc func signInWithGoogle(_ call: CAPPluginCall) {
        signIn(call, withApple: false)
    }

    @objc func signInWithApple(_ call: CAPPluginCall) {
        signIn(call, withApple: true)
    }

    private func signIn(_ call: CAPPluginCall, withApple: Bool) {
        Task { @MainActor in
            guard let login = self.login else { self.rejectLogin(call, LoginFailure.configuration); return }
            guard self.store == nil, self.authentication == nil,
                  UIApplication.shared.applicationState == .active, let window = self.bridge?.viewController?.view.window else {
                self.rejectLogin(call, LoginFailure.busy)
                return
            }
            do {
                try await login.signIn(from: window, withApple: withApple)
                // The system browser may deliver its callback just before iOS reactivates the scene.
                for _ in 0..<30 where UIApplication.shared.applicationState == .inactive {
                    try await Task.sleep(nanoseconds: 100_000_000)
                }
                call.resolve()
            } catch { self.rejectLogin(call, error) }
        }
    }

    @objc func signOut(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let login = self.login else { self.rejectLogin(call, LoginFailure.configuration); return }
            guard self.unlockID == call.getString("unlockID") else { call.reject("Fin locked.", "LOCKED"); return }
            do {
                try login.signOut()
                self.clearSession()
                call.resolve()
            } catch { call.reject("Couldn’t sign out. Try again.", "STORAGE") }
        }
    }

    @objc func unlock(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            let automatic = call.getBool("automatic") == true
            if automatic && (!automaticUnlockPending || UIApplication.shared.applicationState != .active) {
                call.reject("Unlock when Fin is active.", "CANCELLED")
                return
            }
            guard UIApplication.shared.applicationState == .active, authentication == nil, store == nil else {
                call.reject("Try unlocking again when Fin is active.", "LOCKED")
                return
            }
            guard let login, (try? login.signedIn) == true else {
                self.rejectLogin(call, LoginFailure.invalidSession)
                return
            }
            automaticUnlockPending = false
            let context = LAContext()
            let policy: LAPolicy = automatic ? .deviceOwnerAuthenticationWithBiometrics : .deviceOwnerAuthentication
            if automatic { context.localizedFallbackTitle = "" }
            guard context.canEvaluatePolicy(policy, error: nil) else {
                if automatic { call.reject("Unlock manually.", "CANCELLED"); return }
                call.reject("Set an iPhone passcode to use the personal workspace.", "PASSCODE_REQUIRED")
                return
            }
            authentication = context
            context.evaluatePolicy(policy, localizedReason: "Unlock Fin to view your accounts") {
                [weak self] success, _ in
                Task { @MainActor in
                    guard let self, self.authentication === context else {
                        call.reject("Fin locked the workspace.", "LOCKED")
                        return
                    }
                    defer { if self.authentication === context { self.authentication = nil } }
                    guard success else {
                        if automatic { call.reject("Fin is locked.", "CANCELLED"); return }
                        call.reject("The workspace is locked. Try unlocking again.", "LOCKED")
                        return
                    }
                    for _ in 0..<50 where UIApplication.shared.applicationState == .inactive {
                        try? await Task.sleep(nanoseconds: 100_000_000)
                    }
                    guard self.authentication === context, UIApplication.shared.applicationState == .active else {
                        call.reject("Unlock again when Fin is active.", "LOCKED")
                        return
                    }
                    let identity: FinIdentity
                    do { identity = try await login.identityForUnlock() }
                    catch { self.rejectLogin(call, error); return }
                    guard self.authentication === context, UIApplication.shared.applicationState == .active else {
                        call.reject("Unlock again when Fin is active.", "LOCKED")
                        return
                    }
                    do {
                        self.store = try Self.openPersonalStore(project: login.project, owner: identity.owner)
                        let unlockID = UUID().uuidString
                        self.unlockID = unlockID
                        self.owner = identity.owner
                        self.refreshIdleTimer()
                        call.resolve(["unlockID": unlockID, "email": identity.email,
                                      "owner": identity.owner.uuidString.lowercased()])
                    } catch { call.reject("Fin couldn’t open your accounts.", "STORAGE") }
                }
            }
        }
    }

    // A delayed read, save or erase from a previous unlock must never operate
    // on the next person's database, even when both have the same revision.
    private func activeStore(_ call: CAPPluginCall) throws -> LedgerStore {
        guard UIApplication.shared.applicationState == .active,
              let store, let unlockID, call.getString("unlockID") == unlockID else { throw CancellationError() }
        return store
    }

    @objc func askStatus(_ call: CAPPluginCall) {
        call.resolve(["status": FinQuestionModel.status.rawValue, "cloud": FinAnswerModel.cloudStatus])
    }

    @MainActor private func canInterpret(_ call: CAPPluginCall) -> Bool {
        if call.getBool("sample") == true {
            return UIApplication.shared.applicationState == .active && store == nil &&
                authentication == nil && unlockID == nil
        }
        return (try? activeStore(call)) != nil
    }

    @objc func askAnswer(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard canInterpret(call), questionTask == nil, answerTask == nil,
                  let payload = call.getString("payload"), payload.utf8.count <= 20000,
                  let input = try? JSONDecoder().decode(FinAnswerModel.Input.self, from: Data(payload.utf8)),
                  let model = call.getString("model"), ["device","cloud"].contains(model) else {
                call.reject("Unlock Fin and ask again.", "LOCKED")
                return
            }
            let cloud = model == "cloud"
            let consent = call.getBool("approved") == true
            guard !cloud || (consent && call.getBool("sample") != true) else {
                call.reject("Review the information before sending it to Apple.", "CONSENT")
                return
            }
            let task = Task { try await FinAnswerModel.answer(input, cloud: cloud, consent: consent) }
            answerTask = task
            let deadline = Task {
                try await Task.sleep(for: .seconds(cloud ? 55 : 35))
                task.cancel()
            }
            defer { deadline.cancel(); answerTask = nil }
            let result = await task.result
            guard canInterpret(call) else { call.reject("Fin locked.", "LOCKED"); return }
            guard !task.isCancelled else {
                call.reject("That took too long. Try a shorter question.", "TIMEOUT")
                return
            }
            switch result {
            case .success(let answer):
                call.resolve(["text": answer, "model": model, "cloud": FinAnswerModel.cloudStatus])
            case .failure(FinAnswerModel.Failure.quota):
                call.reject("Apple’s daily Private Cloud Compute limit is reached. Try On iPhone.", "QUOTA")
            case .failure(FinAnswerModel.Failure.offline):
                call.reject("Private Cloud Compute needs an internet connection. Try On iPhone.", "OFFLINE")
            case .failure(FinAnswerModel.Failure.tooLong):
                call.reject("Try a shorter question or a new chat.", "TOO_LONG")
            case .failure(FinAnswerModel.Failure.declined):
                call.reject("The model couldn’t answer that. Try asking about a specific report.", "DECLINED")
            default:
                call.reject("The model is unavailable. Try a built-in report.", "UNAVAILABLE")
            }
        }
    }

    // Classifying a report sees only the question and scope.
    @objc func interpretQuestion(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard canInterpret(call), questionTask == nil, answerTask == nil,
                  let question = call.getString("question"),
                  let scope = call.getString("scope"), ["finance", "portfolio"].contains(scope) else {
                call.resolve()
                return
            }
            let task = Task { try? await FinQuestionModel.classify(question, portfolio: scope == "portfolio") }
            questionTask = task
            let deadline = Task {
                try await Task.sleep(for: .seconds(4))
                task.cancel()
            }
            let match = await task.value
            deadline.cancel()
            questionTask = nil
            guard let match, !task.isCancelled, canInterpret(call) else {
                call.resolve()
                return
            }
            call.resolve(["intent": match.intent, "merchant": match.merchant])
        }
    }

    @objc func bank(_ call: CAPPluginCall) {
        Task { @MainActor in
            guard let login, let owner = self.owner,
                  let action = call.getString("action"),
                  ["status", "demo", "link", "accounts", "batch", "disconnect", "spending"].contains(action),
                  let text = call.getString("payload"), text.utf8.count < 8192,
                  var input = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
                call.reject("Unlock Fin to sync.", "LOCKED")
                return
            }
            let active = { _ = try self.activeStore(call) }
            input["action"] = action
            do {
                try active()
                var data = try await login.bank(input, owner: owner, active: active)
                if action == "link" {
                    struct Link: Decodable { let linkToken: String }
                    let token = try JSONDecoder().decode(Link.self, from: data).linkToken
                    guard let view = self.bridge?.viewController else { throw LoginFailure.unavailable }
                    let link = SandboxLink()
                    self.link = link
                    defer { if self.link === link { self.link = nil } }
                    let result = try await link.open(token: token, from: view)
                    try active()
                    data = try await login.bank(["action": "exchange", "linkToken": token, "publicToken": result],
                                                   owner: owner, active: active)
                }
                try active()
                call.resolve(["payload": String(decoding: data, as: UTF8.self)])
            } catch LoginFailure.invalidSession {
                self.rejectLogin(call, LoginFailure.invalidSession)
            } catch LoginFailure.cancelled, is CancellationError {
                call.reject("Bank connection cancelled.", "CANCELLED")
            } catch MobileError.expired {
                call.reject("The Plaid session expired. Open Plaid Link again.", "EXPIRED")
            } catch MobileError.busy {
                call.reject("Wait a minute and sync again.", "BUSY")
            } catch {
                call.reject("Couldn’t sync your bank connections. Check your connection and try again.", "UNAVAILABLE")
            }
        }
    }

    @objc func lock(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.unlockID == call.getString("unlockID") { self.clearSession() }
            call.resolve()
        }
    }

    @MainActor
    @objc private func didEnterBackground(_ notification: Notification) {
        automaticUnlockPending = true
        clearSession()
    }

    @MainActor
    @objc private func didBecomeActive(_ notification: Notification) {
        guard automaticUnlockPending, store == nil, authentication == nil else { return }
        notifyListeners("foreground", data: [:])
    }

    @objc func readWorkspace(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            do {
                let store = try self.activeStore(call)
                let saved = try store.readWorkspace()
                var response: JSObject = ["revision": saved.revision]
                if let payload = saved.payload { response["payload"] = payload }
                if let legacy = saved.legacy { response["legacy"] = legacy }
                self.refreshIdleTimer()
                call.resolve(response)
            } catch is CancellationError {
                call.reject("Unlock Fin to open your accounts.", "LOCKED")
            } catch { call.reject("Couldn’t read your accounts.", "STORAGE") }
        }
    }

    @objc func commitWorkspace(_ call: CAPPluginCall) {
        update(call) { store in
            guard let revision = call.getInt("revision"), let payload = call.getString("payload") else {
                throw LedgerError.invalidInput
            }
            return ["revision": try store.commitWorkspace(revision: revision, payload: payload)]
        }
    }

    @objc func touch(_ call: CAPPluginCall) {
        update(call) { _ in ["active": true] }
    }

    @objc func resetWorkspace(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let store = try? self.activeStore(call) else {
                call.reject("Unlock Fin first.", "LOCKED")
                return
            }
            do {
                try store.resetWorkspace()
                self.clearSession()
                call.resolve()
            } catch { call.reject("Couldn’t erase the workspace.", "STORAGE") }
        }
    }

    @objc func shareFile(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let view = self.bridge?.viewController, UIApplication.shared.applicationState == .active,
                  let name = call.getString("name"), let content = call.getString("content"),
                  name.range(of: #"^fin-[0-9-]+[.](csv|finphone)$"#, options: .regularExpression) != nil,
                  content.utf8.count < 90_000_000 else {
                call.reject("Choose a valid export.", "INVALID_INPUT")
                return
            }
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("FinShare-" + UUID().uuidString)
            let url = folder.appendingPathComponent(name)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                    attributes: [.protectionKey: FileProtectionType.complete])
                try Data(content.utf8).write(to: url, options: [.atomic, .completeFileProtection])
                let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                share.completionWithItemsHandler = { _, _, _, error in
                    try? FileManager.default.removeItem(at: folder)
                    if error != nil { call.reject("Couldn’t share this file.") } else { call.resolve() }
                }
                view.present(share, animated: true)
            } catch {
                try? FileManager.default.removeItem(at: folder)
                call.reject("Couldn’t prepare this export.", "STORAGE")
            }
        }
    }

    @objc func printReport(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let web = self.bridge?.webView, UIApplication.shared.applicationState == .active else {
                call.reject("Open your report again.")
                return
            }
            let controller = UIPrintInteractionController.shared
            controller.printFormatter = web.viewPrintFormatter()
            controller.present(animated: true) { _, _, error in
                controller.printFormatter = nil
                if error != nil { call.reject("Couldn’t print the report.") } else { call.resolve() }
            }
        }
    }

    private func update<T: Encodable>(_ call: CAPPluginCall, apply: @escaping (LedgerStore) throws -> T) {
        DispatchQueue.main.async {
            guard let store = try? self.activeStore(call) else {
                call.reject("Unlock the workspace and try again.", "LOCKED")
                return
            }
            do {
                let overview = try apply(store)
                self.refreshIdleTimer()
                call.resolve(with: overview)
            } catch is DecodingError {
                call.reject("Check the details and try again.", "INVALID_INPUT")
            } catch LedgerError.invalidInput {
                call.reject("Check the details and try again.", "INVALID_INPUT")
            } catch {
                call.reject("Fin couldn’t save the change.", "STORAGE")
            }
        }
    }

    private func refreshIdleTimer() {
        idleTimer?.invalidate()
        idleTimer = Timer.scheduledTimer(withTimeInterval: 300, repeats: false) { [weak self] _ in
            Task { @MainActor in self?.clearSession() }
        }
    }

    @MainActor
    private func clearSession() {
        questionTask?.cancel()
        answerTask?.cancel()
        unlockID = nil
        owner = nil
        link?.cancel()
        link = nil
        idleTimer?.invalidate()
        idleTimer = nil
        let wasUnlocked = store != nil
        store = nil
        authentication?.invalidate()
        authentication = nil
        if wasUnlocked {
            notifyListeners("locked", data: [:])
        }
    }

    private static func openPersonalStore(project: String, owner: UUID) throws -> LedgerStore {
        let manager = FileManager.default
        var directory = try manager.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ).appendingPathComponent("FinLedger", isDirectory: true)
         .appendingPathComponent(project, isDirectory: true)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [
            .protectionKey: FileProtectionType.complete
        ])
        // Only the explicit password-protected export should travel to another device.
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        try directory.setResourceValues(resourceValues)
        return try LedgerStore(
            path: directory.appendingPathComponent(owner.uuidString.lowercased() + ".sqlite").path,
            openFlags: SQLITE_OPEN_FILEPROTECTION_COMPLETE
        )
    }
}
