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
    }

    /// Screenshots of the iPhone in landscape (-MinboxOrientation landscape). An unfolded iPhone Duo runs
    /// apps in a resizable window, which refuses this ("The current windowing mode does not allow for
    /// programmatic changes to interface orientation", logged): there the device itself is turned in
    /// Device Hub (scripts/duo-matrix.sh). UIRequiresFullScreen~iphone would allow it, but the app then
    /// followed the simulated device's own orientation and flipped between portrait and landscape from
    /// one launch to the next, and it gives up the resizable window, so it is not set.
    @MainActor
    static func requestLandscape() {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        for s in scenes {
            s.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight)) { e in
                NSLog("minbox: -MinboxOrientation landscape was refused: %@", e.localizedDescription)
            }
        }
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
