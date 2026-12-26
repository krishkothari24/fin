import Foundation

struct InvestmentSyncBatch: Decodable {
    struct Account: Codable {
        let id: String
        let name: String
        let subtype: String?
        let balance: String?
        let currency: String
    }

    struct Security: Codable {
        let id: String
        let name: String?
        let tickerSymbol: String?
        let type: String?
        let currency: String?
        let closePrice: String?
        let isCashEquivalent: Bool
    }

    struct Holding: Codable {
        struct Lot: Codable {
            let acquired: String?
            let quantity: String?
            let basis: String?
            let value: String?
            let short: Bool
        }

        let id: String
        let accountId: String
        let security: Security
        let quantity: String?
        let institutionPrice: String?
        let priceDate: String?
        let value: String?
        let costBasis: String?
        let currency: String?
        let taxLots: [Lot]
    }

    struct Transaction: Codable {
        let id: String
        let accountId: String
        let security: Security?
        let type: String
        let subtype: String?
        let quantity: String?
        let amount: String?
        let price: String?
        let fees: String?
        let date: String
        let name: String
        let currency: String?
    }

    struct History: Decodable {
        let start: String
        let end: String
        let transactions: [Transaction]
    }

    let account: Account
    let holdings: [Holding]
    let history: History?
}

struct LedgerPortfolio: Encodable {
    let accounts: [InvestmentSyncBatch.Account]
    let holdings: [InvestmentSyncBatch.Holding]
}

struct LedgerInvestmentActivity: Encodable {
    let transactions: [InvestmentSyncBatch.Transaction]
    let hasMore: Bool
}
