import Foundation

// Launch arguments, for tests, screenshots and development (they pass through UserDefaults' argument
// domain: `-MinboxDemo YES`):
//
//   -MinboxDemo YES               the in-memory demo server (no network)
//   -MinboxServerURL <url>        connect to this server at launch
//   -MinboxResetState YES         forget the server, the device key and cookies first
//   -MinboxTab chief              Chief's screen at launch (now / agents: the home, kept for old scripts)
//   -MinboxOrientation landscape  ask the window for landscape at launch (screenshots on iPhone)
//   -MinboxShowsDetail <id>       open an agent (ses_…) or a task (tsk_…) at launch
//   -MinboxSidebar hidden         regular width: start with the sidebar folded away (the detail alone)
//   -MinboxInspector off          regular width: start with the Catch up / Actions inspector closed
//   -MinboxDraft <words>          (with -MinboxShowsDetail) words in that reply box
//   -MinboxDraftFile <name>       (with -MinboxShowsDetail) an attached file in that reply box (screenshots)
//   -MinboxCompose message        the New message sheet open at launch
//   -MinboxComposeTo <id>         (with -MinboxCompose) that agent picked
//   -MinboxSearch YES             the Search sheet open
//   -MinboxDrawer YES             compact width: the ☰ drawer open (over -MinboxShowsDetail)
//   -MinboxChooser YES            the "Choose your sidebar" sheet open (it never opens by itself in the demo)
//   -v3SbGroup agent|status|all    the sidebar's Group by (also -v3SbDensity compact|rich, -v3SbNoStrip YES,
//                                 -v3SbNoRecent YES: the sidebar's own keys, read through the argument domain)
//   -MinboxTaskSort <sort>        status|updated|newest|oldest|title (the Agents filter menu's Sort tasks)
//   -MinboxOpenFile <att_…>       (with -MinboxShowsDetail) that attachment open in the viewer
//   -MinboxViewer <words>         (with -MinboxOpenFile) comma list: notes (the Annotations panel open), comment
//                                 (Comment tool / Annotate mode), lines (lines 3–5 picked), sent (the sent version),
//                                 seed (two comments on it), full (Full screen), markup (Mark up)
//   -MinboxReorder YES            the Agents list in its reorder mode
//   -MinboxSettings YES           the Settings sheet open
//   -MinboxFiles <path|open>      (with -MinboxShowsDetail ses_…) the agent's Files open (and that file in it)
//   -MinboxChief <state>          the demo's Chief: running (default), confirm (a confirmation of its own
//                                 waiting), stopped, gaveup, none (never started)
//   -MinboxChiefPanel <open|task> regular width: Chief's floating panel open at launch (its whole stream,
//                                 or the task tsk_chief_triage)
//   -MinboxChiefAudit YES         Chief's audit log open at launch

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
    var compose: String?
    var composeTo: String?
    var openFile: String?
    var viewer: Set<String> = []
    var files: String?
    var reorder = false
    var settings = false
    var search = false
    var drawer = false
    var chooser = false
    var chief = "running"
    var chiefPanel: String?
    var chiefAudit = false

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
        o.compose = d.string(forKey: "MinboxCompose")
        o.composeTo = d.string(forKey: "MinboxComposeTo")
        o.openFile = d.string(forKey: "MinboxOpenFile")
        o.viewer = Set((d.string(forKey: "MinboxViewer") ?? "").split(separator: ",").map { String($0).trimmingCharacters(in: .whitespaces) })
        o.files = d.string(forKey: "MinboxFiles")
        o.reorder = d.bool(forKey: "MinboxReorder")
        o.settings = d.bool(forKey: "MinboxSettings")
        o.search = d.bool(forKey: "MinboxSearch")
        o.drawer = d.bool(forKey: "MinboxDrawer")
        o.chooser = d.bool(forKey: "MinboxChooser")
        o.chief = d.string(forKey: "MinboxChief") ?? "running"
        o.chiefPanel = d.string(forKey: "MinboxChiefPanel")
        o.chiefAudit = d.bool(forKey: "MinboxChiefAudit")
        if let s = d.string(forKey: "MinboxTaskSort") { d.set(s, forKey: Navigator.sortKey) }
        return o
    }
}
