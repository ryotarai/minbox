import Foundation

// GET /api/v3/search (web/src/v3/data.ts SearchResult): the tasks whose title or summary match, then the
// messages that say it, across every agent.

struct SearchResult: Decodable, Sendable, Equatable {
    var tasks: [BoardTask] = []
    var messages: [SearchHit] = []

    init(tasks: [BoardTask] = [], messages: [SearchHit] = []) {
        self.tasks = tasks; self.messages = messages
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        tasks = c.lenient(AnyKey("tasks"), [])
        messages = c.lenient(AnyKey("messages"), [])
    }
}

/// A message that matches.
struct SearchHit: Decodable, Sendable, Equatable, Identifiable {
    var id: String
    var sessionId: String
    var threadId: String
    /// agent | user.
    var author: String
    var text: String
    var createdAt: Date?
    var tasks: [TaskRef]

    init(id: String, sessionId: String, threadId: String = "", author: String = "agent", text: String, createdAt: Date? = nil, tasks: [TaskRef] = []) {
        self.id = id; self.sessionId = sessionId; self.threadId = threadId; self.author = author
        self.text = text; self.createdAt = createdAt; self.tasks = tasks
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        sessionId = c.lenient(AnyKey("session_id"), "")
        threadId = c.lenient(AnyKey("thread_id"), "")
        author = c.lenient(AnyKey("author"), "agent")
        text = c.lenient(AnyKey("text"), "")
        createdAt = c.lenientDate(AnyKey("created_at"))
        tasks = c.lenient(AnyKey("tasks"), [])
    }

    /// The part of the text around the first match (case-insensitive), with where the match is in it.
    static func excerpt(_ s: String, query q: String) -> (before: String, match: String, after: String) {
        let flat = s.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        guard !q.isEmpty, let r = flat.range(of: q, options: .caseInsensitive) else {
            return (flat.count > 140 ? String(flat.prefix(139)) + "…" : flat, "", "")
        }
        let start = flat.index(r.lowerBound, offsetBy: -50, limitedBy: flat.startIndex) ?? flat.startIndex
        let before = (start > flat.startIndex ? "…" : "") + String(flat[start..<r.lowerBound])
        let rest = String(flat[r.upperBound...])
        return (before, String(flat[r]), rest.count > 90 ? String(rest.prefix(89)) + "…" : rest)
    }
}
