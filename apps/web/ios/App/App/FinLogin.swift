import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

enum LoginFailure: Error {
    case configuration, cancelled, invalidCallback, invalidSession, unavailable, busy, secondFactor
    case browser, apple, rejected, keychain, rateLimited, invalidResponse
}

struct FinLoginConfiguration {
    let project: String
    let key: String
    let scheme: String

    init(bundle: Bundle = .main) throws {
        guard let project = bundle.object(forInfoDictionaryKey: "FinSupabaseRef") as? String,
              project.range(of: "^[a-z0-9]{20}$", options: .regularExpression) != nil,
              let key = bundle.object(forInfoDictionaryKey: "FinSupabaseKey") as? String,
              key.hasPrefix("sb_publishable_"), let scheme = bundle.bundleIdentifier else {
            throw LoginFailure.configuration
        }
        #if FIN_LOGIN_FIXTURES && DEBUG && targetEnvironment(simulator)
        guard ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]?.hasPrefix("Fin QA ") == true else {
            throw LoginFailure.configuration
        }
        // Test-only project, keychain and local files. Never open real profiles.
        self.project = "qa-local-fixture"
        #else
        self.project = project
        #endif
        self.key = key
        self.scheme = scheme
    }

    var base: URL { URL(string: "https://\(project).supabase.co/auth/v1/")! }
    var callback: String { "\(scheme)://auth/finish" }
}

private func freshLoginChallenge() throws -> String {
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
        throw LoginFailure.unavailable
    }
    return bytes.map { String(format: "%02x", $0) }.joined()
}

// The verifier lives only for the duration of the system authentication sheet.
// The custom URL contains a short-lived code. Access and refresh tokens come
// from the HTTPS token exchange and never cross the Capacitor bridge.
struct GoogleAuthorization {
    let verifier: String
    let config: FinLoginConfiguration

    init(_ config: FinLoginConfiguration) throws {
        self.config = config
        verifier = try freshLoginChallenge()
    }

    private static func encode(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    var url: URL {
        var parts = URLComponents(url: config.base.appendingPathComponent("authorize"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [
            URLQueryItem(name: "provider", value: "google"),
            URLQueryItem(name: "redirect_to", value: config.callback),
            URLQueryItem(name: "prompt", value: "select_account"),
            URLQueryItem(name: "code_challenge_method", value: "s256"),
            URLQueryItem(name: "code_challenge", value: Self.encode(Data(SHA256.hash(data: Data(verifier.utf8)))))
        ]
        return parts.url!
    }

    func code(from url: URL) throws -> String {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == config.scheme, parts.host == "auth", parts.percentEncodedPath == "/finish",
              parts.user == nil, parts.password == nil, parts.port == nil else { throw LoginFailure.invalidCallback }
        let items = parts.queryItems ?? []
        if items.contains(where: { $0.name == "error" && $0.value == "access_denied" }) {
            throw LoginFailure.cancelled
        }
        let codes = items.filter { $0.name == "code" }
        // An empty trailing # carries no data. Never accept credentials in a fragment.
        guard (parts.fragment ?? "").isEmpty, !items.contains(where: { $0.name == "error" }),
              codes.count == 1, let value = codes.first?.value, !value.isEmpty, value.utf8.count <= 1024 else {
            throw LoginFailure.invalidCallback
        }
        return value
    }
}

#if FIN_APPLE_LOGIN
// Apple receives the hash. Supabase independently verifies the signed token
// against the original nonce. Neither credential crosses the web bridge.
@MainActor
private final class AppleAuthorization: NSObject, ASAuthorizationControllerDelegate,
    ASAuthorizationControllerPresentationContextProviding {
    private let window: UIWindow
    private let controller: ASAuthorizationController
    private var pending: CheckedContinuation<String, Error>?
    let nonce: String

    init(window: UIWindow) throws {
        self.window = window
        nonce = try freshLoginChallenge()
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = [.email]
        request.nonce = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
        controller = ASAuthorizationController(authorizationRequests: [request])
        super.init()
        controller.delegate = self
        controller.presentationContextProvider = self
    }

    func token() async throws -> String {
        try await withCheckedThrowingContinuation { callback in
            pending = callback
            controller.performRequests()
        }
    }

    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { window }

    private func finish(_ result: Result<String, Error>) {
        let callback = pending
        pending = nil
        callback?.resume(with: result)
    }

    func cancel() {
        controller.cancel()
        finish(.failure(LoginFailure.cancelled))
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization auth: ASAuthorization) {
        guard let credential = auth.credential as? ASAuthorizationAppleIDCredential,
              let data = credential.identityToken, let token = String(data: data, encoding: .utf8),
              !token.isEmpty else { finish(.failure(LoginFailure.apple)); return }
        finish(.success(token))
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
        let cancelled = (error as? ASAuthorizationError)?.code == .canceled
        finish(.failure(cancelled ? LoginFailure.cancelled : LoginFailure.apple))
    }
}
#endif

struct FinIdentity: Codable, Equatable {
    let owner: UUID
    let email: String
}

private struct FinCredentials: Codable {
    let identity: FinIdentity
    let access: String
    let refresh: String
    let expires: Date
}

// The keychain entry is scoped to a single project and a single installed build.
// Financial records have a different, per-owner namespace in Application Support.
private struct SessionVault {
    let config: FinLoginConfiguration
    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: config.scheme,
         kSecAttrAccount as String: "fin-auth-" + config.project]
    }

    func load() throws -> FinCredentials? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw LoginFailure.keychain }
        guard let session = try? JSONDecoder().decode(FinCredentials.self, from: data) else {
            throw LoginFailure.keychain
        }
        return session
    }

    func save(_ session: FinCredentials) throws {
        let attrs: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(session),
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let status = SecItemUpdate(query as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(query.merging(attrs) { $1 } as CFDictionary, nil) == errSecSuccess else {
                throw LoginFailure.keychain
            }
        } else if status != errSecSuccess { throw LoginFailure.keychain }
    }

    func remove() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw LoginFailure.keychain }
    }
}

private struct SupabaseToken: Decodable {
    struct User: Decodable {
        struct Identity: Decodable { let provider: String }
        struct Factor: Decodable { let status: String }
        let id: UUID
        let email: String
        let is_anonymous: Bool?
        let identities: [Identity]
        let factors: [Factor]?
    }
    let access_token: String
    let refresh_token: String
    let expires_in: Int
    let user: User

    func checked(owner: UUID?, provider: String?) throws -> FinCredentials {
        guard !access_token.isEmpty, !refresh_token.isEmpty, expires_in > 0,
              !user.email.isEmpty, user.is_anonymous != true,
              user.identities.contains(where: {
                  (provider == nil || $0.provider == provider) && ["google", "apple"].contains($0.provider)
              }),
              owner == nil || owner == user.id else { throw LoginFailure.invalidSession }
        // Never silently bypass a second factor enrolled in the existing web app.
        if user.factors?.contains(where: { $0.status == "verified" }) == true {
            throw LoginFailure.secondFactor
        }
        return FinCredentials(identity: FinIdentity(owner: user.id, email: user.email),
                              access: access_token, refresh: refresh_token,
                              expires: Date().addingTimeInterval(TimeInterval(expires_in)))
    }
}

@MainActor
final class FinLogin: NSObject, ASWebAuthenticationPresentationContextProviding {
    private let config: FinLoginConfiguration
    private var vault: SessionVault { SessionVault(config: config) }
    private var browser: ASWebAuthenticationSession?
    #if FIN_APPLE_LOGIN
    private var apple: AppleAuthorization?
    static let appleEnabled = true
    #else
    static let appleEnabled = false
    #endif
    private var window: UIWindow?
    private var changing = false
    private var epoch = UUID()
    private var bankRoute: (owner: UUID, live: Bool)?

    init(_ config: FinLoginConfiguration) {
        self.config = config
        super.init()
    }

    var signedIn: Bool { get throws { try vault.load() != nil } }
    var project: String { config.project }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        window!
    }

    private func authorize(_ flow: GoogleAuthorization, from window: UIWindow) async throws -> String {
        #if FIN_LOGIN_FIXTURES && DEBUG && targetEnvironment(simulator)
        return try LoginFixture.authorize(flow)
        #else
        self.window = window
        defer { browser = nil; self.window = nil }
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: flow.url, callbackURLScheme: config.scheme) { url, error in
                if let url { continuation.resume(returning: url) }
                else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                    continuation.resume(throwing: LoginFailure.cancelled)
                } else { continuation.resume(throwing: LoginFailure.browser) }
            }
            // Do not sign the next person into the previous Google browser session.
            session.prefersEphemeralWebBrowserSession = true
            session.presentationContextProvider = self
            browser = session
            if !session.start() { continuation.resume(throwing: LoginFailure.browser) }
        }
        return try flow.code(from: callback)
        #endif
    }

    private func post(_ path: String, query: URLQueryItem, body: [String: String], bearer: String? = nil) async throws -> Data {
        #if FIN_LOGIN_FIXTURES && DEBUG && targetEnvironment(simulator)
        return try LoginFixture.response(path: path, body: body)
        #else
        let url = config.base.appendingPathComponent(path).appending(queryItems: [query])
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue(config.key, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let bearer { request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONEncoder().encode(body)
        let settings = URLSessionConfiguration.ephemeral
        settings.urlCache = nil
        settings.urlCredentialStorage = nil
        settings.httpShouldSetCookies = false
        settings.waitsForConnectivity = true
        settings.timeoutIntervalForResource = 20
        // This delegate declines HTTP redirects, including for requests that carry credentials.
        let transport = URLSession(configuration: settings, delegate: BankRelay(), delegateQueue: nil)
        defer { transport.finishTasksAndInvalidate() }
        let (data, raw) = try await transport.data(for: request)
        guard let http = raw as? HTTPURLResponse, http.url == url, data.count < 512_000 else {
            throw LoginFailure.invalidResponse
        }
        if [400, 401, 403].contains(http.statusCode) { throw LoginFailure.invalidSession }
        if http.statusCode == 429 { throw LoginFailure.rateLimited }
        guard (200..<300).contains(http.statusCode) else { throw LoginFailure.rejected }
        return data
        #endif
    }

    private func exchange(grant: String, body: [String: String], owner: UUID? = nil) async throws -> FinCredentials {
        let data = try await post("token", query: URLQueryItem(name: "grant_type", value: grant), body: body)
        guard let token = try? JSONDecoder().decode(SupabaseToken.self, from: data) else {
            throw LoginFailure.invalidResponse
        }
        let provider = grant == "pkce" ? "google" : body["provider"]
        guard provider != nil || (grant == "refresh_token" && owner != nil) else { throw LoginFailure.invalidSession }
        return try token.checked(owner: owner, provider: provider)
    }

    func signIn(from window: UIWindow, withApple: Bool) async throws {
        guard !changing, try !signedIn else { throw LoginFailure.busy }
        changing = true
        defer { changing = false }
        let version = epoch
        let session: FinCredentials
        if withApple {
            #if FIN_APPLE_LOGIN
            let flow = try AppleAuthorization(window: window)
            apple = flow
            defer { apple = nil }
            let token = try await flow.token()
            guard version == epoch else { throw LoginFailure.cancelled }
            session = try await exchange(grant: "id_token",
                                         body: ["provider": "apple", "id_token": token, "nonce": flow.nonce])
            #else
            throw LoginFailure.configuration
            #endif
        } else {
            let flow = try GoogleAuthorization(config)
            let code = try await authorize(flow, from: window)
            guard version == epoch else { throw LoginFailure.cancelled }
            session = try await exchange(grant: "pkce", body: ["auth_code": code, "code_verifier": flow.verifier])
        }
        guard version == epoch else { throw LoginFailure.cancelled }
        try vault.save(session)
    }

    func identityForUnlock() async throws -> FinIdentity {
        guard !changing else { throw LoginFailure.busy }
        guard let saved = try vault.load() else { throw LoginFailure.invalidSession }
        guard saved.expires.timeIntervalSinceNow < 60 else { return saved.identity }
        changing = true
        defer { changing = false }
        let version = epoch
        do {
            let updated = try await exchange(grant: "refresh_token", body: ["refresh_token": saved.refresh],
                                             owner: saved.identity.owner)
            guard version == epoch else { throw LoginFailure.cancelled }
            try vault.save(updated)
            return updated.identity
        } catch let problem as URLError where [.notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed].contains(problem.code) {
            // Offline access is local only and still requires device authentication.
            guard version == epoch else { throw LoginFailure.cancelled }
            return saved.identity
        } catch let failure as LoginFailure {
            if version == epoch && (failure == .invalidSession || failure == .secondFactor) { try vault.remove() }
            throw failure
        }
    }

    // The only destination for bank calls is this build's own Supabase project.
    // Nothing in the WebView can supply a URL, a bearer or an account owner.
    func bank(_ input: [String: Any], owner: UUID, active: () throws -> Void) async throws -> Data {
        let version = epoch
        let identity = try await identityForUnlock()
        try active()
        guard identity.owner == owner, let credentials = try vault.load(), credentials.identity.owner == owner,
              credentials.expires > Date(), version == epoch else { throw LoginFailure.invalidSession }
        #if FIN_LOGIN_FIXTURES && DEBUG && targetEnvironment(simulator)
        guard input["action"] as? String != "spending" else { throw LoginFailure.unavailable }
        guard let fixture = try LoginFixture.sandbox(owner) else {
            return Data(#"{"realm":"sandbox","connections":[]}"#.utf8)
        }
        return try await bankRequest(input, live: false, project: fixture.project, access: fixture.access,
                                     version: version, active: active)
        #else
        guard let action = input["action"] as? String else { throw LoginFailure.configuration }
        if action == "spending" {
            return try await bankRequest(["action": action], live: true, project: config.project,
                                         access: credentials.access, version: version, active: active)
        }
        // Only the authenticated server selects the realm. An outage must not
        // route a migrated profile to a test bank.
        if action == "status" {
            bankRoute = nil
            let data = try await bankRequest(input, live: true, project: config.project,
                                             access: credentials.access, version: version, active: active)
            struct Status: Decodable { let realm: String }
            let realm = try JSONDecoder().decode(Status.self, from: data).realm
            guard realm == "production" || realm == "sandbox" else { throw LoginFailure.unavailable }
            bankRoute = (owner, realm == "production")
            if realm == "production" { return data }
        }
        guard let route = bankRoute, route.owner == owner,
              !route.live || ["accounts", "batch"].contains(action) else { throw LoginFailure.unavailable }
        return try await bankRequest(input, live: route.live, project: config.project,
                                     access: credentials.access, version: version, active: active)
        #endif
    }

    private func bankRequest(_ input: [String: Any], live: Bool, project: String, access: String,
                             version: UUID, active: () throws -> Void) async throws -> Data {
        let endpoint = input["action"] as? String == "spending" ? "fin-spending" : (live ? "fin-live" : "fin-sandbox")
        guard let url = URL(string: "https://\(project).supabase.co/functions/v1/\(endpoint)") else {
            throw LoginFailure.configuration
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 100)
        request.httpMethod = "POST"
        request.setValue(config.key, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + access, forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONSerialization.data(withJSONObject: input)
        let settings = URLSessionConfiguration.ephemeral
        settings.urlCache = nil
        settings.urlCredentialStorage = nil
        settings.httpShouldSetCookies = false
        settings.timeoutIntervalForResource = 110
        let transport = URLSession(configuration: settings, delegate: BankRelay(), delegateQueue: nil)
        defer { transport.finishTasksAndInvalidate() }
        let (data, response) = try await transport.data(for: request)
        try active()
        guard version == epoch, let http = response as? HTTPURLResponse, http.url == url,
              data.count < 12_000_000 else { throw LoginFailure.unavailable }
        switch http.statusCode {
        case 200: return data
        case 401, 403: throw LoginFailure.invalidSession
        case 409 where !live: throw MobileError.expired
        case 429: throw MobileError.busy
        default: throw LoginFailure.unavailable
        }
    }

    func signOut() throws {
        let saved = try vault.load()
        try vault.remove()
        epoch = UUID()
        bankRoute = nil
        browser?.cancel()
        #if FIN_APPLE_LOGIN
        apple?.cancel()
        #endif
        guard let saved else { return }
        // Always clear local credentials immediately, even when offline. Only
        // revoke this device's session so another device stays signed in.
        Task { _ = try? await post("logout", query: URLQueryItem(name: "scope", value: "local"),
                                   body: [:], bearer: saved.access) }
    }
}
