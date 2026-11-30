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

    func send(sessionId: String, words: String, taskId: String, thread: String) async throws {}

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

    private func emit(_ type: String) {
        for c in listeners.values { c.yield(.event(ServerEvent(type: type))) }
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
        return DemoData(projects: [api, web], sessions: sessions, tasks: tasks, requests: requests)
    }
}
