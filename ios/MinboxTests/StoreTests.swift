import XCTest
@testable import minbox

/// A service whose answers the test scripts.
final class MockService: MinboxService, @unchecked Sendable {
    private let lock = NSLock()
    var requests: [AgentRequest] = []
    var answerError: Error?
    private(set) var answered: [[RequestAnswer]] = []
    private(set) var requestLoads = 0
    private(set) var boardLoads = 0
    private(set) var waits: [(String, Int?)] = []
    private(set) var commands: [(allow: [String], deny: [String])] = []
    private(set) var sent: [String] = []

    // Phase 3: new message, goals, the agents' order.
    var projectList: [Project] = []
    var sessionList: [Session] = []
    /// route(text:)'s answers by text (else `routeDefault`), after `routeDelay`.
    var routes: [String: RouteResult] = [:]
    var routeDefault = RouteResult(sessionId: "", confidence: 0, reason: "no agent is running", source: "none")
    var routeDelay: Duration = .zero
    var routeError: Error?
    private(set) var routeAsks: [String] = []
    private(set) var newMessages: [NewMessageRequest] = []
    private(set) var newTasks: [NewTaskRequest] = []
    private(set) var orders: [[String]] = []
    var orderError: Error?

    func route(text: String) async throws -> RouteResult {
        lock.withLock { routeAsks.append(text) }
        try await Task.sleep(for: routeDelay)
        return try lock.withLock {
            if let routeError { throw routeError }
            return routes[text] ?? routeDefault
        }
    }
    func newMessage(_ r: NewMessageRequest) async throws -> SentMessage {
        lock.withLock { newMessages.append(r) }
        return SentMessage(id: "msg_new", threadId: "thr_x", sessionId: r.to == "new" ? "ses_started" : r.to)
    }
    func createTask(_ r: NewTaskRequest) async throws -> BoardTask {
        lock.withLock { newTasks.append(r) }
        return BoardTask(id: "tsk_goal", title: r.title, kind: r.kind)
    }
    func setAgentOrder(_ ids: [String]) async throws {
        try lock.withLock {
            orders.append(ids)
            if let orderError { throw orderError }
        }
    }
    func threadSession(_ threadId: String) async throws -> String { "ses_started" }

    func projects() async throws -> [Project] { lock.withLock { projectList } }
    func sessions() async throws -> [Session] { lock.withLock { sessionList } }
    func board(project: String) async throws -> Board { lock.withLock { boardLoads += 1 }; return Board() }
    func openRequests() async throws -> [AgentRequest] { lock.withLock { requestLoads += 1; return requests } }
    func answer(_ answers: [RequestAnswer], words: String) async throws {
        try lock.withLock {
            answered.append(answers)
            if let answerError { throw answerError }
        }
    }
    func waitForMe(requestId: String, version: Int?) async throws { lock.withLock { waits.append((requestId, version)) } }
    func decideCommands(messageId: String, allow: [String], deny: [String]) async throws { lock.withLock { commands.append((allow, deny)) } }
    func send(sessionId: String, words: String, taskId: String, thread: String) async throws { lock.withLock { sent.append(words) } }
    func events() -> AsyncStream<LiveEvent> { AsyncStream { _ in } }

    // Phase 2: streams and tasks.
    var page = StreamPage()
    var detail: TaskDetail?
    private(set) var read: [[String]] = []
    private(set) var posts: [(String, Outgoing)] = []
    var postError: Error?
    func post(sessionId: String, _ o: Outgoing) async throws -> String {
        try lock.withLock {
            posts.append((sessionId, o))
            if let postError { throw postError }
        }
        return "msg_posted"
    }
    func stream(sessionId: String, before: String, after: String, limit: Int) async throws -> StreamPage { lock.withLock { page } }
    func taskDetail(id: String) async throws -> TaskDetail { try lock.withLock { guard let detail else { throw APIError.http(status: 404, code: "", message: "") }; return detail } }
    func patchTask(id: String, _ patch: TaskPatch) async throws {}
    func later(taskId: String, until: Date?) async throws {}
    func unlater(id: String) async throws {}
    func markRead(_ ids: [String]) async throws { lock.withLock { read.append(ids) } }
    func markUnread(_ ids: [String]) async throws {}
    func catchup(_ t: CatchupTarget, action: CatchupAction) async throws -> CatchupState { CatchupState() }
    func suggestions(threadId: String, taskId: String) async throws -> SuggestResult { SuggestResult() }
    func upload(name: String, data: Data) async throws -> UploadedFile { UploadedFile(uploadId: "upl_1", name: name) }
    func attachmentData(id: String) async throws -> Data { Data() }
    func locate(messageId: String) async throws -> Located { Located() }
    func locate(requestId: String) async throws -> Located { Located() }
}

@MainActor
final class StoreTests: XCTestCase {
    func testConflictReloadsAndSaysSo() async {
        let svc = MockService()
        svc.answerError = APIError.conflict(RequestConflict(requestId: "req_1", status: "answered", version: 2))
        let store = AppStore(service: svc, serverLabel: "test")
        let outcome = await store.submit([RequestAnswer(id: "req_1", selected: ["Lax"], version: 1)], toast: "Answered: Lax")
        XCTAssertEqual(outcome, .conflict)
        XCTAssertEqual(store.changedNote, "This changed — refreshed")
        XCTAssertNil(store.toast, "a refused answer is not confirmed")
        XCTAssertNil(store.errorMessage, "a conflict is a note, not an error")
        XCTAssertEqual(svc.requestLoads, 1)
        XCTAssertEqual(svc.boardLoads, 1)
        XCTAssertEqual(svc.answered.first?.first?.version, 1, "the answer names the version it saw")
    }

    func testAnswerSentConfirmsAndReloads() async {
        let svc = MockService()
        let store = AppStore(service: svc, serverLabel: "test")
        let outcome = await store.submit([RequestAnswer(id: "req_1", selected: ["Lax"], version: 1)], toast: "Answered: Lax")
        XCTAssertEqual(outcome, .sent)
        XCTAssertEqual(store.toast, "Answered: Lax")
        XCTAssertEqual(svc.requestLoads, 1)
    }

    func testOtherFailureIsAnError() async {
        let svc = MockService()
        svc.answerError = APIError.http(status: 500, code: "", message: "boom")
        let store = AppStore(service: svc, serverLabel: "test")
        let outcome = await store.submit([RequestAnswer(id: "req_1")])
        XCTAssertEqual(outcome, .failed("boom"))
        XCTAssertEqual(store.errorMessage, "boom")
        XCTAssertNil(store.changedNote)
    }

    func testCommandNoteFollowsAsAMessage() async {
        let svc = MockService()
        let store = AppStore(service: svc, serverLabel: "test")
        let r = AgentRequest(id: "req_c", kind: .command, taskId: "tsk_1", sessionId: "ses_1", messageId: "msg_1", title: "Run?", commandId: "cmd_1")
        await store.decide(command: r, allow: false, note: "use -short")
        XCTAssertEqual(svc.commands.first?.deny, ["cmd_1"])
        XCTAssertEqual(svc.sent, ["use -short"])
    }

    func testWaitForMeNamesTheVersion() async {
        let svc = MockService()
        let store = AppStore(service: svc, serverLabel: "test")
        await store.waitForMe(AgentRequest(id: "req_a", kind: .question, title: "q", version: 7, auto: true))
        XCTAssertEqual(svc.waits.first?.0, "req_a")
        XCTAssertEqual(svc.waits.first?.1, 7)
    }

    func testEventsAreDebouncedIntoOneReload() async throws {
        let svc = MockService()
        let store = AppStore(service: svc, serverLabel: "test")
        store.debounce = .milliseconds(50)
        for _ in 0..<5 { await store.handle(.event(ServerEvent(type: "requests"))) }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(svc.requestLoads, 1)
        XCTAssertEqual(svc.boardLoads, 1)
    }

    func testUnpairedEventGoesBackToPairing() async {
        let store = AppStore(service: MockService(), serverLabel: "test")
        var called = false
        store.onUnpaired = { called = true }
        await store.handle(.unpaired)
        XCTAssertTrue(called)
    }

    func testDemoServiceRefusesAStaleVersion() async throws {
        let demo = DemoMinboxService()
        let r = try await demo.openRequests().first { $0.id == "req_samesite" }!
        try await demo.answer([RequestAnswer(id: r.id, selected: ["Lax"], version: r.version)], words: "")
        do {
            try await demo.answer([RequestAnswer(id: r.id, selected: ["Strict"], version: r.version)], words: "")
            XCTFail("a second answer to the same version must be refused")
        } catch APIError.conflict(let c) {
            XCTAssertEqual(c.requestId, r.id)
        }
    }
}

@MainActor
final class HeldAnswerTests: XCTestCase {
    func testUndoSendsNothing() async throws {
        let held = HeldAnswer(duration: .milliseconds(100))
        var sent: [String] = []
        held.hold("Lax") { sent.append($0) }
        XCTAssertTrue(held.isHolding)
        held.undo()
        try await Task.sleep(for: .milliseconds(250))
        XCTAssertEqual(sent, [])
        XCTAssertEqual(held.phase, .idle)
    }

    func testSendsWhenTheHoldEnds() async throws {
        let held = HeldAnswer(duration: .milliseconds(100))
        var sent: [String] = []
        held.hold("Lax") { sent.append($0) }
        held.hold("Strict") { sent.append($0) }
        XCTAssertEqual(held.label, "Lax", "one at a time")
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertEqual(sent, ["Lax"])
        XCTAssertEqual(held.phase, .sending, "still shown picked, no more Undo")
    }

    func testFlushSendsAtOnce() async throws {
        let held = HeldAnswer(duration: .seconds(60))
        var sent: [String] = []
        held.hold("Approve") { sent.append($0) }
        HeldAnswerRegistry.shared.flushAll()
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(sent, ["Approve"])
    }

    func testDefaultHoldIsFiveSeconds() {
        XCTAssertEqual(HeldAnswer.holdDuration, .seconds(5))
    }
}

final class EventStreamTests: XCTestCase {
    func testParserDispatchesAtBlankLine() {
        var p = SSEParser()
        XCTAssertEqual(p.feed(": connected"), .comment("connected"))
        XCTAssertNil(p.feed("data: {\"type\":\"tasks\"}"))
        XCTAssertEqual(p.feed(""), .data("{\"type\":\"tasks\"}"))
        XCTAssertNil(p.feed("event: x"))
        XCTAssertNil(p.feed("data:a"))
        XCTAssertNil(p.feed("data: b\r"))
        XCTAssertEqual(p.feed("\r"), .data("a\nb"))
        XCTAssertNil(p.feed(""), "a blank line with nothing pending dispatches nothing")
    }

    func testBackoffDoublesToACap() {
        var b = Backoff()
        XCTAssertEqual((0..<7).map { _ in b.next(jitter: 0) }, [1, 2, 4, 8, 16, 30, 30])
        b.reset()
        XCTAssertEqual(b.next(jitter: 0), 1)
    }
}
