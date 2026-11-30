import XCTest
@testable import minbox

/// Phase 2 against a throwaway minbox (scripts/run-integration.sh): the stream and its paging, a reply
/// about a task with a file, the task's page and the person's changes, read state, Catch up, the
/// reply help, locating a request. Skipped without a server.
final class StreamIntegrationTests: XCTestCase {
    var svc: LiveMinboxService!

    override func setUp() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let u = env["MINBOX_IT_URL"].flatMap(URL.init(string:)), let k = env["MINBOX_IT_KEY"].flatMap({ Data(base64Encoded: $0) }) else {
            throw XCTSkip("no test server (run scripts/run-integration.sh)")
        }
        let c = APIClient(baseURL: u, key: try SoftwareDeviceKey(rawPrivateKey: k), cookies: URLSessionConfiguration.ephemeral.httpCookieStorage!)
        try await c.auth.signIn()
        svc = LiveMinboxService(client: c)
    }

    func agent(_ name: String) async throws -> String {
        let s = try await svc.sessions()
        return try XCTUnwrap(s.first { $0.name == name }?.id)
    }

    func task(_ title: String) async throws -> BoardTask {
        let b = try await svc.board(project: "")
        return try XCTUnwrap(b.tasks.first { $0.title == title })
    }

    func testStreamLoadsWithTasksRequestsAndPaging() async throws {
        let api = try await agent("api-server")
        let page = try await svc.stream(sessionId: api, before: "", after: "", limit: 0)
        XCTAssertFalse(page.streamThreadId.isEmpty)
        let asking = try XCTUnwrap(page.messages.first { $0.body.contains("Safari drops the cookie") })
        XCTAssertTrue(asking.isAgent)
        XCTAssertEqual(asking.task?.title, "Fix the Safari login loop")
        XCTAssertTrue(asking.requests.contains { $0.kind == .question }, "the message carries the requests it made")
        // Paging: the page before the newest message holds the older ones only.
        if let last = page.messages.last {
            let older = try await svc.stream(sessionId: api, before: last.id, after: "", limit: 1)
            XCTAssertLessThanOrEqual(older.messages.count, 1)
            XCTAssertFalse(older.messages.contains { $0.id == last.id })
        }
        // The layout builds rows for it.
        let rows = StreamLayout.build(messages: page.messages, streamEvents: page.taskEvents)
        XCTAssertTrue(rows.contains { if case .message(let r) = $0 { r.message.id == asking.id } else { false } })
    }

    func testReplyAboutATaskWithAFile() async throws {
        let web = try await agent("web-ui")
        let t = try await task("Settings › Devices screen")
        let up = try await svc.upload(name: "note.txt", data: Data("hello from the app\n".utf8))
        XCTAssertFalse(up.uploadId.isEmpty)
        let id = try await svc.post(sessionId: web, Outgoing(words: "Here is the note", taskId: t.id, uploads: [up.uploadId]))
        XCTAssertFalse(id.isEmpty)
        let page = try await svc.stream(sessionId: web, before: "", after: "", limit: 0)
        let mine = try XCTUnwrap(page.messages.first { $0.id == id })
        XCTAssertEqual(mine.task?.taskId, t.id)
        XCTAssertEqual(mine.text, "Here is the note")
        let att = try XCTUnwrap(mine.attachments.first)
        XCTAssertEqual(att.name, "note.txt")
        let bytes = try await svc.attachmentData(id: att.id)
        XCTAssertEqual(String(decoding: bytes, as: UTF8.self), "hello from the app\n")
        // The task's page lists it.
        let d = try await svc.taskDetail(id: t.id)
        XCTAssertTrue(d.messages.contains { $0.id == id })
    }

    func testTaskChanges() async throws {
        let t = try await task("Write the retry backoff")
        try await svc.patchTask(id: t.id, TaskPatch(steps: t.steps.toggled([1])))
        try await svc.patchTask(id: t.id, TaskPatch(status: .blocked))
        try await svc.patchTask(id: t.id, TaskPatch(title: "Write the retry backoff (jitter)"))
        var d = try await svc.taskDetail(id: t.id)
        XCTAssertTrue(d.task.steps[1].done)
        XCTAssertEqual(d.task.status, .blocked)
        XCTAssertEqual(d.task.title, "Write the retry backoff (jitter)")
        XCTAssertTrue(d.events.contains { $0.kind == "title" }, "a rename is on the timeline")
        // Later shows on the Board (the task's page leaves it out: the app reads it from there).
        try await svc.later(taskId: t.id, until: Date().addingTimeInterval(3600))
        var b = try await task("Write the retry backoff (jitter)")
        XCTAssertNotNil(TaskState.laterOf(at: b.laterAt, until: b.laterUntil))
        try await svc.unlater(id: t.id)
        b = try await task("Write the retry backoff (jitter)")
        XCTAssertNil(TaskState.laterOf(at: b.laterAt, until: b.laterUntil))
        // Back as it was, for the other tests.
        try await svc.patchTask(id: t.id, TaskPatch(title: "Write the retry backoff", status: .working, steps: t.steps))
    }

    func testReadAndUnread() async throws {
        let api = try await agent("api-server")
        var page = try await svc.stream(sessionId: api, before: "", after: "", limit: 0)
        let ids = page.messages.filter(\.isAgent).map(\.id)
        XCTAssertFalse(ids.isEmpty)
        try await svc.markRead(ids)
        page = try await svc.stream(sessionId: api, before: "", after: "", limit: 0)
        XCTAssertTrue(page.messages.filter(\.isAgent).allSatisfy { $0.readAt != nil })
        try await svc.markUnread([ids.last!])
        page = try await svc.stream(sessionId: api, before: "", after: "", limit: 0)
        XCTAssertNil(page.messages.first { $0.id == ids.last! }?.readAt)
    }

    func testCatchupHelpAndLocate() async throws {
        let api = try await agent("api-server")
        let t = try await task("Fix the Safari login loop")
        let w = try await svc.catchup(.session(api), action: .watch)
        XCTAssertTrue(["fresh", "stale", "generating", "unavailable", "error"].contains(w.status), w.status)
        let g = try await svc.catchup(.task(t.id), action: .get)
        XCTAssertFalse(g.status.isEmpty)
        let page = try await svc.stream(sessionId: api, before: "", after: "", limit: 0)
        _ = try await svc.suggestions(threadId: page.streamThreadId, taskId: "")
        let r = try XCTUnwrap(page.messages.flatMap(\.requests).first { $0.isOpen })
        let loc = try await svc.locate(requestId: r.id)
        XCTAssertEqual(loc.sessionId, api)
        XCTAssertFalse(loc.taskId.isEmpty)
    }
}
