import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .ignoresSafeArea()
                .overlay {
                    if scenePhase != .active {
                        Color(uiColor: .systemBackground).ignoresSafeArea()
                    }
                }
                .onOpenURL { url in
                    // Only the active ASWebAuthenticationSession may consume sign-in callbacks.
                    if url.scheme == Bundle.main.bundleIdentifier { return }
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL, MobileRelay.shared.receive(url) { return }
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
