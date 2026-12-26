#if FIN_LOGIN_FIXTURES && DEBUG && targetEnvironment(simulator)
import Foundation
import CryptoKit

// Compiled only for the isolated QA build. Substitute Google's callback and
// Supabase's token endpoint. Keep Keychain, passcode auth, SQLite and UI real.
@MainActor
enum LoginFixture {
    // Optional, short-lived test users provisioned in a disposable simulator's
    // cache. Never put a token in source, a launch argument or the test report.
    private struct TestUser: Decodable {
        let owner: UUID
        let access: String
    }
    private static let sandboxUsers: [TestUser] = {
        guard ProcessInfo.processInfo.environment["FIN_SANDBOX_QA"] == "1",
              let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return [] }
        let file = url.appendingPathComponent("fin-sandbox-qa.json")
        guard let data = try? Data(contentsOf: file),
              let users = try? JSONDecoder().decode([TestUser].self, from: data), users.count == 2 else { return [] }
        return users
    }()
    static func sandbox(_ id: UUID) throws -> (project: String, access: String)? {
        guard !sandboxUsers.isEmpty else { return nil }
        guard let user = sandboxUsers.first(where: { $0.owner == id }),
              let project = Bundle.main.object(forInfoDictionaryKey: "FinSupabaseRef") as? String,
              project.range(of: "^[a-z0-9]{20}$", options: .regularExpression) != nil else {
            throw LoginFailure.invalidSession
        }
        return (project, user.access)
    }

    private static var ids = !sandboxUsers.isEmpty ? sandboxUsers.map(\.owner) : (ProcessInfo.processInfo.environment["FIN_FIXTURE_IDS"] ?? "")
        .split(separator: ",").compactMap { UUID(uuidString: String($0)) }
    private static var challenge: String?

    static func authorize(_ flow: GoogleAuthorization) throws -> String {
        let values = URLComponents(url: flow.url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        guard !ids.isEmpty, values.contains(URLQueryItem(name: "provider", value: "google")),
              values.contains(URLQueryItem(name: "redirect_to", value: flow.config.callback)),
              values.contains(URLQueryItem(name: "code_challenge_method", value: "s256")) else {
            throw LoginFailure.invalidSession
        }
        challenge = values.first { $0.name == "code_challenge" }?.value
        return try flow.code(from: URL(string: flow.config.callback + "?code=" + ids.removeFirst().uuidString)!)
    }

    static func response(path: String, body: [String: String]) throws -> Data {
        if path == "logout" { return Data() }
        guard path == "token", let id = body["auth_code"] ?? body["refresh_token"], UUID(uuidString: id) != nil else {
            throw LoginFailure.invalidSession
        }
        if let verifier = body["code_verifier"] {
            let expected = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
            guard expected == challenge else { throw LoginFailure.invalidSession }
            challenge = nil
        }
        // Expire the first token immediately, exercising the actual refresh path.
        return try JSONSerialization.data(withJSONObject: [
            "access_token": "fixture", "refresh_token": id, "expires_in": body["auth_code"] == nil ? 3600 : 1,
            "user": ["id": id, "email": "fixture@example.invalid", "identities": [["provider": "google"]]]
        ] as [String: Any])
    }
}
#endif
