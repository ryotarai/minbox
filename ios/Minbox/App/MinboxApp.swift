import SwiftUI
import UIKit

@main
struct MinboxApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // The needs-you count on a tab is amber with Ember Ink (never the system red, never white on amber).
        let item = UITabBarItem.appearance()
        item.badgeColor = UIColor(MB.accent)
        item.setBadgeTextAttributes([.foregroundColor: UIColor(MB.onAccent)], for: .normal)
    }

    var body: some Scene {
        WindowGroup {
            RootView(model: model)
                .onAppear {
                    if case .launching = model.phase { model.boot() }
                    if model.options.landscape { Self.requestLandscape() }
                }
                .onChange(of: scenePhase) { _, phase in
                    model.scene(active: phase == .active)
                }
        }
        .commands { NewMessageCommands() }
    }

    /// Screenshots of the iPhone in landscape (-MinboxOrientation landscape).
    @MainActor
    static func requestLandscape() {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        for s in scenes { s.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight)) { _ in } }
    }
}

struct RootView: View {
    let model: AppModel

    var body: some View {
        Group {
            switch model.phase {
            case .launching:
                MB.bg.ignoresSafeArea()
            case .connect:
                ConnectView(model: model)
            case .pairing(let p):
                PairingView(model: p) { model.disconnect() }
            case .ready(let store):
                MainShell(model: model)
                    .environment(store)
                    .id(ObjectIdentifier(store))
            }
        }
        .background(MB.bg.ignoresSafeArea())
    }
}
