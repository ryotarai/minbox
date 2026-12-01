import Foundation

// Requests (internal/store/requests.go, web/src/v3/requestData.ts): what an agent asks the person: a
// question, a command to allow, an action only they can do, an approval. Every change bumps `version`;
// an answer that names the version it saw is refused (409 request_conflict) when the request changed
// or closed since.

enum RequestKind: String, Hashable, Sendable {
    case question, command, action, approval

    /// The word for its kind on a card's head (CatchupPane.tsx).
    var cardLabel: String {
        switch self {
        case .question: "Question"
        case .command: "Command"
        case .approval: "Approval"
        case .action: "To confirm"
        }
    }
}

enum RequestStatus: String, Hashable, Sendable {
    case open, answered, skipped, expired, withdrawn
}

enum QuestionStyle: String, Hashable, Sendable {
    case single, multi, text
}

struct Choice: Codable, Hashable, Sendable, Identifiable {
    var label: String
    var description: String
    var recommended: Bool
    var pros: [String]
    var cons: [String]

    var id: String { label }

    init(label: String, description: String = "", recommended: Bool = false, pros: [String] = [], cons: [String] = []) {
        self.label = label; self.description = description; self.recommended = recommended; self.pros = pros; self.cons = cons
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        label = c.lenient(AnyKey("label"), "")
        description = c.lenient(AnyKey("description"), "")
        recommended = c.lenient(AnyKey("recommended"), false)
        pros = c.lenient(AnyKey("pros"), [])
        cons = c.lenient(AnyKey("cons"), [])
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: AnyKey.self)
        try c.encode(label, forKey: AnyKey("label"))
        if !description.isEmpty { try c.encode(description, forKey: AnyKey("description")) }
        if recommended { try c.encode(true, forKey: AnyKey("recommended")) }
        if !pros.isEmpty { try c.encode(pros, forKey: AnyKey("pros")) }
        if !cons.isEmpty { try c.encode(cons, forKey: AnyKey("cons")) }
    }
}

struct RequestMeta: Decodable, Hashable, Sendable {
    var stopped: String
    var holdsUp: [String]

    init(stopped: String = "", holdsUp: [String] = []) { self.stopped = stopped; self.holdsUp = holdsUp }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        stopped = c.lenient(AnyKey("stopped"), "")
        holdsUp = c.lenient(AnyKey("holds_up"), [])
    }
}

/// A request. `kind` and `status` keep the server's raw words too, so a kind added later is still
/// listed (as a request to open on the web) rather than dropped.
struct AgentRequest: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var kindRaw: String
    var styleRaw: String
    var taskId: String
    var sessionId: String
    var projectId: String
    var threadId: String
    var messageId: String
    var key: String
    var title: String
    var body: String
    var choices: [Choice]
    var recommended: String
    var multi: Bool
    var meta: RequestMeta
    var commandId: String
    var command: String
    var cwd: String
    var blocking: Bool
    var statusRaw: String
    var source: String
    var createdAt: Date?
    var laterAt: Date?
    var laterUntil: Date?
    var version: Int?
    var auto: Bool
    var recommendedReason: String
    var autoAt: Date?
    var autoStopped: Bool
    var autoAnswered: Bool
    var taskTitle: String
    /// A closed request: the person's answer (requestData.ts outcomeOf reads it).
    var answer: MessageAnswer?
    /// A command's run (state pending | allowed | running | done | denied; exit code; stop).
    var run: RequestRun?
    /// Chief's answer to it, waiting on the person (Approve or Reject on this request's card).
    var chiefProposal: ChiefProposal?

    /// minbox asks the person to confirm an action of Chief's (it runs only if they approve).
    var fromChief: Bool { source == "chief" }

    var kind: RequestKind? { RequestKind(rawValue: kindRaw) }
    var status: RequestStatus? { RequestStatus(rawValue: statusRaw) }
    var isOpen: Bool { statusRaw == RequestStatus.open.rawValue }

    /// A question's style (single when not said; `multi: true` on older rows).
    var style: QuestionStyle {
        if let s = QuestionStyle(rawValue: styleRaw) { return s }
        return multi ? .multi : .single
    }

    /// The recommended choice's label: the choice marked recommended, else `recommended` when it names a
    /// choice (CatchupPane.tsx recLabel).
    var recommendedLabel: String? {
        if let c = choices.first(where: { $0.recommended }) { return c.label }
        if !recommended.isEmpty, choices.contains(where: { $0.label == recommended }) { return recommended }
        return nil
    }

    /// When an open auto question answers itself, or nil: none, stopped, closed (requestData.ts autoAtMs).
    var autoAnswersAt: Date? {
        guard !autoStopped, isOpen else { return nil }
        return autoAt
    }

    /// A command's question: what it asks to run.
    var displayTitle: String {
        if kind == .command { return title.isEmpty ? (command.isEmpty ? "Run this command?" : command) : title }
        return title
    }

    enum CodingKeys: String, CodingKey {
        case id, kind, style, key, title, body, choices, recommended, multi, meta, command, cwd, blocking, status, source, version, auto
        case taskId = "task_id", sessionId = "session_id", projectId = "project_id", threadId = "thread_id"
        case messageId = "message_id", commandId = "command_id", createdAt = "created_at", laterAt = "later_at"
        case laterUntil = "later_until", recommendedReason = "recommended_reason", autoAt = "auto_at"
        case autoStopped = "auto_stopped", autoAnswered = "auto_answered", taskTitle = "task_title"
        case answer, run
        case chiefProposal = "chief_proposal"
    }

    init(id: String, kind: RequestKind, style: QuestionStyle = .single, taskId: String = "", sessionId: String = "", projectId: String = "", threadId: String = "", messageId: String = "", key: String = "", title: String, body: String = "", choices: [Choice] = [], recommended: String = "", meta: RequestMeta = RequestMeta(), commandId: String = "", command: String = "", cwd: String = "", blocking: Bool = true, status: RequestStatus = .open, source: String = "agent", createdAt: Date? = nil, laterAt: Date? = nil, laterUntil: Date? = nil, version: Int? = 1, auto: Bool = false, recommendedReason: String = "", autoAt: Date? = nil, autoStopped: Bool = false, autoAnswered: Bool = false, taskTitle: String = "") {
        self.id = id; kindRaw = kind.rawValue; styleRaw = style.rawValue; self.taskId = taskId; self.sessionId = sessionId
        self.projectId = projectId; self.threadId = threadId; self.messageId = messageId; self.key = key
        self.title = title; self.body = body; self.choices = choices; self.recommended = recommended
        multi = style == .multi; self.meta = meta; self.commandId = commandId; self.command = command; self.cwd = cwd
        self.blocking = blocking; statusRaw = status.rawValue; self.source = source; self.createdAt = createdAt
        self.laterAt = laterAt; self.laterUntil = laterUntil; self.version = version; self.auto = auto
        self.recommendedReason = recommendedReason; self.autoAt = autoAt; self.autoStopped = autoStopped
        self.autoAnswered = autoAnswered; self.taskTitle = taskTitle
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.lenient(.id, "")
        kindRaw = c.lenient(.kind, "")
        styleRaw = c.lenient(.style, "")
        taskId = c.lenient(.taskId, "")
        sessionId = c.lenient(.sessionId, "")
        projectId = c.lenient(.projectId, "")
        threadId = c.lenient(.threadId, "")
        messageId = c.lenient(.messageId, "")
        key = c.lenient(.key, "")
        title = c.lenient(.title, "")
        body = c.lenient(.body, "")
        choices = c.lenient(.choices, [])
        recommended = c.lenient(.recommended, "")
        multi = c.lenient(.multi, false)
        meta = c.lenient(.meta, RequestMeta())
        commandId = c.lenient(.commandId, "")
        command = c.lenient(.command, "")
        cwd = c.lenient(.cwd, "")
        blocking = c.lenient(.blocking, false)
        statusRaw = c.lenient(.status, "open")
        source = c.lenient(.source, "")
        createdAt = c.lenientDate(.createdAt)
        laterAt = c.lenientDate(.laterAt)
        laterUntil = c.lenientDate(.laterUntil)
        version = c.lenient(.version)
        auto = c.lenient(.auto, false)
        recommendedReason = c.lenient(.recommendedReason, "")
        autoAt = c.lenientDate(.autoAt)
        autoStopped = c.lenient(.autoStopped, false)
        autoAnswered = c.lenient(.autoAnswered, false)
        taskTitle = c.lenient(.taskTitle, "")
        answer = c.lenient(.answer)
        run = c.lenient(.run)
        chiefProposal = c.lenient(.chiefProposal)
    }

    /// A closed request's outcome in a few words (requestData.ts outcomeOf).
    var outcome: String {
        switch statusRaw {
        case "withdrawn", "expired", "skipped": return statusRaw
        default: break
        }
        if kind == .command {
            guard let c = run, c.state != "denied" else {
                return answer?.selected.first == "Deny" || run?.state == "denied" ? "denied" : "allowed"
            }
            if c.state == "allowed" { return "allowed · queued" }
            if c.state == "running" { return "running…" }
            if c.stop == "skipped" { return "skipped" }
            if c.stop == "stopped" { return "stopped" }
            if !c.error.isEmpty { return "failed" }
            return "exit \(c.exitCode)"
        }
        guard let a = answer else { return statusRaw }
        let v = (a.selected + [a.other, a.text]).filter { !$0.trimmed.isEmpty }.joined(separator: ", ")
        return v.isEmpty ? (a.note.isEmpty ? statusRaw : "note") : v
    }
}

/// A command request's run (store.RunCommand: the fields the stream reads).
struct RequestRun: Decodable, Hashable, Sendable {
    var state: String
    var exitCode: Int
    var stop: String
    var error: String

    init(state: String, exitCode: Int = 0, stop: String = "", error: String = "") {
        self.state = state; self.exitCode = exitCode; self.stop = stop; self.error = error
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        state = c.lenient(AnyKey("state"), "")
        exitCode = c.lenient(AnyKey("exit_code"), 0)
        stop = c.lenient(AnyKey("stop"), "")
        error = c.lenient(AnyKey("error"), "")
    }
}

/// "2 questions, 1 command" (requestData.ts requestCounts).
func requestCounts(_ reqs: [AgentRequest]) -> String {
    let order: [(String, String, String)] = [("question", "question", "questions"), ("command", "command", "commands"), ("action", "action", "actions"), ("approval", "approval", "approvals")]
    return order.compactMap { k, one, many in
        let n = reqs.filter { $0.kindRaw == k }.count
        return n > 0 ? "\(n) \(n == 1 ? one : many)" : nil
    }.joined(separator: ", ")
}

/// The person's answer to one request (POST /api/v3/requests/answer `answers[]`). Empty fields are left
/// out, as the web sends them.
struct RequestAnswer: Encodable, Hashable, Sendable {
    var id: String
    var selected: [String] = []
    var other: String = ""
    var text: String = ""
    var note: String = ""
    var skipped: Bool = false
    var version: Int?

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: AnyKey.self)
        try c.encode(id, forKey: AnyKey("id"))
        if !selected.isEmpty { try c.encode(selected, forKey: AnyKey("selected")) }
        if !other.isEmpty { try c.encode(other, forKey: AnyKey("other")) }
        if !text.isEmpty { try c.encode(text, forKey: AnyKey("text")) }
        if !note.isEmpty { try c.encode(note, forKey: AnyKey("note")) }
        if skipped { try c.encode(true, forKey: AnyKey("skipped")) }
        if let version { try c.encode(version, forKey: AnyKey("version")) }
    }

    /// What the answer says, in a few words ("Lax", "Lax, Strict", the text).
    var said: String {
        if skipped { return "Skipped" }
        if !text.isEmpty { return text }
        return (selected + (other.isEmpty ? [] : [other])).joined(separator: ", ")
    }
}

/// A 409 from an answer: the request changed or closed since the version the answer named.
struct RequestConflict: Decodable, Hashable, Sendable, Error {
    var error: String
    var code: String
    var requestId: String
    var status: String
    var version: Int?

    init(error: String = "", code: String = "request_conflict", requestId: String = "", status: String = "", version: Int? = nil) {
        self.error = error; self.code = code; self.requestId = requestId; self.status = status; self.version = version
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        error = c.lenient(AnyKey("error"), "")
        code = c.lenient(AnyKey("code"), "")
        requestId = c.lenient(AnyKey("request_id"), "")
        status = c.lenient(AnyKey("status"), "")
        version = c.lenient(AnyKey("version"))
    }
}

/// The server-sent events of GET /api/events: invalidations only (refetch what they name).
struct ServerEvent: Decodable, Hashable, Sendable {
    /// sessions, threads, thread, tasks, requests, catchup, suggestions, notifications, projects, hosts,
    /// devices, settings, chief, open, usage, ping, …
    var type: String
    var sessionId: String
    var threadId: String
    var taskId: String
    var projectId: String
    var url: String

    init(type: String, sessionId: String = "", threadId: String = "", taskId: String = "", projectId: String = "", url: String = "") {
        self.type = type; self.sessionId = sessionId; self.threadId = threadId; self.taskId = taskId; self.projectId = projectId; self.url = url
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        type = c.lenient(AnyKey("type"), "")
        sessionId = c.lenient(AnyKey("session_id"), "")
        threadId = c.lenient(AnyKey("thread_id"), "")
        taskId = c.lenient(AnyKey("task_id"), "")
        projectId = c.lenient(AnyKey("project_id"), "")
        url = c.lenient(AnyKey("url"), "")
    }
}
