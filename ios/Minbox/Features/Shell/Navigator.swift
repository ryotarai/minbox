import Observation
import SwiftUI

// Where the person is, kept outside the views so it survives a size change: folding or unfolding an
// iPhone Duo, rotating, or resizing an iPad window switches between the compact shell (one stack: the
// home, then what was opened from it) and the regular one (a sidebar and a detail), and the place
// carries over both ways.
//
// There is no back button anywhere (web 2026-12-02): the home is the sidebar itself, every other screen
// starts its header with ☰, the same sidebar as a drawer; the system's edge swipe walks the history.

/// A screen pushed on the compact stack, or shown as the detail (regular).
enum Route: Hashable {
    case agent(String)
    case task(String)
    /// Chief before it was ever started (once started, its stream: `.agent`).
    case chief
}

/// The sidebar's selection (regular width): the home (nothing opened) or a route.
enum SidebarItem: Hashable {
    case home
    case route(Route)
}

@MainActor
@Observable
final class Navigator {
    /// The compact stack: what was opened from the home, in order (the history the edge swipe walks).
    var path: [Route] = [] {
        didSet { if path != oldValue { drawerOpen = false } }
    }
    var selection: SidebarItem? = .home {
        // A pick in the ☰ drawer closes it.
        didSet { if selection != oldValue { drawerOpen = false } }
    }
    /// The sidebar's grouping, density, filter, order and strip (kept as the web keeps them).
    var sb: SidebarPrefs = .load() {
        didSet { if sb != oldValue { sb.save() } }
    }
    /// Agents folded by hand (by id).
    var folded: Set<String> = []
    /// "Show older" presses: per agent (Agent view) and "" for the flat lists (not kept across a relaunch).
    var olderPresses: [String: Int] = [:]
    /// The Status view's heads folded or unfolded by hand (web layout v3SbStatusFold).
    var statusFold: [String: Bool] = UserDefaults.standard.dictionary(forKey: SidebarPrefs.Key.statusFold) as? [String: Bool] ?? [:] {
        didSet { UserDefaults.standard.set(statusFold, forKey: SidebarPrefs.Key.statusFold) }
    }
    /// Each agent's "Recent" fold opened (web layout v3SbRecent).
    var recentOpen: [String: Bool] = UserDefaults.standard.dictionary(forKey: SidebarPrefs.Key.recentOpen) as? [String: Bool] ?? [:] {
        didSet { UserDefaults.standard.set(recentOpen, forKey: SidebarPrefs.Key.recentOpen) }
    }
    /// The task order (the filter menu's "Sort tasks").
    var taskSort: TaskSort {
        get { sb.sort }
        set { sb.sort = newValue }
    }
    nonisolated static let sortKey = SidebarPrefs.Key.sort
    /// The Agents list is in its reorder mode (drag handles; Done ends it).
    var reordering = false
    /// The New message sheet's state while it shows.
    var compose: ComposeModel?
    /// The Search sheet shows.
    var searching = false
    /// The sidebar chooser shows.
    var choosing = false
    /// Regular width: the Catch up / Actions inspector beside a stream or a task.
    var inspector = true

    /// The open task (its row stays listed though the filter hides it), else nil.
    var openTask: String? {
        let r: Route? = regular ? { if case .route(let r) = selection { return r } else { return nil } }() : path.last
        if case .task(let id) = r { return id }
        return nil
    }

    /// The open agent's stream (its row is the selected one), else nil.
    var openAgent: String? {
        let r: Route? = regular ? { if case .route(let r) = selection { return r } else { return nil } }() : path.last
        if case .agent(let id) = r { return id }
        return nil
    }

    /// The item the sidebar shows as current (the only filled row).
    var current: SidebarItem? { regular ? selection : path.last.map { .route($0) } }

    // MARK: The sidebar (regular width)

    /// The sidebar's width (the web's desktop sidebar, 236 px).
    nonisolated static let sidebarWidth: CGFloat = 236
    /// The sidebar stays beside the content while this much room is left beside it (the web's
    /// TABLET_SIDEBAR_ROOM): an iPad in landscape, an unfolded iPhone Duo in landscape (951 pt).
    nonisolated static let sidebarRoom: CGFloat = 700
    /// The window's whole width, safe-area insets included (the web's window width).
    var fullWidth: CGFloat = 0
    /// The person folded the sidebar away (its toggle) where it would stay beside.
    var sidebarHidden = false
    /// The ☰ drawer is open (where the sidebar does not stay beside).
    var drawerOpen = false

    enum SidebarPlacement: Equatable { case beside, drawer }

    /// Where the sidebar sits (web DESIGN.md "Tablet", owner decision 2026-12-02: no back button; the
    /// sidebar or its ☰ drawer is the navigation): beside every screen while 700 pt are left beside it;
    /// in a window of 700 pt or more but not that wide (a portrait iPad), beside the home and Chief's
    /// placeholder and a drawer over an agent's or a task's page; narrower (an unfolded iPhone Duo in
    /// portrait, 669 pt), always the drawer.
    static func placement(fullWidth: CGFloat, selection: SidebarItem?) -> SidebarPlacement {
        if fullWidth - sidebarWidth >= sidebarRoom { return .beside }
        if fullWidth >= sidebarRoom, selection == .home || selection == .route(.chief) || selection == nil { return .beside }
        return .drawer
    }

    var sidebarPlacement: SidebarPlacement { Self.placement(fullWidth: fullWidth, selection: selection) }

    /// The split view's columns (regular width), from the placement: beside, both columns unless the
    /// person or a side pane folded it away; the drawer, the detail alone until ☰ opens it.
    var columns: NavigationSplitViewVisibility {
        get {
            switch sidebarPlacement {
            case .beside: sidebarHidden || foldedForPane ? .detailOnly : .doubleColumn
            case .drawer: drawerOpen ? .doubleColumn : .detailOnly
            }
        }
        set {
            let shown = newValue != .detailOnly
            switch sidebarPlacement {
            case .beside:
                sidebarHidden = !shown
                if shown { foldedForPane = false }
            case .drawer:
                drawerOpen = shown
            }
        }
    }
    /// The detail column's width (the conversation and its inspector together): the inspector shows
    /// only while the conversation keeps 480 pt beside its 300 pt (the web's CATCHUP_MIN_CONV);
    /// narrower, the dock answers instead.
    var detailWidth: CGFloat = 0
    nonisolated static let inspectorMinDetail: CGFloat = 480 + 300
    /// Whether the inspector can show (regular width and room for it).
    var inspectorFits: Bool { regular && detailWidth >= Self.inspectorMinDetail }
    /// The inspector shows now.
    var inspectorShown: Bool { inspectorFits && inspector }
    private(set) var regular = false

    // MARK: Files and the attachment viewer

    /// The attachment open in the viewer (a side pane beside the conversation where it fits, else a full
    /// screen cover), kept here so it survives a fold or a resize.
    var viewer: ViewerModel?
    /// The viewer covers the screen (its Full screen, or no room for the pane).
    var viewerFull = false
    /// An agent's Files pane (a side pane where it fits, else a sheet).
    var files: FilesModel?
    /// The window's width (regular width): whether a side pane fits beside the conversation.
    var windowWidth: CGFloat = 0
    /// The sidebar folded away to make room for the viewer, to bring back when it closes.
    private var foldedForPane = false
    /// The conversation keeps 380 pt beside a 360 pt viewer (web MIN_STREAM, FILE_MIN).
    nonisolated static let paneMinDetail: CGFloat = 380 + 360

    /// The viewer shows as the side pane now.
    var viewerInPane: Bool { viewer != nil && !viewerFull && regular && paneRoom }
    /// The viewer covers the screen now.
    var viewerCovers: Bool { viewer != nil && !viewerInPane }
    /// The Files pane shows as the side pane (else a sheet).
    var filesInPane: Bool { files != nil && regular && paneRoom }
    var filesInSheet: Bool { files != nil && !filesInPane }
    /// Room for a side pane: in the detail now, or in the window once the sidebar is (being) folded away
    /// for it (the detail's width catches up a layout pass later; without foldedForPane the viewer
    /// flashed as a cover in between and could be dropped).
    private var paneRoom: Bool {
        detailWidth >= Self.paneMinDetail || ((columns != .detailOnly || foldedForPane) && windowWidth >= Self.paneMinDetail)
    }

    func openViewer(_ m: ViewerModel) {
        viewer = m
        viewerFull = false
        // A regular window with room only without the sidebar: fold it away while the file is open.
        if regular, detailWidth < Self.paneMinDetail, windowWidth >= Self.paneMinDetail, columns != .detailOnly, sidebarPlacement == .beside {
            foldedForPane = true
        }
    }

    func closeViewer() {
        if viewerInPane { resetInspector() }
        viewer = nil
        viewerFull = false
        if foldedForPane, files == nil { foldedForPane = false }
    }

    /// Bumped when a side pane (the file, the Files) closes: the detail and its inspector are built
    /// again (RegularShell `.id`). Swapped in place, the inspector stayed an overlay at the pane's width
    /// and the conversation was laid out under it, its Send out of reach (the iPad UI test "sent: the
    /// chip goes" caught it).
    private(set) var paneEpoch = 0

    private func resetInspector() { paneEpoch += 1 }

    func toggleFiles(_ sessionId: String) {
        if files?.sessionId == sessionId { closeFiles() } else { openFiles(sessionId) }
    }

    func openFiles(_ sessionId: String) {
        files = FilesModel(sessionId: sessionId)
        if regular, detailWidth < Self.paneMinDetail, windowWidth >= Self.paneMinDetail, columns != .detailOnly, sidebarPlacement == .beside {
            foldedForPane = true
        }
    }

    func closeFiles() {
        if filesInPane { resetInspector() }
        files = nil
        if foldedForPane, viewer == nil { foldedForPane = false }
    }

    init() {}

    // MARK: Chief at hand (regular width, 700 pt and wider: the web's bottom bar and floating panel)

    /// Where Chief is at hand: the bottom bar with its chips, Ask Chief and its panel (the web's desktop
    /// and tablet, 700 px and wider); narrower (a phone, an unfolded Duo in portrait) the sidebar's Chief
    /// row instead (V3App.tsx bottomBar = !isPhone; AgentNav.tsx SidebarNav chief={isPhone}).
    var chiefBar: Bool { regular && fullWidth >= Self.sidebarRoom }
    /// Chief's floating panel: open or folded back to the bar, and the task it shows (nil: Chief's whole
    /// stream). Kept on this device, as the web keeps it in the browser (minbox:v3-chief-float).
    var chiefPanel: ChiefPanelState = .load() {
        didSet { if chiefPanel != oldValue { chiefPanel.save() } }
    }
    /// Set while the panel is at hand (ChiefBar): opens a task of Chief's there and says so (chiefRoute.ts).
    @ObservationIgnored var chiefTaskHandler: ((String) -> Bool)?
    /// -MinboxChiefAudit: Chief's stream opens with its audit log (screenshots, UI tests).
    @ObservationIgnored var chiefAuditAtLaunch = false

    /// Opens an agent, a task or Chief: pushed on the stack (compact: the history), or as the detail
    /// (regular). Closes the drawer. A task of Chief's opens in Chief's panel while that is at hand
    /// (`inPanel` false: on the page, as the panel's expand does).
    func open(_ route: Route, inPanel: Bool = true) {
        drawerOpen = false
        if inPanel, case .task(let id) = route, let h = chiefTaskHandler, h(id) { return }
        if regular {
            selection = .route(route)
        } else if path.last != route {
            path.append(route)
        }
    }

    /// Puts `new` where `old` is shown (Chief's start screen gives way to its stream), without a step in
    /// the history.
    func replace(_ old: Route, with new: Route) {
        if regular {
            if selection == .route(old) { selection = .route(new) }
        } else if let i = path.lastIndex(of: old) {
            path[i] = new
        }
    }

    /// Back to the home (the sidebar at full width; regular: nothing opened).
    func home() {
        drawerOpen = false
        if regular { selection = .home } else { path = [] }
    }

    /// The layout changed width class: carry the place over.
    func setRegular(_ r: Bool) {
        guard r != regular else { return }
        regular = r
        if r {
            selection = path.last.map { .route($0) } ?? .home
        } else {
            switch selection {
            case .route(let route): if path.last != route { path = [route] }
            case .home, nil: path = []
            }
        }
        drawerOpen = false
    }
}

/// Chief's floating panel (ChiefFloat.tsx FloatState): open, and the task it shows (nil: the whole stream).
struct ChiefPanelState: Codable, Equatable, Sendable {
    var open = false
    var task: String?

    nonisolated static let key = "minbox:v3-chief-float"

    static func load(_ d: UserDefaults = .standard) -> ChiefPanelState {
        guard let data = d.data(forKey: key), let s = try? JSONDecoder().decode(ChiefPanelState.self, from: data) else { return ChiefPanelState() }
        return s
    }

    func save(_ d: UserDefaults = .standard) {
        if let data = try? JSONEncoder().encode(self) { d.set(data, forKey: Self.key) }
    }
}
