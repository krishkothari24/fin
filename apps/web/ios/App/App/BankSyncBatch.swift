import Foundation

struct BankSyncBatch: Decodable {
    struct Account: Decodable {
        let id: String
        let name: String
        let type: String
        let balance: String?
    }

    struct Entry: Decodable {
        let id: String
        let pendingId: String?
        let amount: String
        let currency: String?
        let pending: Bool
        let name: String
        let merchant: String?
        let date: String
        let authorizedDate: String?
        let time: String?
        let category: String?
        let detailedCategory: String?
    }

    let account: Account
    let cursor: String
    let startingCursor: String?
    let historyPending: Bool
    let removed: [String]
    let transactions: [Entry]
}
