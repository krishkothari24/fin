import Foundation
import SQLite3

@main
struct LedgerSmoke {
    static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let path = directory.appendingPathComponent("ledger.sqlite").path

        let id = try runLedger(path: path)
        // Emulate an installed version 1 workspace with financial rows already saved.
        execute(path: path, sql: """
            DROP TABLE workspace;
            DROP TABLE transaction_details;
            DROP TABLE bank_accounts;
            DROP TABLE investment_activity;
            DROP TABLE investment_holdings;
            DROP TABLE investment_accounts;
            DROP TABLE manual_assets;
            DROP TABLE monthly_budgets;
            DROP INDEX transactions_provider;
            ALTER TABLE transactions DROP COLUMN provider_id;
            ALTER TABLE transactions DROP COLUMN currency;
            ALTER TABLE transactions DROP COLUMN pending;
            ALTER TABLE transactions DROP COLUMN merchant;
            ALTER TABLE transactions DROP COLUMN category_detailed;
            PRAGMA user_version = 1;
            """)
        let reopened = try LedgerStore(path: path)
        let afterReopen = try reopened.overview()
        precondition(afterReopen.accounts.first?.id == id)
        precondition(afterReopen.cashBalance == "95.7499")
        precondition(afterReopen.transactions.count == 3)
        let targetId = afterReopen.transactions.first!.id
        _ = try reopened.updateDetail(LedgerTransactionDetail(
            id: targetId, categoryOverride: "FOOD_AND_DRINK", note: "Personal note", tags: ["reviewed"]
        ))
        let edited = try reopened.activity(accountId: id, offset: 0).transactions.first { $0.id == targetId }
        precondition(edited?.category == "FOOD_AND_DRINK" && edited?.note == "Personal note" && edited?.tags == ["reviewed"])
        let unchangedBalance = try reopened.overview().cashBalance
        precondition(unchangedBalance == "95.7499")

        let legacy = try reopened.readWorkspace()
        precondition(legacy.revision == 0 && legacy.legacy!.contains("Personal note"))
        let copy = #"{"version":1,"tables":{"transactions":"[]"},"sync":"[]"}"#
        expectFailure { try reopened.commitWorkspace(revision: 0, payload: "truncated") }
        let original = try reopened.readWorkspace()
        precondition(original.legacy!.contains("Personal note"))
        let saved = try reopened.commitWorkspace(revision: 0, payload: copy)
        precondition(saved == 1)
        expectFailure { try reopened.commitWorkspace(revision: 0, payload: copy) }
        expectFailure { try reopened.commitWorkspace(revision: 1, payload: #"{"version":2}"#) }
        let verified = try LedgerStore(path: path).readWorkspace()
        precondition(verified.revision == 1 && verified.payload == copy)
        try reopened.resetWorkspace()
        let erased = try LedgerStore(path: path).readWorkspace()
        precondition(erased.revision == 0 && !erased.legacy!.contains("Personal note"))

        // An app downgrade must refuse a newer schema without rewriting its data.
        execute(path: path, sql: "PRAGMA user_version = 99")
        expectFailure { try LedgerStore(path: path) }
        try runBankSync()
        try runInvestmentSync()
        print("iOS SQLite ledger passed persistence, import replay, bank and investment sync, net worth, and migration checks.")
    }

    static func runInvestmentSync() throws {
        let store = try LedgerStore(path: ":memory:")
        let id = UUID().uuidString
        let account = InvestmentSyncBatch.Account(id: id, name: "Brokerage", subtype: "ira", balance: "1234.56", currency: "USD")
        let security = InvestmentSyncBatch.Security(id: "fund", name: "Fixture Fund", tickerSymbol: "FUND", type: "etf",
                                                   currency: "USD", closePrice: nil, isCashEquivalent: false)
        let holding = InvestmentSyncBatch.Holding(id: security.id, accountId: id, security: security, quantity: "2.125",
                                                  institutionPrice: "100", priceDate: nil, value: "212.50", costBasis: "200",
                                                  currency: "USD", taxLots: [.init(acquired: nil, quantity: "2.125", basis: "200", value: nil, short: false)])
        func activity(id key: String, date: String) -> InvestmentSyncBatch.Transaction {
            .init(id: key, accountId: id, security: security, type: "buy", subtype: nil, quantity: "2.125",
                  amount: "200", price: nil, fees: nil, date: date, name: "Fixture trade", currency: "USD")
        }
        let initial = InvestmentSyncBatch(account: account, holdings: [holding], history: .init(
            start: "2025-01-01", end: "2026-01-31", transactions: [
                activity(id: "older", date: "2025-12-15"), activity(id: "recent", date: "2026-01-30")
            ]
        ))
        try store.applyInvestmentSync(initial, accountId: id, expectedThrough: nil)
        let portfolio = try store.portfolio()
        precondition(portfolio.holdings.first?.taxLots.first?.quantity == "2.125")
        let pending = InvestmentSyncBatch(account: account, holdings: [holding], history: nil)
        try store.applyInvestmentSync(pending, accountId: id, expectedThrough: "2026-01-31")
        let afterPending = try store.investmentActivity(accountId: id, offset: 0)
        precondition(afterPending.transactions.count == 2)
        let refreshed = InvestmentSyncBatch(account: account, holdings: [], history: .init(
            start: "2026-01-01", end: "2026-02-01", transactions: []
        ))
        try store.applyInvestmentSync(refreshed, accountId: id, expectedThrough: "2026-01-31")
        let after = try store.investmentActivity(accountId: id, offset: 0)
        let noHoldings = try store.portfolio().holdings.isEmpty
        precondition(noHoldings && after.transactions.map(\.id) == ["older"])
        expectFailure { try store.applyInvestmentSync(initial, accountId: id, expectedThrough: nil) }

        let net = try store.saveManualAsset(.init(id: nil, name: "Car loan", kind: "liability", category: "loan",
                                                  currentValue: "200.05", notes: "Fixture"))
        precondition(net.assets == "1234.56" && net.netWorth == "1034.51" && net.manual.count == 1)
        let edited = try store.saveManualAsset(.init(id: net.manual[0].id, name: "Car loan", kind: "liability", category: "loan",
                                                     currentValue: "150.05", notes: nil))
        precondition(edited.netWorth == "1084.51" && edited.manual.count == 1)
        let restored = try store.removeManualAsset(id: edited.manual[0].id)
        precondition(restored.netWorth == "1234.56" && restored.manual.isEmpty)
    }

    static func runBankSync() throws {
        let store = try LedgerStore(path: ":memory:")
        let id = UUID().uuidString
        let account = BankSyncBatch.Account(id: id, name: "Bank", type: "depository", balance: "1.2345e2")
        func bankEntry(_ id: String, pendingId: String? = nil, pending: Bool = false, amount: String) -> BankSyncBatch.Entry {
            .init(id: id, pendingId: pendingId, amount: amount, currency: "USD", pending: pending, name: "Coffee",
                  merchant: nil, date: "2026-01-01", authorizedDate: nil, time: nil, category: "FOOD_AND_DRINK",
                  detailedCategory: nil)
        }
        let initial = BankSyncBatch(account: account, cursor: "first", startingCursor: nil, historyPending: false,
                                    removed: [], transactions: [bankEntry("pending", pending: true, amount: "3")])
        let opened = try store.applyBankSync(initial, accountId: id)
        precondition(opened.cashBalance == "123.45" && opened.transactions.first?.pending == true)
        let pendingFlow = try store.cashFlow(month: "2026-01")
        precondition(pendingFlow.net == "0" && pendingFlow.categories.isEmpty)
        let pending = opened.transactions[0]
        _ = try store.updateDetail(.init(id: pending.id, categoryOverride: "OTHER", note: "Keep this", tags: ["fixture"]))
        let posted = BankSyncBatch(account: account, cursor: "second", startingCursor: "first", historyPending: false,
                                   removed: ["pending"], transactions: [bankEntry("posted", pendingId: "pending", amount: "3.25")])
        let settled = try store.applyBankSync(posted, accountId: id)
        precondition(settled.transactions.count == 1 && settled.transactions.first?.id == pending.id)
        precondition(settled.transactions.first?.pending == false && settled.transactions.first?.note == "Keep this")
        precondition(settled.transactions.first?.amount == "3.25" && settled.cashBalance == "123.45")
        let postedFlow = try store.cashFlow(month: "2026-01")
        precondition(postedFlow.income == "0" && postedFlow.outflow == "3.25" && postedFlow.net == "-3.25")
        precondition(postedFlow.categories.first?.category == "OTHER")
        _ = try store.updateDetail(.init(id: pending.id, categoryOverride: "TRANSFER_OUT", note: "Keep this", tags: []))
        let transferFlow = try store.cashFlow(month: "2026-01")
        precondition(transferFlow.outflow == "0" && transferFlow.categories.isEmpty)
        let budget = try store.saveBudget(.init(category: "FOOD_AND_DRINK", monthlyLimit: "100.00"), month: "2026-01")
        precondition(budget.budgets.first?.monthlyLimit == "100" && budget.cashFlow.outflow == "0")
        _ = try store.updateDetail(.init(id: pending.id, categoryOverride: nil, note: "Keep this", tags: []))
        let budgetWithSpend = try store.budgets(month: "2026-01")
        precondition(budgetWithSpend.cashFlow.categories.first?.amount == "3.25")
        let nextMonth = try store.budgets(month: "2026-02")
        precondition(nextMonth.budgets.count == 1 && nextMonth.cashFlow.categories.isEmpty)
        let noBudget = try store.removeBudget(category: "FOOD_AND_DRINK", month: "2026-01")
        precondition(noBudget.budgets.isEmpty)
        expectFailure { try store.applyBankSync(posted, accountId: id) }
        let malformed = BankSyncBatch(account: account, cursor: "third", startingCursor: "second", historyPending: false,
                                      removed: ["posted"], transactions: [bankEntry("next", amount: "oops")])
        expectFailure { try store.applyBankSync(malformed, accountId: id) }
        let cursor = try store.bankCursor(accountId: id)
        let unchanged = try store.overview()
        precondition(cursor == "second" && unchanged.transactions.first?.id == pending.id)
        let deletion = BankSyncBatch(account: account, cursor: "third", startingCursor: "second", historyPending: false,
                                     removed: ["posted"], transactions: [])
        let deleted = try store.applyBankSync(deletion, accountId: id)
        precondition(deleted.transactions.isEmpty)
    }

    static func execute(path: String, sql: String) {
        var handle: OpaquePointer?
        precondition(sqlite3_open(path, &handle) == SQLITE_OK)
        precondition(sqlite3_exec(handle, sql, nil, nil, nil) == SQLITE_OK)
        sqlite3_close(handle)
    }

    static func runLedger(path: String) throws -> String {
        let store = try LedgerStore(path: path)
        let empty = try store.overview()
        precondition(empty.accounts.isEmpty && empty.transactions.isEmpty && empty.cashBalance == "0")

        let initial = try store.addAccount(name: "  Checking  ", openingUnits: 1_000_000)
        let account = initial.accounts[0]
        precondition(account.name == "Checking" && account.currentBalance == "100")
        let expense = try store.addTransaction(
            accountId: account.id, name: "Coffee", date: "2024-02-29", amountUnits: 42_500
        )
        precondition(expense.cashBalance == "95.75" && expense.transactions[0].amount == "4.25")

        expectFailure {
            try store.addTransaction(accountId: UUID().uuidString, name: "Unknown", date: "2024-02-29", amountUnits: 1)
        }
        expectFailure {
            try store.addTransaction(accountId: account.id, name: "Invalid", date: "2023-02-29", amountUnits: 1)
        }

        let first = entry(digest: "a", units: "125001")
        let second = entry(digest: "b", units: "-125000")
        let input = LedgerImport(accountId: account.id, entries: [first, second])
        let preview = try store.previewImport(input)
        precondition(preview.added == 2 && preview.duplicates == 0)
        let imported = try store.applyImport(input)
        precondition(imported.counts.added == 2 && imported.overview.cashBalance == "95.7499")

        let merged = try store.applyImport(input)
        precondition(merged.counts.duplicates == 2 && merged.counts.added == 0)
        precondition(merged.overview.transactions.count == 3)

        expectFailure {
            try store.applyImport(LedgerImport(accountId: account.id, entries: [
                entry(digest: "c", units: "100"), entry(digest: "d", units: "invalid")
            ]))
        }
        // All rows pass validation, then SUM overflows after the inserts. The
        // transaction must roll back the entire batch, including the first row.
        let overflowing = (0..<100).map { entry(digest: "e", units: "99999999999999999", occurrence: $0) }
        expectFailure { try store.applyImport(LedgerImport(accountId: account.id, entries: overflowing)) }
        let unchanged = try store.overview()
        precondition(unchanged.transactions.count == 3 && unchanged.cashBalance == "95.7499")

        let sample = try LedgerStore(path: ":memory:")
        let isolated = try sample.overview()
        precondition(isolated.accounts.isEmpty)

        return account.id
    }

    static func entry(digest: String, units: String, occurrence: Int = 0) -> LedgerImport.Entry {
        LedgerImport.Entry(
            key: "import:" + String(repeating: digest, count: 64) + ":\(occurrence)",
            name: "Example posting", date: "2024-03-01", authorizedDate: nil,
            time: nil, category: nil, amountUnits: units
        )
    }

    static func expectFailure<T>(_ action: () throws -> T) {
        do {
            _ = try action()
            fatalError("Expected a ledger error")
        } catch {
            precondition(error is LedgerError)
        }
    }
}
