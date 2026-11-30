import Foundation

// A task's state, by its data (a port of web/src/v3/taskState.ts). Every open task is in exactly one
// column; a done task is "read" (Done, unread) while its report is unread, then Done for a week. The
// one rule shared by Now, the Agents list and the counts.

enum TaskColumn: String, CaseIterable, Hashable, Sendable {
    /// Needs you: status needs_you, unless the person answered since.
    case needs
    /// Done with an unread report (its status word is Done; unread is a mark).
    case read
    /// Working (and needs_you answered by the person: the ball is with the agent).
    case work
    /// Blocked: waits on someone else.
    case wait
    /// Set aside by the person (Later).
    case later
    /// Done and read, in the last week.
    case done

    /// Attention first: Needs you, Done · unread, Working, Blocked, Later, Done (SidebarTree COL_RANK).
    var rank: Int {
        switch self {
        case .needs: 0
        case .read: 1
        case .work: 2
        case .wait: 3
        case .later: 4
        case .done: 5
        }
    }
}

enum TaskState {
    static let day: TimeInterval = 24 * 3600
    static let week: TimeInterval = 7 * day

    /// When the task was done (its done_at, else its last update).
    static func doneAt(_ t: BoardTask) -> Date? { t.doneAt ?? t.updatedAt }

    /// When the item was set aside, or nil when it is not in Later (or its time passed).
    static func laterOf(at: Date?, until: Date?, now: Date = .now) -> Date? {
        guard let at else { return nil }
        if let until, until <= now { return nil }
        return at
    }

    /// The task's column ignoring Later, or nil when no list shows it (done and read, over a week ago).
    static func baseColumn(_ t: BoardTask, now: Date = .now) -> TaskColumn? {
        switch t.status {
        case .done:
            if t.reportMessage != nil { return .read }
            guard let d = doneAt(t), d >= now.addingTimeInterval(-week) else { return nil }
            return .done
        case .needsYou:
            return t.answeredAt != nil ? .work : .needs
        case .blocked:
            return .wait
        case .working:
            return .work
        }
    }

    /// The column the task shows in (Later when set aside, unless done).
    static func column(_ t: BoardTask, now: Date = .now) -> TaskColumn? {
        let c = baseColumn(t, now: now)
        if let c, c != .done, laterOf(at: t.laterAt, until: t.laterUntil, now: now) != nil { return .later }
        return c
    }

    /// The status word of a row and its tone (SidebarTree COL_WORD): one of the four names. A task in
    /// Later says the status it has there.
    static func word(_ t: BoardTask, column: TaskColumn, now: Date = .now) -> (label: String, tone: StateTone) {
        switch column {
        case .needs: return ("Needs you", .needsYou)
        case .read, .done: return ("Done", .done)
        case .work: return ("Working", .working)
        case .wait: return ("Blocked", .blocked)
        case .later:
            let base = baseColumn(t, now: now)
            return word(t, column: base == nil || base == .later ? .work : base!, now: now)
        }
    }

    /// Whether the task has something unread (a Done · unread task, or an unread agent message).
    static func isUnread(_ t: BoardTask, column: TaskColumn) -> Bool { column == .read || t.unread > 0 }

    /// What the task is doing now, in a line (data.ts standing): its summary, its report, the start of
    /// its newest agent message, else its current step.
    static func standing(_ t: BoardTask) -> String {
        for s in [t.summary, t.report, t.lastLine] {
            let p = plainText(s)
            if !p.isEmpty { return p.count > 280 ? String(p.prefix(279)) + "…" : p }
        }
        if !t.isGoal, t.status != .done, let cur = t.steps.current { return cur.text }
        return ""
    }

    /// A task's checklist progress ("2/5"; a goal: its criteria), never its status.
    static func progress(_ t: BoardTask) -> String {
        let items = t.isGoal && !t.criteria.isEmpty ? t.criteria : t.steps.leaves
        return items.isEmpty ? "" : "\(items.filter(\.done).count)/\(items.count)"
    }

    /// Markdown to one plain line: marks and links dropped, whitespace folded.
    static func plainText(_ s: String) -> String {
        var out = s.replacingOccurrences(of: #"\[([^\]]*)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
        out = out.replacingOccurrences(of: #"[*_`#>]+"#, with: "", options: .regularExpression)
        out = out.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        return out.trimmingCharacters(in: .whitespaces)
    }

    /// The agent a task shows under (parts.tsx taskOwner): its assigned agent, else the agent that spoke
    /// last, else any agent on it (a live one first); with none, the project's most recently active agent.
    static func owner(_ t: BoardTask, sessions: [Session]) -> String? {
        let byId = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let ids = (t.agents.filter { $0.role == "assigned" }.map(\.sessionId) + [t.lastAgent] + t.agents.map(\.sessionId))
            .filter { byId[$0] != nil }
        if let live = ids.first(where: { byId[$0]?.archivedAt == nil }) { return live }
        if let first = ids.first { return first }
        let recent = sessions
            .filter { $0.archivedAt == nil && !$0.isShell && $0.status != "ended" && (t.projectId.isEmpty || $0.projectId == t.projectId) }
            .max { ($0.lastActivity ?? $0.updatedAt ?? .distantPast) < ($1.lastActivity ?? $1.updatedAt ?? .distantPast) }
        return recent?.id
    }
}

/// The five state hues (DESIGN.md "The Five States Rule") and the grey of what is idle.
enum StateTone: Hashable, Sendable {
    case needsYou, working, blocked, done, goal, idle
}
