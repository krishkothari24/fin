import Foundation
import SQLite3

struct LedgerAccount: Encodable {
    let id: String
    let name: String
    let currentBalance: String?
    let source: String
    let type: String
    let currency = "USD"
}

struct LedgerTransaction: Encodable {
    let id: String
    let accountId: String
    let name: String
    let date: String
    let amount: String
    let category: String?
    let categoryOverride: String?
    let note: String?
    let tags: [String]
    let currency: String?
    let pending: Bool
}

struct LedgerTransactionDetail: Decodable {
    let id: String
    let categoryOverride: String?
    let note: String?
    let tags: [String]
}

struct LedgerTransactionPage: Encodable {
    let transactions: [LedgerTransaction]
    let hasMore: Bool
}

struct LedgerOverview: Encodable {
    let accounts: [LedgerAccount]
    let transactions: [LedgerTransaction]
    let cashBalance: String
}

struct LedgerCashFlow: Encodable {
    struct Category: Encodable {
        let category: String
        let amount: String
    }

    let month: String
    let income: String
    let outflow: String
    let net: String
    let categories: [Category]
}

struct LedgerImport: Decodable {
    struct Entry: Decodable {
        let key: String
        let name: String
        let date: String
        let authorizedDate: String?
        let time: String?
        let category: String?
        let amountUnits: String
    }

    let accountId: String
    let entries: [Entry]
}

struct LedgerImportPreview: Encodable {
    let added: Int
    let duplicates: Int
}

struct LedgerImportResult: Encodable {
    let overview: LedgerOverview
    let counts: LedgerImportPreview
}

enum LedgerError: Error {
    case invalidInput
    case unavailable
}

/// Stores amounts as exact integers in ten-thousandths of a dollar, matching
/// the existing ledger's four decimal places. Positive activity is money out.
final class LedgerStore {
    static let maximumEntry: Int64 = 9_999_999_999_900
    private let db: OpaquePointer
    private static let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    init(path: String, openFlags: Int32 = 0) throws {
        var handle: OpaquePointer?
        let result = sqlite3_open_v2(
            path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | openFlags, nil
        )
        guard result == SQLITE_OK, let handle else {
            sqlite3_close(handle)
            throw LedgerError.unavailable
        }
        db = handle
        try execute("PRAGMA foreign_keys = ON")
        try execute("PRAGMA synchronous = FULL")
        try execute("PRAGMA secure_delete = ON")
        try migrate()
    }

    deinit {
        sqlite3_close(db)
    }

    private func migrate() throws {
        try write {
            let version = try query("PRAGMA user_version") { sqlite3_column_int($0, 0) }.first ?? -1
            switch version {
            case 0:
                try execute("""
                    CREATE TABLE accounts (
                        id TEXT PRIMARY KEY NOT NULL,
                        name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
                        opening_units INTEGER NOT NULL
                    ) STRICT;
                    CREATE TABLE transactions (
                        id TEXT PRIMARY KEY NOT NULL,
                        account_id TEXT NOT NULL REFERENCES accounts(id),
                        name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 240),
                        date TEXT NOT NULL,
                        amount_units INTEGER NOT NULL,
                        import_key TEXT,
                        authorized_date TEXT,
                        purchase_time TEXT,
                        category TEXT,
                        UNIQUE(account_id, import_key)
                    ) STRICT;
                    CREATE INDEX transactions_account_date ON transactions(account_id, date);
                    CREATE INDEX transactions_recent ON transactions(date DESC, id DESC);
                    PRAGMA user_version = 1;
                    """)
            case 1...6:
                break
            case 7:
                return
            default:
                throw LedgerError.unavailable
            }
            if version < 2 {
                try execute("""
                CREATE TABLE transaction_details (
                    transaction_id TEXT PRIMARY KEY NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
                    category_override TEXT,
                    note TEXT,
                    tags TEXT NOT NULL
                ) STRICT;
                PRAGMA user_version = 2;
                """)
            }
            if version < 3 {
                try execute("""
                    CREATE TABLE bank_accounts (
                        account_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id),
                        bank_type TEXT NOT NULL CHECK (bank_type IN ('depository', 'credit')),
                        balance_units INTEGER,
                        sync_cursor TEXT NOT NULL
                    ) STRICT;
                    ALTER TABLE transactions ADD COLUMN provider_id TEXT;
                    ALTER TABLE transactions ADD COLUMN currency TEXT DEFAULT 'USD';
                    ALTER TABLE transactions ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
                    ALTER TABLE transactions ADD COLUMN merchant TEXT;
                    ALTER TABLE transactions ADD COLUMN category_detailed TEXT;
                    CREATE UNIQUE INDEX transactions_provider ON transactions(account_id, provider_id);
                    PRAGMA user_version = 3;
                    """)
            }
            if version < 4 {
                try execute("""
                    CREATE TABLE investment_accounts (
                        id TEXT PRIMARY KEY NOT NULL,
                        name TEXT NOT NULL,
                        payload TEXT NOT NULL,
                        history_through TEXT
                    ) STRICT;
                    CREATE TABLE investment_holdings (
                        account_id TEXT NOT NULL REFERENCES investment_accounts(id) ON DELETE CASCADE,
                        id TEXT NOT NULL,
                        payload TEXT NOT NULL,
                        PRIMARY KEY (account_id, id)
                    ) STRICT;
                    CREATE TABLE investment_activity (
                        account_id TEXT NOT NULL REFERENCES investment_accounts(id) ON DELETE CASCADE,
                        id TEXT NOT NULL,
                        date TEXT NOT NULL,
                        payload TEXT NOT NULL,
                        PRIMARY KEY (account_id, id)
                    ) STRICT;
                    CREATE INDEX investment_activity_date ON investment_activity(date DESC, account_id, id);
                    CREATE INDEX investment_activity_account_date ON investment_activity(account_id, date DESC, id);
                    PRAGMA user_version = 4;
                    """)
            }
            if version < 5 {
                try execute("""
                    CREATE TABLE manual_assets (
                        id TEXT PRIMARY KEY NOT NULL,
                        name TEXT NOT NULL,
                        kind TEXT NOT NULL CHECK (kind IN ('asset', 'liability')),
                        category TEXT NOT NULL,
                        value_units INTEGER NOT NULL CHECK (value_units >= 0),
                        notes TEXT
                    ) STRICT;
                    PRAGMA user_version = 5;
                    """)
            }
            if version < 6 {
            try execute("""
                CREATE TABLE monthly_budgets (
                    category TEXT PRIMARY KEY NOT NULL,
                    limit_units INTEGER NOT NULL CHECK (limit_units > 0)
                ) STRICT;
                PRAGMA user_version = 6;
                """)
            }
            try execute("""
                CREATE TABLE workspace (
                    id INTEGER PRIMARY KEY CHECK(id=1),
                    revision INTEGER NOT NULL CHECK(revision > 0),
                    payload TEXT NOT NULL CHECK(json_valid(payload) AND json_extract(payload,'$.version') IS 1)
                ) STRICT;
                PRAGMA user_version = 7;
                """)
        }
    }

    func overview() throws -> LedgerOverview {
        let accounts = try query("""
            SELECT a.id, a.name,
                   CASE WHEN b.account_id IS NOT NULL THEN b.balance_units ELSE a.opening_units - COALESCE((
                       SELECT SUM(amount_units) FROM transactions WHERE account_id = a.id
                   ), 0) END, b.bank_type
            FROM accounts a LEFT JOIN bank_accounts b ON b.account_id = a.id
            ORDER BY a.name COLLATE NOCASE, a.id
            """) { row in
            let valueType = sqlite3_column_type(row, 2)
            guard valueType == SQLITE_NULL || valueType == SQLITE_INTEGER else { throw LedgerError.unavailable }
            return (
                id: Self.text(row, 0), name: Self.text(row, 1),
                units: valueType == SQLITE_NULL ? nil : sqlite3_column_int64(row, 2),
                bankType: Self.optionalText(row, 3)
            )
        }
        let cashUnits = try accounts.reduce(Int64(0)) { total, account in
            let (result, overflow) = total.addingReportingOverflow(account.bankType == "credit" ? 0 : (account.units ?? 0))
            guard !overflow else { throw LedgerError.unavailable }
            return result
        }
        return LedgerOverview(
            accounts: accounts.map {
                LedgerAccount(
                    id: $0.id, name: $0.name, currentBalance: $0.units.map(Self.amount),
                    source: $0.bankType == nil ? "manual" : "plaid", type: $0.bankType ?? "depository"
                )
            },
            transactions: try activity(offset: 0).transactions,
            cashBalance: Self.amount(cashUnits)
        )
    }

    func activity(accountId: String? = nil, offset: Int) throws -> LedgerTransactionPage {
        guard offset >= 0, accountId.map({ UUID(uuidString: $0) != nil }) ?? true else {
            throw LedgerError.invalidInput
        }
        let filter = accountId == nil ? "" : "WHERE t.account_id = ?"
        let rows = try query("""
            SELECT t.id, t.account_id, t.name, t.date, t.amount_units,
                   COALESCE(d.category_override, t.category), d.category_override, d.note, COALESCE(d.tags, '[]'),
                   t.currency, t.pending
            FROM transactions t LEFT JOIN transaction_details d ON d.transaction_id = t.id
            \(filter) ORDER BY t.date DESC, t.id DESC LIMIT 26 OFFSET ?
            """, bind: { row in
                if let accountId { try Self.bind(accountId, to: row, at: 1) }
                try Self.check(sqlite3_bind_int64(row, accountId == nil ? 1 : 2, Int64(offset)))
            }) { row in
                LedgerTransaction(
                    id: Self.text(row, 0), accountId: Self.text(row, 1), name: Self.text(row, 2),
                    date: Self.text(row, 3), amount: Self.amount(sqlite3_column_int64(row, 4)),
                    category: Self.optionalText(row, 5), categoryOverride: Self.optionalText(row, 6),
                    note: Self.optionalText(row, 7),
                    tags: try JSONDecoder().decode([String].self, from: Data(Self.text(row, 8).utf8)),
                    currency: Self.optionalText(row, 9), pending: sqlite3_column_int(row, 10) != 0
                )
            }
        return LedgerTransactionPage(transactions: Array(rows.prefix(25)), hasMore: rows.count > 25)
    }

    func cashFlow(month: String) throws -> LedgerCashFlow {
        guard Self.validDate(month + "-01") else { throw LedgerError.invalidInput }
        // The Mac report counts signed expense credits and income reversals,
        // excluding transfers, pending activity, and entries outside USD.
        let groups = try query("""
            WITH lines AS (
                SELECT t.amount_units AS units, COALESCE(b.bank_type, 'depository') AS account_type,
                    COALESCE(d.category_override,
                        CASE WHEN t.category_detailed IN ('LOAN_PAYMENTS_CREDIT_CARD_PAYMENT','LOAN_PAYMENTS_CREDIT_CARD_PAYMENTS')
                             THEN 'TRANSFER_OUT' ELSE t.category END, 'UNCATEGORIZED') AS category
                FROM transactions t LEFT JOIN transaction_details d ON d.transaction_id = t.id
                LEFT JOIN bank_accounts b ON b.account_id = t.account_id
                WHERE t.date >= ? AND t.date <= ? AND t.currency = 'USD' AND t.pending = 0
            ), classified AS (
                SELECT category, units, CASE
                    WHEN category = 'INCOME' OR (category IN ('UNCATEGORIZED','OTHER') AND units < 0 AND account_type = 'depository')
                    THEN 'income' ELSE 'expense' END AS kind
                FROM lines WHERE category NOT IN ('TRANSFER_IN','TRANSFER_OUT','CREDIT_CARD_PAYMENT')
            )
            SELECT kind, category, SUM(units) AS total FROM classified GROUP BY kind, category ORDER BY total DESC, category
            """, bind: { row in
                try Self.bind(month + "-01", to: row, at: 1)
                try Self.bind(month + "-31", to: row, at: 2)
            }) { row in
                (kind: Self.text(row, 0), category: Self.text(row, 1), total: Decimal(sqlite3_column_int64(row, 2)))
            }
        let income = groups.filter { $0.kind == "income" }.reduce(Decimal(0)) { $0 - $1.total }
        let expenseGroups = groups.filter { $0.kind == "expense" && $0.total != 0 }
        let outflow = expenseGroups.reduce(Decimal(0)) { $0 + $1.total }
        func displayAmount(_ units: Decimal) -> String {
            NSDecimalNumber(decimal: units / 10_000).stringValue
        }
        return LedgerCashFlow(
            month: month, income: displayAmount(income), outflow: displayAmount(outflow),
            net: displayAmount(income - outflow),
            categories: expenseGroups.map { .init(category: $0.category, amount: displayAmount($0.total)) }
        )
    }

    func updateDetail(_ detail: LedgerTransactionDetail) throws -> LedgerOverview {
        guard UUID(uuidString: detail.id) != nil,
              detail.categoryOverride.map({
                  $0.range(of: #"^[A-Z][A-Z_]{0,99}$"#, options: .regularExpression) != nil
              }) ?? true,
              detail.note.map({ $0.utf16.count <= 2_000 && !$0.utf16.contains(0) }) ?? true,
              detail.tags.count <= 20,
              detail.tags.allSatisfy({ !$0.isEmpty && $0.utf16.count <= 30 && !$0.utf16.contains(0) }) else {
            throw LedgerError.invalidInput
        }
        let tags = String(decoding: try JSONEncoder().encode(detail.tags), as: UTF8.self)
        return try write {
            try query("""
                INSERT INTO transaction_details (transaction_id, category_override, note, tags)
                VALUES (?, ?, ?, ?) ON CONFLICT(transaction_id) DO UPDATE SET
                    category_override = excluded.category_override, note = excluded.note, tags = excluded.tags
                """, bind: { row in
                try Self.bind(detail.id, to: row, at: 1)
                try Self.bind(detail.categoryOverride, to: row, at: 2)
                try Self.bind(detail.note, to: row, at: 3)
                try Self.bind(tags, to: row, at: 4)
            }) { _ in }
            return try overview()
        }
    }

    func addAccount(name: String, openingUnits: Int64) throws -> LedgerOverview {
        let name = try Self.validName(name)
        guard (-Self.maximumEntry...Self.maximumEntry).contains(openingUnits) else {
            throw LedgerError.invalidInput
        }
        return try write {
            try query("INSERT INTO accounts (id, name, opening_units) VALUES (?, ?, ?)", bind: { row in
                try Self.bind(UUID().uuidString, to: row, at: 1)
                try Self.bind(name, to: row, at: 2)
                try Self.check(sqlite3_bind_int64(row, 3, openingUnits))
            }) { _ in }
            return try overview()
        }
    }

    func addTransaction(accountId: String, name: String, date: String, amountUnits: Int64) throws -> LedgerOverview {
        let name = try Self.validName(name)
        guard try isManualAccount(accountId), Self.validDate(date), amountUnits != 0,
              (-Self.maximumEntry...Self.maximumEntry).contains(amountUnits) else {
            throw LedgerError.invalidInput
        }
        return try write {
            try query("""
                INSERT INTO transactions (id, account_id, name, date, amount_units) VALUES (?, ?, ?, ?, ?)
                """, bind: { row in
                try Self.bind(UUID().uuidString, to: row, at: 1)
                try Self.bind(accountId, to: row, at: 2)
                try Self.bind(name, to: row, at: 3)
                try Self.bind(date, to: row, at: 4)
                try Self.check(sqlite3_bind_int64(row, 5, amountUnits))
            }) { _ in }
            return try overview()
        }
    }

    func previewImport(_ input: LedgerImport) throws -> LedgerImportPreview {
        try validateImport(input)
        var duplicates = 0
        for entry in input.entries {
            let existing = try query("SELECT 1 FROM transactions WHERE account_id = ? AND import_key = ?", bind: { row in
                try Self.bind(input.accountId, to: row, at: 1)
                try Self.bind(entry.key, to: row, at: 2)
            }) { sqlite3_column_int($0, 0) }
            if !existing.isEmpty { duplicates += 1 }
        }
        return LedgerImportPreview(added: input.entries.count - duplicates, duplicates: duplicates)
    }

    func applyImport(_ input: LedgerImport) throws -> LedgerImportResult {
        try validateImport(input)
        return try write {
            var added = 0
            for entry in input.entries {
                guard let units = Int64(entry.amountUnits) else { throw LedgerError.invalidInput }
                try query("""
                    INSERT INTO transactions (
                        id, account_id, name, date, amount_units, import_key, authorized_date, purchase_time, category
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(account_id, import_key) DO NOTHING
                    """, bind: { row in
                    try Self.bind(UUID().uuidString, to: row, at: 1)
                    try Self.bind(input.accountId, to: row, at: 2)
                    try Self.bind(entry.name, to: row, at: 3)
                    try Self.bind(entry.date, to: row, at: 4)
                    try Self.check(sqlite3_bind_int64(row, 5, units))
                    try Self.bind(entry.key, to: row, at: 6)
                    try Self.bind(entry.authorizedDate, to: row, at: 7)
                    try Self.bind(entry.time, to: row, at: 8)
                    try Self.bind(entry.category, to: row, at: 9)
                }) { _ in }
                added += Int(sqlite3_changes(db))
            }
            return LedgerImportResult(
                overview: try overview(),
                counts: LedgerImportPreview(added: added, duplicates: input.entries.count - added)
            )
        }
    }

    private func isManualAccount(_ id: String) throws -> Bool {
        try !query("""
            SELECT 1 FROM accounts a WHERE a.id = ? AND
            NOT EXISTS (SELECT 1 FROM bank_accounts b WHERE b.account_id = a.id)
            """, bind: { row in
            try Self.bind(id, to: row, at: 1)
        }) { sqlite3_column_int($0, 0) }.isEmpty
    }

    func bankCursor(accountId: String) throws -> String? {
        try query("SELECT sync_cursor FROM bank_accounts WHERE account_id = ?", bind: { row in
            try Self.bind(accountId, to: row, at: 1)
        }) { Self.text($0, 0) }.first
    }

    /// One SQLite transaction covers the account, each change, and the cursor.
    /// A stale or interrupted batch can safely be fetched again.
    func applyBankSync(_ batch: BankSyncBatch, accountId: String) throws -> LedgerOverview {
        guard UUID(uuidString: accountId) != nil, accountId == batch.account.id,
              ["depository", "credit"].contains(batch.account.type),
              !batch.cursor.isEmpty, batch.cursor.utf8.count <= 2048 else { throw LedgerError.invalidInput }
        let name = try Self.validName(batch.account.name)
        let balance = try batch.account.balance.map(Self.bankUnits)
        let removed = Set(batch.removed)
        let formatter = Self.dateFormatter()
        return try write {
            guard try bankCursor(accountId: accountId) == batch.startingCursor else {
                throw LedgerError.invalidInput
            }
            guard try !isManualAccount(accountId) else { throw LedgerError.invalidInput }
            try query("""
                INSERT INTO accounts (id, name, opening_units) VALUES (?, ?, 0)
                ON CONFLICT(id) DO UPDATE SET name = excluded.name
                """, bind: { row in
                    try Self.bind(accountId, to: row, at: 1)
                    try Self.bind(name, to: row, at: 2)
                }) { _ in }
            for entry in batch.transactions {
                guard !entry.id.isEmpty, entry.id.utf8.count <= 512, !removed.contains(entry.id),
                      Self.validDate(entry.date, formatter: formatter),
                      entry.authorizedDate.map({ Self.validDate($0, formatter: formatter) }) ?? true else {
                    throw LedgerError.invalidInput
                }
                let activityName = try Self.validName(entry.name, max: 240)
                let units = try Self.bankUnits(entry.amount)
                if let pendingId = entry.pendingId, !entry.pending, removed.contains(pendingId) {
                    try query("""
                        UPDATE transactions SET provider_id = ?
                        WHERE account_id = ? AND provider_id = ? AND pending = 1
                          AND NOT EXISTS (SELECT 1 FROM transactions WHERE account_id = ? AND provider_id = ?)
                        """, bind: { row in
                            try Self.bind(entry.id, to: row, at: 1)
                            try Self.bind(accountId, to: row, at: 2)
                            try Self.bind(pendingId, to: row, at: 3)
                            try Self.bind(accountId, to: row, at: 4)
                            try Self.bind(entry.id, to: row, at: 5)
                        }) { _ in }
                }
                try query("""
                    INSERT INTO transactions (
                        id, account_id, provider_id, name, date, amount_units, currency, pending,
                        merchant, authorized_date, purchase_time, category, category_detailed
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(account_id, provider_id) DO UPDATE SET
                        name = excluded.name, date = excluded.date, amount_units = excluded.amount_units,
                        currency = excluded.currency, pending = excluded.pending, merchant = excluded.merchant,
                        authorized_date = excluded.authorized_date, purchase_time = excluded.purchase_time,
                        category = excluded.category, category_detailed = excluded.category_detailed
                    """, bind: { row in
                        try Self.bind(UUID().uuidString, to: row, at: 1)
                        try Self.bind(accountId, to: row, at: 2)
                        try Self.bind(entry.id, to: row, at: 3)
                        try Self.bind(activityName, to: row, at: 4)
                        try Self.bind(entry.date, to: row, at: 5)
                        try Self.check(sqlite3_bind_int64(row, 6, units))
                        try Self.bind(entry.currency, to: row, at: 7)
                        try Self.check(sqlite3_bind_int(row, 8, entry.pending ? 1 : 0))
                        try Self.bind(entry.merchant, to: row, at: 9)
                        try Self.bind(entry.authorizedDate, to: row, at: 10)
                        try Self.bind(entry.time, to: row, at: 11)
                        try Self.bind(entry.category, to: row, at: 12)
                        try Self.bind(entry.detailedCategory, to: row, at: 13)
                    }) { _ in }
            }
            for id in removed {
                try query("DELETE FROM transactions WHERE account_id = ? AND provider_id = ?", bind: { row in
                    try Self.bind(accountId, to: row, at: 1)
                    try Self.bind(id, to: row, at: 2)
                }) { _ in }
            }
            try query("""
                INSERT INTO bank_accounts (account_id, bank_type, balance_units, sync_cursor) VALUES (?, ?, ?, ?)
                ON CONFLICT(account_id) DO UPDATE SET bank_type = excluded.bank_type,
                    balance_units = COALESCE(excluded.balance_units, bank_accounts.balance_units),
                    sync_cursor = excluded.sync_cursor
                """, bind: { row in
                    try Self.bind(accountId, to: row, at: 1)
                    try Self.bind(batch.account.type, to: row, at: 2)
                    if let balance { try Self.check(sqlite3_bind_int64(row, 3, balance)) }
                    else { try Self.check(sqlite3_bind_null(row, 3)) }
                    try Self.bind(batch.cursor, to: row, at: 4)
                }) { _ in }
            return try overview()
        }
    }

    private static func bankUnits(_ amount: String) throws -> Int64 {
        guard amount.range(of: #"^-?[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$"#, options: .regularExpression) != nil,
              let decimal = Decimal(string: amount, locale: Locale(identifier: "en_US_POSIX")) else {
            throw LedgerError.invalidInput
        }
        var scaled = decimal * 10_000
        var rounded = Decimal()
        NSDecimalRound(&rounded, &scaled, 0, .plain)
        guard let units = Int64(NSDecimalNumber(decimal: rounded).stringValue) else { throw LedgerError.invalidInput }
        return units
    }

    private func validateImport(_ input: LedgerImport) throws {
        guard UUID(uuidString: input.accountId) != nil, (1...5_000).contains(input.entries.count),
              Set(input.entries.map(\.key)).count == input.entries.count else {
            throw LedgerError.invalidInput
        }
        guard try isManualAccount(input.accountId) else { throw LedgerError.invalidInput }
        let formatter = Self.dateFormatter()
        for entry in input.entries {
            guard entry.key.range(of: #"^import:[0-9a-f]{64}:[0-9]{1,4}$"#, options: .regularExpression) != nil,
                  entry.name == (try? Self.validName(entry.name, max: 240)),
                  Self.validDate(entry.date, formatter: formatter),
                  entry.authorizedDate.map({ Self.validDate($0, formatter: formatter) }) ?? true,
                  let amount = Int64(entry.amountUnits),
                  (-99_999_999_999_999_999...99_999_999_999_999_999).contains(amount) else {
                throw LedgerError.invalidInput
            }
        }
    }

    private func write<T>(_ body: () throws -> T) throws -> T {
        try execute("BEGIN IMMEDIATE")
        do {
            let value = try body()
            try execute("COMMIT")
            return value
        } catch {
            try? execute("ROLLBACK")
            throw error
        }
    }

    private func execute(_ sql: String) throws {
        try Self.check(sqlite3_exec(db, sql, nil, nil, nil))
    }

    @discardableResult
    private func query<T>(
        _ sql: String, bind: (OpaquePointer) throws -> Void = { _ in },
        read: (OpaquePointer) throws -> T
    ) throws -> [T] {
        var statement: OpaquePointer?
        let prepared = sqlite3_prepare_v2(db, sql, -1, &statement, nil)
        defer { sqlite3_finalize(statement) }
        try Self.check(prepared)
        guard let statement else { throw LedgerError.unavailable }
        try bind(statement)
        var rows = [T]()
        var result = sqlite3_step(statement)
        while result == SQLITE_ROW {
            rows.append(try read(statement))
            result = sqlite3_step(statement)
        }
        guard result == SQLITE_DONE else { throw LedgerError.unavailable }
        return rows
    }

    private static func check(_ result: Int32) throws {
        guard result == SQLITE_OK else { throw LedgerError.unavailable }
    }

    private static func bind(_ value: String?, to statement: OpaquePointer, at index: Int32) throws {
        guard let value else {
            try check(sqlite3_bind_null(statement, index))
            return
        }
        try check(sqlite3_bind_text(statement, index, value, -1, sqliteTransient))
    }

    private static func text(_ row: OpaquePointer, _ index: Int32) -> String {
        String(cString: sqlite3_column_text(row, index))
    }

    private static func optionalText(_ row: OpaquePointer, _ index: Int32) -> String? {
        sqlite3_column_type(row, index) == SQLITE_NULL ? nil : text(row, index)
    }

    private static func amount(_ units: Int64) -> String {
        NSDecimalNumber(decimal: Decimal(units) / 10_000).stringValue
    }

    private static func validName(_ name: String, max: Int = 120) throws -> String {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...max).contains(trimmed.utf16.count), !trimmed.utf16.contains(0) else {
            throw LedgerError.invalidInput
        }
        return trimmed
    }

    private static func dateFormatter() -> ISO8601DateFormatter {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withFullDate]
        return formatter
    }

    private static func validDate(_ date: String, formatter: ISO8601DateFormatter = dateFormatter()) -> Bool {
        guard date.range(of: #"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"#, options: .regularExpression) != nil else {
            return false
        }
        guard let parsed = formatter.date(from: date) else { return false }
        return !date.hasPrefix("0000") && formatter.string(from: parsed) == date
    }
}

extension LedgerStore {
    func investmentHistoryThrough(accountId: String) throws -> String? {
        let stored: [String?] = try query(
            "SELECT history_through FROM investment_accounts WHERE id = ?",
            bind: { try Self.bind(accountId, to: $0, at: 1) }
        ) { Self.optionalText($0, 0) }
        return stored.first ?? nil
    }

    func applyInvestmentSync(_ batch: InvestmentSyncBatch, accountId: String, expectedThrough: String?) throws {
        guard UUID(uuidString: accountId) != nil, batch.account.id == accountId, batch.account.currency == "USD",
              batch.holdings.allSatisfy({ $0.accountId == accountId && !$0.id.isEmpty && $0.security.id == $0.id }),
              Set(batch.holdings.map(\.id)).count == batch.holdings.count else {
            throw LedgerError.invalidInput
        }
        let name = try Self.validName(batch.account.name)
        let encoder = JSONEncoder()
        func encode<T: Encodable>(_ value: T) throws -> String {
            String(decoding: try encoder.encode(value), as: UTF8.self)
        }
        try write {
            guard try investmentHistoryThrough(accountId: accountId) == expectedThrough else {
                throw LedgerError.invalidInput
            }
            let nextThrough = try batch.history.map { history in
                let formatter = Self.dateFormatter()
                guard history.start <= history.end, Self.validDate(history.start, formatter: formatter),
                      Self.validDate(history.end, formatter: formatter),
                      expectedThrough.map({ $0 <= history.end }) ?? true,
                      Set(history.transactions.map(\.id)).count == history.transactions.count,
                      history.transactions.allSatisfy({
                          $0.accountId == accountId && !$0.id.isEmpty && $0.date >= history.start &&
                          $0.date <= history.end && Self.validDate($0.date, formatter: formatter)
                      }) else { throw LedgerError.invalidInput }
                return history.end
            }
            try query("""
                INSERT INTO investment_accounts (id, name, payload, history_through) VALUES (?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET name = excluded.name, payload = excluded.payload,
                    history_through = excluded.history_through
                """, bind: { row in
                    try Self.bind(accountId, to: row, at: 1)
                    try Self.bind(name, to: row, at: 2)
                    try Self.bind(encode(batch.account), to: row, at: 3)
                    try Self.bind(nextThrough ?? expectedThrough, to: row, at: 4)
                }) { _ in }
            try query(
                "DELETE FROM investment_holdings WHERE account_id = ?",
                bind: { try Self.bind(accountId, to: $0, at: 1) }
            ) { _ in }
            for holding in batch.holdings {
                try query("INSERT INTO investment_holdings (account_id, id, payload) VALUES (?, ?, ?)", bind: { row in
                    try Self.bind(accountId, to: row, at: 1)
                    try Self.bind(holding.id, to: row, at: 2)
                    try Self.bind(encode(holding), to: row, at: 3)
                }) { _ in }
            }
            if let history = batch.history {
                // The Mac reader verifies that it has every page for this window.
                // Replace only those dates, keeping older activity on the phone.
                try query("""
                    DELETE FROM investment_activity WHERE account_id = ? AND date BETWEEN ? AND ?
                    """, bind: { row in
                        try Self.bind(accountId, to: row, at: 1)
                        try Self.bind(history.start, to: row, at: 2)
                        try Self.bind(history.end, to: row, at: 3)
                    }) { _ in }
                for transaction in history.transactions {
                    try query("""
                        INSERT INTO investment_activity (account_id, id, date, payload) VALUES (?, ?, ?, ?)
                        ON CONFLICT(account_id, id) DO UPDATE SET date = excluded.date, payload = excluded.payload
                        """, bind: { row in
                            try Self.bind(accountId, to: row, at: 1)
                            try Self.bind(transaction.id, to: row, at: 2)
                            try Self.bind(transaction.date, to: row, at: 3)
                            try Self.bind(encode(transaction), to: row, at: 4)
                        }) { _ in }
                }
            }
        }
    }

    func portfolio() throws -> LedgerPortfolio {
        let decoder = JSONDecoder()
        let accounts = try portfolioAccounts()
        let holdings = try query("SELECT payload FROM investment_holdings ORDER BY account_id, id") { row in
            try decoder.decode(InvestmentSyncBatch.Holding.self, from: Data(Self.text(row, 0).utf8))
        }
        return LedgerPortfolio(accounts: accounts, holdings: holdings)
    }

    private func portfolioAccounts() throws -> [InvestmentSyncBatch.Account] {
        let decoder = JSONDecoder()
        return try query("SELECT payload FROM investment_accounts ORDER BY name COLLATE NOCASE, id") { row in
            try decoder.decode(InvestmentSyncBatch.Account.self, from: Data(Self.text(row, 0).utf8))
        }
    }

    func investmentActivity(accountId: String?, offset: Int) throws -> LedgerInvestmentActivity {
        guard offset >= 0, accountId.map({ UUID(uuidString: $0) != nil }) ?? true else {
            throw LedgerError.invalidInput
        }
        let decoder = JSONDecoder()
        let filter = accountId == nil ? "" : "WHERE account_id = ?"
        let activity = try query("""
            SELECT payload FROM investment_activity \(filter)
            ORDER BY date DESC, account_id, id LIMIT 26 OFFSET ?
            """, bind: { row in
                if let accountId { try Self.bind(accountId, to: row, at: 1) }
                try Self.check(sqlite3_bind_int64(row, accountId == nil ? 1 : 2, Int64(offset)))
            }) { row in
                try decoder.decode(InvestmentSyncBatch.Transaction.self, from: Data(Self.text(row, 0).utf8))
            }
        return LedgerInvestmentActivity(transactions: Array(activity.prefix(25)), hasMore: activity.count > 25)
    }
}

struct LedgerManualAsset: Encodable {
    let id: String
    let name: String
    let kind: String
    let category: String
    let currentValue: String
    let notes: String?
}

struct LedgerManualAssetInput: Decodable {
    let id: String?
    let name: String
    let kind: String
    let category: String
    let currentValue: String
    let notes: String?
}

struct LedgerNetWorth: Encodable {
    struct Balance: Encodable {
        let id: String
        let name: String
        let balance: String?
        let debt: Bool
    }

    let assets: String
    let liabilities: String
    let netWorth: String
    let balances: [Balance]
    let manual: [LedgerManualAsset]
}

extension LedgerStore {
    func netWorth() throws -> LedgerNetWorth {
        let ledger = try overview()
        let portfolio = try portfolioAccounts()
        let manual = try query("""
            SELECT id, name, kind, category, value_units, notes FROM manual_assets ORDER BY name COLLATE NOCASE, id
            """) { row in
                LedgerManualAsset(id: Self.text(row, 0), name: Self.text(row, 1), kind: Self.text(row, 2),
                                  category: Self.text(row, 3), currentValue: Self.amount(sqlite3_column_int64(row, 4)),
                                  notes: Self.optionalText(row, 5))
            }

        let balances = ledger.accounts.map {
            LedgerNetWorth.Balance(id: $0.id, name: $0.name, balance: $0.currentBalance, debt: $0.type == "credit")
        } + portfolio.map {
            LedgerNetWorth.Balance(id: $0.id, name: $0.name, balance: $0.balance, debt: false)
        }
        var assets = Decimal(0)
        var liabilities = Decimal(0)
        let amounts = balances.map { (value: $0.balance, debt: $0.debt) } +
            manual.map { (value: Optional($0.currentValue), debt: $0.kind == "liability") }
        for (value, debt) in amounts {
            guard let value else { continue }
            guard let amount = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX")) else {
                throw LedgerError.unavailable
            }
            if debt { liabilities += amount }
            else { assets += amount }
        }
        return LedgerNetWorth(
            assets: NSDecimalNumber(decimal: assets).stringValue,
            liabilities: NSDecimalNumber(decimal: liabilities).stringValue,
            netWorth: NSDecimalNumber(decimal: assets - liabilities).stringValue,
            balances: balances,
            manual: manual
        )
    }

    func saveManualAsset(_ input: LedgerManualAssetInput) throws -> LedgerNetWorth {
        let name = try Self.validName(input.name, max: 100)
        let categories = [
            "asset": ["real_estate", "vehicle", "cash", "crypto", "other_asset"],
            "liability": ["loan", "credit_debt", "other_liability"]
        ]
        guard input.id.map({ UUID(uuidString: $0) != nil }) ?? true,
              categories[input.kind]?.contains(input.category) == true,
              input.currentValue.range(of: #"^[0-9]{1,15}(?:\.[0-9]{1,2})?$"#, options: .regularExpression) != nil,
              input.notes.map({ $0.utf16.count <= 1_000 && !$0.utf16.contains(0) }) ?? true else {
            throw LedgerError.invalidInput
        }
        let units = try Self.bankUnits(input.currentValue)
        return try write {
            let sql = input.id == nil
                ? "INSERT INTO manual_assets (name, kind, category, value_units, notes, id) VALUES (?, ?, ?, ?, ?, ?)"
                : "UPDATE manual_assets SET name = ?, kind = ?, category = ?, value_units = ?, notes = ? WHERE id = ?"
            try query(sql, bind: { row in
                try Self.bind(name, to: row, at: 1)
                try Self.bind(input.kind, to: row, at: 2)
                try Self.bind(input.category, to: row, at: 3)
                try Self.check(sqlite3_bind_int64(row, 4, units))
                try Self.bind(input.notes, to: row, at: 5)
                try Self.bind(input.id ?? UUID().uuidString, to: row, at: 6)
            }) { _ in }
            guard sqlite3_changes(db) == 1 else { throw LedgerError.invalidInput }
            return try netWorth()
        }
    }

    func removeManualAsset(id: String) throws -> LedgerNetWorth {
        guard UUID(uuidString: id) != nil else { throw LedgerError.invalidInput }
        return try write {
            try query("DELETE FROM manual_assets WHERE id = ?", bind: { try Self.bind(id, to: $0, at: 1) }) { _ in }
            guard sqlite3_changes(db) == 1 else { throw LedgerError.invalidInput }
            return try netWorth()
        }
    }
}

struct LedgerBudget: Codable {
    let category: String
    let monthlyLimit: String
}

struct LedgerBudgets: Encodable {
    let budgets: [LedgerBudget]
    let cashFlow: LedgerCashFlow
}

extension LedgerStore {
    func budgets(month: String) throws -> LedgerBudgets {
        let rows = try query("SELECT category, limit_units FROM monthly_budgets ORDER BY category") {
            LedgerBudget(category: Self.text($0, 0), monthlyLimit: Self.amount(sqlite3_column_int64($0, 1)))
        }
        return LedgerBudgets(budgets: rows, cashFlow: try cashFlow(month: month))
    }

    func saveBudget(_ budget: LedgerBudget, month: String) throws -> LedgerBudgets {
        guard budget.category.range(of: #"^[A-Z][A-Z_]{0,99}$"#, options: .regularExpression) != nil,
              !["INCOME", "TRANSFER_IN", "TRANSFER_OUT", "CREDIT_CARD_PAYMENT"].contains(budget.category),
              budget.monthlyLimit.range(of: #"^[0-9]{1,15}(?:\.[0-9]{1,2})?$"#, options: .regularExpression) != nil else {
            throw LedgerError.invalidInput
        }
        let units = try Self.bankUnits(budget.monthlyLimit)
        guard units > 0 else { throw LedgerError.invalidInput }
        return try write {
            try query("""
                INSERT INTO monthly_budgets (category, limit_units) VALUES (?, ?)
                ON CONFLICT(category) DO UPDATE SET limit_units = excluded.limit_units
                """, bind: { row in
                    try Self.bind(budget.category, to: row, at: 1)
                    try Self.check(sqlite3_bind_int64(row, 2, units))
                }) { _ in }
            return try budgets(month: month)
        }
    }

    func removeBudget(category: String, month: String) throws -> LedgerBudgets {
        try write {
            try query("DELETE FROM monthly_budgets WHERE category = ?", bind: { row in
                try Self.bind(category, to: row, at: 1)
            }) { _ in }
            guard sqlite3_changes(db) == 1 else { throw LedgerError.invalidInput }
            return try budgets(month: month)
        }
    }
}

struct SavedWorkspace: Encodable {
    let revision: Int
    let payload: String?
    let legacy: String?
}

extension LedgerStore {
    // The in-memory projection uses the Mac schema. Commit its rows and the
    // phone's sync positions together. Reject stale writes from another view.
    func readWorkspace() throws -> SavedWorkspace {
        if let saved = try query("SELECT revision,payload FROM workspace WHERE id=1", read: {
            SavedWorkspace(revision: Int(sqlite3_column_int64($0, 0)), payload: Self.text($0, 1), legacy: nil)
        }).first { return saved }
        // Lift pre-v7 rows without converting any decimal through Double.
        let tables = ["accounts", "transactions", "transaction_details", "bank_accounts", "investment_accounts",
                      "investment_holdings", "investment_activity", "manual_assets", "monthly_budgets"]
        var legacy = [String: [[String: String]]]()
        for table in tables {
            legacy[table] = try query("SELECT * FROM " + table) { row in
                var values = [String: String]()
                for index in 0..<sqlite3_column_count(row) {
                    values[String(cString: sqlite3_column_name(row, index))] = Self.optionalText(row, index)
                }
                return values
            }
        }
        let data = try JSONEncoder().encode(legacy)
        return SavedWorkspace(revision: 0, payload: nil, legacy: String(decoding: data, as: UTF8.self))
    }

    private func clearLegacy() throws {
        try execute("""
            DELETE FROM transaction_details; DELETE FROM transactions; DELETE FROM bank_accounts;
            DELETE FROM accounts; DELETE FROM investment_accounts; DELETE FROM manual_assets;
            DELETE FROM monthly_budgets;
            """)
    }

    func commitWorkspace(revision: Int, payload: String) throws -> Int {
        guard revision >= 0, revision < Int.max, payload.utf8.count <= 64_000_000 else { throw LedgerError.invalidInput }
        return try write {
            let current = try query("SELECT revision FROM workspace WHERE id=1") { Int(sqlite3_column_int64($0, 0)) }.first ?? 0
            guard current == revision else { throw LedgerError.unavailable }
            try query("INSERT OR REPLACE INTO workspace(id,revision,payload) VALUES(1,?,?)", bind: { row in
                try Self.check(sqlite3_bind_int64(row, 1, Int64(revision + 1)))
                try Self.bind(payload, to: row, at: 2)
            }) { _ in }
            if revision == 0 { try clearLegacy() }
            return revision + 1
        }
    }

    func resetWorkspace() throws {
        try write {
            try clearLegacy()
            try execute("DELETE FROM workspace")
        }
    }
}
