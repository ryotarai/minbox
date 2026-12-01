import Foundation

// An in-memory minbox (-MinboxDemo YES): previews, UI tests and screenshots without a server. It keeps
// the server's rules that the screens depend on: answers close requests and bump versions, a stale
// version is refused with a conflict, a task whose requests are all answered goes back to Working, and
// every change is announced as the live server's events would be.

actor DemoMinboxService: MinboxService {
    private var data: DemoData
    private var listeners: [UUID: AsyncStream<LiveEvent>.Continuation] = [:]

    /// chief: Chief's state in the demo (-MinboxChief): running (default), confirm (running, with a
    /// confirmation of its own waiting on the person), stopped, gaveup, none (never started).
    init(now: Date = .now, chief: String = "running") {
        var d = DemoData.make(now: now)
        d.setChief(chief, now: now)
        data = d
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

    func snooze(requestId: String, until: Date) async throws {
        guard let i = data.requests.firstIndex(where: { $0.id == requestId }) else { return }
        data.requests[i].laterAt = Date()
        data.requests[i].laterUntil = until
        emit("requests")
    }

    func unsnooze(requestId: String) async throws {
        guard let i = data.requests.firstIndex(where: { $0.id == requestId }) else { return }
        data.requests[i].laterAt = nil
        data.requests[i].laterUntil = nil
        emit("requests")
    }

    func search(_ q: String, project: String) async throws -> SearchResult {
        let q = q.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return SearchResult() }
        let tasks = data.tasks.filter { (project.isEmpty || $0.projectId == project) && ($0.title.localizedCaseInsensitiveContains(q) || $0.summary.localizedCaseInsensitiveContains(q)) }
        let hits = data.streams.values.joined()
            .filter { !$0.pending && $0.words.localizedCaseInsensitiveContains(q) }
            .sorted { ($0.createdAt ?? .distantPast) > ($1.createdAt ?? .distantPast) }
            .prefix(30)
            .map { SearchHit(id: $0.id, sessionId: $0.sessionId, threadId: $0.threadId, author: $0.author, text: $0.words, createdAt: $0.createdAt, tasks: $0.tasks) }
        return SearchResult(tasks: tasks, messages: Array(hits))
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

    // MARK: Chief

    func chief() async throws -> ChiefStatus { data.chiefStatus() }

    func chiefStart() async throws -> ChiefStatus {
        data.chiefState = .running
        data.chiefEnabled = true
        if let i = data.sessions.firstIndex(where: { $0.isChief }) {
            data.sessions[i].status = "idle"
        } else {
            data.sessions.append(Session(id: "ses_chief", name: "Chief", cwd: "~/.minbox/chief", status: "idle", projectId: "prj_chief", role: "chief", lastActivity: Date()))
            data.streams["ses_chief"] = [StreamMessage(id: "msg_chief_hello", sessionId: "ses_chief", author: "agent", body: "Chief is running. Ask me about any agent, task or request, or hand me work without picking an agent.", createdAt: Date(), readAt: Date())]
        }
        emit("sessions")
        emit("chief")
        return data.chiefStatus()
    }

    func chiefStop() async throws -> ChiefStatus {
        data.chiefState = .stopped
        data.chiefEnabled = false
        if let i = data.sessions.firstIndex(where: { $0.isChief }) { data.sessions[i].status = "ended" }
        emit("sessions")
        emit("chief")
        return data.chiefStatus()
    }

    func chiefAudit(limit: Int) async throws -> [ChiefAuditEntry] { Array(data.audit.prefix(limit > 0 ? limit : 200)) }

    func decideProposals(ids: [String], approve: Bool) async throws -> [ProposalResult] {
        var out: [ProposalResult] = []
        for id in ids {
            guard let i = data.requests.firstIndex(where: { $0.chiefProposal?.id == id }) else {
                out.append(ProposalResult(id: id, state: "gone", result: "There is no such proposal."))
                continue
            }
            let r = data.requests[i]
            let answer = r.chiefProposal?.answer ?? ""
            data.requests[i].chiefProposal = nil
            data.requests[i].version = (r.version ?? 1) + 1
            data.serial += 1
            let at = Date()
            let agent = data.sessions.first { $0.id == r.sessionId }?.name ?? "the agent"
            if approve {
                close(r.id, as: .answered)
                out.append(ProposalResult(id: id, requestId: r.id, state: "approved", result: "“\(answer)” went to \(agent)."))
            } else {
                out.append(ProposalResult(id: id, requestId: r.id, state: "rejected", result: "The person rejected it: nothing was done; the request stays open."))
            }
            data.audit.insert(ChiefAuditEntry(id: "aud_demo\(data.serial)", at: at, sessionId: "ses_chief", tool: "chief_answer", args: .object(["request_id": .string(r.id)]), outcome: approve ? "approved" : "rejected", detail: (approve ? "Approved: " : "Rejected: ") + answer), at: 0)
            data.streams["ses_chief", default: []].append(StreamMessage(id: String(format: "msg_demo%012d", data.serial), sessionId: "ses_chief", author: "user", body: "minbox: your proposal on “\(r.title)” was \(approve ? "approved" : "rejected")", kind: "chief_result", createdAt: at, delivery: "delivered"))
        }
        emit("requests")
        emit("chief_audit")
        emit("thread", session: "ses_chief")
        return out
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
    /// Chief: whether it runs, its state and its audit log (newest first).
    var chiefEnabled = true
    var chiefState: ChiefStatus.State = .running
    var audit: [ChiefAuditEntry] = []
    /// How many messages a stream page holds (the server's default is larger).
    var pageSize = 40

    func chiefStatus() -> ChiefStatus {
        guard let s = sessions.first(where: \.isChief) else { return ChiefStatus(enabled: chiefEnabled, state: .none, dir: "~/.minbox/chief") }
        return ChiefStatus(enabled: chiefEnabled, state: chiefState, sessionId: s.id, session: s, dir: "~/.minbox/chief")
    }

    /// Chief's demo state (DemoMinboxService.init): none takes it out (with its tasks and stream).
    mutating func setChief(_ v: String, now: Date) {
        switch v {
        case "none":
            sessions.removeAll(where: \.isChief)
            tasks.removeAll { $0.agents.contains { $0.sessionId == "ses_chief" } }
            streams["ses_chief"] = nil
            audit = []
            chiefEnabled = false
            chiefState = .none
            for i in requests.indices { requests[i].chiefProposal = nil }
        case "stopped", "gaveup":
            if let i = sessions.firstIndex(where: \.isChief) { sessions[i].status = "ended" }
            chiefEnabled = v == "gaveup"
            chiefState = v == "gaveup" ? .gaveUp : .stopped
        case "confirm":
            requests.append(AgentRequest(id: "req_chief_stop", kind: .approval, sessionId: "ses_chief", projectId: "prj_chief", messageId: "msg_chief_c",
                                         title: "Chief wants to stop the agent docs",
                                         body: "Chief asks to run `chief_agent` with `{\"action\":\"stop\",\"session_id\":\"ses_docs\"}`: docs has waited on CI run #8812 for 40 minutes. It runs only if you approve.",
                                         choices: [Choice(label: "Approve"), Choice(label: "Reject")], source: "chief", createdAt: now.addingTimeInterval(-60), version: 1))
        default:
            break
        }
    }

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
            Session(id: "ses_chief", name: "Chief", cwd: "~/.minbox/chief", status: "idle", projectId: "prj_chief", role: "chief", lastActivity: ago(5), unread: 1),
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
            // Chief's own tasks (not in the sidebar's lists: the bottom bar's chips, its stream).
            BoardTask(id: "tsk_chief_triage", projectId: "prj_chief", title: "Clear what waits on me", summary: "Proposed answers for the easy requests",
                      status: .working, agents: agent("ses_chief"), lastActivity: ago(5), lastAgent: "ses_chief"),
            BoardTask(id: "tsk_chief_watch", projectId: "prj_chief", title: "Watch the staging deploy", status: .working,
                      agents: agent("ses_chief"), lastActivity: ago(25), lastAgent: "ses_chief"),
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
        // Chief's proposed answers, waiting on the person on the requests' own cards.
        if let i = d.requests.firstIndex(where: { $0.id == "req_targets" }) {
            d.requests[i].chiefProposal = ChiefProposal(id: "ccf_targets", answer: "Breaking changes, New features, Fixes", createdAt: ago(5))
        }
        if let i = d.requests.firstIndex(where: { $0.id == "req_cmd" }) {
            d.requests[i].chiefProposal = ChiefProposal(id: "ccf_cmd", answer: "Allow", command: "go test ./internal/queue/... -run Backoff -count=1", createdAt: ago(1))
        }
        d.audit = [
            ChiefAuditEntry(id: "aud_5", at: ago(1), sessionId: "ses_chief", tool: "chief_answer", args: .object(["request_id": .string("req_cmd"), "selected": .array([.string("Allow")])]), outcome: "confirm", detail: "Proposed on the request: waits on the person"),
            ChiefAuditEntry(id: "aud_4", at: ago(5), sessionId: "ses_chief", tool: "chief_answer", args: .object(["request_id": .string("req_targets"), "selected": .array([.string("Breaking changes"), .string("New features"), .string("Fixes")])]), outcome: "confirm", detail: "Proposed on the request: waits on the person"),
            ChiefAuditEntry(id: "aud_3", at: ago(6), sessionId: "ses_chief", tool: "chief_list", args: .object(["what": .string("requests"), "status": .string("open")]), outcome: "done", detail: "5 open requests"),
            ChiefAuditEntry(id: "aud_2", at: ago(24), sessionId: "ses_chief", tool: "chief_send", args: .object(["session_id": .string("ses_docs"), "words": .string("CI run #8812 is still running; hold the release notes until it is green.")]), outcome: "done", detail: "Sent to docs"),
            ChiefAuditEntry(id: "aud_1", at: ago(26), sessionId: "ses_chief", tool: "chief_agent", args: .object(["action": .string("delete"), "session_id": .string("ses_web")]), outcome: "refused", detail: "Deleting an agent waits on your confirmation; it was not asked again"),
        ]
        d.events = [
            StreamTaskEvent(id: "sev_1", taskId: "tsk_backoff", at: ago(95), kind: "created", title: "Write the retry backoff"),
            StreamTaskEvent(id: "sev_2", taskId: "tsk_login", at: ago(4.5), kind: "status", title: "Fix the Safari login loop", status: .needsYou),
        ]
        return d
    }
}
