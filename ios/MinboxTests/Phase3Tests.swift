import XCTest
@testable import minbox

/// Phase 3: New goal (NewGoal.tsx), the agents' order (agentOrder.ts), Sort tasks and the status marks
/// (SidebarTree.tsx).
final class NewGoalTextTests: XCTestCase {
    func testTextHelpers() {
        XCTAssertEqual(NewGoalText.parseCriteria("- Tests pass\n\n1. The PR is merged\n[ ] Docs\n  * [x] Done"), ["Tests pass", "The PR is merged", "Docs", "Done"])
        let a = Session(id: "ses_aaaa", name: "api"), b = Session(id: "ses_bbbb", name: "api"), c = Session(id: "ses_c", name: "web")
        XCTAssertEqual(NewGoalText.hint(a, among: [a, b, c]), "aaaa", "same-named agents tell apart")
        XCTAssertEqual(NewGoalText.hint(c, among: [a, b, c]), "")
        let p = [Project(id: "p1", name: "one"), Project(id: "p2", name: "two")]
        XCTAssertEqual(NewGoalText.defaultProject(p, open: nil, last: "p2"), "p2")
        XCTAssertEqual(NewGoalText.defaultProject(p, open: Session(id: "s", name: "s", projectId: "p1"), last: "p2"), "p1")
        XCTAssertEqual(NewGoalText.defaultProject(p, open: nil, last: "gone"), "p1")
    }
}

@MainActor
final class NewGoalModelTests: XCTestCase {
    func testCreatesAGoal() async throws {
        let svc = MockService()
        svc.sessionList = [Session(id: "ses_a", name: "api", projectId: "prj_1", lastActivity: Date()), Session(id: "ses_b", name: "web", projectId: "prj_2")]
        svc.projectList = [Project(id: "prj_1", name: "api"), Project(id: "prj_2", name: "web")]
        let s = AppStore(service: svc, serverLabel: "test")
        await s.reloadSessions()
        await s.reloadProjects()
        let nav = Navigator()

        let g = NewGoalModel(store: s)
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
        g.setGoalTo(NewGoalModel.noAgent + "prj_1")
        XCTAssertFalse(g.run, "no agent: no run")
        // Opened from an agent: that agent is the default.
        XCTAssertEqual(NewGoalModel(store: s, to: "ses_b").goalChoice, "ses_b")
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
