import Foundation

// New message and New goal (web/src/v3/NewMessage.tsx, NewGoal.tsx; internal/server/route.go):
// POST /api/v3/route picks the agent for the words, POST /api/v3/new sends them, POST /api/v3/tasks
// creates a goal.

/// POST /api/v3/route {text}: the agent a new message is for. source: mention (@agent) · task (a task id
/// in the text) · llm (the helper model) · only (the only agent) · fallback (a guess without the helper's
/// answer) · none (no agent at all: the person chooses). A confidence under 0.5 shows as a best guess.
struct RouteResult: Decodable, Hashable, Sendable {
    var sessionId: String
    var confidence: Double
    var reason: String
    var source: String

    init(sessionId: String, confidence: Double, reason: String, source: String) {
        self.sessionId = sessionId; self.confidence = confidence; self.reason = reason; self.source = source
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        sessionId = c.lenient(AnyKey("session_id"), "")
        confidence = c.lenient(AnyKey("confidence"), 0)
        reason = c.lenient(AnyKey("reason"), "")
        source = c.lenient(AnyKey("source"), "")
    }
}

/// POST /api/v3/new: to an agent's id, or "new" (a new agent in project_id).
struct NewMessageRequest: Encodable, Sendable, Hashable {
    var to: String
    var projectId: String
    var words: String
    var name: String?
    var uploads: [String]?

    enum CodingKeys: String, CodingKey {
        case to, words, name, uploads
        case projectId = "project_id"
    }
}

/// The message a send made: its id, its thread and (when the answer says) its agent.
struct SentMessage: Decodable, Hashable, Sendable {
    var id: String
    var threadId: String
    var sessionId: String

    init(id: String, threadId: String = "", sessionId: String = "") { self.id = id; self.threadId = threadId; self.sessionId = sessionId }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        // The answer is the message, or {message: …}.
        let inner: SentMessage? = c.lenient(AnyKey("message"))
        id = inner?.id ?? c.lenient(AnyKey("id"), "")
        threadId = inner?.threadId ?? c.lenient(AnyKey("thread_id"), "")
        sessionId = inner?.sessionId ?? c.lenient(AnyKey("session_id"), "")
    }
}

/// POST /api/v3/tasks: a goal (kind "goal") with its criteria, its agent, and its run started at once.
struct NewTaskRequest: Encodable, Sendable, Hashable {
    var projectId: String
    var title: String
    var kind: String = "goal"
    var criteria: [Step] = []
    var sessionId: String?
    var autonomous: Bool?
    var maxTurns: Int?

    enum CodingKeys: String, CodingKey {
        case title, kind, criteria, autonomous
        case projectId = "project_id", sessionId = "session_id", maxTurns = "max_turns"
    }
}
