import Foundation
import Observation

// The New message / New goal sheet's state, outside the views (Navigator.compose): a fold, a rotation or
// a size-class switch rebuilds the sheet's views and finds its words (DraftStore "v3:new"), its files,
// minbox's pick and the person's own pick where they were.
//
// Message (web/src/v3/NewMessage.tsx): no project, To or About to fill in. minbox asks POST /api/v3/route
// 600 ms after the last key (never while an IME has marked text), for the words as they are then; a
// request for older words is cancelled as soon as the words change, and an answer only counts for the
// words it was asked about. The To line always shows the agent minbox picked ("best guess" when it is not
// sure), or the person's own pick from "Choose agent" (which sticks until Auto). Send waits while
// minbox's pick is not for the current words, and goes to exactly the agent shown.
//
// Goal (NewGoal.tsx): a title, criteria one per line, the agent (or "No agent yet" in a project), and its
// autonomous run started at once (up to N turns).

@MainActor
@Observable
final class NewMessageModel {
    enum Mode: String, CaseIterable, Identifiable {
        case message, goal
        var id: String { rawValue }
        var title: String { self == .message ? "Message" : "Goal" }
    }

    var mode: Mode
    /// "Choose agent" shows (pushed in the sheet).
    var choosing = false
    /// The name of a new agent picked by hand (optional).
    var newName = ""

    // Message: what NewMessageState does not keep in the draft.
    private(set) var manual: String?
    private(set) var route: (text: String, result: RouteResult)?
    private(set) var routeFor: String?
    private(set) var composing = false
    private(set) var busy = false

    // Goal.
    var goalTitle = ""
    var criteria = ""
    /// The agent picked for the goal, or "none:<project>"; nil: the default.
    var goalTo: String?
    var run = false
    var turns = 20

    @ObservationIgnored unowned let store: AppStore
    @ObservationIgnored private var pause: Task<Void, Never>?
    @ObservationIgnored private var asking: Task<Void, Never>?
    /// The agent open when the sheet was opened (the goal's default agent; the message's project fallback).
    @ObservationIgnored let opened: String?

    static let noAgent = "none:"

    init(store: AppStore, mode: Mode = .message, to: String? = nil) {
        self.store = store
        self.mode = mode
        self.opened = to
        if let to, !to.isEmpty, mode == .message { manual = to }
    }

    // MARK: Who it can go to

    /// Every agent the message can go to: the agents (most recently active first), and Chief.
    var agents: [Session] {
        var all = store.agents
        if let c = store.chief, !all.contains(where: { $0.id == c.id }) { all.append(c) }
        return all
    }

    private var agentIds: Set<String> { Set(agents.map(\.id)) }

    var draft: ReplyDraft { store.drafts.draft(NewMessageRules.draftKey) }

    var state: NewMessageState {
        var s = NewMessageState()
        s.body = draft.words
        s.manual = manual
        s.route = route
        s.routeFor = routeFor
        s.composing = composing
        s.hasFiles = draft.files.contains { $0.uploadId != nil }
        s.uploading = draft.files.contains { $0.state == .uploading }
        s.busy = busy
        return s
    }

    var toLine: ToLineState { state.state(agentIds) }
    var guess: Bool { state.guess(agentIds) }
    var canSend: Bool { state.canSend(agentIds) }
    /// The agent shown on the To line (minbox's or the person's pick).
    var toAgent: Session? { store.session(state.to(agentIds)) }
    var newIn: String { state.newIn }
    var reason: String { state.fresh?.reason ?? "" }

    // MARK: The words

    var words: String {
        get { draft.words }
        set { setWords(newValue) }
    }

    func setWords(_ w: String) {
        guard w != draft.words else { return }
        store.drafts.update(NewMessageRules.draftKey) { $0.words = w }
        // A request for older words is dropped at once.
        var s = state
        if s.wordsChanged() {
            asking?.cancel()
            routeFor = nil
        }
        schedule()
    }

    /// An IME's marked text began or ended: no pick while it is composing.
    func setComposing(_ c: Bool) {
        guard c != composing else { return }
        composing = c
        schedule()
    }

    /// Asks minbox after the pause, while the pick is minbox's and the words have no answer yet.
    func schedule() {
        pause?.cancel()
        guard mode == .message, state.wantsRoute else { return }
        let text = state.text
        pause = Task { [weak self] in
            try? await Task.sleep(for: NewMessageRules.routeDelay)
            guard let self, !Task.isCancelled, self.state.wantsRoute, self.state.text == text else { return }
            self.resolve(text)
        }
    }

    private func resolve(_ text: String) {
        asking?.cancel()
        routeFor = text
        let service = store.service
        let recent = agents.max { ($0.lastActivity ?? .distantPast) < ($1.lastActivity ?? .distantPast) }
        asking = Task { [weak self] in
            var result: RouteResult?
            do {
                result = try await service.route(text: text)
            } catch {
                if Task.isCancelled { return }
                // minbox unreachable: the same last resort as the server's.
                result = NewMessageState.unreachable(recent: recent)
            }
            guard let self, !Task.isCancelled, let result else { return }
            self.route = (text, result)
            if self.routeFor == text { self.routeFor = nil }
            self.schedule()
        }
    }

    // MARK: The person's pick

    func choose(_ id: String) {
        manual = id
        choosing = false
        pause?.cancel()
    }

    /// Auto: minbox picks from the words again.
    func backToAuto() {
        manual = nil
        choosing = false
        schedule()
    }

    // MARK: Send

    /// Sends the message; true when it went (the sheet closes). The person stays where they are (a toast
    /// opens the message); a new agent's stream opens once it exists.
    func send(nav: Navigator) async -> Bool {
        guard canSend else { return false }
        let s = state
        let ids = agentIds
        let dest = s.dest(ids)
        let to = s.to(ids)
        let agent = store.session(to)
        let newIn = s.newIn
        let pid = !newIn.isEmpty ? newIn : (agent?.projectId).flatMap { $0.isEmpty ? nil : $0 }
            ?? NewMessageText.defaultProject(store.projects, open: agent, last: UserDefaults.standard.string(forKey: NewMessageText.lastProjectKey))
        let uploads = draft.files.compactMap(\.uploadId)
        busy = true
        do {
            let m = try await store.service.newMessage(NewMessageRequest(
                to: newIn.isEmpty ? dest : "new", projectId: pid, words: s.text,
                name: newIn.isEmpty ? nil : (newName.trimmingCharacters(in: .whitespaces).isEmpty ? nil : newName.trimmingCharacters(in: .whitespaces)),
                uploads: uploads.isEmpty ? nil : uploads))
            if !pid.isEmpty { UserDefaults.standard.set(pid, forKey: NewMessageText.lastProjectKey) }
            store.drafts.clear(NewMessageRules.draftKey)
            busy = false
            if let agent {
                store.showToast("Sent to \(agent.displayName)", action: ToastAction(label: "View", route: .agent(agent.id), highlight: m.id))
            } else {
                store.showToast("Started a new agent")
                let sid = m.sessionId.isEmpty ? ((try? await store.service.threadSession(m.threadId)) ?? "") : m.sessionId
                await store.reloadSessions()
                if !sid.isEmpty { nav.open(.agent(sid)) }
            }
            store.touchConversation()
            return true
        } catch {
            busy = false
            store.errorMessage = error.localizedDescription
            return false
        }
    }

    // MARK: Goal

    /// The goal's agent: the picked one, else the open one, else the most recently active agent of the
    /// project used last (else any), else "No agent yet" in that project.
    var goalChoice: String {
        if let goalTo { return goalTo }
        let list = store.agents
        if let o = opened, list.contains(where: { $0.id == o }) { return o }
        let fallback = NewMessageText.defaultProject(store.projects, open: store.session(opened ?? ""), last: UserDefaults.standard.string(forKey: NewMessageText.lastProjectKey))
        return list.first { $0.projectId == fallback }?.id ?? list.first?.id ?? (fallback.isEmpty ? "" : Self.noAgent + fallback)
    }

    var goalAgent: String { goalChoice.hasPrefix(Self.noAgent) ? "" : goalChoice }

    var goalProject: String {
        if let p = store.session(goalAgent)?.projectId, !p.isEmpty { return p }
        if goalChoice.hasPrefix(Self.noAgent) { return String(goalChoice.dropFirst(Self.noAgent.count)) }
        return NewMessageText.defaultProject(store.projects, open: nil, last: UserDefaults.standard.string(forKey: NewMessageText.lastProjectKey))
    }

    var criteriaCount: Int { NewMessageText.parseCriteria(criteria).count }
    var maxTurns: Int { max(1, min(200, turns)) }
    var canCreate: Bool { !goalTitle.trimmingCharacters(in: .whitespaces).isEmpty && !busy && (!goalProject.isEmpty || !goalAgent.isEmpty) }

    func setGoalTo(_ v: String) {
        goalTo = v
        if v.hasPrefix(Self.noAgent) { run = false }
    }

    /// Creates the goal and opens it.
    func createGoal(nav: Navigator) async -> Bool {
        guard canCreate else { return false }
        busy = true
        let to = goalAgent
        let pid = goalProject
        let running = run && !to.isEmpty
        do {
            let g = try await store.service.createTask(NewTaskRequest(
                projectId: pid, title: goalTitle.trimmingCharacters(in: .whitespaces), kind: "goal",
                criteria: NewMessageText.parseCriteria(criteria).map { Step(text: $0) },
                sessionId: to.isEmpty ? nil : to, autonomous: running ? true : nil, maxTurns: running ? maxTurns : nil))
            if !pid.isEmpty { UserDefaults.standard.set(pid, forKey: NewMessageText.lastProjectKey) }
            busy = false
            store.showToast(running ? "Goal set · its run started" : "Goal set")
            await store.reloadBoard()
            nav.open(.task(g.id))
            return true
        } catch {
            busy = false
            store.errorMessage = error.localizedDescription
            return false
        }
    }

    func close() {
        pause?.cancel()
        asking?.cancel()
    }
}
