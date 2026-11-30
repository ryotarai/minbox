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
//   -MinboxSidebar hidden         regular width: start with the sidebar folded away (the detail alone)
//   -MinboxInspector off          regular width: start with the Catch up / Actions inspector closed
//   -MinboxDraft <words>          (with -MinboxShowsDetail) words in that reply box
//   -MinboxDraftFile <name>       (with -MinboxShowsDetail) an attached file in that reply box (screenshots)

struct LaunchOptions: Sendable {
    var demo = false
    var serverURL: URL?
    var resetState = false
    var tab: String?
    var landscape = false
    var detail: String?
    var sidebarHidden = false
    var inspectorOff = false
    var draft: String?
    var draftFile: String?

    static var current: LaunchOptions {
        let d = UserDefaults.standard
        var o = LaunchOptions()
        o.demo = d.bool(forKey: "MinboxDemo")
        o.serverURL = d.string(forKey: "MinboxServerURL").flatMap { try? ServerConfig.normalize($0) }
        o.resetState = d.bool(forKey: "MinboxResetState")
        o.tab = d.string(forKey: "MinboxTab")
        o.landscape = d.string(forKey: "MinboxOrientation") == "landscape"
        o.detail = d.string(forKey: "MinboxShowsDetail")
        o.draft = d.string(forKey: "MinboxDraft")
        o.inspectorOff = d.string(forKey: "MinboxInspector") == "off"
        o.sidebarHidden = d.string(forKey: "MinboxSidebar") == "hidden"
        o.draftFile = d.string(forKey: "MinboxDraftFile")
        return o
    }
}
