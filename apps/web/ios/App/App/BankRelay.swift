import Foundation
import Security

struct BankPairing: Codable {
    let origin: URL
    let token: String
}

enum BankRelayError: Error {
    case invalidAddress
    case pairingExpired
    case unreachable
    case rejected
}

final class BankRelay: NSObject, URLSessionTaskDelegate {
    struct RemoteAccount: Codable {
        let id: String
        let name: String
        let type: String?
        let institution: String?
        let mask: String?
        let subtype: String?
        let metadata: String?
    }

    private static var keychainQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Bundle.main.bundleIdentifier ?? "com.krishkothari.fin",
            kSecAttrAccount as String: "fin-mac-bank-relay"
        ]
    }

    static func origin(_ value: String) throws -> URL {
        guard let components = URLComponents(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = components.host, !host.isEmpty, components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil, ["", "/"].contains(components.path),
              let url = components.url else { throw BankRelayError.invalidAddress }
        if components.scheme == "https" { return url }
        #if DEBUG && targetEnvironment(simulator)
        if components.scheme == "http", ["127.0.0.1", "localhost"].contains(host) { return url }
        #endif
        throw BankRelayError.invalidAddress
    }

    static func pairing() throws -> BankPairing? {
        var query = keychainQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = value as? Data else { throw LedgerError.unavailable }
        let saved = try JSONDecoder().decode(BankPairing.self, from: data)
        _ = try origin(saved.origin.absoluteString)
        return saved
    }

    static func save(_ pairing: BankPairing) throws {
        let data = try JSONEncoder().encode(pairing)
        let attributes = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ] as [String: Any]
        let status = SecItemUpdate(keychainQuery as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(keychainQuery.merging(attributes) { $1 } as CFDictionary, nil) == errSecSuccess else {
                throw LedgerError.unavailable
            }
        } else if status != errSecSuccess {
            throw LedgerError.unavailable
        }
    }

    static func forget() throws {
        let status = SecItemDelete(keychainQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw LedgerError.unavailable }
    }

    func redeem(origin: URL, code: String) async throws -> BankPairing {
        struct Redeemed: Decodable { let token: String }
        let value: Redeemed = try await request(origin: origin, endpoint: "redeem", token: nil, body: ["code": code])
        guard value.token.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil else {
            throw BankRelayError.rejected
        }
        return BankPairing(origin: origin, token: value.token)
    }

    func accounts(_ pairing: BankPairing) async throws -> [RemoteAccount] {
        try await request(origin: pairing.origin, endpoint: "accounts", token: pairing.token, body: [:])
    }

    func batch(_ pairing: BankPairing, id: String, investment: Bool, cursor: String?) async throws -> String {
        var body = ["accountId": id]
        if let cursor { body[investment ? "through" : "cursor"] = cursor }
        let data = try await response(origin: pairing.origin, endpoint: investment ? "investments" : "changes",
                                      token: pairing.token, body: body, timeout: investment ? 165 : 90)
        guard let payload = String(data: data, encoding: .utf8) else { throw BankRelayError.rejected }
        return payload
    }

    private func request<T: Decodable>(
        origin: URL, endpoint: String, token: String?, body: [String: String], timeout: TimeInterval = 90
    ) async throws -> T {
        let data = try await response(origin: origin, endpoint: endpoint, token: token, body: body, timeout: timeout)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func response(origin: URL, endpoint: String, token: String?, body: [String: String], timeout: TimeInterval) async throws -> Data {
        let url = origin.appendingPathComponent("api/local/iphone-sync/" + endpoint)
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(body)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }

        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForResource = timeout
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(for: request)
        guard let response = response as? HTTPURLResponse else { throw BankRelayError.unreachable }
        if response.statusCode == 401 { throw BankRelayError.pairingExpired }
        guard (200..<300).contains(response.statusCode), data.count <= 32_000_000 else {
            throw BankRelayError.rejected
        }
        return data
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
