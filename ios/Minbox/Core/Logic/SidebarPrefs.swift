import Foundation

// The sidebar's choices and its filter (a port of web/src/v3/SidebarTree.tsx useSidebarPrefs, byState,
// shown, recentPage, recentAt). The web keeps them in each browser's layout (keys v3SbGroup, v3SbDensity,
// v3SbFilter, v3SbNoRecent, v3SbSort, v3SbNoStrip), which is localStorage `minbox:layout` only
// (web/src/lib/app.tsx readLayout and setLayout: no server endpoint stores it, checked 2026-12-02): there
// is no server copy to share, so this app keeps the same keys, with the same values, in its UserDefaults.
//
// Group by: Agent (each agent with its tasks beneath, the default), Status (the tasks under Needs you /
// Working / Done · unread / Blocked / Done / Later heads) or None (every task in one list, stored as
// `all`). Density: Compact (a line per task) or Rich (two). The filter: which states show; Recent (on by
// default, its own key v3SbNoRecent) adds every task with something in the last 24 hours, any status;
// older ones come 10 a press with "Show older" (not kept across a relaunch).

enum SbGroup: String, CaseIterable, Identifiable, Sendable {
    case agent, status
    /// None, the flat list (the stored value of the All view it was).
    case all
    var id: String { rawValue }
    var label: String {
        switch self {
        case .agent: "Agent"
        case .status: "Status"
        case .all: "None"
        }
    }

    /// The stored grouping as one of today's: the Actions view (gone) reads as None, anything unknown as
    /// Agent (SidebarTree groupOf).
    static func of(_ v: String?) -> SbGroup {
        if v == "actions" { return .all }
        return SbGroup(rawValue: v ?? "") ?? .agent
    }
}

enum SbDensity: String, CaseIterable, Identifiable, Sendable {
    case compact, rich
    var id: String { rawValue }
    var label: String { self == .compact ? "Compact" : "Rich" }
}

/// The filter's task states: the four statuses, then three that are not a status (marks).
enum SbState: String, CaseIterable, Identifiable, Sendable {
    case needs, working, waiting, done, unread, recent, later
    var id: String { rawValue }
    var label: String {
        switch self {
        case .needs: "Needs you"
        case .working: "Working"
        case .waiting: "Blocked"
        case .done: "Done"
        case .unread: "Unread, any status"
        case .recent: "Recent, any status"
        case .later: "Later (set aside)"
        }
    }

    /// Not a status (Unread, Recent, Later): set apart in the menu.
    var isMark: Bool { self == .unread || self == .recent || self == .later }
}

extension TaskColumn {
    /// The filter state that shows a task of this column (Done · unread: Unread).
    var sbState: SbState {
        switch self {
        case .needs: .needs
        case .work: .working
        case .read: .unread
        case .wait: .waiting
        case .later: .later
        case .done: .done
        }
    }
}

struct SidebarPrefs: Equatable, Sendable {
    var group: SbGroup = .agent
    var density: SbDensity = .rich
    var filter: Set<SbState> = SidebarPrefs.defaultFilter
    var sort: TaskSort = .default
    /// The agent strip across the top (grouped by Status or None only).
    var strip = true

    static let defaultFilter: Set<SbState> = [.needs, .working, .unread, .recent]

    /// The filter button is lit when the list is not the default one: the states or the grouping (the
    /// order does not light it).
    var filterOn: Bool { filter != Self.defaultFilter || group != .agent }

    /// Reset to default: the filter, the grouping, the order and the strip (not the density).
    mutating func reset() {
        filter = Self.defaultFilter
        group = .agent
        sort = .default
        strip = true
    }

    // MARK: Stored as the web stores them

    enum Key {
        static let group = "v3SbGroup"
        static let density = "v3SbDensity"
        static let filter = "v3SbFilter"
        static let noRecent = "v3SbNoRecent"
        static let sort = "v3SbSort"
        static let noStrip = "v3SbNoStrip"
        static let statusFold = "v3SbStatusFold"
        static let recentOpen = "v3SbRecent"
        /// The app version the sidebar chooser was last shown for (web: once per release).
        static let chooserSeen = "v3SbChooserSeen"
        /// Before the shared keys: "Sort tasks" alone.
        static let legacySort = "minbox.taskSort"
    }

    static func load(_ d: UserDefaults = .standard) -> SidebarPrefs {
        var p = SidebarPrefs()
        p.group = SbGroup.of(d.string(forKey: Key.group))
        p.density = SbDensity(rawValue: d.string(forKey: Key.density) ?? "") ?? .rich
        if let f = d.array(forKey: Key.filter) as? [String] {
            p.filter = Set(f.compactMap(SbState.init(rawValue:)).filter { $0 != .recent })
        } else {
            p.filter = defaultFilter.subtracting([.recent])
        }
        // Recent has its own key, so a filter kept from before it existed starts with it on.
        if !d.bool(forKey: Key.noRecent) { p.filter.insert(.recent) }
        p.sort = TaskSort(rawValue: d.string(forKey: Key.sort) ?? d.string(forKey: Key.legacySort) ?? "") ?? .default
        p.strip = !d.bool(forKey: Key.noStrip)
        return p
    }

    func save(_ d: UserDefaults = .standard) {
        d.set(group.rawValue, forKey: Key.group)
        d.set(density.rawValue, forKey: Key.density)
        d.set(SbState.allCases.filter { $0 != .recent && filter.contains($0) }.map(\.rawValue), forKey: Key.filter)
        d.set(!filter.contains(.recent), forKey: Key.noRecent)
        d.set(sort.rawValue, forKey: Key.sort)
        d.set(!strip, forKey: Key.noStrip)
    }

    /// The filter button's spoken summary.
    var spoken: String {
        let states = SbState.allCases.filter { filter.contains($0) }.map(\.label).joined(separator: ", ")
        return "\(states.isEmpty ? "none" : states); grouped by \(group.label); sorted by \(sort.label)"
    }
}

// MARK: - The filter

enum SidebarFilter {
    /// Recent's window: something in the last 24 hours.
    static let recentWindow: TimeInterval = 24 * 3600
    /// "Show older" brings in this many a press.
    static let olderPage = 10
    /// The agent's Recent fold lists at most this many of the last 24 hours.
    static let recentMax = 10

    /// Whether the filter's states show the task, Recent aside: its state is checked, or it is unread and
    /// Unread is (not in Later: set aside is set aside).
    static func byState(_ r: TaskRow, _ filter: Set<SbState>) -> Bool {
        if filter.contains(r.column.sbState) { return true }
        return r.column != .later && filter.contains(.unread) && TaskState.isUnread(r.task, column: r.column)
    }

    /// When something last happened on the task: a done one, when it was done; one set aside, the later
    /// of its last activity and when it was set aside; else its last activity.
    static func recentAt(_ r: TaskRow) -> Date {
        let t = r.task
        if t.status == .done { return TaskState.doneAt(t) ?? .distantPast }
        let at = t.lastActivity ?? t.updatedAt ?? .distantPast
        if r.column == .later, let l = t.laterAt, l > at { return l }
        return at
    }

    /// Whether the filter shows the task: by its state, or Recent is on and it had something in the last
    /// 24 hours (any status), or "Show older" brought it in (`older`: their ids).
    static func shown(_ r: TaskRow, _ filter: Set<SbState>, now: Date = .now, older: Set<String> = []) -> Bool {
        if byState(r, filter) { return true }
        return filter.contains(.recent) && (recentAt(r) >= now.addingTimeInterval(-recentWindow) || older.contains(r.task.id))
    }

    struct Page: Equatable {
        var rows: [TaskRow]
        var ids: Set<String>
        /// Older ones are left past the page.
        var older: Bool
    }

    /// Recent's page of some rows: of the ones the states hide, newest first, the ones of the last 24 hours
    /// (at most `cap`) and then `more` older ones.
    static func recentPage(_ rows: [TaskRow], _ filter: Set<SbState>, more: Int, now: Date = .now, cap: Int = .max) -> Page {
        let all = rows.filter { !byState($0, filter) }
            .map { ($0, recentAt($0)) }
            .enumerated()
            .sorted { x, y in x.element.1 == y.element.1 ? x.offset < y.offset : x.element.1 > y.element.1 }
            .map(\.element)
        let fresh = all.filter { $0.1 >= now.addingTimeInterval(-recentWindow) }.count
        let n = min(fresh, cap) + more
        let page = all.prefix(n).map(\.0)
        return Page(rows: page, ids: Set(page.map(\.task.id)), older: all.count > n)
    }

    // MARK: The lists

    /// An agent's group in the Agent view.
    struct AgentGroup: Identifiable, Equatable {
        var node: AgentNode
        /// The shown tasks, in the chosen order.
        var visible: [TaskRow]
        /// With Recent off: the recent ones the filter hides (the agent's "Recent" fold).
        var recent: [TaskRow]
        /// Older ones are left ("Show older").
        var older: Bool
        var id: String { node.id }
    }

    /// The Agent view: each agent (in the person's order) with its shown tasks; `keep`: the open task,
    /// listed though the filter hides it (what the person looks at stays listed).
    static func agentGroups(_ tree: [AgentNode], prefs: SidebarPrefs, more: [String: Int], keep: String? = nil, now: Date = .now) -> [AgentGroup] {
        let recentOn = prefs.filter.contains(.recent)
        return tree.map { node in
            let page = recentPage(node.tasks, prefs.filter, more: more[node.id] ?? 0, now: now, cap: recentOn ? .max : recentMax)
            let visible = prefs.sort.sorted(node.tasks.filter { shown($0, prefs.filter, now: now, older: recentOn ? page.ids : []) || $0.task.id == keep })
            let listed = Set(visible.map(\.task.id))
            let recent = recentOn ? [] : page.rows.filter { !listed.contains($0.task.id) }
            return AgentGroup(node: node, visible: visible, recent: recent, older: page.older)
        }
    }

    /// The Status view's heads, in the web's order (STATUS_HEADS), and whether each is open by default.
    static let statusHeads: [(column: TaskColumn, title: String, open: Bool)] = [
        (.needs, "Needs you", true), (.work, "Working", true), (.read, "Done · unread", true),
        (.wait, "Blocked", false), (.done, "Done", false), (.later, "Later", false),
    ]

    /// The flat list's shown rows (Status and None views) and whether older ones are left.
    static func flat(_ rows: [TaskRow], prefs: SidebarPrefs, more: Int, keep: String? = nil, now: Date = .now) -> (rows: [TaskRow], older: Bool) {
        let page = recentPage(rows, prefs.filter, more: more, now: now)
        let shownRows = rows.filter { shown($0, prefs.filter, now: now, older: page.ids) || $0.task.id == keep }
        return (prefs.sort.sorted(shownRows), prefs.filter.contains(.recent) && page.older)
    }
}
