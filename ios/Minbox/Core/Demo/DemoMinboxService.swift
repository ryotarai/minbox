import Foundation

// An in-memory minbox (-MinboxDemo YES): previews, UI tests and screenshots without a server. It keeps
// the server's rules that the screens depend on: answers close requests and bump versions, a stale
// version is refused with a conflict, a task whose requests are all answered goes back to Working, and
// every change is announced as the live server's events would be.

actor DemoMinboxService: MinboxService {
    private var data: DemoData
    private var listeners: [UUID: AsyncStream<LiveEvent>.Continuation] = [:]

    init(now: Date = .now) {
        data = DemoData.make(now: now)
    }

    func projects() async throws -> [Project] { data.projects }
    func sessions() async throws -> [Session] { data.sessions }

    func board(project: String) async throws -> Board {
        Board(tasks: data.tasks, agents: data.agentCounts(), requests: data.requests.filter(\.isOpen))
    }

    func openRequests() async throws -> [AgentRequest] { data.requests.filter(\.isOpen) }

    func answer(_ answers: [RequestAnswer], words: String) async throws {
        // All or none, as the server claims them.
        for a in answers {
            guard let r = data.requests.first(where: { $0.id == a.id }) else { throw APIError.http(status: 404, code: "", message: "no such request") }
            if !r.isOpen || (a.version != nil && a.version != r.version) {
                throw APIError.conflict(RequestConflict(error: "request changed", requestId: r.id, status: r.statusRaw, version: r.version))
            }
        }
        for a in answers { close(a.id, as: a.skipped ? .skipped : .answered) }
        emit("requests")
    }

    func waitForMe(requestId: String, version: Int?) async throws {
        guard let i = data.requests.firstIndex(where: { $0.id == requestId }) else { return }
        var r = data.requests[i]
        if !r.isOpen || (version != nil && version != r.version) {
            throw APIError.conflict(RequestConflict(error: "request changed", requestId: r.id, status: r.statusRaw, version: r.version))
        }
        r.autoStopped = true
        r.autoAt = nil
        r.version = (r.version ?? 1) + 1
        data.requests[i] = r
        emit("requests")
    }

    func decideCommands(messageId: String, allow: [String], deny: [String]) async throws {
        for id in allow + deny {
            if let r = data.requests.first(where: { $0.commandId == id && $0.isOpen }) { close(r.id, as: .answered) }
        }
        emit("requests")
    }

    func send(sessionId: String, words: String, taskId: String, thread: String) async throws {
        _ = try await post(sessionId: sessionId, Outgoing(words: words, taskId: taskId))
    }

    func post(sessionId: String, _ o: Outgoing) async throws -> String {
        data.serial += 1
        let id = String(format: "msg_demo%012d", data.serial)
        let ref = data.tasks.first { $0.id == o.taskId }.map { TaskRef(taskId: $0.id, title: $0.title, status: $0.status, source: "person") }
        let names = o.uploads.map { u in data.uploads[u] ?? u }
        let atts = names.enumerated().map { i, n in MessageAttachment(id: "att_\(id)_\(i)", name: n, type: n.hasSuffix(".png") || n.hasSuffix(".jpg") ? "image" : "file") }
        let m = StreamMessage(id: id, sessionId: sessionId, author: "user", body: o.words, words: o.words, createdAt: Date(), delivery: "delivered", tasks: ref.map { [$0] } ?? [], attachments: atts)
        data.streams[sessionId, default: []].append(m)
        if let i = data.tasks.firstIndex(where: { $0.id == o.taskId }) { data.tasks[i].answeredAt = Date() }
        emit("thread", session: sessionId)
        return id
    }

    func stream(sessionId: String, before: String, after: String, limit: Int) async throws -> StreamPage {
        let all = data.streams[sessionId] ?? []
        var list = all
        if !before.isEmpty, let i = list.firstIndex(where: { $0.id == before }) { list = Array(list[..<i]) }
        if !after.isEmpty, let i = list.firstIndex(where: { $0.id == after }) { list = Array(list[(i + 1)...]) }
        let n = limit > 0 ? limit : data.pageSize
        let more = list.count > n
        let page = Array(list.suffix(n))
        let from = page.first?.createdAt ?? .distantPast
        let events = data.events.filter { e in page.isEmpty ? false : (e.at ?? .distantPast) >= from && all.contains { $0.tasks.contains { $0.taskId == e.taskId } } }
        let reqs = data.requests.filter { $0.sessionId == sessionId }
        return StreamPage(messages: page.map(withRequests), hasMore: more, streamThreadId: "thr_" + sessionId, taskEvents: events, requests: reqs)
    }

    func taskDetail(id: String) async throws -> TaskDetail {
        guard let t = data.tasks.first(where: { $0.id == id }) else { throw APIError.http(status: 404, code: "", message: "no such task") }
        let msgs = data.streams.values.flatMap { $0 }.filter { $0.task?.taskId == id }.sorted { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }
        let events = [TaskEvent(id: "ev_\(id)", taskId: id, at: msgs.first?.createdAt?.addingTimeInterval(-60), kind: "handoff", text: "Handed to \(data.sessions.first { $0.id == t.lastAgent }?.name ?? "the agent")")]
        return TaskDetail(task: t, messages: msgs.map(withRequests), events: msgs.isEmpty ? [] : events, requests: data.requests.filter { $0.taskId == id })
    }

    func patchTask(id: String, _ patch: TaskPatch) async throws {
        guard let i = data.tasks.firstIndex(where: { $0.id == id }) else { return }
        if let t = patch.title { data.tasks[i].title = t }
        if let st = patch.status { data.tasks[i].status = st; data.tasks[i].answeredAt = nil; data.tasks[i].statusAt = Date() }
        if let steps = patch.steps { data.tasks[i].steps = steps }
        if let c = patch.criteria { data.tasks[i].criteria = c }
        emit("tasks")
    }

    func later(taskId: String, until: Date?) async throws {
        guard let i = data.tasks.firstIndex(where: { $0.id == taskId }) else { return }
        data.tasks[i].laterAt = Date()
        data.tasks[i].laterUntil = until
        emit("tasks")
    }

    func unlater(id: String) async throws {
        guard let i = data.tasks.firstIndex(where: { $0.id == id }) else { return }
        data.tasks[i].laterAt = nil
        data.tasks[i].laterUntil = nil
        emit("tasks")
    }

    func markRead(_ ids: [String]) async throws { setRead(ids, Date()) }
    func markUnread(_ ids: [String]) async throws { setRead(ids, nil) }

    func catchup(_ t: CatchupTarget, action: CatchupAction) async throws -> CatchupState {
        let bullets: [String]
        switch t {
        case .session("ses_api"): bullets = ["**Safari login loop**: the cookie is dropped on the OAuth redirect; waiting on your **SameSite** pick.", "**Retry backoff**: written with jitter; the queue's tests wait for your **Allow**."]
        case .session("ses_web"): bullets = ["**Devices screen**: list and revoke done; the rename needs a **schema change** you approve."]
        case .task("tsk_login"): bullets = ["Safari drops the session cookie on the **OAuth redirect**, so the login loops.", "**Lax** fixes it and keeps CSRF protection; goes ahead with it in a few minutes unless you pick."]
        case .task(let id): bullets = data.tasks.first { $0.id == id }.map { ["**\($0.title)**: \($0.summary.isEmpty ? "in progress" : $0.summary)."] } ?? []
        case .session: bullets = []
        }
        return CatchupState(bullets: bullets, status: action == .refresh ? "generating" : "fresh", updatedAt: Date().addingTimeInterval(-180))
    }

    func suggestions(threadId: String, taskId: String) async throws -> SuggestResult {
        SuggestResult(questions: [
            ReplyQuestion(question: "Ship the backoff behind a flag?", options: [.init(label: "Yes, off by default"), .init(label: "No, on for everyone")]),
            ReplyQuestion(question: "Which queues should use it?", kind: "multi", options: [.init(label: "Webhooks"), .init(label: "Emails"), .init(label: "Exports")]),
        ])
    }

    func upload(name: String, data bytes: Data) async throws -> UploadedFile {
        data.serial += 1
        let id = "upl_\(data.serial)"
        data.uploads[id] = name
        return UploadedFile(uploadId: id, name: name, size: bytes.count)
    }

    func attachmentData(id: String) async throws -> Data { DemoFiles.bytes(id, version: .current) }

    func attachment(id: String) async throws -> AttachmentDetail {
        guard let d = DemoFiles.detail(id, at: data.streams["ses_api"]?.first { $0.id == "msg_3" }?.createdAt) else {
            // A file the person sent in the demo: a plain file.
            let a = data.streams.values.flatMap { $0 }.flatMap(\.attachments).first { $0.id == id } ?? MessageAttachment(id: id, name: id)
            return AttachmentDetail(attachment: a, textSent: "Demo attachment \(id)\n", textCurrent: "Demo attachment \(id)\n")
        }
        return d
    }

    func attachmentRaw(id: String, version: AttachmentVersion) async throws -> Data { DemoFiles.bytes(id, version: version) }
    func attachmentDownload(id: String, version: AttachmentVersion) async throws -> Data { DemoFiles.bytes(id, version: version) }

    func attachmentView(id: String, version: AttachmentVersion) async throws -> AttachmentView {
        let text = String(decoding: DemoFiles.bytes(id, version: version), as: UTF8.self)
        return AttachmentView(text: text, html: id == "att_page" ? text : nil)
    }

    func linkedPage(id: String, path: String) async throws -> LinkedPage {
        throw APIError.http(status: 404, code: "", message: "no such page")
    }

    func markdownImage(id: String, path: String, version: AttachmentVersion) async throws -> Data { DemoFiles.screenshot() }

    func uploadMarkup(_ bytes: Data, mime: String) async throws -> Markup {
        data.serial += 1
        return Markup(path: "/demo/markups/markup-\(data.serial).png", name: "markup-\(data.serial).png")
    }

    func tree(sessionId: String) async throws -> FileTreeListing {
        FileTreeListing(root: data.sessions.first { $0.id == sessionId }?.cwd ?? "~", git: true, paths: DemoFiles.tree)
    }

    func treeStatus(sessionId: String) async throws -> [TreeStatusEntry] { DemoFiles.status }

    func treeFile(sessionId: String, path: String) async throws -> TreeFile {
        guard let f = DemoFiles.treeFile(path) else { throw APIError.http(status: 404, code: "", message: "no such file") }
        return f
    }

    func treeRaw(sessionId: String, path: String, download: Bool) async throws -> Data {
        path.hasSuffix(".png") ? DemoFiles.screenshot() : Data((DemoFiles.treeFile(path)?.text ?? "").utf8)
    }

    nonisolated var pageBaseURL: URL? { nil }

    func locate(messageId: String) async throws -> Located {
        for (sid, list) in data.streams where list.contains(where: { $0.id == messageId }) { return Located(sessionId: sid, messageId: messageId) }
        throw APIError.http(status: 404, code: "", message: "no such message")
    }

    func locate(requestId: String) async throws -> Located {
        guard let r = data.requests.first(where: { $0.id == requestId }) else { throw APIError.http(status: 404, code: "", message: "no such request") }
        return Located(sessionId: r.sessionId, taskId: r.taskId, messageId: r.messageId)
    }

    func route(text: String) async throws -> RouteResult {
        // A short pause, as the helper model takes one (the To line shows "Picking an agent…").
        try await Task.sleep(for: .milliseconds(350))
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let cands = data.sessions.filter { $0.archivedAt == nil && !$0.isShell }
            .sorted { ($0.lastActivity ?? .distantPast) > ($1.lastActivity ?? .distantPast) }
        guard !words.isEmpty else { return RouteResult(sessionId: "", confidence: 0, reason: "no text yet", source: "none") }
        guard let recent = cands.first else { return RouteResult(sessionId: "", confidence: 0, reason: "no agent is running", source: "none") }
        // @name decides at once.
        if let m = words.range(of: #"@([A-Za-z0-9_.-]+)"#, options: .regularExpression) {
            let name = words[m].dropFirst().lowercased()
            if let a = cands.first(where: { $0.displayName.lowercased() == name }) {
                return RouteResult(sessionId: a.id, confidence: 1, reason: "you wrote @\(a.displayName)", source: "mention")
            }
        }
        // The agent whose name, title and tasks share the most words with the text.
        let lower = words.lowercased()
        let tokens = Set(lower.split { !$0.isLetter }.map(String.init).filter { $0.count >= 4 })
        let scored = cands.map { a -> (Session, [String]) in
            let mine = data.tasks.filter { $0.agents.contains { $0.sessionId == a.id } }.map { $0.title + " " + $0.summary }.joined(separator: " ")
            let doc = (a.name + " " + a.title + " " + mine).lowercased()
            return (a, tokens.filter { doc.contains($0) }.sorted())
        }.sorted { $0.1.count > $1.1.count }
        if let best = scored.first, !best.1.isEmpty, scored.count == 1 || best.1.count > scored[1].1.count {
            return RouteResult(sessionId: best.0.id, confidence: 0.85, reason: "its work is about " + best.1.prefix(3).joined(separator: ", "), source: "llm")
        }
        return RouteResult(sessionId: recent.id, confidence: 0.3, reason: "nothing matches, so the most recent one", source: "llm")
    }

    func newMessage(_ r: NewMessageRequest) async throws -> SentMessage {
        var to = r.to
        if to == "new" {
            data.serial += 1
            let id = "ses_new\(data.serial)"
            let name = (r.name ?? "").isEmpty ? "agent-\(data.serial)" : r.name!
            let top = (data.sessions.compactMap(\.sidebarPos).min() ?? 0) - 1
            data.sessions.append(Session(id: id, name: name, status: "starting", projectId: r.projectId, createdAt: Date(), lastActivity: Date(),
                                         sidebarPos: data.sessions.contains { $0.sidebarPos != nil } ? top : nil))
            to = id
            emit("sessions")
        }
        guard data.sessions.contains(where: { $0.id == to }) else { throw APIError.http(status: 400, code: "", message: "pick an agent, or a project for the message") }
        let id = try await post(sessionId: to, Outgoing(words: r.words, uploads: r.uploads ?? []))
        if let i = data.sessions.firstIndex(where: { $0.id == to }) { data.sessions[i].lastActivity = Date() }
        return SentMessage(id: id, threadId: "thr_" + to, sessionId: to)
    }

    func createTask(_ r: NewTaskRequest) async throws -> BoardTask {
        data.serial += 1
        let t = BoardTask(id: "tsk_new\(data.serial)", projectId: r.projectId, title: r.title, status: .working, createdAt: Date(), updatedAt: Date(),
                          agents: r.sessionId.map { [TaskAgent(sessionId: $0, role: "assigned")] } ?? [], kind: r.kind, criteria: r.criteria,
                          lastActivity: Date(), lastAgent: r.sessionId ?? "")
        data.tasks.append(t)
        emit("tasks")
        return t
    }

    func setAgentOrder(_ ids: [String]) async throws {
        guard !ids.isEmpty, Set(ids).count == ids.count, ids.allSatisfy({ id in data.sessions.contains { $0.id == id } }) else {
            throw APIError.http(status: 400, code: "", message: "ids: unknown agent")
        }
        // The listed sessions trade the slots they held; then every session is placed 0..n-1 (store.SetSessionOrder).
        let current = data.sessions.enumerated().sorted { a, b in
            let x = a.element.sidebarPos.map(Double.init) ?? -.infinity, y = b.element.sidebarPos.map(Double.init) ?? -.infinity
            return x != y ? x < y : (a.element.lastActivity ?? .distantPast) > (b.element.lastActivity ?? .distantPast)
        }.map(\.element.id)
        let listed = Set(ids)
        var it = ids.makeIterator()
        let next = current.map { listed.contains($0) ? it.next()! : $0 }
        for (pos, id) in next.enumerated() {
            if let i = data.sessions.firstIndex(where: { $0.id == id }) { data.sessions[i].sidebarPos = pos }
        }
        emit("sessions")
    }

    func threadSession(_ threadId: String) async throws -> String {
        threadId.hasPrefix("thr_") ? String(threadId.dropFirst(4)) : ""
    }

    private func setRead(_ ids: [String], _ at: Date?) {
        let set = Set(ids)
        for k in data.streams.keys {
            for i in data.streams[k]!.indices where set.contains(data.streams[k]![i].id) { data.streams[k]![i].readAt = at }
        }
        for i in data.sessions.indices {
            data.sessions[i].unread = (data.streams[data.sessions[i].id] ?? []).filter { $0.isAgent && $0.readAt == nil }.count
        }
        emit("tasks")
    }

    /// A message with the requests it made (any state), as the server adds them.
    private func withRequests(_ m: StreamMessage) -> StreamMessage {
        var m = m
        m.requests = data.requests.filter { $0.messageId == m.id }
        m.open = m.requests.filter { $0.isOpen && $0.kind == .question }.count
        return m
    }

    nonisolated func events() -> AsyncStream<LiveEvent> {
        AsyncStream { c in
            let id = UUID()
            Task { await self.listen(id, c) }
            c.onTermination = { _ in Task { await self.unlisten(id) } }
        }
    }

    // MARK: -

    private func listen(_ id: UUID, _ c: AsyncStream<LiveEvent>.Continuation) {
        listeners[id] = c
        c.yield(.connected)
    }

    private func unlisten(_ id: UUID) { listeners[id] = nil }

    private func emit(_ type: String, session: String = "") {
        for c in listeners.values { c.yield(.event(ServerEvent(type: type, sessionId: session))) }
    }

    private func close(_ id: String, as status: RequestStatus) {
        guard let i = data.requests.firstIndex(where: { $0.id == id }) else { return }
        data.requests[i].statusRaw = status.rawValue
        data.requests[i].version = (data.requests[i].version ?? 1) + 1
        let task = data.requests[i].taskId
        if !data.requests.contains(where: { $0.taskId == task && $0.isOpen }), let t = data.tasks.firstIndex(where: { $0.id == task }) {
            data.tasks[t].answeredAt = Date()
        }
    }
}

/// The demo's content: three agents of two projects, tasks in every state, and one request of each kind.
struct DemoData: Sendable {
    var projects: [Project]
    var sessions: [Session]
    var tasks: [BoardTask]
    var requests: [AgentRequest]
    /// Each agent's stream, oldest first.
    var streams: [String: [StreamMessage]] = [:]
    var events: [StreamTaskEvent] = []
    var uploads: [String: String] = [:]
    var serial = 0
    /// How many messages a stream page holds (the server's default is larger).
    var pageSize = 40

    func agentCounts() -> [String: AgentCounts] {
        var out: [String: AgentCounts] = [:]
        for s in sessions { out[s.id] = AgentCounts(unread: s.unread) }
        return out
    }

    static func make(now: Date) -> DemoData {
        func ago(_ m: Double) -> Date { now.addingTimeInterval(-m * 60) }
        let api = Project(id: "prj_api", name: "api", dir: "~/src/api", liveSessions: 2, lastActivity: ago(1))
        let web = Project(id: "prj_web", name: "web", dir: "~/src/web", liveSessions: 1, lastActivity: ago(3))
        let sessions = [
            Session(id: "ses_api", name: "api-server", cwd: "~/src/api", status: "working", title: "Fixing the Safari login loop", projectId: api.id, lastActivity: ago(1), unread: 1),
            Session(id: "ses_web", name: "web-ui", cwd: "~/src/web", status: "idle", title: "Settings screen", projectId: web.id, lastActivity: ago(3)),
            Session(id: "ses_docs", name: "docs", cwd: "~/src/api", status: "working", title: "Release notes", projectId: api.id, lastActivity: ago(12)),
            Session(id: "ses_chief", name: "Chief", status: "idle", projectId: api.id, role: "chief", lastActivity: ago(30)),
        ]
        func agent(_ s: String) -> [TaskAgent] { [TaskAgent(sessionId: s, role: "assigned")] }
        let tasks = [
            BoardTask(id: "tsk_login", projectId: api.id, title: "Fix the Safari login loop", status: .needsYou,
                      steps: [Step(text: "Reproduce on Safari 18", done: true), Step(text: "Pick a SameSite policy"), Step(text: "Ship the fix")],
                      agents: agent("ses_api"), reason: "Pick a SameSite policy", statusAt: ago(4), lastActivity: ago(4), lastAgent: "ses_api"),
            BoardTask(id: "tsk_backoff", projectId: api.id, title: "Write the retry backoff", summary: "Exponential backoff with jitter for the webhook queue",
                      status: .working, steps: [Step(text: "Find the queue", done: true), Step(text: "Write it"), Step(text: "Test it")],
                      agents: agent("ses_api"), lastActivity: ago(2), lastAgent: "ses_api"),
            BoardTask(id: "tsk_staging", projectId: api.id, title: "Pick a staging window", status: .needsYou, agents: agent("ses_docs"),
                      reason: "Say when staging is free", statusAt: ago(20), lastActivity: ago(20), lastAgent: "ses_docs"),
            BoardTask(id: "tsk_notes", projectId: api.id, title: "Draft the 1.4 release notes", summary: "Collecting merged PRs since 1.3",
                      status: .working, agents: agent("ses_docs"), lastActivity: ago(12), lastAgent: "ses_docs"),
            BoardTask(id: "tsk_deploy", projectId: api.id, title: "Wait for the staging deploy", status: .blocked, agents: agent("ses_docs"),
                      reason: "CI run #8812", lastActivity: ago(40), lastAgent: "ses_docs"),
            BoardTask(id: "tsk_settings", projectId: web.id, title: "Settings › Devices screen", status: .needsYou,
                      steps: [Step(text: "List devices", done: true), Step(text: "Revoke", done: true), Step(text: "Rename")],
                      agents: agent("ses_web"), reason: "Approve the schema change", statusAt: ago(8), lastActivity: ago(8), lastAgent: "ses_web"),
            BoardTask(id: "tsk_logs", projectId: web.id, title: "Rotate the client logs", status: .done, report: "Rotated at 5 MB; old file kept as .1", doneAt: ago(50), agents: agent("ses_web"), lastActivity: ago(50), lastAgent: "ses_web",
                      reportMessage: MessageRef(id: "msg_logs", body: "Rotated at 5 MB"), unreadIds: ["msg_logs"]),
        ]
        let requests = [
            AgentRequest(id: "req_samesite", kind: .question, taskId: "tsk_login", sessionId: "ses_api", projectId: api.id, messageId: "msg_1",
                         title: "Which SameSite policy for the session cookie?",
                         body: "Safari drops the cookie on the OAuth redirect, so the login loops. Lax fixes the loop; Strict is safer but breaks links from other sites.",
                         choices: [Choice(label: "Lax", recommended: true, pros: ["Fixes the loop"], cons: ["Sent on top-level links"]),
                                   Choice(label: "Strict", pros: ["Safest"], cons: ["Breaks links from email"]),
                                   Choice(label: "None + Secure", cons: ["Sent on every cross-site request"])],
                         createdAt: ago(4), version: 1, auto: true, recommendedReason: "It fixes the loop and keeps CSRF protection for forms",
                         autoAt: now.addingTimeInterval(4 * 60 + 12), taskTitle: "Fix the Safari login loop"),
            AgentRequest(id: "req_schema", kind: .approval, taskId: "tsk_settings", sessionId: "ses_web", projectId: web.id, messageId: "msg_2",
                         title: "Add a `name` column to devices?",
                         body: "A migration adds `devices.name TEXT NOT NULL DEFAULT ''`. Existing rows keep working; the rename field writes it. Reversible with a down migration.",
                         choices: [Choice(label: "Approve"), Choice(label: "Reject")], createdAt: ago(8), version: 1, taskTitle: "Settings › Devices screen"),
            AgentRequest(id: "req_cmd", kind: .command, taskId: "tsk_backoff", sessionId: "ses_api", projectId: api.id, messageId: "msg_3",
                         title: "Run the queue's tests?", commandId: "cmd_1", command: "go test ./internal/queue/... -run Backoff -count=1",
                         cwd: "~/src/api", createdAt: ago(2), version: 1, taskTitle: "Write the retry backoff"),
            AgentRequest(id: "req_targets", kind: .question, style: .multi, taskId: "tsk_notes", sessionId: "ses_docs", projectId: api.id, messageId: "msg_4",
                         title: "Which sections go in the release notes?",
                         choices: [Choice(label: "Breaking changes", recommended: true), Choice(label: "New features"), Choice(label: "Fixes"), Choice(label: "Thanks")],
                         createdAt: ago(10), version: 1, taskTitle: "Draft the 1.4 release notes"),
            AgentRequest(id: "req_token", kind: .action, taskId: "tsk_notes", sessionId: "ses_docs", projectId: api.id, messageId: "msg_5",
                         title: "Add the release token to the repo's secrets",
                         body: "Settings › Secrets › Actions › New secret `RELEASE_TOKEN`. I cannot do it: the token is yours.",
                         choices: [Choice(label: "Done"), Choice(label: "Can't do it")], createdAt: ago(14), version: 1, taskTitle: "Draft the 1.4 release notes"),
        ]
        var d = DemoData(projects: [api, web], sessions: sessions, tasks: tasks, requests: requests)
        d.streams = DemoStreams.make(now: now, tasks: tasks)
        d.events = [
            StreamTaskEvent(id: "sev_1", taskId: "tsk_backoff", at: ago(95), kind: "created", title: "Write the retry backoff"),
            StreamTaskEvent(id: "sev_2", taskId: "tsk_login", at: ago(4.5), kind: "status", title: "Fix the Safari login loop", status: .needsYou),
        ]
        return d
    }
}
