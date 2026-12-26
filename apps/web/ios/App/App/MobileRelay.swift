import Foundation
import LinkKit
import Security
import StoreKit
import UIKit

enum MobileError: Error {
    case unavailable, expired, busy, cancelled, rejected(String)
}

// No password, login code, recovery code, bank access token or StoreKit proof
// is stored by the web view. Only the service session persists in Keychain.
private struct MobileSession: Codable, Equatable {
    let origin: URL
    let owner: UUID
    var token: String?
    var link: PendingLink?
}

private struct PendingLink: Codable, Equatable {
    let token: String
    let handoff: String?
    let expiry: Date
    var publicToken: String?
}

@MainActor
final class MobileRelay {
    static let shared = MobileRelay()
    private let network = BankRelay()
    private var handler: (any Handler)?
    private var returnURL: URL?
    private var updates: Task<Void, Never>?
    private var changing = false
    private var generation = UUID()
    private var unlocked = false

    private let origin: URL? = {
        guard let address = Bundle.main.object(forInfoDictionaryKey: "FinMobileOrigin") as? String,
              !address.isEmpty else { return nil }
        return try? BankRelay.origin(address)
    }()
    private let product = (Bundle.main.object(forInfoDictionaryKey: "FinSubscription") as? String) ?? ""
    private let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: Bundle.main.bundleIdentifier ?? "com.krishkothari.fin",
        kSecAttrAccount as String: "fin-mobile-session"
    ]

    private func session() throws -> MobileSession? {
        var lookup = query
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw MobileError.unavailable }
        let value = try JSONDecoder().decode(MobileSession.self, from: data)
        guard value.origin == origin else { throw MobileError.unavailable }
        return value
    }

    private func save(_ value: MobileSession) throws {
        let changes: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(value),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let status = SecItemUpdate(query as CFDictionary, changes as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(query.merging(changes) { $1 } as CFDictionary, nil) == errSecSuccess else {
                throw MobileError.unavailable
            }
        } else if status != errSecSuccess { throw MobileError.unavailable }
    }

    func erase() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw MobileError.unavailable }
        handler = nil
        returnURL = nil
        lock()
    }

    func lock() {
        generation = UUID()
        unlocked = false
        updates?.cancel()
        updates = nil
    }

    func unlock() {
        unlocked = true
        listenForPurchases()
    }

    func status() throws -> [String: Bool] {
        let saved = try session()
        return ["configured": origin != nil, "bound": saved != nil,
                "connected": saved?.token != nil, "store": !product.isEmpty,
                "resume": saved?.link != nil && (returnURL != nil || saved?.link?.publicToken != nil)]
    }

    private func active(_ id: UUID) throws {
        try Task.checkCancellation()
        guard id == generation, unlocked, UIApplication.shared.applicationState != .background else {
            throw CancellationError()
        }
    }

    private func send(_ action: String, _ input: [String: Any], _ member: MobileSession?) async throws -> [String: Any] {
        let id = generation
        try active(id)
        guard let origin else { throw MobileError.unavailable }
        let url = origin.appendingPathComponent("api/mobile/" + action)
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 175)
        req.httpMethod = "POST"
        req.httpBody = try JSONSerialization.data(withJSONObject: input)
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token = member?.token { req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.httpShouldSetCookies = false
        config.timeoutIntervalForResource = 180
        let transport = URLSession(configuration: config, delegate: network, delegateQueue: nil)
        defer { transport.finishTasksAndInvalidate() }
        let (data, response) = try await transport.data(for: req)
        try active(id)
        if let member, try session()?.token != member.token { throw MobileError.expired }
        guard let http = response as? HTTPURLResponse, http.url == url, data.count <= 32_000_000 else {
            throw MobileError.unavailable
        }
        if http.statusCode == 401 {
            if var member {
                member.token = nil
                member.link = nil
                try save(member)
            }
            throw MobileError.expired
        }
        guard (200..<300).contains(http.statusCode) else {
            switch http.statusCode {
            case 400: throw MobileError.rejected("Check the details and try again.")
            case 402, 403: throw MobileError.rejected("Check your subscription and sharing permission.")
            case 404, 409: throw MobileError.rejected("Check your account and pending connections, then retry.")
            case 429: throw MobileError.rejected("Try again in a minute.")
            default: throw MobileError.unavailable
            }
        }
        guard let body = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw MobileError.unavailable
        }
        return body
    }

    func perform(_ action: String, input: [String: Any], view: UIViewController) async throws -> [String: Any] {
        let id = generation
        try active(id)
        guard let origin else { throw MobileError.unavailable }
        let saved = try session()
        let exclusive = !["accounts", "batch", "status", "usage", "plan"].contains(action)
        if exclusive && changing { throw MobileError.busy }
        if exclusive { changing = true }
        defer { if exclusive { changing = false } }
        if ["register", "signin", "recover"].contains(action) {
            guard saved?.token == nil, (action != "register" || saved == nil),
                  try BankRelay.pairing() == nil else { throw MobileError.busy }
            var data = input
            data["owner"] = saved?.owner.uuidString.lowercased()
            let result = try await send(action, data, nil)
            guard let token = result["token"] as? String, token.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil,
                  let raw = result["id"] as? String, let owner = UUID(uuidString: raw),
                  saved == nil || saved?.owner == owner else { throw MobileError.unavailable }
            try save(MobileSession(origin: origin, owner: owner, token: token))
            listenForPurchases()
            return [:]
        }
        guard var member = saved, member.token != nil else { throw MobileError.expired }
        switch action {
        case "status", "consent", "disconnect", "accounts", "batch", "plan":
            return try await send(action, input, member)
        case "signout", "delete":
            _ = try await send(action, [:], member)
            member.token = nil
            member.link = nil
            // Keep the local owner binding until the local ledger is erased.
            try save(member)
            updates?.cancel()
            updates = nil
            return [:]
        case "link", "resume":
            if action == "link" {
                let data = try await send("link", input, member)
                guard let token = data["linkToken"] as? String, data["update"] as? Bool == true || data["handoff"] is String else {
                    throw MobileError.unavailable
                }
                member.link = PendingLink(token: token, handoff: data["handoff"] as? String, expiry: Date().addingTimeInterval(1800))
                try save(member)
                returnURL = nil
            }
            guard let link = member.link, link.expiry > Date() else {
                member.link = nil
                try save(member)
                throw MobileError.rejected("Start a new connection.")
            }
            if link.publicToken == nil {
                try await present(link, member: member, view: view)
                try active(id)
            }
            guard let latest = try session(), latest.token == member.token else { throw MobileError.expired }
            member = latest
            if let handoff = link.handoff, let token = member.link?.publicToken {
                _ = try await send("exchange", ["handoff": handoff, "publicToken": token], member)
            }
            member.link = nil
            try save(member)
            return [:]
        case "usage":
            var data = try await send("usage", [:], member)
            if !product.isEmpty, data["product"] as? String == product, let info = try? await offer() {
                data["price"] = info.displayPrice
                if let period = info.subscription?.subscriptionPeriod {
                    let unit: String
                    switch period.unit {
                    case .day: unit = "day"
                    case .week: unit = "week"
                    case .month: unit = "month"
                    case .year: unit = "year"
                    @unknown default: throw MobileError.unavailable
                    }
                    data["billingPeriod"] = period.value == 1 ? unit : "\(period.value) \(unit)s"
                }
            }
            return data
        case "purchase", "restore":
            guard !product.isEmpty else { throw MobileError.unavailable }
            let status = try await send("usage", [:], member)
            guard status["product"] as? String == product else { throw MobileError.unavailable }
            if action == "purchase" {
                let offer = try await offer()
                try active(id)
                switch try await offer.purchase(options: [.appAccountToken(member.owner)]) {
                case .success(let result): try await accept(result, member: member)
                case .pending: throw MobileError.rejected("Purchase pending. Check again after approval.")
                default: throw MobileError.cancelled
                }
            } else {
                try await AppStore.sync()
                for await result in Transaction.currentEntitlements {
                    if case .verified(let sale) = result, sale.productID == product {
                        try await accept(result, member: member)
                        return [:]
                    }
                }
                throw MobileError.rejected("No active subscription found for this account.")
            }
            return [:]
        case "manage":
            guard !product.isEmpty, let scene = view.view.window?.windowScene else { throw MobileError.unavailable }
            try await AppStore.showManageSubscriptions(in: scene)
            return [:]
        default: throw MobileError.unavailable
        }
    }

    // LinkKit handles a normal return while its handler is alive. After process
    // termination only a matching universal link can resume the saved handoff.
    func receive(_ url: URL) -> Bool {
        guard let origin, url.scheme == "https", url.host == origin.host, url.port == origin.port,
              url.user == nil, url.password == nil, url.path == "/plaid/return" else { return false }
        if handler == nil { returnURL = url }
        return true
    }

    private func present(_ link: PendingLink, member: MobileSession, view: UIViewController) async throws {
        guard handler == nil else { throw MobileError.busy }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            let finish: (String?, Error?) -> Void = { [weak self] token, failure in
                Task { @MainActor in
                    guard let self, self.handler != nil else { return }
                    self.handler = nil
                    do {
                        guard var current = try self.session(), current.token == member.token,
                              current.link?.token == link.token else { throw MobileError.expired }
                        if failure != nil || link.handoff == nil { current.link = nil }
                        else { current.link?.publicToken = token }
                        try self.save(current)
                        if let failure { throw failure }
                        continuation.resume()
                    } catch { continuation.resume(throwing: error) }
                }
            }
            var configuration = LinkTokenConfiguration(token: link.token) { success in finish(success.publicToken, nil) }
            configuration.onExit = { exit in finish(nil, exit.error == nil ? MobileError.cancelled : MobileError.unavailable) }
            switch Plaid.create(configuration) {
            case .failure: continuation.resume(throwing: MobileError.unavailable)
            case .success(let handler):
                self.handler = handler
                handler.open(presentUsing: .viewController(view))
                if let url = returnURL { returnURL = nil; handler.resumeAfterTermination(from: url) }
            }
        }
    }

    private func offer() async throws -> StoreKit.Product {
        guard let info = try await StoreKit.Product.products(for: [product]).first,
              info.id == product, info.type == .autoRenewable else { throw MobileError.unavailable }
        return info
    }

    private func accept(_ result: VerificationResult<Transaction>, member: MobileSession) async throws {
        guard case .verified(let sale) = result, sale.productID == product, sale.appAccountToken == member.owner,
              sale.revocationDate == nil, (sale.expirationDate ?? .distantPast) > Date() else {
            throw MobileError.rejected("Check the Apple ID and Fin account used for this purchase.")
        }
        _ = try await send("restore", ["proof": result.jwsRepresentation], member)
        await sale.finish()
    }

    private func listenForPurchases() {
        guard !product.isEmpty, let member = try? session(), member.token != nil, updates == nil else { return }
        updates = Task {
            for await result in Transaction.unfinished {
                if Task.isCancelled { return }
                try? await accept(result, member: member)
            }
            for await result in Transaction.updates {
                if Task.isCancelled { return }
                try? await accept(result, member: member)
            }
        }
    }
}

// The standalone Sandbox uses the existing Supabase login. Link and public
// tokens stay native and expire with the current unlock. No production OAuth
// redirect or legacy mobile-service credentials are used here.
@MainActor
final class SandboxLink {
    private var handler: (any Handler)?
    private weak var presenter: UIViewController?
    private var pending: CheckedContinuation<String, Error>?

    func cancel() {
        guard let pending else { return }
        self.pending = nil
        presenter?.presentedViewController?.dismiss(animated: false)
        handler = nil
        pending.resume(throwing: LoginFailure.cancelled)
    }

    func open(token: String, from view: UIViewController) async throws -> String {
        guard token.hasPrefix("link-sandbox-"), handler == nil, view.presentedViewController == nil else {
            throw LoginFailure.unavailable
        }
        return try await withCheckedThrowingContinuation { continuation in
            let finish: (String?, Error?) -> Void = { [weak self] token, failure in
                Task { @MainActor in
                    guard let self, let pending = self.pending else { return }
                    self.handler = nil
                    self.pending = nil
                    if let token, token.hasPrefix("public-sandbox-") {
                        pending.resume(returning: token)
                    } else { pending.resume(throwing: failure ?? LoginFailure.unavailable) }
                }
            }
            var configuration = LinkTokenConfiguration(token: token) { success in finish(success.publicToken, nil) }
            configuration.onExit = { exit in
                finish(nil, exit.error == nil ? LoginFailure.cancelled : LoginFailure.unavailable)
            }
            switch Plaid.create(configuration) {
            case .failure:
                continuation.resume(throwing: LoginFailure.unavailable)
            case .success(let handler):
                self.presenter = view
                self.pending = continuation
                self.handler = handler
                handler.open(presentUsing: .viewController(view))
            }
        }
    }
}
