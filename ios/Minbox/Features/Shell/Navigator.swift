import Observation
import SwiftUI

// Where the person is, kept outside the views so it survives a size change: folding or unfolding an
// iPhone Duo, rotating, or resizing an iPad window switches between the compact shell (tabs, one
// stack per tab) and the regular one (a sidebar and a detail), and the place carries over both ways.

enum AppTab: String, Hashable, CaseIterable {
    case now, agents, chief
}

/// A screen pushed on a tab's stack (compact) or shown as the detail (regular).
enum Route: Hashable {
    case agent(String)
    case task(String)
}

/// The sidebar's selection (regular width).
enum SidebarItem: Hashable {
    case tab(AppTab)
    case route(Route)
}

enum AgentGrouping: String, CaseIterable, Identifiable {
    case byAgent = "By agent"
    case byStatus = "By status"
    var id: String { rawValue }
}

@MainActor
@Observable
final class Navigator {
    var tab: AppTab = .now
    var paths: [AppTab: [Route]] = [.now: [], .agents: [], .chief: []]
    var selection: SidebarItem? = .tab(.now) {
        // A pick in the ☰ drawer closes it.
        didSet { if selection != oldValue { drawerOpen = false } }
    }
    /// The Agents list: grouping and folded agents (by id).
    var grouping: AgentGrouping = .byAgent
    var folded: Set<String> = []
    /// "Sort tasks" in the filter menu, kept on this device.
    var taskSort: TaskSort = Navigator.savedSort() {
        didSet { UserDefaults.standard.set(taskSort.rawValue, forKey: Self.sortKey) }
    }
    nonisolated static let sortKey = "minbox.taskSort"
    static func savedSort() -> TaskSort { TaskSort(rawValue: UserDefaults.standard.string(forKey: sortKey) ?? "") ?? .default }
    /// The Agents list is in its reorder mode (drag handles; Done ends it).
    var reordering = false
    /// The New goal sheet's state while it shows (outside the views: it survives a fold).
    var newGoal: NewGoalModel?
    /// Regular width: the Catch up / Actions inspector beside a stream or a task.
    var inspector = true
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
    /// in a window of 700 pt or more but not that wide (a portrait iPad), beside the lists (Now, Agents,
    /// Chief) and a drawer over an agent's or a task's page; narrower (an unfolded iPhone Duo in
    /// portrait, 669 pt), always the drawer.
    static func placement(fullWidth: CGFloat, selection: SidebarItem?) -> SidebarPlacement {
        if fullWidth - sidebarWidth >= sidebarRoom { return .beside }
        if fullWidth >= sidebarRoom, case .tab = selection { return .beside }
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
        viewer = nil
        viewerFull = false
        if foldedForPane, files == nil { foldedForPane = false }
    }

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
        files = nil
        if foldedForPane, viewer == nil { foldedForPane = false }
    }

    init(tab: AppTab = .now) {
        self.tab = tab
        selection = .tab(tab)
    }

    func path(_ tab: AppTab) -> Binding<[Route]> {
        Binding(get: { self.paths[tab] ?? [] }, set: { self.paths[tab] = $0 })
    }

    /// Opens an agent or a task: pushed on the current tab (compact), or as the detail (regular).
    func open(_ route: Route) {
        if regular {
            selection = .route(route)
        } else {
            paths[tab, default: []].append(route)
        }
    }

    /// The layout changed width class: carry the place over.
    func setRegular(_ r: Bool) {
        guard r != regular else { return }
        regular = r
        if r {
            selection = paths[tab]?.last.map { .route($0) } ?? .tab(tab)
        } else {
            switch selection {
            case .tab(let t):
                tab = t
            case .route(let route):
                // A route opened from the sidebar lands on the Agents tab's stack.
                if tab == .chief { tab = .agents }
                if paths[tab]?.last != route { paths[tab, default: []] = [route] }
            case nil:
                break
            }
        }
    }
}
