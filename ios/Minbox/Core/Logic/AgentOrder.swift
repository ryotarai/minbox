import Foundation

// The Agents list's order (web/src/v3/agentOrder.ts, SidebarTree.tsx sortRows / markLabel).
//
// Agents: the person's own order, kept on the server (Session.sidebar_pos, PUT /api/v3/agents/order) so
// the desktop, the phone and this app show the same one. Unplaced agents (from before the first reorder)
// come first, most recently active first, then the placed ones by position; the server puts a new agent
// above them all, so it shows at the top. Chief is never among them.
//
// Tasks: within each agent (by agent) and each status head (by status), in the order chosen in the filter
// menu ("Sort tasks"): Status (attention first, then the most recent: the default), Recently updated,
// Newest first, Oldest first, Title A–Z. Kept per device.

enum AgentOrder {
    /// `agents` (most recently active first) in the person's order.
    static func placed(_ agents: [Session]) -> [Session] {
        agents.enumerated().sorted { a, b in
            let x = a.element.sidebarPos.map(Double.init) ?? -.infinity
            let y = b.element.sidebarPos.map(Double.init) ?? -.infinity
            return x != y ? x < y : a.offset < b.offset
        }.map(\.element)
    }

    /// The order shown: the server's, or one just set here until the server's list has it (an agent the
    /// local order does not know, started meanwhile, goes on top as the server puts it).
    static func shown(_ agents: [Session], local: [String]?) -> [Session] {
        let base = placed(agents)
        guard let local else { return base }
        let byId = Dictionary(base.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let known = Set(local)
        return base.filter { !known.contains($0.id) } + local.compactMap { byId[$0] }
    }

    /// `ids` with `id` put at `index` among the others; nil when nothing moves.
    static func moved(_ ids: [String], _ id: String, to index: Int) -> [String]? {
        guard ids.contains(id) else { return nil }
        var rest = ids.filter { $0 != id }
        rest.insert(id, at: max(0, min(index, rest.count)))
        return rest == ids ? nil : rest
    }

    /// `ids` after a List move (IndexSet + destination offset, as `.onMove` gives them).
    static func moved(_ ids: [String], from: IndexSet, to: Int) -> [String]? {
        var out = ids
        out.move(fromOffsets: from, toOffset: to)
        return out == ids ? nil : out
    }
}

/// "Sort tasks" in the Agents filter menu.
enum TaskSort: String, CaseIterable, Identifiable, Sendable {
    case status, updated, newest, oldest, title
    var id: String { rawValue }
    static let `default` = TaskSort.status

    var label: String {
        switch self {
        case .status: "Status"
        case .updated: "Recently updated"
        case .newest: "Newest first"
        case .oldest: "Oldest first"
        case .title: "Title A–Z"
        }
    }

    /// Rows in this order, stable (equal rows keep the order they came in). Recently updated: the task's
    /// last activity (its update or its newest message, the time a row shows).
    func sorted(_ rows: [TaskRow]) -> [TaskRow] {
        func recent(_ t: BoardTask) -> Date { t.lastActivity ?? t.updatedAt ?? .distantPast }
        func created(_ t: BoardTask) -> Date { t.createdAt ?? .distantPast }
        let cmp: (TaskRow, TaskRow) -> ComparisonResult = { a, z in
            switch self {
            case .status:
                if a.column.rank != z.column.rank { return a.column.rank < z.column.rank ? .orderedAscending : .orderedDescending }
                return Self.desc(recent(a.task), recent(z.task))
            case .updated: return Self.desc(recent(a.task), recent(z.task))
            case .newest: return Self.desc(created(a.task), created(z.task))
            case .oldest: return Self.desc(created(z.task), created(a.task))
            case .title:
                let c = a.task.title.localizedStandardCompare(z.task.title)
                return c != .orderedSame ? c : Self.desc(recent(a.task), recent(z.task))
            }
        }
        return rows.enumerated().sorted { x, y in
            let c = cmp(x.element, y.element)
            return c == .orderedSame ? x.offset < y.offset : c == .orderedAscending
        }.map(\.element)
    }

    /// Newer first.
    private static func desc(_ a: Date, _ b: Date) -> ComparisonResult {
        a == b ? .orderedSame : (a > b ? .orderedAscending : .orderedDescending)
    }
}

extension TaskState {
    /// A row's mark's name (VoiceOver; SidebarTree markLabel): the status word, plus unread, plus Later.
    /// The row shows its status by the mark alone.
    static func markLabel(_ t: BoardTask, column: TaskColumn, now: Date = .now) -> String {
        let w = word(t, column: column, now: now).label
        switch column {
        case .later: return "Later, " + w
        case .read: return "Done, unread"
        case .needs: return w
        default: return isUnread(t, column: column) ? w + ", unread" : w
        }
    }
}
