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
    /// POST /api/v3/sessions/{id}/messages with uploads: the composer's send. Returns the message's id.
    func post(sessionId: String, _ o: Outgoing) async throws -> String
    /// GET /api/v3/sessions/{id}/stream (before / after: message ids; limit 0: the server's default).
    func stream(sessionId: String, before: String, after: String, limit: Int) async throws -> StreamPage
    /// GET /api/v3/tasks/{id}.
    func taskDetail(id: String) async throws -> TaskDetail
    /// PATCH /api/v3/tasks/{id} (the person: status, title, steps).
    func patchTask(id: String, _ patch: TaskPatch) async throws
    /// POST /api/v3/later {kind: task, id, until?}; until nil: until anything new happens.
    func later(taskId: String, until: Date?) async throws
    /// DELETE /api/v3/later/{id}.
    func unlater(id: String) async throws
    /// POST /api/v3/read / unread {message_ids}.
    func markRead(_ ids: [String]) async throws
    func markUnread(_ ids: [String]) async throws
    /// GET /api/v3/catchup; watch: POST …/watch (the pane shows it); refresh: POST …/refresh.
    func catchup(_ t: CatchupTarget, action: CatchupAction) async throws -> CatchupState
    /// The reply help: GET /api/threads/{thread}/suggestions, or a task's GET /api/v3/tasks/{id}/suggestions.
    func suggestions(threadId: String, taskId: String) async throws -> SuggestResult
    /// POST /api/uploads?name= (raw body).
    func upload(name: String, data: Data) async throws -> UploadedFile
    /// GET /api/attachments/{id}/raw: an attachment's bytes (the basic viewer).
    func attachmentData(id: String) async throws -> Data
    /// GET /api/attachments/{id}: the attachment and its state on disk (changed, gone, its text).
    func attachment(id: String) async throws -> AttachmentDetail
    /// GET /api/attachments/{id}/raw?v=: the bytes of a version.
    func attachmentRaw(id: String, version: AttachmentVersion) async throws -> Data
    /// GET /api/attachments/{id}/download?v=: the bytes to save or share (as sent with Content-Disposition).
    func attachmentDownload(id: String, version: AttachmentVersion) async throws -> Data
    /// GET /api/attachments/{id}/view?v=: the text, and an HTML page's document with its <base>.
    func attachmentView(id: String, version: AttachmentVersion) async throws -> AttachmentView
    /// GET /api/attachments/{id}/linked?path=: a sibling .md / .html page the file links to.
    func linkedPage(id: String, path: String) async throws -> LinkedPage
    /// GET /api/attachments/{id}/markdown-image?path=&v=: an image a Markdown file shows, relative to its folder.
    func markdownImage(id: String, path: String, version: AttachmentVersion) async throws -> Data
    /// POST /api/markups (raw image): a marked-up image or a comment's picture; its absolute path.
    func uploadMarkup(_ data: Data, mime: String) async throws -> Markup
    /// GET /api/sessions/{id}/tree, …/tree/status, …/tree/file?path=, …/tree/raw?path= (the Files pane).
    func tree(sessionId: String) async throws -> FileTreeListing
    func treeStatus(sessionId: String) async throws -> [TreeStatusEntry]
    func treeFile(sessionId: String, path: String) async throws -> TreeFile
    func treeRaw(sessionId: String, path: String, download: Bool) async throws -> Data
    /// The server's address an attached HTML page's relative files load from (its <base> is server-relative);
    /// nil when there is none (the demo).
    var pageBaseURL: URL? { get }
    /// GET /api/v3/messages/{id}/locate, /api/v3/requests/{id}/locate.
    func locate(messageId: String) async throws -> Located
    func locate(requestId: String) async throws -> Located
    /// POST /api/v3/tasks: a goal (or a task).
    func createTask(_ r: NewTaskRequest) async throws -> BoardTask
    /// PUT /api/v3/agents/order {ids}: the person's order of the Agents list, top first.
    func setAgentOrder(_ ids: [String]) async throws
    /// POST /api/v3/requests/{id}/snooze {until}: hidden from the Actions and the counts until then.
    func snooze(requestId: String, until: Date) async throws
    /// DELETE /api/v3/requests/{id}/snooze: back now.
    func unsnooze(requestId: String) async throws
    /// GET /api/v3/search?q=&project=: tasks, then messages.
    func search(_ q: String, project: String) async throws -> SearchResult
    /// GET /api/chief: whether Chief runs, its session.
    func chief() async throws -> ChiefStatus
    /// POST /api/chief/start, /api/chief/stop: the person turns Chief on or off.
    func chiefStart() async throws -> ChiefStatus
    func chiefStop() async throws -> ChiefStatus
    /// GET /api/chief/audit?limit=: every call Chief made, newest first.
    func chiefAudit(limit: Int) async throws -> [ChiefAuditEntry]
    /// POST /api/chief/proposals {ids, approve}: approves (from this paired device) or rejects Chief's
    /// proposed answers, each once.
    func decideProposals(ids: [String], approve: Bool) async throws -> [ProposalResult]
    /// The server's events while connected (invalidations: refetch what they name). The stream ends when
    /// the caller's task is cancelled; it reconnects by itself and says so with `.connected`.
    func events() -> AsyncStream<LiveEvent>
}

/// The file calls answer "not here" for a service without files (test doubles); the live server and
/// the demo answer them all.
extension MinboxService {
    private var noFiles: APIError { APIError.http(status: 404, code: "", message: "no files here") }
    func attachment(id: String) async throws -> AttachmentDetail { throw noFiles }
    func attachmentRaw(id: String, version: AttachmentVersion) async throws -> Data { throw noFiles }
    func attachmentDownload(id: String, version: AttachmentVersion) async throws -> Data { throw noFiles }
    func attachmentView(id: String, version: AttachmentVersion) async throws -> AttachmentView { throw noFiles }
    func linkedPage(id: String, path: String) async throws -> LinkedPage { throw noFiles }
    func markdownImage(id: String, path: String, version: AttachmentVersion) async throws -> Data { throw noFiles }
    func uploadMarkup(_ data: Data, mime: String) async throws -> Markup { throw noFiles }
    func tree(sessionId: String) async throws -> FileTreeListing { throw noFiles }
    func treeStatus(sessionId: String) async throws -> [TreeStatusEntry] { [] }
    func treeFile(sessionId: String, path: String) async throws -> TreeFile { throw noFiles }
    func treeRaw(sessionId: String, path: String, download: Bool) async throws -> Data { throw noFiles }
    var pageBaseURL: URL? { nil }
    func snooze(requestId: String, until: Date) async throws { throw noFiles }
    func unsnooze(requestId: String) async throws { throw noFiles }
    func search(_ q: String, project: String) async throws -> SearchResult { SearchResult() }
    func chief() async throws -> ChiefStatus { ChiefStatus() }
    func chiefStart() async throws -> ChiefStatus { throw noFiles }
    func chiefStop() async throws -> ChiefStatus { throw noFiles }
    func chiefAudit(limit: Int) async throws -> [ChiefAuditEntry] { [] }
    func decideProposals(ids: [String], approve: Bool) async throws -> [ProposalResult] { throw noFiles }
}

enum CatchupAction: String, Sendable { case get, watch, refresh }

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

    func post(sessionId: String, _ o: Outgoing) async throws -> String {
        struct Body: Encodable { var words: String; var task_id: String?; var uploads: [String]?; var annotations: [Annotation]? }
        struct R: Decodable { var id: String
            init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: AnyKey.self)
                let m: Inner? = c.lenient(AnyKey("message"))
                id = m?.id ?? c.lenient(AnyKey("id"), "")
            }
            struct Inner: Decodable { var id: String }
        }
        let r: R = try await client.post("/api/v3/sessions/\(Self.path(sessionId))/messages", Body(words: o.words, task_id: o.taskId.isEmpty ? nil : o.taskId, uploads: o.uploads.isEmpty ? nil : o.uploads, annotations: o.annotations.isEmpty ? nil : o.annotations))
        return r.id
    }

    func stream(sessionId: String, before: String, after: String, limit: Int) async throws -> StreamPage {
        try await client.get("/api/v3/sessions/\(Self.path(sessionId))/stream", query: ["before": before, "after": after, "limit": limit > 0 ? String(limit) : ""])
    }

    func taskDetail(id: String) async throws -> TaskDetail { try await client.get("/api/v3/tasks/\(Self.path(id))") }

    func patchTask(id: String, _ patch: TaskPatch) async throws {
        let _: Empty = try await client.call("PATCH", "/api/v3/tasks/\(Self.path(id))", body: patch)
    }

    func later(taskId: String, until: Date?) async throws {
        struct Body: Encodable { var kind = "task"; var id: String; var until: String? }
        let _: Empty = try await client.post("/api/v3/later", Body(id: taskId, until: until.map(MBDate.format)))
    }

    func unlater(id: String) async throws {
        let _: Empty = try await client.call("DELETE", "/api/v3/later/\(Self.path(id))", body: nil as Empty?)
    }

    func snooze(requestId: String, until: Date) async throws {
        struct Body: Encodable { var until: String }
        let _: Empty = try await client.post("/api/v3/requests/\(Self.path(requestId))/snooze", Body(until: MBDate.format(until)))
    }

    func unsnooze(requestId: String) async throws {
        let _: Empty = try await client.call("DELETE", "/api/v3/requests/\(Self.path(requestId))/snooze", body: nil as Empty?)
    }

    func search(_ q: String, project: String) async throws -> SearchResult {
        try await client.get("/api/v3/search", query: ["q": q, "project": project])
    }

    func markRead(_ ids: [String]) async throws {
        struct Body: Encodable { var message_ids: [String] }
        let _: Empty = try await client.post("/api/v3/read", Body(message_ids: ids))
    }

    func markUnread(_ ids: [String]) async throws {
        struct Body: Encodable { var message_ids: [String] }
        let _: Empty = try await client.post("/api/v3/unread", Body(message_ids: ids))
    }

    func catchup(_ t: CatchupTarget, action: CatchupAction) async throws -> CatchupState {
        switch action {
        case .get: try await client.get("/api/v3/catchup", query: t.query)
        case .watch: try await client.call("POST", "/api/v3/catchup/watch", query: t.query, body: nil as Empty?)
        case .refresh: try await client.call("POST", "/api/v3/catchup/refresh", query: t.query, body: nil as Empty?)
        }
    }

    func suggestions(threadId: String, taskId: String) async throws -> SuggestResult {
        if !taskId.isEmpty { return try await client.get("/api/v3/tasks/\(Self.path(taskId))/suggestions") }
        return try await client.get("/api/threads/\(Self.path(threadId))/suggestions")
    }

    func upload(name: String, data: Data) async throws -> UploadedFile {
        var req = URLRequest(url: client.url("/api/uploads", query: ["name": name]))
        req.httpMethod = "POST"
        req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        req.httpBody = data
        req.timeoutInterval = 300
        let (d, _) = try await client.send(req)
        do { return try JSONDecoder().decode(UploadedFile.self, from: d) } catch { throw APIError.decoding(String(describing: error)) }
    }

    func attachmentData(id: String) async throws -> Data {
        var req = URLRequest(url: client.url("/api/attachments/\(Self.path(id))/raw"))
        req.timeoutInterval = 120
        return try await client.send(req).0
    }

    func attachment(id: String) async throws -> AttachmentDetail { try await client.get("/api/attachments/\(Self.path(id))") }

    func attachmentRaw(id: String, version: AttachmentVersion) async throws -> Data {
        try await bytes("/api/attachments/\(Self.path(id))/raw", ["v": version.rawValue])
    }

    func attachmentDownload(id: String, version: AttachmentVersion) async throws -> Data {
        try await bytes("/api/attachments/\(Self.path(id))/download", ["v": version.rawValue])
    }

    func attachmentView(id: String, version: AttachmentVersion) async throws -> AttachmentView {
        try await client.get("/api/attachments/\(Self.path(id))/view", query: ["v": version.rawValue])
    }

    func linkedPage(id: String, path: String) async throws -> LinkedPage {
        try await client.get("/api/attachments/\(Self.path(id))/linked", query: ["path": path])
    }

    func markdownImage(id: String, path: String, version: AttachmentVersion) async throws -> Data {
        try await bytes("/api/attachments/\(Self.path(id))/markdown-image", ["path": path, "v": version.rawValue])
    }

    func uploadMarkup(_ data: Data, mime: String) async throws -> Markup {
        var req = URLRequest(url: client.url("/api/markups"))
        req.httpMethod = "POST"
        req.setValue(mime, forHTTPHeaderField: "Content-Type")
        req.httpBody = data
        req.timeoutInterval = 300
        let (d, _) = try await client.send(req)
        do { return try JSONDecoder().decode(Markup.self, from: d) } catch { throw APIError.decoding(String(describing: error)) }
    }

    func tree(sessionId: String) async throws -> FileTreeListing { try await client.get("/api/sessions/\(Self.path(sessionId))/tree") }

    func treeStatus(sessionId: String) async throws -> [TreeStatusEntry] {
        struct R: Decodable { var entries: [TreeStatusEntry]
            init(from decoder: Decoder) throws { entries = try decoder.container(keyedBy: AnyKey.self).lenient(AnyKey("entries"), []) }
        }
        let r: R = try await client.get("/api/sessions/\(Self.path(sessionId))/tree/status")
        return r.entries
    }

    func treeFile(sessionId: String, path: String) async throws -> TreeFile {
        try await client.get("/api/sessions/\(Self.path(sessionId))/tree/file", query: ["path": path])
    }

    func treeRaw(sessionId: String, path: String, download: Bool) async throws -> Data {
        try await bytes("/api/sessions/\(Self.path(sessionId))/tree/raw", ["path": path, "download": download ? "1" : ""])
    }

    var pageBaseURL: URL? { client.baseURL }

    private func bytes(_ path: String, _ query: [String: String]) async throws -> Data {
        var req = URLRequest(url: client.url(path, query: query))
        req.timeoutInterval = 120
        return try await client.send(req).0
    }

    func locate(messageId: String) async throws -> Located { try await client.get("/api/v3/messages/\(Self.path(messageId))/locate") }
    func locate(requestId: String) async throws -> Located { try await client.get("/api/v3/requests/\(Self.path(requestId))/locate") }

    func createTask(_ r: NewTaskRequest) async throws -> BoardTask { try await client.post("/api/v3/tasks", r) }

    func setAgentOrder(_ ids: [String]) async throws {
        struct Body: Encodable { var ids: [String] }
        let _: Empty = try await client.call("PUT", "/api/v3/agents/order", body: Body(ids: ids))
    }

    func chief() async throws -> ChiefStatus { try await client.get("/api/chief") }
    func chiefStart() async throws -> ChiefStatus { try await client.call("POST", "/api/chief/start", body: nil as Empty?) }
    func chiefStop() async throws -> ChiefStatus { try await client.call("POST", "/api/chief/stop", body: nil as Empty?) }

    func chiefAudit(limit: Int) async throws -> [ChiefAuditEntry] {
        struct R: Decodable { var entries: [ChiefAuditEntry]
            init(from decoder: Decoder) throws { entries = try decoder.container(keyedBy: AnyKey.self).lenient(AnyKey("entries"), []) }
        }
        let r: R = try await client.get("/api/chief/audit", query: ["limit": String(limit)])
        return r.entries
    }

    func decideProposals(ids: [String], approve: Bool) async throws -> [ProposalResult] {
        struct Body: Encodable { var ids: [String]; var approve: Bool }
        struct R: Decodable { var results: [ProposalResult]
            init(from decoder: Decoder) throws { results = try decoder.container(keyedBy: AnyKey.self).lenient(AnyKey("results"), []) }
        }
        let r: R = try await client.post("/api/chief/proposals", Body(ids: ids, approve: approve))
        return r.results
    }

    func events() -> AsyncStream<LiveEvent> { EventStream(client: client).stream() }

    /// An id as one path segment.
    static func path(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? s }
}
