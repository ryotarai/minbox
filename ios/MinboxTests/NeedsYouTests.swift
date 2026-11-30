import XCTest
@testable import minbox

/// Needs you, in one unit (web/src/v3/needsYou.ts, e2e/needs-you-count.spec.ts): each open request is
/// one; each task set to Needs you with no open request is one more; Later counts nowhere.
final class NeedsYouTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_764_550_800)

    func task(_ id: String, _ status: TaskStatus, agent: String = "ses_a", answered: Bool = false, laterAt: Date? = nil, doneAt: Date? = nil, report: Bool = false) -> BoardTask {
        BoardTask(id: id, title: id, status: status, updatedAt: doneAt, doneAt: doneAt, agents: [TaskAgent(sessionId: agent, role: "assigned")],
                  lastAgent: agent, answeredAt: answered ? now : nil, laterAt: laterAt, reportMessage: report ? MessageRef(id: "m") : nil)
    }

    func question(_ id: String, task: String, agent: String = "ses_a", kind: RequestKind = .question, later: Bool = false) -> AgentRequest {
        AgentRequest(id: id, kind: kind, taskId: task, sessionId: agent, title: id, laterAt: later ? now : nil)
    }

    func testTwoQuestionsPlusANeedsYouTaskIsThree() {
        let board = Board(tasks: [task("t1", .needsYou), task("t2", .needsYou)],
                          requests: [question("r1", task: "t1"), question("r2", task: "t1")])
        let c = NeedsYou.of(board: board, now: now)
        XCTAssertEqual(c.all.total, 3)
        XCTAssertEqual(c.all.questions, 2)
        XCTAssertEqual(c.all.tasks, 1)
        XCTAssertEqual(c.byTask["t1"]?.total, 2, "a task with two questions is two, never three")
        XCTAssertEqual(c.byAgent["ses_a"]?.total, 3)
        XCTAssertEqual(c.all.title, "3 need you: 2 questions, 1 task waiting on you")
    }

    func testConfirmsAndWords() {
        let board = Board(tasks: [task("t1", .working)], requests: [question("r1", task: "t1", kind: .command), question("r2", task: "t1", kind: .approval)])
        let c = NeedsYou.of(board: board, now: now)
        XCTAssertEqual(c.all.confirms, 2)
        XCTAssertEqual(c.all.title, "2 need you: 2 to confirm")
        XCTAssertEqual(NeedsYouCount.words(1), "1 needs you")
    }

    func testLaterCountsNowhereAndSetsItsTaskAsideToo() {
        let board = Board(tasks: [task("t1", .needsYou), task("t2", .needsYou, laterAt: now.addingTimeInterval(-60))],
                          requests: [question("r1", task: "t1", later: true)])
        let c = NeedsYou.of(board: board, now: now)
        XCTAssertEqual(c.all.total, 0)
    }

    func testAnsweredNeedsYouTaskIsWorking() {
        let t = task("t1", .needsYou, answered: true)
        XCTAssertEqual(TaskState.column(t, now: now), .work)
        XCTAssertEqual(NeedsYou.of(board: Board(tasks: [t]), now: now).all.total, 0)
    }

    func testColumnsAndWords() {
        XCTAssertEqual(TaskState.column(task("a", .blocked), now: now), .wait)
        XCTAssertEqual(TaskState.word(task("a", .blocked), column: .wait).label, "Blocked")
        XCTAssertEqual(TaskState.column(task("b", .done, doneAt: now.addingTimeInterval(-3600), report: true), now: now), .read)
        XCTAssertEqual(TaskState.word(task("b", .done), column: .read).label, "Done", "unread is a mark, not a status")
        XCTAssertEqual(TaskState.column(task("c", .done, doneAt: now.addingTimeInterval(-8 * 86400)), now: now), nil, "done over a week ago: listed nowhere")
        XCTAssertEqual(TaskState.column(task("d", .working, laterAt: now.addingTimeInterval(-60)), now: now), .later)
        XCTAssertEqual(TaskState.word(task("d", .working, laterAt: now), column: .later, now: now).label, "Working")
        // The four names, and nothing else.
        XCTAssertEqual(TaskStatus.allCases.map(\.label), ["Needs you", "Working", "Blocked", "Done"])
    }

    func testNowOrderAutoFirstThenNewest() {
        var auto1 = question("auto-late", task: "t")
        auto1.autoAt = now.addingTimeInterval(200)
        var auto2 = question("auto-soon", task: "t")
        auto2.autoAt = now.addingTimeInterval(100)
        var old = question("old", task: "t")
        old.createdAt = now.addingTimeInterval(-600)
        var new = question("new", task: "t")
        new.createdAt = now.addingTimeInterval(-60)
        XCTAssertEqual(AppStore.nowOrder([old, auto1, new, auto2]).map(\.id), ["auto-soon", "auto-late", "new", "old"])
    }

    func testOwnerPrefersAssignedLiveAgent() {
        let sessions = [Session(id: "ses_a", name: "a", archivedAt: now), Session(id: "ses_b", name: "b")]
        var t = task("t", .working, agent: "ses_a")
        t.agents.append(TaskAgent(sessionId: "ses_b", role: "involved"))
        XCTAssertEqual(TaskState.owner(t, sessions: sessions), "ses_b", "an archived assigned agent gives way to a live one")
    }
}
