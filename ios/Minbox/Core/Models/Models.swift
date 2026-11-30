import Foundation

// The server's resources as the native app reads them. Names follow the web (web/src/api.ts,
// web/src/v3/data.ts, web/src/v3/requestData.ts) so a field added there is found here by its name.
// Every model decodes leniently (JSON.swift); ids are strings with the server's prefixes
// (prj_, ses_, tsk_, req_, msg_).

// MARK: - Projects and agents

struct Project: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var dir: String
    var hostName: String
    var archivedAt: Date?
    var pinnedAt: Date?
    var liveSessions: Int
    var lastActivity: Date?

    enum CodingKeys: String, CodingKey {
        case id, name, dir, hostName = "host_name", archivedAt = "archived_at", pinnedAt = "pinned_at"
        case liveSessions = "live_sessions", lastActivity = "last_activity"
    }

    init(id: String, name: String, dir: String = "", hostName: String = "", archivedAt: Date? = nil, pinnedAt: Date? = nil, liveSessions: Int = 0, lastActivity: Date? = nil) {
        self.id = id; self.name = name; self.dir = dir; self.hostName = hostName; self.archivedAt = archivedAt
        self.pinnedAt = pinnedAt; self.liveSessions = liveSessions; self.lastActivity = lastActivity
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.lenient(.id, "")
        name = c.lenient(.name, "")
        dir = c.lenient(.dir, "")
        hostName = c.lenient(.hostName, "")
        archivedAt = c.lenientDate(.archivedAt)
        pinnedAt = c.lenientDate(.pinnedAt)
        liveSessions = c.lenient(.liveSessions, 0)
        lastActivity = c.lenientDate(.lastActivity)
    }
}

/// An agent (the server calls it a session): a coding agent's terminal and its stream. `kind` "shell"
/// is a plain terminal, `role` "chief" is minbox's Chief.
struct Session: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var name: String
    var cwd: String
    /// starting | working | idle | waiting | ended | … (the agent's own state).
    var status: String
    var kind: String
    /// claude | pi | opencode.
    var agent: String
    /// What the agent says it is doing (set_session_title).
    var title: String
    var hostName: String
    var projectId: String
    var role: String
    var archivedAt: Date?
    var createdAt: Date?
    var updatedAt: Date?
    var lastActivity: Date?
    var unread: Int
    var openQuestions: Int
    /// The person's place for it in the Agents list (PUT /api/v3/agents/order); nil: never placed.
    var sidebarPos: Int?

    var isChief: Bool { role == "chief" }
    var isShell: Bool { kind == "shell" }
    var isLive: Bool { archivedAt == nil }
    /// The name shown for it (Chief's is always "Chief").
    var displayName: String { isChief ? "Chief" : name }

    enum CodingKeys: String, CodingKey {
        case id, name, cwd, status, kind, agent, title, role, unread
        case hostName = "host_name", projectId = "project_id", archivedAt = "archived_at", createdAt = "created_at"
        case updatedAt = "updated_at", lastActivity = "last_activity", openQuestions = "open_questions"
        case sidebarPos = "sidebar_pos"
    }

    init(id: String, name: String, cwd: String = "", status: String = "idle", kind: String = "claude", agent: String = "claude", title: String = "", hostName: String = "", projectId: String = "", role: String = "", archivedAt: Date? = nil, createdAt: Date? = nil, updatedAt: Date? = nil, lastActivity: Date? = nil, unread: Int = 0, openQuestions: Int = 0, sidebarPos: Int? = nil) {
        self.id = id; self.name = name; self.cwd = cwd; self.status = status; self.kind = kind; self.agent = agent
        self.title = title; self.hostName = hostName; self.projectId = projectId; self.role = role
        self.archivedAt = archivedAt; self.createdAt = createdAt; self.updatedAt = updatedAt
        self.lastActivity = lastActivity; self.unread = unread; self.openQuestions = openQuestions
        self.sidebarPos = sidebarPos
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.lenient(.id, "")
        name = c.lenient(.name, "")
        cwd = c.lenient(.cwd, "")
        status = c.lenient(.status, "")
        kind = c.lenient(.kind, "")
        agent = c.lenient(.agent, "")
        title = c.lenient(.title, "")
        hostName = c.lenient(.hostName, "")
        projectId = c.lenient(.projectId, "")
        role = c.lenient(.role, "")
        archivedAt = c.lenientDate(.archivedAt)
        createdAt = c.lenientDate(.createdAt)
        updatedAt = c.lenientDate(.updatedAt)
        lastActivity = c.lenientDate(.lastActivity)
        unread = c.lenient(.unread, 0)
        openQuestions = c.lenient(.openQuestions, 0)
        sidebarPos = c.lenient(.sidebarPos)
    }
}

// MARK: - Tasks

/// A task's status: four names, the same everywhere (Needs you, Working, Blocked, Done). A status the
/// app does not know reads as Working, as the web's columnOf does.
enum TaskStatus: String, Codable, Hashable, Sendable, CaseIterable {
    case needsYou = "needs_you"
    case working
    case blocked
    case done

    init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self)) ?? ""
        self = TaskStatus(rawValue: raw) ?? .working
    }

    /// The status's word (data.ts STATUS_LABEL).
    var label: String {
        switch self {
        case .needsYou: "Needs you"
        case .working: "Working"
        case .blocked: "Blocked"
        case .done: "Done"
        }
    }
}

struct Step: Codable, Hashable, Sendable {
    var text: String
    var done: Bool
    var steps: [Step]

    init(text: String, done: Bool = false, steps: [Step] = []) {
        self.text = text; self.done = done; self.steps = steps
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        text = c.lenient(AnyKey("text"), "")
        done = c.lenient(AnyKey("done"), false)
        steps = c.lenient(AnyKey("steps"), [])
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: AnyKey.self)
        try c.encode(text, forKey: AnyKey("text"))
        try c.encode(done, forKey: AnyKey("done"))
        if !steps.isEmpty { try c.encode(steps, forKey: AnyKey("steps")) }
    }
}

extension [Step] {
    /// The checklist's leaves (a step with sub-steps counts by them), as data.ts leaves().
    var leaves: [Step] { flatMap { $0.steps.isEmpty ? [$0] : $0.steps.leaves } }
    /// The step in progress: the first leaf not done.
    var current: Step? { leaves.first { !$0.done } }
}

struct TaskAgent: Decodable, Hashable, Sendable {
    var sessionId: String
    /// assigned | involved.
    var role: String

    init(sessionId: String, role: String) { self.sessionId = sessionId; self.role = role }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        sessionId = c.lenient(AnyKey("session_id"), "")
        role = c.lenient(AnyKey("role"), "")
    }
}

/// An agent message as a task refers to it (the report of a done task, a needs-you task's asking
/// messages). The stream view (a later phase) reads messages in full.
struct MessageRef: Decodable, Hashable, Sendable {
    var id: String
    var body: String
    var createdAt: Date?

    init(id: String, body: String = "", createdAt: Date? = nil) { self.id = id; self.body = body; self.createdAt = createdAt }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        body = c.lenient(AnyKey("body"), "")
        createdAt = c.lenientDate(AnyKey("created_at"))
    }
}

/// A task as the Board lists it (Task + its Board fields; data.ts BoardTask).
struct BoardTask: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var projectId: String
    var title: String
    var summary: String
    var detail: String
    var status: TaskStatus
    var steps: [Step]
    var report: String
    var createdAt: Date?
    var updatedAt: Date?
    var doneAt: Date?
    var agents: [TaskAgent]
    /// "" or "goal".
    var kind: String
    var parentId: String
    var criteria: [Step]
    /// needs_you: what the agent needs from the person; blocked: what it waits on.
    var reason: String
    var statusAt: Date?
    // Board fields.
    var openQuestions: Int
    var unread: Int
    var messageCount: Int
    var lastActivity: Date?
    var lastAgent: String
    var lastLine: String
    var answeredAt: Date?
    var requests: Int
    var blockingRequests: Int
    var laterAt: Date?
    var laterUntil: Date?
    var reportMessage: MessageRef?
    var unreadIds: [String]
    var openMessages: [MessageRef]

    var isGoal: Bool { kind == "goal" }

    enum CodingKeys: String, CodingKey {
        case id, title, summary, detail, status, steps, report, agents, kind, criteria, reason, unread, requests
        case projectId = "project_id", createdAt = "created_at", updatedAt = "updated_at", doneAt = "done_at"
        case parentId = "parent_id", statusAt = "status_at", openQuestions = "open_questions"
        case messageCount = "message_count", lastActivity = "last_activity", lastAgent = "last_agent"
        case lastLine = "last_line", answeredAt = "answered_at", blockingRequests = "blocking_requests"
        case laterAt = "later_at", laterUntil = "later_until", reportMessage = "report_message"
        case unreadIds = "unread_ids", openMessages = "open_messages"
    }

    init(id: String, projectId: String = "", title: String, summary: String = "", detail: String = "", status: TaskStatus = .working, steps: [Step] = [], report: String = "", createdAt: Date? = nil, updatedAt: Date? = nil, doneAt: Date? = nil, agents: [TaskAgent] = [], kind: String = "", parentId: String = "", criteria: [Step] = [], reason: String = "", statusAt: Date? = nil, openQuestions: Int = 0, unread: Int = 0, messageCount: Int = 0, lastActivity: Date? = nil, lastAgent: String = "", lastLine: String = "", answeredAt: Date? = nil, requests: Int = 0, blockingRequests: Int = 0, laterAt: Date? = nil, laterUntil: Date? = nil, reportMessage: MessageRef? = nil, unreadIds: [String] = [], openMessages: [MessageRef] = []) {
        self.id = id; self.projectId = projectId; self.title = title; self.summary = summary; self.detail = detail
        self.status = status; self.steps = steps; self.report = report; self.createdAt = createdAt
        self.updatedAt = updatedAt; self.doneAt = doneAt; self.agents = agents; self.kind = kind
        self.parentId = parentId; self.criteria = criteria; self.reason = reason; self.statusAt = statusAt
        self.openQuestions = openQuestions; self.unread = unread; self.messageCount = messageCount
        self.lastActivity = lastActivity; self.lastAgent = lastAgent; self.lastLine = lastLine
        self.answeredAt = answeredAt; self.requests = requests; self.blockingRequests = blockingRequests
        self.laterAt = laterAt; self.laterUntil = laterUntil; self.reportMessage = reportMessage
        self.unreadIds = unreadIds; self.openMessages = openMessages
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.lenient(.id, "")
        projectId = c.lenient(.projectId, "")
        title = c.lenient(.title, "")
        summary = c.lenient(.summary, "")
        detail = c.lenient(.detail, "")
        status = c.lenient(.status, .working)
        steps = c.lenient(.steps, [])
        report = c.lenient(.report, "")
        createdAt = c.lenientDate(.createdAt)
        updatedAt = c.lenientDate(.updatedAt)
        doneAt = c.lenientDate(.doneAt)
        agents = c.lenient(.agents, [])
        kind = c.lenient(.kind, "")
        parentId = c.lenient(.parentId, "")
        criteria = c.lenient(.criteria, [])
        reason = c.lenient(.reason, "")
        statusAt = c.lenientDate(.statusAt)
        openQuestions = c.lenient(.openQuestions, 0)
        unread = c.lenient(.unread, 0)
        messageCount = c.lenient(.messageCount, 0)
        lastActivity = c.lenientDate(.lastActivity)
        lastAgent = c.lenient(.lastAgent, "")
        lastLine = c.lenient(.lastLine, "")
        answeredAt = c.lenientDate(.answeredAt)
        requests = c.lenient(.requests, 0)
        blockingRequests = c.lenient(.blockingRequests, 0)
        laterAt = c.lenientDate(.laterAt)
        laterUntil = c.lenientDate(.laterUntil)
        reportMessage = c.lenient(.reportMessage)
        unreadIds = c.lenient(.unreadIds, [])
        openMessages = c.lenient(.openMessages, [])
    }
}

/// Per agent on the Board: its unread messages, its open tasks set to needs you, its open requests.
struct AgentCounts: Decodable, Hashable, Sendable {
    var unread: Int
    var needsYou: Int
    var requests: Int

    init(unread: Int = 0, needsYou: Int = 0, requests: Int = 0) { self.unread = unread; self.needsYou = needsYou; self.requests = requests }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        unread = c.lenient(AnyKey("unread"), 0)
        needsYou = c.lenient(AnyKey("needs_you"), 0)
        requests = c.lenient(AnyKey("requests"), 0)
    }
}

/// GET /api/v3/board: every task and goal (done ones of the last week), per agent counts, and the open
/// requests.
struct Board: Decodable, Hashable, Sendable {
    var tasks: [BoardTask]
    var agents: [String: AgentCounts]
    var requests: [AgentRequest]

    init(tasks: [BoardTask] = [], agents: [String: AgentCounts] = [:], requests: [AgentRequest] = []) {
        self.tasks = tasks; self.agents = agents; self.requests = requests
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        tasks = c.lenient(AnyKey("tasks"), [])
        agents = c.lenient(AnyKey("agents"), [:])
        requests = c.lenient(AnyKey("requests"), [])
    }
}
