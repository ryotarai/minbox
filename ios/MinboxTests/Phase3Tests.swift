import XCTest
@testable import minbox

/// Phase 3: New message routing (NewMessage.tsx), the agents' order (agentOrder.ts), Sort tasks and the
/// status marks (SidebarTree.tsx).
final class NewMessageStateTests: XCTestCase {
    let agents: Set<String> = ["ses_a", "ses_b"]
    func pick(_ id: String, _ c: Double, _ reason: String = "why") -> RouteResult { RouteResult(sessionId: id, confidence: c, reason: reason, source: "llm") }

    func testToLineStates() {
        var s = NewMessageState()
        XCTAssertEqual(s.state(agents), .idle)
        XCTAssertFalse(s.canSend(agents))
        s.body = "fix the login"
        XCTAssertEqual(s.state(agents), .picking, "no pick for these words yet")
        XCTAssertFalse(s.canSend(agents), "Send waits for the pick")
        s.route = ("fix the login", pick("ses_a", 0.9))
        XCTAssertEqual(s.state(agents), .auto)
        XCTAssertFalse(s.guess(agents))
        XCTAssertTrue(s.canSend(agents))
        XCTAssertEqual(s.dest(agents), "ses_a")
        s.route = ("fix the login", pick("ses_b", 0.3))
        XCTAssertTrue(s.guess(agents), "an unsure pick is a best guess, still the pick")
        XCTAssertTrue(s.canSend(agents))
        // Edited: the pick is for older words until minbox answers again.
        s.body = "fix the login on Safari"
        XCTAssertEqual(s.state(agents), .picking)
        XCTAssertFalse(s.canSend(agents))
        // No agent at all.
        s.route = ("fix the login on Safari", RouteResult(sessionId: "", confidence: 0, reason: "no agent is running", source: "none"))
        XCTAssertEqual(s.state(agents), .unsure)
        XCTAssertEqual(s.unsureText, "No agent is running: start one to send this")
        // Files without words: the person chooses.
        var f = NewMessageState()
        f.hasFiles = true
        XCTAssertEqual(f.state(agents), .unsure)
    }

    func testManualPickStaysAndSendsWhateverTheWords() {
        var s = NewMessageState()
        s.manual = "ses_b"
        s.body = "anything"
        XCTAssertEqual(s.state(agents), .manual)
        XCTAssertTrue(s.canSend(agents))
        XCTAssertFalse(s.wantsRoute, "minbox is not asked while the pick is the person's")
        s.body = "other words"
        XCTAssertEqual(s.dest(agents), "ses_b")
        // A new agent in a project.
        s.manual = NewMessageRules.newPrefix + "prj_1"
        XCTAssertEqual(s.newIn, "prj_1")
        XCTAssertEqual(s.to(agents), "")
        XCTAssertTrue(s.canSend(agents))
        s.uploading = true
        XCTAssertFalse(s.canSend(agents), "not while a file uploads")
    }

    func testRouteAskedOnlyForCurrentWordsAndNotWhileComposing() {
        var s = NewMessageState()
        s.body = "にほんご"
        s.composing = true
        XCTAssertFalse(s.wantsRoute, "never while an IME composes")
        s.composing = false
        XCTAssertTrue(s.wantsRoute)
        s.routeFor = "にほんご"
        XCTAssertFalse(s.wantsRoute, "already asked")
        s.body = "にほんごで"
        XCTAssertTrue(s.wordsChanged(), "the request for the older words is dropped")
        XCTAssertNil(s.routeFor)
        XCTAssertTrue(s.wantsRoute)
        XCTAssertEqual(NewMessageState.unreachable(recent: nil).source, "none")
        XCTAssertEqual(NewMessageState.unreachable(recent: Session(id: "ses_r", name: "r")).sessionId, "ses_r")
    }

    func testTextHelpers() {
        XCTAssertEqual(NewMessageText.parseCriteria("- Tests pass\n\n1. The PR is merged\n[ ] Docs\n  * [x] Done"), ["Tests pass", "The PR is merged", "Docs", "Done"])
        let a = Session(id: "ses_aaaa", name: "api"), b = Session(id: "ses_bbbb", name: "api"), c = Session(id: "ses_c", name: "web")
        XCTAssertEqual(NewMessageText.hint(a, among: [a, b, c]), "aaaa", "same-named agents tell apart")
        XCTAssertEqual(NewMessageText.hint(c, among: [a, b, c]), "")
        let p = [Project(id: "p1", name: "one"), Project(id: "p2", name: "two")]
        XCTAssertEqual(NewMessageText.defaultProject(p, open: nil, last: "p2"), "p2")
        XCTAssertEqual(NewMessageText.defaultProject(p, open: Session(id: "s", name: "s", projectId: "p1"), last: "p2"), "p1")
        XCTAssertEqual(NewMessageText.defaultProject(p, open: nil, last: "gone"), "p1")
    }
}

@MainActor
final class NewMessageModelTests: XCTestCase {
    func store(_ svc: MockService) async -> AppStore {
        svc.sessionList = [Session(id: "ses_a", name: "api", projectId: "prj_1", lastActivity: Date()), Session(id: "ses_b", name: "web", projectId: "prj_2")]
        svc.projectList = [Project(id: "prj_1", name: "api"), Project(id: "prj_2", name: "web")]
        let s = AppStore(service: svc, serverLabel: "test")
        await s.reloadSessions()
        await s.reloadProjects()
        s.drafts.clear(NewMessageRules.draftKey)
        return s
    }

    func testAsksAfterThePauseForTheLatestWordsOnly() async throws {
        let svc = MockService()
        svc.routes["fix the login loop"] = RouteResult(sessionId: "ses_a", confidence: 0.9, reason: "login work", source: "llm")
        let s = await store(svc)
        let m = NewMessageModel(store: s)
        m.setWords("fix the")
        try await Task.sleep(for: .milliseconds(200))
        m.setWords("fix the login loop")
        XCTAssertEqual(m.toLine, .picking)
        try await Task.sleep(for: .milliseconds(1000))
        XCTAssertEqual(svc.routeAsks, ["fix the login loop"], "typing pauses of less than 600 ms ask nothing")
        XCTAssertEqual(m.toLine, .auto)
        XCTAssertEqual(m.toAgent?.id, "ses_a")
        XCTAssertTrue(m.canSend)
        m.close()
    }

    func testAStaleAnswerNeverShows() async throws {
        let svc = MockService()
        svc.routeDelay = .milliseconds(800)
        svc.routeDefault = RouteResult(sessionId: "ses_b", confidence: 0.9, reason: "old", source: "llm")
        let s = await store(svc)
        let m = NewMessageModel(store: s)
        m.setWords("first words")
        try await Task.sleep(for: .milliseconds(750)) // asked; the answer is on its way
        m.setWords("second words")                    // the request for "first words" is cancelled
        XCTAssertEqual(m.toLine, .picking)
        XCTAssertFalse(m.canSend)
        try await Task.sleep(for: .milliseconds(1700))
        XCTAssertEqual(svc.routeAsks, ["first words", "second words"])
        XCTAssertEqual(m.toLine, .auto)
        XCTAssertEqual(m.state.route?.text, "second words")
        m.close()
    }

    func testComposingWaitsAndUnreachableFallsBack() async throws {
        let svc = MockService()
        svc.routeError = URLError(.cannotConnectToHost)
        let s = await store(svc)
        let m = NewMessageModel(store: s)
        m.setComposing(true)
        m.setWords("にほ")
        try await Task.sleep(for: .milliseconds(800))
        XCTAssertEqual(svc.routeAsks, [], "nothing while the IME composes")
        m.setComposing(false)
        try await Task.sleep(for: .milliseconds(800))
        XCTAssertEqual(svc.routeAsks, ["にほ"])
        XCTAssertEqual(m.toAgent?.id, "ses_a", "minbox unreachable: the most recently active agent")
        XCTAssertTrue(m.guess)
        m.close()
    }

    func testManualPickAndSend() async throws {
        let svc = MockService()
        let s = await store(svc)
        let m = NewMessageModel(store: s)
        m.choose("ses_b")
        m.setWords("ship it")
        try await Task.sleep(for: .milliseconds(800))
        XCTAssertEqual(svc.routeAsks, [], "a hand pick is not re-routed")
        XCTAssertEqual(m.toLine, .manual)
        let ok = await m.send(nav: Navigator())
        XCTAssertTrue(ok)
        XCTAssertEqual(svc.newMessages, [NewMessageRequest(to: "ses_b", projectId: "prj_2", words: "ship it", name: nil, uploads: nil)])
        XCTAssertEqual(s.toast, "Sent to web")
        XCTAssertEqual(s.toastAction?.route, .agent("ses_b"))
        XCTAssertEqual(s.drafts.draft(NewMessageRules.draftKey).words, "", "the draft goes once sent")
        // Auto brings minbox's pick back.
        m.choose("ses_a")
        m.backToAuto()
        XCTAssertEqual(m.toLine, .idle)
    }

    func testNewAgentAndGoal() async throws {
        let svc = MockService()
        let s = await store(svc)
        let nav = Navigator()
        let m = NewMessageModel(store: s)
        m.choose(NewMessageRules.newPrefix + "prj_2")
        m.newName = " helper "
        m.setWords("start on the docs")
        _ = await m.send(nav: nav)
        XCTAssertEqual(svc.newMessages.last, NewMessageRequest(to: "new", projectId: "prj_2", words: "start on the docs", name: "helper", uploads: nil))
        XCTAssertEqual(nav.paths[.now], [.agent("ses_started")], "the new agent's stream opens")

        let g = NewMessageModel(store: s, mode: .goal)
        XCTAssertFalse(g.canCreate)
        g.goalTitle = "CI is green"
        g.criteria = "- tests pass\n- lint passes"
        g.setGoalTo("ses_b")
        g.run = true
        g.turns = 500
        XCTAssertEqual(g.criteriaCount, 2)
        _ = await g.createGoal(nav: nav)
        let r = try XCTUnwrap(svc.newTasks.last)
        XCTAssertEqual(r.kind, "goal")
        XCTAssertEqual(r.projectId, "prj_2")
        XCTAssertEqual(r.sessionId, "ses_b")
        XCTAssertEqual(r.autonomous, true)
        XCTAssertEqual(r.maxTurns, 200)
        XCTAssertEqual(r.criteria.map(\.text), ["tests pass", "lint passes"])
        g.setGoalTo(NewMessageModel.noAgent + "prj_1")
        XCTAssertFalse(g.run, "no agent: no run")
    }
}

final class AgentOrderTests: XCTestCase {
    func s(_ id: String, _ pos: Int?) -> Session { Session(id: id, name: id, sidebarPos: pos) }

    func testPlacedOrderAndLocalOverride() {
        // Most recently active first, as the store gives them.
        let list = [s("new", nil), s("b", 1), s("a", 0), s("x", nil)]
        XCTAssertEqual(AgentOrder.placed(list).map(\.id), ["new", "x", "a", "b"], "unplaced first (by activity), then by position")
        XCTAssertEqual(AgentOrder.shown(list, local: ["b", "a", "x"]).map(\.id), ["new", "b", "a", "x"], "one the local order does not know goes on top")
        XCTAssertEqual(AgentOrder.moved(["a", "b", "c"], "c", to: 0), ["c", "a", "b"])
        XCTAssertNil(AgentOrder.moved(["a", "b", "c"], "a", to: 0), "nothing moves")
        XCTAssertEqual(AgentOrder.moved(["a", "b", "c"], from: IndexSet(integer: 0), to: 3), ["b", "c", "a"])
    }

    func testSortTasks() {
        let now = Date()
        func row(_ id: String, _ title: String, _ col: TaskColumn, active: Double, created: Double) -> TaskRow {
            TaskRow(task: BoardTask(id: id, title: title, createdAt: now.addingTimeInterval(-created), lastActivity: now.addingTimeInterval(-active)), column: col)
        }
        let rows = [row("1", "b task", .work, active: 10, created: 100), row("2", "A task", .needs, active: 50, created: 10), row("3", "c task", .done, active: 1, created: 50)]
        XCTAssertEqual(TaskSort.status.sorted(rows).map(\.id), ["2", "1", "3"])
        XCTAssertEqual(TaskSort.updated.sorted(rows).map(\.id), ["3", "1", "2"])
        XCTAssertEqual(TaskSort.newest.sorted(rows).map(\.id), ["2", "3", "1"])
        XCTAssertEqual(TaskSort.oldest.sorted(rows).map(\.id), ["1", "3", "2"])
        XCTAssertEqual(TaskSort.title.sorted(rows).map(\.id), ["2", "1", "3"])
    }

    func testMarkLabels() {
        let t = BoardTask(id: "t", title: "t", status: .working, unread: 2)
        XCTAssertEqual(TaskState.markLabel(t, column: .work), "Working, unread")
        XCTAssertEqual(TaskState.markLabel(BoardTask(id: "t", title: "t"), column: .work), "Working")
        XCTAssertEqual(TaskState.markLabel(t, column: .read), "Done, unread")
        XCTAssertEqual(TaskState.markLabel(BoardTask(id: "t", title: "t", status: .blocked), column: .later), "Later, Blocked")
        XCTAssertEqual(TaskState.markLabel(BoardTask(id: "t", title: "t", status: .needsYou, unread: 1), column: .needs), "Needs you")
        XCTAssertEqual(WorkRing.angle(at: Date(timeIntervalSinceReferenceDate: 1.5)), 180, accuracy: 0.001)
        XCTAssertEqual(WorkRing.angle(at: Date(timeIntervalSinceReferenceDate: 3)), 0, accuracy: 0.001, "one turn in 3 s, the same for every ring")
    }

    @MainActor
    func testMoveSavesOnTheServerAndShowsAtOnce() async throws {
        let svc = MockService()
        svc.sessionList = [Session(id: "a", name: "a", lastActivity: Date()), Session(id: "b", name: "b", lastActivity: Date().addingTimeInterval(-60)),
                           Session(id: "chief", name: "Chief", role: "chief")]
        let s = AppStore(service: svc, serverLabel: "t")
        await s.reloadSessions()
        XCTAssertEqual(s.orderedAgents.map(\.id), ["a", "b"], "Chief is not among them")
        s.moveAgent("b", to: 0)
        XCTAssertEqual(s.orderedAgents.map(\.id), ["b", "a"], "shown at once")
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(svc.orders, [["b", "a"]])
        // A refused order goes back to the server's and says why.
        svc.orderError = APIError.http(status: 400, code: "", message: "ids: unknown agent")
        s.moveAgents(from: IndexSet(integer: 1), to: 0)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertNil(s.localAgentOrder)
        XCTAssertNotNil(s.errorMessage)
    }
}
