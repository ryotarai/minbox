import Foundation

// Launch arguments, for tests, screenshots and development (they pass through UserDefaults' argument
// domain: `-MinboxDemo YES`):
//
//   -MinboxDemo YES               the in-memory demo server (no network)
//   -MinboxServerURL <url>        connect to this server at launch
//   -MinboxResetState YES         forget the server, the device key and cookies first
//   -MinboxTab now|agents|chief   the tab (or sidebar item) to open
//   -MinboxOrientation landscape  ask the window for landscape at launch (screenshots on iPhone)
//   -MinboxShowsDetail <id>       open an agent (ses_…) or a task (tsk_…) at launch

struct LaunchOptions: Sendable {
    var demo = false
    var serverURL: URL?
    var resetState = false
    var tab: String?
    var landscape = false
    var detail: String?

    static var current: LaunchOptions {
        let d = UserDefaults.standard
        var o = LaunchOptions()
        o.demo = d.bool(forKey: "MinboxDemo")
        o.serverURL = d.string(forKey: "MinboxServerURL").flatMap { try? ServerConfig.normalize($0) }
        o.resetState = d.bool(forKey: "MinboxResetState")
        o.tab = d.string(forKey: "MinboxTab")
        o.landscape = d.string(forKey: "MinboxOrientation") == "landscape"
        o.detail = d.string(forKey: "MinboxShowsDetail")
        return o
    }
}
