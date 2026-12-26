import Capacitor
import LocalAuthentication
import SQLite3
import UIKit

@objc(FinLedgerPlugin)
final class LedgerPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "FinLedgerPlugin"
    let jsName = "FinLedger"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "addAccount", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "addTransaction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "activity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cashFlow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "portfolio", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "investmentActivity", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "netWorth", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "budgets", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveBudget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeBudget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "saveManualAsset", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeManualAsset", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateDetail", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "previewImport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "applyImport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "bankStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pairBankRelay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forgetBankRelay", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "syncBankAccounts", returnType: CAPPluginReturnPromise)
    ]

    // Keep the authorization state and all access to the store on the main queue.
    private var store: LedgerStore?
    private var authentication: LAContext?
    private var idleTimer: Timer?
    private var bankJob: Task<Void, Never>?
    private let bankRelay = BankRelay()

    override func load() {
        NotificationCenter.default.addObserver(
            self, selector: #selector(didEnterBackground),
            name: UIScene.didEnterBackgroundNotification, object: nil
        )
    }

    @objc func unlock(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [self] in
            guard UIApplication.shared.applicationState == .active, self.authentication == nil else {
                call.reject("Try unlocking again when Fin is active.", "LOCKED")
                return
            }
            self.clearSession()
            let context = LAContext()
            guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else {
                call.reject("Set an iPhone passcode to use the personal workspace.", "PASSCODE_REQUIRED")
                return
            }
            self.authentication = context
            context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock your Fin workspace") {
                [weak self] success, _ in
                DispatchQueue.main.async {
                    guard let self, self.authentication === context else {
                        call.reject("Fin locked the workspace.", "LOCKED")
                        return
                    }
                    self.authentication = nil
                    guard success, UIApplication.shared.applicationState != .background else {
                        call.reject("The workspace is locked. Try unlocking again.", "LOCKED")
                        return
                    }

                    do {
                        let store = try Self.openPersonalStore()
                        let overview = try store.overview()
                        self.store = store
                        self.refreshIdleTimer()
                        call.resolve(with: overview)
                    } catch {
                        call.reject("Fin couldn’t open the personal workspace.", "STORAGE")
                    }
                }
            }
        }
    }

    @objc func lock(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.clearSession()
            call.resolve()
        }
    }

    @objc private func didEnterBackground(_ notification: Notification) {
        clearSession()
    }

    @objc func addAccount(_ call: CAPPluginCall) {
        update(call) { store in
            struct Input: Decodable {
                let name: String
                let openingUnits: Int64
            }
            let input = try call.decode(Input.self)
            return try store.addAccount(name: input.name, openingUnits: input.openingUnits)
        }
    }

    @objc func addTransaction(_ call: CAPPluginCall) {
        update(call) { store in
            struct Input: Decodable {
                let accountId: String
                let name: String
                let date: String
                let amountUnits: Int64
            }
            let input = try call.decode(Input.self)
            return try store.addTransaction(
                accountId: input.accountId, name: input.name, date: input.date, amountUnits: input.amountUnits
            )
        }
    }

    @objc func previewImport(_ call: CAPPluginCall) {
        update(call) { store in
            try store.previewImport(call.decode(LedgerImport.self))
        }
    }

    @objc func activity(_ call: CAPPluginCall) {
        update(call) { store in
            struct Input: Decodable {
                let accountId: String?
                let offset: Int
            }
            let input = try call.decode(Input.self)
            return try store.activity(accountId: input.accountId, offset: input.offset)
        }
    }

    @objc func updateDetail(_ call: CAPPluginCall) {
        update(call) { store in
            try store.updateDetail(call.decode(LedgerTransactionDetail.self))
        }
    }

    @objc func cashFlow(_ call: CAPPluginCall) {
        update(call) { store in
            guard let month = call.getString("month") else { throw LedgerError.invalidInput }
            return try store.cashFlow(month: month)
        }
    }

    @objc func portfolio(_ call: CAPPluginCall) {
        update(call) { try $0.portfolio() }
    }

    @objc func investmentActivity(_ call: CAPPluginCall) {
        update(call) { store in
            struct Input: Decodable { let accountId: String?; let offset: Int }
            let input = try call.decode(Input.self)
            return try store.investmentActivity(accountId: input.accountId, offset: input.offset)
        }
    }

    @objc func netWorth(_ call: CAPPluginCall) {
        update(call) { try $0.netWorth() }
    }

    @objc func budgets(_ call: CAPPluginCall) {
        update(call) { store in
            guard let month = call.getString("month") else { throw LedgerError.invalidInput }
            return try store.budgets(month: month)
        }
    }

    @objc func saveBudget(_ call: CAPPluginCall) {
        update(call) { store in
            struct Input: Decodable { let budget: LedgerBudget; let month: String }
            let input = try call.decode(Input.self)
            return try store.saveBudget(input.budget, month: input.month)
        }
    }

    @objc func removeBudget(_ call: CAPPluginCall) {
        update(call) { store in
            guard let category = call.getString("category"), let month = call.getString("month") else {
                throw LedgerError.invalidInput
            }
            return try store.removeBudget(category: category, month: month)
        }
    }

    @objc func saveManualAsset(_ call: CAPPluginCall) {
        update(call) { store in try store.saveManualAsset(call.decode(LedgerManualAssetInput.self)) }
    }

    @objc func removeManualAsset(_ call: CAPPluginCall) {
        update(call) { store in
            guard let id = call.getString("id") else { throw LedgerError.invalidInput }
            return try store.removeManualAsset(id: id)
        }
    }

    @objc func applyImport(_ call: CAPPluginCall) {
        update(call) { store in
            try store.applyImport(call.decode(LedgerImport.self))
        }
    }

    private struct BankStatus: Encodable {
        let paired: Bool
    }

    @objc func bankStatus(_ call: CAPPluginCall) {
        update(call) { _ in BankStatus(paired: try BankRelay.pairing() != nil) }
    }

    @objc func forgetBankRelay(_ call: CAPPluginCall) {
        update(call) { _ in
            guard self.bankJob == nil else { throw BankRelayError.rejected }
            try BankRelay.forget()
            return BankStatus(paired: false)
        }
    }

    @objc func pairBankRelay(_ call: CAPPluginCall) {
        runBankJob(call) {
            struct Input: Decodable { let address: String; let code: String }
            let input = try call.decode(Input.self)
            let origin = try BankRelay.origin(input.address)
            guard input.code.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil else {
                throw LedgerError.invalidInput
            }
            let paired = try await self.bankRelay.redeem(origin: origin, code: input.code)
            _ = try self.activeBankStore()
            try BankRelay.save(paired)
            call.resolve(with: BankStatus(paired: true))
        }
    }

    @objc func syncBankAccounts(_ call: CAPPluginCall) {
        runBankJob(call) {
            guard let pairing = try BankRelay.pairing() else { throw BankRelayError.pairingExpired }
            let accounts = try await self.bankRelay.accounts(pairing)
            var outcomes: [BankRelay.SyncResult.Outcome] = []
            for account in accounts {
                _ = try self.activeBankStore()
                let state: String
                do {
                    state = try await self.syncAccount(account, pairing: pairing)
                } catch BankRelayError.pairingExpired {
                    throw BankRelayError.pairingExpired
                } catch {
                    _ = try self.activeBankStore()
                    state = "error"
                }
                outcomes.append(.init(name: account.name, state: state))
                self.refreshIdleTimer()
            }
            let overview = try self.activeBankStore().overview()
            self.refreshIdleTimer()
            call.resolve(with: BankRelay.SyncResult(overview: overview, outcomes: outcomes))
        }
    }

    @MainActor
    private func syncAccount(_ account: BankRelay.RemoteAccount, pairing: BankPairing) async throws -> String {
        if account.type == "investment" {
            let through = try activeBankStore().investmentHistoryThrough(accountId: account.id)
            let reply = try await bankRelay.investments(pairing, id: account.id, through: through)
            guard let batch = reply.batch else { return reply.state.rawValue }
            try activeBankStore().applyInvestmentSync(batch, accountId: account.id, expectedThrough: through)
            return batch.history == nil ? "history" : "ready"
        }
        let cursor = try activeBankStore().bankCursor(accountId: account.id)
        let reply = try await bankRelay.changes(pairing, id: account.id, cursor: cursor)
        guard let batch = reply.batch else { return reply.state.rawValue }
        _ = try activeBankStore().applyBankSync(batch, accountId: account.id)
        return batch.historyPending ? "history" : "ready"
    }

    @MainActor
    private func activeBankStore() throws -> LedgerStore {
        try Task.checkCancellation()
        guard UIApplication.shared.applicationState == .active, let store else { throw CancellationError() }
        return store
    }

    private func runBankJob(_ call: CAPPluginCall, execute: @escaping @MainActor () async throws -> Void) {
        DispatchQueue.main.async {
            guard self.store != nil, self.bankJob == nil else {
                call.reject("Unlock Fin or wait for the current sync to finish.", "SYNC_BUSY")
                return
            }
            self.bankJob = Task { @MainActor in
                defer { if !Task.isCancelled { self.bankJob = nil } }
                do {
                    _ = try self.activeBankStore()
                    try await execute()
                } catch is CancellationError {
                    call.reject("Sync stopped when Fin locked.", "LOCKED")
                } catch BankRelayError.pairingExpired {
                    call.reject("Unlock Fin on your Mac and generate a fresh pairing code.", "PAIRING_EXPIRED")
                } catch BankRelayError.invalidAddress {
                    call.reject("Enter the HTTPS address of your Mac relay.", "INVALID_ADDRESS")
                } catch LedgerError.invalidInput {
                    call.reject("Check the pairing code and try again.", "INVALID_INPUT")
                } catch {
                    call.reject("Fin couldn’t reach your Mac or finish bank sync. Try again.", "SYNC_FAILED")
                }
            }
        }
    }

    private func update<T: Encodable>(_ call: CAPPluginCall, apply: @escaping (LedgerStore) throws -> T) {
        DispatchQueue.main.async {
            guard UIApplication.shared.applicationState == .active, let store = self.store else {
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
            self?.clearSession()
        }
    }

    private func clearSession() {
        bankJob?.cancel()
        bankJob = nil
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

    private static func openPersonalStore() throws -> LedgerStore {
        let manager = FileManager.default
        var directory = try manager.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ).appendingPathComponent("FinLedger", isDirectory: true)
        try manager.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [
            .protectionKey: FileProtectionType.complete
        ])
        // Provisional until the device restore and explicit export paths have been verified.
        var resourceValues = URLResourceValues()
        resourceValues.isExcludedFromBackup = true
        try directory.setResourceValues(resourceValues)
        return try LedgerStore(
            path: directory.appendingPathComponent("personal.sqlite").path,
            openFlags: SQLITE_OPEN_FILEPROTECTION_COMPLETE
        )
    }
}
