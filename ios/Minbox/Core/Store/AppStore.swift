import Foundation
import Observation
import UIKit

// The app's live state for one signed-in server: projects, agents, the Board and the open requests,
// kept current by the server's events while the app is in the foreground (and refetched whole on every
// (re)connect and every return to the foreground: the server keeps no replay). Screens read it and call
// its actions; nothing else talks to the service. Answers name the version they saw; a 409 reloads and
// says "This changed — refreshed" (CatchupPane.tsx useChangedNote), as the web does.

enum ConnectionState: Equatable, Sendable {
    /// Not started yet, or connecting the first time.
    case connecting
    /// Events are arriving.
    case live
    /// Lost; trying again.
    case reconnecting
    /// The app is in the background (nothing streams).
    case paused
}

/// The outcome of an answer, for the card that sent it.
enum AnswerOutcome: Equatable, Sendable {
    case sent
    /// The request changed or closed meanwhile: the list was reloaded and says so.
    case conflict
    case failed(String)
}

@MainActor
@Observable
final class AppStore {
    let service: MinboxService
    let serverLabel: String

    private(set) var projects: [Project] = []
    private(set) var sessions: [Session] = []
    private(set) var board: Board?
    /// Every agent's open requests; nil until the first load.
    private(set) var openRequests: [AgentRequest]?
    private(set) var connection: ConnectionState = .connecting
    /// "This changed — refreshed": an answer refused as stale (409), the list loaded again (for 4 s).
    private(set) var changedNote: String?
    /// A short confirmation ("Answered: Lax"), shown for 2.5 s.
    private(set) var toast: String?
    /// The toast's action ("Sent to web-ui · View"), shown for 5 s with it.
    private(set) var toastAction: ToastAction?
    /// The Agents list's order just set here, until the server's list has it (agentOrder.ts local).
    private(set) var localAgentOrder: [String]?
    @ObservationIgnored private var orderSeq = 0
    /// The task previews' Catch up (GET /api/v3/catchup, never watch or refresh), by task, for the
    /// session; dropped on the task's `catchup` events. nil value: none could be read.
    private(set) var previewCatchups: [String: CatchupState?] = [:]
    @ObservationIgnored private var previewLoading: Set<String> = []
    /// Chief's status (GET /api/chief), kept current with its `chief` and `sessions` events; nil until loaded.
    private(set) var chiefStatus: ChiefStatus?
    /// Bumped on the server's `chief_audit` events (an open audit log reloads).
    private(set) var chiefAuditTick = 0
    /// An answer or a decision that did not go (shown as an alert).
    var errorMessage: String?
    /// The last load that failed (cleared by the next one that works).
    private(set) var loadError: String?
    /// The server no longer knows this device: the app goes back to pairing.
    var onUnpaired: (@MainActor () -> Void)?
    /// Requests answered from this app (the dock and the Actions pane move on from them at once,
    /// before the list reloads, and do not call them "Answered elsewhere").
    private(set) var answeredHere: Set<String> = []
    /// Snoozes and unsnoozes made here, until the server's list says so (at / until nil: back).
    private(set) var snoozeOverrides: [String: SnoozeOverride] = [:]
    /// Bumped (debounced) when a conversation may have changed: a stream, a task, a request, a read.
    /// Open streams and tasks reload on it (the server's events are invalidations only).
    private(set) var conversationTick = 0
    /// Bumped per Catch up target ("session:<id>", "task:<id>") on the server's `catchup` events.
    private(set) var catchupTicks: [String: Int] = [:]
    /// Drafts of the reply boxes, outside the views (they survive a fold, a rotation, a size change).
    let drafts = DraftStore()
    /// The open conversations' models (StreamModel, TaskModel, Catch up, reply help).
    @ObservationIgnored let models = ModelCache()

    @ObservationIgnored private var liveTask: Task<Void, Never>?
    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var debounced: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var noteTask: Task<Void, Never>?
    @ObservationIgnored private var toastTask: Task<Void, Never>?
    /// How long a debounced reload waits for more events (several arrive together).
    @ObservationIgnored var debounce: Duration = .milliseconds(120)

    init(service: MinboxService, serverLabel: String) {
        self.service = service
        self.serverLabel = serverLabel
    }

    // MARK: - Lifecycle

    /// The app came to the foreground: stream events and load everything.
    func start() {
        guard liveTask == nil else { return }
        connection = .connecting
        let events = service.events()
        liveTask = Task { [weak self] in
            for await ev in events {
                guard let self else { return }
                await self.handle(ev)
            }
        }
        // The open requests are also polled every 30 s (as the web does), in case an event was missed.
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                guard let self, !Task.isCancelled else { return }
                await self.reloadRequests()
            }
        }
        Task { await refreshAll() }
    }

    /// The app went to the background: stop streaming (iOS would end the connection anyway).
    func stop() {
        liveTask?.cancel()
        liveTask = nil
        pollTask?.cancel()
        pollTask = nil
        debounced.values.forEach { $0.cancel() }
        debounced.removeAll()
        connection = .paused
    }

    func refreshAll() async {
        async let p: Void = reloadProjects()
        async let s: Void = reloadSessions()
        async let b: Void = reloadBoard()
        async let r: Void = reloadRequests()
        async let c: Void = reloadChief()
        _ = await (p, s, b, r, c)
    }

    func handle(_ ev: LiveEvent) async {
        switch ev {
        case .connected:
            connection = .live
            await refreshAll()
        case .disconnected:
            connection = .reconnecting
        case .unpaired:
            connection = .reconnecting
            onUnpaired?()
        case .event(let e):
            route(e)
        }
    }

    /// Which resources an event invalidates.
    nonisolated static func resources(for type: String) -> [String] {
        switch type {
        case "requests": ["requests", "board"]
        case "tasks", "thread", "threads": ["board"]
        case "sessions": ["sessions", "board", "chief"]
        case "projects": ["projects"]
        case "chief": ["chief", "sessions"]
        default: []
        }
    }

    private func route(_ e: ServerEvent) {
        for r in Self.resources(for: e.type) { schedule(r) }
        if ["thread", "threads", "tasks", "requests", "sessions"].contains(e.type) { schedule("conversation") }
        if e.type == "chief_audit" { chiefAuditTick += 1 }
        if e.type == "catchup" {
            let key = e.threadId.hasPrefix("task:") ? e.threadId : "session:" + e.sessionId
            catchupTicks[key, default: 0] += 1
            if e.threadId.hasPrefix("task:") { previewCatchups[String(e.threadId.dropFirst(5))] = nil }
        }
    }

    /// A conversation changed here (a send, a tick, a read): open views reload.
    func touchConversation() { conversationTick += 1 }

    private func schedule(_ resource: String) {
        debounced[resource]?.cancel()
        debounced[resource] = Task { [weak self, debounce] in
            try? await Task.sleep(for: debounce)
            guard let self, !Task.isCancelled else { return }
            self.debounced[resource] = nil
            switch resource {
            case "requests": await self.reloadRequests()
            case "board": await self.reloadBoard()
            case "sessions": await self.reloadSessions()
            case "projects": await self.reloadProjects()
            case "chief": await self.reloadChief()
            case "conversation": self.conversationTick += 1
            default: break
            }
        }
    }

    // MARK: - Loads

    func reloadProjects() async { await load { self.projects = try await self.service.projects() } }
    func reloadSessions() async { await load { self.sessions = try await self.service.sessions() } }
    func reloadBoard() async { await load { self.board = try await self.service.board(project: "") } }
    /// Chief's status; a server without Chief (or a failure) leaves the last one.
    func reloadChief() async {
        if let st = try? await service.chief() { chiefStatus = st }
    }
    func reloadRequests() async {
        await load {
            self.openRequests = try await self.service.openRequests()
            // The server's list says it now.
            self.snoozeOverrides = [:]
        }
    }

    private func load(_ f: @MainActor () async throws -> Void) async {
        do {
            try await f()
            loadError = nil
        } catch is CancellationError {
        } catch APIError.deviceNotPaired {
            onUnpaired?()
        } catch {
            loadError = error.localizedDescription
        }
    }

    // MARK: - Derived state (the web's taskState.ts / needsYou.ts / PhoneNow.tsx)

    /// The requests the counts and Now read: the open requests list, else the Board's.
    var liveRequests: [AgentRequest] {
        (openRequests ?? board?.requests ?? []).filter(\.isOpen).map { r in
            guard let o = snoozeOverrides[r.id] else { return r }
            var r = r
            r.laterAt = o.at
            r.laterUntil = o.until
            return r
        }
    }

    /// The open requests waiting on the person, in the order Now lists them: the ones counting down to an
    /// automatic answer first (soonest first), then the newest. Those set aside (Later) are left out.
    func nowRequests(now: Date = .now) -> [AgentRequest] {
        Self.nowOrder(liveRequests.filter { TaskState.laterOf(at: $0.laterAt, until: $0.laterUntil, now: now) == nil })
    }

    nonisolated static func nowOrder(_ list: [AgentRequest]) -> [AgentRequest] {
        list.sorted { a, b in
            let x = a.autoAnswersAt, y = b.autoAnswersAt
            if x != nil || y != nil { return (x ?? .distantFuture) < (y ?? .distantFuture) }
            return (a.createdAt ?? .distantPast) > (b.createdAt ?? .distantPast)
        }
    }

    /// Tasks set to Needs you with nothing to answer (a task with an open request counts by it).
    func needsTasks(now: Date = .now) -> [BoardTask] {
        let asking = Set((openRequests ?? []).filter(\.isOpen).map(\.taskId) + (board?.requests ?? []).filter(\.isOpen).map(\.taskId))
        return (board?.tasks ?? [])
            .filter { TaskState.column($0, now: now) == .needs && !asking.contains($0.id) }
            .sorted { ($0.statusAt ?? $0.lastActivity ?? .distantPast) > ($1.statusAt ?? $1.lastActivity ?? .distantPast) }
    }

    /// Needs you, in its one unit: in all, per agent (a task under the agent that shows it), per task.
    func needsYou(now: Date = .now) -> NeedsYouTally {
        let sessions = self.sessions
        return NeedsYou.of(board: board ?? Board(), requests: liveRequests, now: now) { TaskState.owner($0, sessions: sessions) }
    }

    /// The live agents (not Chief, not plain terminals), most recently active first.
    var agents: [Session] {
        sessions.filter { $0.isLive && !$0.isChief && !$0.isShell }
            .sorted { ($0.lastActivity ?? $0.updatedAt ?? .distantPast) > ($1.lastActivity ?? $1.updatedAt ?? .distantPast) }
    }

    /// The agents in the person's order (the Agents list; Chief is not among them).
    var orderedAgents: [Session] { AgentOrder.shown(agents, local: localAgentOrder) }

    var chief: Session? { sessions.first { $0.isChief && $0.isLive } }

    /// Chief's session once it ever ran (its stream opens also while it is stopped), else nil: the
    /// Chief row opens its stream, or the Chief screen to start it (AgentNav.tsx ChiefRow).
    var chiefId: String? {
        if let id = chiefStatus?.sessionId, !id.isEmpty { return id }
        return chief?.id
    }

    /// Chief's open tasks, most recently active first (ChiefFloat.tsx: the bottom bar's chips).
    func chiefOpenTasks() -> [BoardTask] {
        guard let id = chiefId else { return [] }
        return (board?.tasks ?? [])
            .filter { t in t.status != .done && t.agents.contains { $0.sessionId == id } }
            .sorted { ($0.lastActivity ?? .distantPast) > ($1.lastActivity ?? .distantPast) }
    }

    /// Whether a task is Chief's (it opens in Chief's panel while that is at hand: chiefRoute.ts).
    func isChiefTask(_ taskId: String) -> Bool {
        guard let id = chiefId, let t = task(taskId) else { return false }
        return TaskState.owner(t, sessions: sessions) == id
    }

    /// Something of Chief's waits on the person: unread messages, open requests or needs-you tasks.
    var chiefWaits: Bool {
        guard let id = chiefId else { return false }
        return (board?.agents[id]?.unread ?? 0) > 0 || (needsYou().byAgent[id]?.total ?? 0) > 0
    }

    func session(_ id: String) -> Session? { sessions.first { $0.id == id } }
    func task(_ id: String) -> BoardTask? { board?.tasks.first { $0.id == id } }
    func project(_ id: String) -> Project? { projects.first { $0.id == id } }

    /// The tasks of the given columns, attention first then most recent (SidebarTree TaskRows), or in the
    /// order chosen in the filter menu.
    func tasks(in columns: Set<TaskColumn>, sort: TaskSort = .status, now: Date = .now) -> [(task: BoardTask, column: TaskColumn)] {
        let rows = (board?.tasks ?? []).compactMap { t in TaskState.column(t, now: now).map { TaskRow(task: t, column: $0) } }
            .filter { columns.contains($0.column) }
        return sort.sorted(rows).map { ($0.task, $0.column) }
    }

    /// Each agent in the person's order with its tasks (in the chosen order; Status: attention first, then
    /// the most recent), as the sidebar's Agent view. Chief is left out (it has its own tab).
    func agentTree(sort: TaskSort = .status, now: Date = .now) -> [AgentNode] {
        let rows = tasks(in: Set(TaskColumn.allCases), now: now)
        var by: [String: [TaskRow]] = [:]
        for r in rows {
            guard let o = TaskState.owner(r.task, sessions: sessions) else { continue }
            by[o, default: []].append(TaskRow(task: r.task, column: r.column))
        }
        let ny = needsYou(now: now).byAgent
        return orderedAgents.enumerated().map { i, a in
            AgentNode(agent: a, tasks: sort.sorted(by[a.id] ?? []), needsYou: ny[a.id] ?? .none,
                      unread: board?.agents[a.id]?.unread ?? 0, rank: 0, order: i)
        }
    }

    // MARK: - The Agents list's order

    /// Puts the agent at `index` among the others, as shown (Move to top / up / down, a drag).
    func moveAgent(_ id: String, to index: Int) {
        let ids = orderedAgents.map(\.id)
        guard let next = AgentOrder.moved(ids, id, to: index) else { return }
        saveOrder(next, said: (id, next.firstIndex(of: id) ?? 0))
    }

    /// A List move (`.onMove`) of the agents as shown.
    func moveAgents(from: IndexSet, to: Int) {
        let ids = orderedAgents.map(\.id)
        guard let next = AgentOrder.moved(ids, from: from, to: to) else { return }
        let id = from.first.map { ids[$0] }
        saveOrder(next, said: id.map { ($0, next.firstIndex(of: $0) ?? 0) })
    }

    /// Shows the order at once and saves it (PUT /api/v3/agents/order); the server's list replaces it once
    /// reloaded. A failure puts the server's order back and says why.
    private func saveOrder(_ ids: [String], said: (id: String, at: Int)?) {
        orderSeq += 1
        let n = orderSeq
        localAgentOrder = ids
        if let said, let s = session(said.id) {
            AccessibilityAnnouncer.say("Moved \(s.displayName) to position \(said.at + 1) of \(ids.count)")
        }
        Task {
            do {
                try await service.setAgentOrder(ids)
                await reloadSessions()
                if n == orderSeq { localAgentOrder = nil }
            } catch {
                if n == orderSeq { localAgentOrder = nil }
                _ = await failure(error)
            }
        }
    }

    // MARK: - Task previews (the context menu's preview of a task row)

    /// Loads the task's cached Catch up once (GET only: a preview never starts a summary).
    func loadPreviewCatchup(_ taskId: String) async {
        guard previewCatchups[taskId] == nil, !previewLoading.contains(taskId) else { return }
        previewLoading.insert(taskId)
        defer { previewLoading.remove(taskId) }
        do {
            let c = try await service.catchup(.task(taskId), action: .get)
            previewCatchups[taskId] = .some(c)
        } catch {
            previewCatchups[taskId] = .some(nil)
        }
    }

    // MARK: - Actions

    /// Sends answers; reloads either way. A 409 shows "This changed — refreshed".
    @discardableResult
    func submit(_ answers: [RequestAnswer], words: String = "", toast: String? = nil) async -> AnswerOutcome {
        do {
            try await service.answer(answers, words: words)
            answeredHere.formUnion(answers.map(\.id))
            if let toast { showToast(toast) }
            await afterAnswer()
            return .sent
        } catch {
            return await failure(error)
        }
    }

    /// "Wait for me": stops an auto question's countdown.
    @discardableResult
    func waitForMe(_ r: AgentRequest) async -> AnswerOutcome {
        do {
            try await service.waitForMe(requestId: r.id, version: r.version)
            await afterAnswer()
            return .sent
        } catch {
            return await failure(error)
        }
    }

    /// Allows or denies a command (on its message); a note follows as the person's message on its task.
    @discardableResult
    func decide(command r: AgentRequest, allow: Bool, note: String) async -> AnswerOutcome {
        do {
            try await service.decideCommands(messageId: r.messageId, allow: allow ? [r.commandId] : [], deny: allow ? [] : [r.commandId])
            answeredHere.insert(r.id)
            if !note.isEmpty { try await service.send(sessionId: r.sessionId, words: note, taskId: r.taskId, thread: r.threadId) }
            showToast(allow ? "Answered: Allowed" : "Answered: Denied")
            await afterAnswer()
            return .sent
        } catch {
            return await failure(error)
        }
    }

    // MARK: - Chief

    /// Starts Chief (the first time, after Stop, or after it gave up); true when it did.
    @discardableResult
    func startChief() async -> Bool {
        do {
            chiefStatus = try await service.chiefStart()
            await reloadSessions()
            return true
        } catch {
            _ = await failure(error)
            return false
        }
    }

    /// Stops Chief until the person starts it again.
    @discardableResult
    func stopChief() async -> Bool {
        do {
            chiefStatus = try await service.chiefStop()
            await reloadSessions()
            return true
        } catch {
            _ = await failure(error)
            return false
        }
    }

    /// Approves (from this paired device) or rejects Chief's proposed answers; says how it went
    /// (ChiefProposal.tsx useDecide). An approved one answers its request: the pager moves on from it.
    @discardableResult
    func decideProposals(_ ids: [String], approve: Bool) async -> Bool {
        guard !ids.isEmpty else { return false }
        do {
            let results = try await service.decideProposals(ids: ids, approve: approve)
            if approve { answeredHere.formUnion(results.filter { $0.state == "approved" && !$0.requestId.isEmpty }.map(\.requestId)) }
            showToast(ProposalResult.toast(results, approve: approve))
            await afterAnswer()
            return true
        } catch {
            _ = await failure(error)
            return false
        }
    }

    private func afterAnswer() async {
        async let r: Void = reloadRequests()
        async let b: Void = reloadBoard()
        _ = await (r, b)
        conversationTick += 1
    }

    /// Runs a change the person made (a status, a tick, a rename, Later); reloads the Board and the
    /// open conversations, and shows the toast. Failures go to the alert.
    @discardableResult
    func act(_ toast: String? = nil, _ f: () async throws -> Void) async -> Bool {
        do {
            try await f()
            if let toast { showToast(toast) }
            await reloadBoard()
            conversationTick += 1
            return true
        } catch {
            _ = await failure(error)
            return false
        }
    }

    /// The open requests of the Now order (Later left out), less the ones just answered here.
    func dockRequests(now: Date = .now) -> [AgentRequest] {
        nowRequests(now: now).filter { !answeredHere.contains($0.id) }
    }

    /// The open requests to answer, oldest first (the Actions pager's order: the one that has waited
    /// longest comes first), snoozed and just answered ones left out.
    func actionRequests(now: Date = .now) -> [AgentRequest] {
        liveRequests
            .filter { TaskState.laterOf(at: $0.laterAt, until: $0.laterUntil, now: now) == nil && !answeredHere.contains($0.id) }
            .sorted { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }
    }

    /// The snoozed requests, soonest back first.
    func snoozedRequests(now: Date = .now) -> [AgentRequest] {
        liveRequests
            .filter { TaskState.laterOf(at: $0.laterAt, until: $0.laterUntil, now: now) != nil }
            .sorted { ($0.laterUntil ?? .distantFuture) < ($1.laterUntil ?? .distantFuture) }
    }

    // MARK: - Snooze (web Snooze.tsx)

    /// Snoozes a request until a time: it leaves the Actions and the counts at once (the server follows;
    /// a failure puts it back), "Snoozed until …" with Undo.
    func snooze(_ r: AgentRequest, until: Date) async {
        snoozeOverrides[r.id] = SnoozeOverride(at: .now, until: until)
        do {
            try await service.snooze(requestId: r.id, until: until)
            showToast("Snoozed until \(Snooze.wakeWords(until))", action: ToastAction(label: "Undo", undoSnooze: r.id))
            await reloadRequests()
        } catch {
            snoozeOverrides[r.id] = nil
            _ = await failure(error)
        }
    }

    /// Back in the Actions now.
    func unsnooze(_ r: AgentRequest, said: Bool = true) async {
        snoozeOverrides[r.id] = SnoozeOverride(at: nil, until: nil)
        do {
            try await service.unsnooze(requestId: r.id)
            if said { showToast("Back in Actions") }
            await reloadRequests()
        } catch {
            snoozeOverrides[r.id] = nil
            _ = await failure(error)
        }
    }

    func unsnooze(id: String) async {
        guard let r = (openRequests ?? board?.requests ?? []).first(where: { $0.id == id }) else { return }
        await unsnooze(r, said: false)
    }

    private func failure(_ error: Error) async -> AnswerOutcome {
        if case APIError.conflict = error {
            await changed()
            return .conflict
        }
        if case APIError.deviceNotPaired = error { onUnpaired?() }
        let m = error.localizedDescription
        errorMessage = m
        return .failed(m)
    }

    /// An answer was refused as stale: reload, and say so for 4 s.
    func changed() async {
        changedNote = "This changed — refreshed"
        noteTask?.cancel()
        noteTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            self?.changedNote = nil
        }
        await afterAnswer()
    }

    func showToast(_ s: String, action: ToastAction? = nil) {
        toast = s
        toastAction = action
        toastTask?.cancel()
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(action == nil ? 2.5 : 5))
            guard !Task.isCancelled else { return }
            self?.toast = nil
            self?.toastAction = nil
        }
    }

    func dismissToast() {
        toastTask?.cancel()
        toast = nil
        toastAction = nil
    }
}

/// A toast's action: its label and where it goes ("View" opens the message just sent).
struct ToastAction: Equatable, Sendable {
    var label: String
    var route: Route?
    var highlight: String?
    /// Undo a snooze (the request's id).
    var undoSnooze: String?

    init(label: String, route: Route, highlight: String? = nil) {
        self.label = label; self.route = route; self.highlight = highlight
    }

    init(label: String, undoSnooze: String) {
        self.label = label; self.undoSnooze = undoSnooze
    }
}

/// A snooze made here, until the server's list says it.
struct SnoozeOverride: Equatable, Sendable {
    var at: Date?
    var until: Date?
}

/// Snooze's times and words (web Snooze.tsx).
enum Snooze {
    /// Tomorrow at 9:00 (local time).
    static func tomorrowAt9(_ now: Date = .now, calendar: Calendar = .current) -> Date {
        let d = calendar.date(byAdding: .day, value: 1, to: now) ?? now
        return calendar.date(bySettingHour: 9, minute: 0, second: 0, of: d) ?? d
    }

    /// The times the menu offers, from now.
    static func choices(_ now: Date = .now) -> [(label: String, at: Date)] {
        [("30 minutes", now.addingTimeInterval(30 * 60)), ("1 hour", now.addingTimeInterval(3600)),
         ("3 hours", now.addingTimeInterval(3 * 3600)), ("Tomorrow 9:00", tomorrowAt9(now))]
    }

    /// When it comes back, in a few words: "14:30" today, "Tomorrow 9:00", "Fri 9:00", "Dec 12 9:00".
    static func wakeWords(_ d: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        let hm = d.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits))
        if calendar.isDate(d, inSameDayAs: now) { return hm }
        if let tm = calendar.date(byAdding: .day, value: 1, to: now), calendar.isDate(d, inSameDayAs: tm) { return "Tomorrow \(hm)" }
        if d.timeIntervalSince(now) < 6 * 86_400 { return "\(d.formatted(.dateTime.weekday(.abbreviated))) \(hm)" }
        return "\(d.formatted(.dateTime.month(.abbreviated).day())) \(hm)"
    }
}

/// VoiceOver announcements from outside a view.
enum AccessibilityAnnouncer {
    @MainActor static func say(_ s: String) {
        UIAccessibility.post(notification: .announcement, argument: s)
    }
}

/// An agent and its tasks in the Agents list.
struct AgentNode: Identifiable, Hashable {
    var agent: Session
    var tasks: [TaskRow]
    var needsYou: NeedsYouCount
    var unread: Int
    var rank: Int
    var order: Int
    var id: String { agent.id }
}

struct TaskRow: Identifiable, Hashable {
    var task: BoardTask
    var column: TaskColumn
    var id: String { task.id }
}
