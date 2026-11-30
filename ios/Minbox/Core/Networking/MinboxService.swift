import Foundation

// What the app asks of a minbox server, as one protocol: the live server (LiveMinboxService) and the
// in-memory demo (DemoMinboxService, previews, UI tests, screenshots) both answer it, so every screen
// and the store are written once. New web features add a method here (and a line in PARITY.md).

protocol MinboxService: Sendable {
    func projects() async throws -> [Project]
    func sessions() async throws -> [Session]
    /// GET /api/v3/board (every project when project is empty).
    func board(project: String) async throws -> Board
    /// GET /api/v3/requests?status=open: every agent's open requests.
    func openRequests() async throws -> [AgentRequest]
    /// POST /api/v3/requests/answer. Throws `.conflict` (409) when a request changed since its version.
    func answer(_ answers: [RequestAnswer], words: String) async throws
    /// POST /api/v3/requests/{id}/wait ("Wait for me": stops an auto question's countdown).
    func waitForMe(requestId: String, version: Int?) async throws
    /// POST /api/v3/messages/{id}/commands: allow or deny an agent message's commands.
    func decideCommands(messageId: String, allow: [String], deny: [String]) async throws
    /// POST /api/v3/sessions/{id}/messages: the person writes to an agent (task_id: the task it is about).
    func send(sessionId: String, words: String, taskId: String, thread: String) async throws
    /// The server's events while connected (invalidations: refetch what they name). The stream ends when
    /// the caller's task is cancelled; it reconnects by itself and says so with `.connected`.
    func events() -> AsyncStream<LiveEvent>
}

/// What the event stream tells the store.
enum LiveEvent: Sendable, Equatable {
    /// (Re)connected: anything may have changed while away (the server keeps no replay): refetch all.
    case connected
    /// Lost; reconnecting after `retryIn` seconds.
    case disconnected(retryIn: TimeInterval)
    /// The device is no longer paired: pairing again is the only way back.
    case unpaired
    case event(ServerEvent)
}

struct LiveMinboxService: MinboxService {
    let client: APIClient

    func projects() async throws -> [Project] { try await client.get("/api/projects") }
    func sessions() async throws -> [Session] { try await client.get("/api/sessions") }
    func board(project: String) async throws -> Board { try await client.get("/api/v3/board", query: ["project": project]) }

    func openRequests() async throws -> [AgentRequest] {
        struct R: Decodable { var requests: [AgentRequest]
            init(from decoder: Decoder) throws { requests = try decoder.container(keyedBy: AnyKey.self).lenient(AnyKey("requests"), []) }
        }
        let r: R = try await client.get("/api/v3/requests", query: ["status": "open"])
        return r.requests
    }

    func answer(_ answers: [RequestAnswer], words: String) async throws {
        struct Body: Encodable { var answers: [RequestAnswer]; var words: String }
        let _: Empty = try await client.post("/api/v3/requests/answer", Body(answers: answers, words: words))
    }

    func waitForMe(requestId: String, version: Int?) async throws {
        struct Body: Encodable { var version: Int? }
        let id = requestId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? requestId
        let _: Empty = try await client.post("/api/v3/requests/\(id)/wait", Body(version: version))
    }

    func decideCommands(messageId: String, allow: [String], deny: [String]) async throws {
        struct Body: Encodable { var allow: [String]?; var deny: [String]? }
        let _: Empty = try await client.post("/api/v3/messages/\(messageId)/commands", Body(allow: allow.isEmpty ? nil : allow, deny: deny.isEmpty ? nil : deny))
    }

    func send(sessionId: String, words: String, taskId: String, thread: String) async throws {
        struct Body: Encodable { var words: String; var task_id: String? }
        let _: Empty = try await client.call("POST", "/api/v3/sessions/\(sessionId)/messages", query: ["thread": thread], body: Body(words: words, task_id: taskId.isEmpty ? nil : taskId))
    }

    func events() -> AsyncStream<LiveEvent> { EventStream(client: client).stream() }
}
