import Foundation
import Observation

// The state of an open stream or task, outside the views (kept by the AppStore's cache, so a fold, a
// rotation or a compact ↔ regular switch rebuilds the view on the same model: the loaded pages, the
// stand-ins of messages being sent, where the view was and what is marked read all carry over).

/// What a conversation view should do with its scroll position.
enum ScrollCommand: Equatable {
    case bottom(animated: Bool)
    case item(String)
    /// Keep this message at the top (older messages were put above it).
    case keep(String)
}

@MainActor
protocol ConversationModel: AnyObject {
    var follow: FollowState { get set }
    var scrollCommand: ScrollCommand? { get set }
    var scrollSerial: Int { get set }
    var anchorId: String? { get set }
}

extension ConversationModel {
    func scroll(_ c: ScrollCommand) {
        scrollCommand = c
        scrollSerial += 1
    }
}

// MARK: - Shared pieces

/// The person's messages being sent: shown at once, marked when the send fails (Retry).
@MainActor
struct StandIns {
    var list: [StreamMessage] = []
    var retries: [String: Outgoing] = [:]

    mutating func add(_ o: Outgoing, session: String, task: TaskRef?) -> String {
        let id = "tmp-" + UUID().uuidString
        list.append(StreamMessage(id: id, sessionId: session, author: "user", body: o.words, words: o.words, createdAt: Date(), tasks: task.map { [$0] } ?? [], pending: true))
        retries[id] = o
        return id
    }

    mutating func sent(_ tmp: String, as id: String) {
        if let i = list.firstIndex(where: { $0.id == tmp }) { list[i].id = id.isEmpty ? tmp : id }
        retries[tmp] = nil
    }

    mutating func failed(_ tmp: String) {
        if let i = list.firstIndex(where: { $0.id == tmp }) { list[i].failed = true }
    }

    mutating func remove(_ id: String) {
        list.removeAll { $0.id == id }
        retries[id] = nil
    }

    /// Stand-ins the server's list now shows (by id, or the same words within a minute).
    func arrived(_ p: StreamMessage, in messages: [StreamMessage]) -> Bool {
        guard !p.failed else { return false }
        return messages.contains { m in
            m.id == p.id || (m.isMine && m.text == p.text && (m.createdAt ?? .distantPast) >= (p.createdAt ?? .now).addingTimeInterval(-60))
        }
    }
}

/// Marks what the view shows read once it has stayed on screen 400 ms with the app active: any change
/// (a scroll, the rows on screen, the app's state, new messages) starts the wait again, and what is due
/// is worked out again when it ends.
@MainActor
final class ReadScheduler {
    private var marker = ReadMarker()
    private var task: Task<Void, Never>?

    func schedule(store: AppStore, due: @escaping @MainActor (ReadMarker) -> [String]) {
        task?.cancel()
        guard !due(marker).isEmpty else { return }
        task = Task { [weak self] in
            try? await Task.sleep(for: ReadMarker.delay)
            guard let self, !Task.isCancelled else { return }
            let ids = due(self.marker)
            guard !ids.isEmpty else { return }
            self.marker.commit(ids)
            do {
                try await store.service.markRead(ids)
                await store.reloadBoard()
            } catch {
                self.marker.rollback(ids)
            }
        }
    }

    func cancel() { task?.cancel() }
}

// MARK: - An agent's stream

@MainActor
@Observable
final class StreamModel: ConversationModel {
    let sessionId: String
    @ObservationIgnored unowned let store: AppStore

    private(set) var page: StreamPage?
    private(set) var older: [StreamMessage] = []
    private(set) var olderEvents: [StreamTaskEvent] = []
    private(set) var olderMore = true
    private(set) var loadingOlder = false
    private(set) var loadError: String?
    private(set) var standIns = StandIns()
    /// The first agent message unread when the stream opened (fixed while it stays open).
    private(set) var firstNew: String?
    private var landed = false
    /// A message asked for (a linked msg_… id): loaded and scrolled to, flashed.
    var highlight: String?

    var follow = FollowState()
    var scrollCommand: ScrollCommand?
    var scrollSerial = 0
    var anchorId: String?
    /// A request the history's "Open" asked to show (the dock or the Actions pane shows it).
    private(set) var reveal: (id: String, serial: Int)?

    @ObservationIgnored private var visible = false
    @ObservationIgnored private var active = true
    @ObservationIgnored private let reads = ReadScheduler()
    /// The message rows on screen (nil until the list says), and the messages that have a row.
    @ObservationIgnored private var onScreen: Set<String>?
    @ObservationIgnored private var drawn: Set<String> = []

    init(sessionId: String, store: AppStore) {
        self.sessionId = sessionId
        self.store = store
    }

    var messages: [StreamMessage] { older + (page?.messages ?? []) }
    /// What the list shows: the server's messages and the stand-ins not arrived yet.
    var shown: [StreamMessage] {
        let m = messages
        return m + standIns.list.filter { !standIns.arrived($0, in: m) }
    }
    var events: [StreamTaskEvent] { olderEvents + (page?.taskEvents ?? []) }
    var hasMore: Bool { older.isEmpty ? (page?.hasMore ?? false) : olderMore }
    var requests: [AgentRequest] { page?.requests ?? [] }
    var threadId: String { page?.streamThreadId ?? "" }
    var loaded: Bool { page != nil }

    func load() async {
        do {
            let p = try await store.service.stream(sessionId: sessionId, before: "", after: "", limit: 0)
            page = p
            loadError = nil
            if !landed {
                landed = true
                firstNew = StreamLayout.firstNew(p.messages)
                _ = follow.arrived(shown)
                if let h = highlight { await reach(h) } else if let n = firstNew { follow.atBottom = false; scroll(.item("n-" + n)) } else { scroll(.bottom(animated: false)) }
            } else if follow.arrived(shown) {
                scroll(.bottom(animated: true))
            }
            dropArrived()
            markRead()
        } catch is CancellationError {
        } catch {
            loadError = error.localizedDescription
        }
    }

    /// Older messages above (the anchor keeps what the person reads in place).
    func loadOlder() async {
        guard hasMore, !loadingOlder, let first = messages.first else { return }
        loadingOlder = true
        defer { loadingOlder = false }
        do {
            let r = try await store.service.stream(sessionId: sessionId, before: first.id, after: "", limit: 0)
            anchorId = first.id
            older = r.messages + older
            olderEvents = r.taskEvents + olderEvents
            olderMore = r.hasMore
            if !follow.atBottom { scroll(.keep(first.id)) }
        } catch {
            store.errorMessage = error.localizedDescription
        }
    }

    /// Loads earlier pages until the message is there, then scrolls to it.
    func reach(_ id: String) async {
        highlight = id
        var guardCount = 0
        while !messages.contains(where: { $0.id == id }), hasMore, guardCount < 20 {
            await loadOlder()
            guardCount += 1
        }
        if messages.contains(where: { $0.id == id }) {
            follow.atBottom = false
            scroll(.item(id))
        }
    }

    @discardableResult
    func send(_ o: Outgoing) async -> Bool {
        let tmp = standIns.add(o, session: sessionId, task: nil)
        follow.willSend()
        scroll(.bottom(animated: true))
        do {
            let id = try await store.service.post(sessionId: sessionId, o)
            standIns.sent(tmp, as: id)
            await load()
            store.touchConversation()
            let gone = id.isEmpty ? tmp : id
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(20))
                self?.standIns.remove(gone)
            }
            return true
        } catch {
            standIns.failed(tmp)
            store.errorMessage = error.localizedDescription
            return false
        }
    }

    func retry(_ m: StreamMessage) {
        let o = standIns.retries[m.id] ?? Outgoing(words: m.words)
        standIns.remove(m.id)
        Task { await send(o) }
    }

    /// "Mark unread from here": it and the agent's later messages count as new again.
    func markUnread(from m: StreamMessage) async {
        let list = messages
        let i = list.firstIndex { $0.id == m.id } ?? 0
        let ids = list[i...].filter { $0.isAgent && !$0.pending }.map(\.id)
        setVisible(false)
        await store.act("Marked unread") { try await self.store.service.markUnread(ids) }
    }

    func showRequest(_ id: String) {
        reveal = (id, (reveal?.serial ?? 0) + 1)
    }

    // MARK: Read state

    func setVisible(_ v: Bool) {
        visible = v
        if !v { reads.cancel() }
        markRead()
    }

    func setActive(_ a: Bool) {
        active = a
        markRead()
    }

    /// The list says which message rows are on screen (and which messages have a row at all).
    func setOnScreen(_ seen: Set<String>, drawn: Set<String>) {
        guard seen != onScreen || drawn != self.drawn else { return }
        onScreen = seen
        self.drawn = drawn
        markRead()
    }

    private func markRead() {
        reads.schedule(store: store) { [weak self] m in
            guard let self else { return [] }
            return m.due(self.page?.messages ?? [], visible: self.visible, active: self.active, onScreen: self.onScreen, drawn: self.drawn)
        }
    }

    private func dropArrived() {
        let m = messages
        for p in standIns.list where standIns.arrived(p, in: m) { standIns.remove(p.id) }
    }
}

// MARK: - A task

@MainActor
@Observable
final class TaskModel: ConversationModel {
    let taskId: String
    @ObservationIgnored unowned let store: AppStore

    private(set) var detail: TaskDetail?
    private(set) var loadError: String?
    private(set) var standIns = StandIns()
    private(set) var firstNew: String?
    private var landed = false
    /// "show context" around a message: the stream's other messages, by the message's id.
    private(set) var context: [String: [StreamMessage]] = [:]
    /// The agent the reply goes to (nil: the task's last agent).
    var to: String?
    var highlight: String?
    var follow = FollowState()
    var scrollCommand: ScrollCommand?
    var scrollSerial = 0
    var anchorId: String?
    private(set) var reveal: (id: String, serial: Int)?
    /// The header's details (summary and checklist) open.
    var expanded = false

    @ObservationIgnored private var visible = false
    @ObservationIgnored private var active = true
    @ObservationIgnored private let reads = ReadScheduler()
    /// The message rows on screen (nil until the list says), and the messages that have a row.
    @ObservationIgnored private var onScreen: Set<String>?
    @ObservationIgnored private var drawn: Set<String> = []

    init(taskId: String, store: AppStore) {
        self.taskId = taskId
        self.store = store
    }

    /// The task: as last loaded, else as the Board has it.
    var task: BoardTask? {
        guard var t = detail?.task else { return store.task(taskId) }
        // The task's page leaves out the Board's fields (Later, unread): take them from the Board.
        if let b = store.task(taskId) {
            t.laterAt = b.laterAt
            t.laterUntil = b.laterUntil
            if t.unread == 0 { t.unread = b.unread }
        }
        return t
    }
    var messages: [StreamMessage] { detail?.messages ?? [] }
    var shown: [StreamMessage] {
        let m = messages
        return m + standIns.list.filter { !standIns.arrived($0, in: m) }
    }
    var requests: [AgentRequest] { detail?.requests ?? [] }

    /// The agent the reply goes to: the one picked, else the task's last agent, else a live agent of
    /// its project.
    var recipient: String {
        if let to { return to }
        guard let t = task else { return "" }
        let live = store.sessions.filter { $0.isLive && !$0.isShell }
        if !t.lastAgent.isEmpty, live.contains(where: { $0.id == t.lastAgent }) { return t.lastAgent }
        return TaskState.owner(t, sessions: store.sessions) ?? live.first { $0.projectId == t.projectId }?.id ?? live.first?.id ?? ""
    }

    /// Who the reply can go to: the task's agents, then the project's live agents.
    var recipients: [Session] {
        guard let t = task else { return [] }
        let live = store.sessions.filter { $0.isLive && !$0.isShell }
        var out = t.agents.compactMap { a in live.first { $0.id == a.sessionId } }
        out += live.filter { s in !out.contains(where: { $0.id == s.id }) && (t.projectId.isEmpty || s.projectId == t.projectId) }
        return out
    }

    /// "Ask for status" goes to the task's assigned agent (still live), else to whom the reply would.
    var askTo: String {
        guard let t = task else { return "" }
        let assigned = t.agents.first { $0.role == "assigned" } ?? t.agents.first
        if let a = assigned, store.session(a.sessionId)?.isLive == true { return a.sessionId }
        return recipient
    }

    func load() async {
        do {
            let d = try await store.service.taskDetail(id: taskId)
            detail = d
            loadError = nil
            if !landed {
                landed = true
                firstNew = StreamLayout.firstNew(d.messages)
                _ = follow.arrived(shown)
                if let h = highlight, d.messages.contains(where: { $0.id == h }) { follow.atBottom = false; scroll(.item(h)) }
                else if let n = firstNew { follow.atBottom = false; scroll(.item("n-" + n)) } else { scroll(.bottom(animated: false)) }
            } else if follow.arrived(shown) {
                scroll(.bottom(animated: true))
            }
            let m = messages
            for p in standIns.list where standIns.arrived(p, in: m) { standIns.remove(p.id) }
            markRead()
        } catch is CancellationError {
        } catch {
            loadError = error.localizedDescription
        }
    }

    @discardableResult
    func send(_ o: Outgoing, to session: String? = nil, plain: Bool = false) async -> Bool {
        let dest = session ?? recipient
        guard !dest.isEmpty, let t = task else { return false }
        var o = o
        o.taskId = plain ? "" : t.id
        let ref = plain ? nil : TaskRef(taskId: t.id, title: t.title, status: t.status, source: "person")
        let tmp = standIns.add(o, session: dest, task: ref)
        follow.willSend()
        scroll(.bottom(animated: true))
        do {
            let id = try await store.service.post(sessionId: dest, o)
            standIns.sent(tmp, as: id)
            if plain {
                standIns.remove(id.isEmpty ? tmp : id)
                store.showToast("Sent to \(store.session(dest)?.displayName ?? "the agent") without the task")
            }
            await load()
            store.touchConversation()
            return true
        } catch {
            standIns.failed(tmp)
            store.errorMessage = error.localizedDescription
            return false
        }
    }

    func retry(_ m: StreamMessage) {
        let o = standIns.retries[m.id] ?? Outgoing(words: m.words)
        let to = m.sessionId
        standIns.remove(m.id)
        Task { await send(o, to: to) }
    }

    func askStatus() async -> Bool {
        await send(Outgoing(words: askStatusWords), to: askTo)
    }

    // MARK: The person's changes

    func setStatus(_ s: TaskStatus) async {
        await store.act { try await self.store.service.patchTask(id: self.taskId, TaskPatch(status: s)) }
        await load()
    }

    func rename(_ title: String) async {
        let t = title.trimmed
        guard !t.isEmpty, t != task?.title else { return }
        await store.act("Renamed") { try await self.store.service.patchTask(id: self.taskId, TaskPatch(title: t)) }
        await load()
    }

    func toggle(_ path: [Int]) async {
        guard let t = task else { return }
        if t.isGoal, !t.criteria.isEmpty {
            await store.act { try await self.store.service.patchTask(id: self.taskId, TaskPatch(criteria: t.criteria.toggled(path))) }
        } else {
            await store.act { try await self.store.service.patchTask(id: self.taskId, TaskPatch(steps: t.steps.toggled(path))) }
        }
        await load()
    }

    func later(until: Date?) async {
        let title = task?.title ?? ""
        await store.act("“\(title.prefix(40))” moved to Later — back when anything new happens") { try await self.store.service.later(taskId: self.taskId, until: until) }
        await load()
    }

    func unlater() async {
        await store.act { try await self.store.service.unlater(id: self.taskId) }
        await load()
    }

    func markUnread(from m: StreamMessage) async {
        let list = messages
        let i = list.firstIndex { $0.id == m.id } ?? 0
        let ids = list[i...].filter { $0.isAgent && !$0.pending }.map(\.id)
        setVisible(false)
        await store.act("Marked unread") { try await self.store.service.markUnread(ids) }
    }

    /// "show context": the stream's messages between the one before (same agent) and this one.
    func toggleContext(_ m: StreamMessage) async {
        if context[m.id] != nil {
            context[m.id] = nil
            return
        }
        let prev = messages.prefix { $0.id != m.id }.last { $0.sessionId == m.sessionId }
        do {
            let page = try await store.service.stream(sessionId: m.sessionId, before: m.id, after: prev?.id ?? "", limit: 1000)
            context[m.id] = page.messages
        } catch {
            store.errorMessage = error.localizedDescription
        }
    }

    func showRequest(_ id: String) {
        reveal = (id, (reveal?.serial ?? 0) + 1)
    }

    func setVisible(_ v: Bool) {
        visible = v
        if !v { reads.cancel() }
        markRead()
    }

    func setActive(_ a: Bool) {
        active = a
        markRead()
    }

    /// The list says which message rows are on screen (and which messages have a row at all).
    func setOnScreen(_ seen: Set<String>, drawn: Set<String>) {
        guard seen != onScreen || drawn != self.drawn else { return }
        onScreen = seen
        self.drawn = drawn
        markRead()
    }

    private func markRead() {
        reads.schedule(store: store) { [weak self] m in
            guard let self else { return [] }
            return m.due(self.messages, visible: self.visible, active: self.active, onScreen: self.onScreen, drawn: self.drawn)
        }
    }
}

// MARK: - Catch up

/// A stream's or a task's Catch up: loaded, watched every 30 s while shown (POST …/watch; the server
/// then keeps it current), reloaded on its `catchup` events; Refresh asks for it now.
@MainActor
@Observable
final class CatchupModel {
    let target: CatchupTarget
    @ObservationIgnored unowned let store: AppStore
    private(set) var state: CatchupState?
    private(set) var failed = false
    @ObservationIgnored private var watching: Task<Void, Never>?
    @ObservationIgnored private var seq = 0
    /// How often a shown pane watches its target.
    nonisolated static let watchEvery: Duration = .seconds(30)

    init(target: CatchupTarget, store: AppStore) {
        self.target = target
        self.store = store
    }

    var key: String {
        switch target {
        case .session(let s): "session:" + s
        case .task(let t): "task:" + t
        }
    }

    /// The pane shows (and the app is active): watch now and every 30 s until `stop`.
    func start() {
        guard watching == nil else { return }
        watching = Task { [weak self] in
            while !Task.isCancelled {
                await self?.take(.watch)
                try? await Task.sleep(for: CatchupModel.watchEvery)
            }
        }
    }

    func stop() {
        watching?.cancel()
        watching = nil
    }

    var isWatching: Bool { watching != nil }

    func reload() async { await take(.get) }
    func refresh() async { await take(.refresh) }

    private func take(_ a: CatchupAction) async {
        seq += 1
        let n = seq
        do {
            let s = try await store.service.catchup(target, action: a)
            guard n == seq else { return }
            state = s
            failed = false
        } catch is CancellationError {
        } catch {
            if n == seq { failed = true }
        }
    }
}

// MARK: - Help me reply

/// The reply help's questions for one agent message (cached per message: a size change does not ask
/// again). The server blocks up to 50 s while the helper drafts them.
@MainActor
@Observable
final class ReplyHelpModel {
    let key: String
    private(set) var result: SuggestResult?
    private(set) var loading = false
    @ObservationIgnored private var task: Task<Void, Never>?

    init(key: String) { self.key = key }

    func fetch(_ f: @escaping @Sendable () async throws -> SuggestResult) {
        guard result == nil, task == nil else { return }
        loading = true
        task = Task { [weak self] in
            let r = (try? await f()) ?? SuggestResult()
            guard let self else { return }
            self.result = r
            self.loading = false
        }
    }
}

extension AppStore {
    func streamModel(_ id: String) -> StreamModel { models.stream(id, store: self) }
    func taskModel(_ id: String) -> TaskModel { models.task(id, store: self) }
    func catchupModel(_ t: CatchupTarget) -> CatchupModel { models.catchup(t, store: self) }
    func replyHelpModel(_ key: String) -> ReplyHelpModel { models.help(key) }
}

/// The open conversations' models (the newest few of each kind).
@MainActor
final class ModelCache {
    private var streams: [String: StreamModel] = [:]
    private var tasks: [String: TaskModel] = [:]
    private var catchups: [CatchupTarget: CatchupModel] = [:]
    private var helps: [String: ReplyHelpModel] = [:]
    private var order: [String] = []
    private let keep = 12

    func stream(_ id: String, store: AppStore) -> StreamModel {
        touch("s:" + id)
        if let m = streams[id] { return m }
        let m = StreamModel(sessionId: id, store: store)
        streams[id] = m
        return m
    }

    func task(_ id: String, store: AppStore) -> TaskModel {
        touch("t:" + id)
        if let m = tasks[id] { return m }
        let m = TaskModel(taskId: id, store: store)
        tasks[id] = m
        return m
    }

    func catchup(_ t: CatchupTarget, store: AppStore) -> CatchupModel {
        if let m = catchups[t] { return m }
        let m = CatchupModel(target: t, store: store)
        catchups[t] = m
        return m
    }

    func help(_ key: String) -> ReplyHelpModel {
        if let m = helps[key] { return m }
        let m = ReplyHelpModel(key: key)
        helps[key] = m
        return m
    }

    private func touch(_ k: String) {
        order.removeAll { $0 == k }
        order.append(k)
        while order.count > keep {
            let old = order.removeFirst()
            if old.hasPrefix("s:") { streams[String(old.dropFirst(2))] = nil } else { tasks[String(old.dropFirst(2))] = nil }
        }
    }
}
