import XCTest
@testable import minbox

/// The models decode the server's JSON (shapes from docs/api-contract.md, docs/v3/api.md and the Go
/// structs) leniently: unknown keys are ignored, missing or mistyped ones take defaults, nothing fails.
final class DecodingTests: XCTestCase {
    func fixture(_ name: String) throws -> Data {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: name, withExtension: "json"))
        return try Data(contentsOf: url)
    }

    struct RequestsBody: Decodable { var requests: [AgentRequest] }

    func testRequests() throws {
        let list = try JSONDecoder().decode(RequestsBody.self, from: fixture("requests")).requests
        XCTAssertEqual(list.count, 5)

        let q = list[0]
        XCTAssertEqual(q.kind, .question)
        XCTAssertEqual(q.style, .single)
        XCTAssertEqual(q.version, 3)
        XCTAssertEqual(q.choices.map(\.label), ["Lax", "Strict"])
        XCTAssertEqual(q.choices[0].pros, ["Fixes the loop"])
        XCTAssertEqual(q.choices[1].description, "Safest")
        XCTAssertEqual(q.recommendedLabel, "Lax")
        XCTAssertEqual(q.meta.holdsUp, ["release"])
        XCTAssertEqual(q.taskTitle, "Fix the Safari login loop")
        // Nanosecond RFC 3339 times (Go's time.Time).
        let created = try XCTUnwrap(q.createdAt)
        XCTAssertEqual(created.timeIntervalSince1970, 1_796_088_153.123, accuracy: 0.001)
        XCTAssertEqual(try XCTUnwrap(q.autoAnswersAt).timeIntervalSince(created), 300, accuracy: 0.001)

        let cmd = list[1]
        XCTAssertEqual(cmd.kind, .command)
        XCTAssertEqual(cmd.commandId, "cmd_1")
        XCTAssertEqual(cmd.displayTitle, "go test ./...")
        XCTAssertNil(cmd.autoAnswersAt)

        let appr = list[2]
        XCTAssertEqual(appr.kind, .approval)
        XCTAssertNotNil(appr.laterAt)
        XCTAssertNil(appr.laterUntil)

        let multi = list[3]
        XCTAssertEqual(multi.style, .multi, "the older `multi: true` reads as pick-any")
        XCTAssertNil(multi.version, "a mistyped field takes its default instead of failing the list")
        XCTAssertEqual(try XCTUnwrap(multi.createdAt).timeIntervalSince1970, 1_764_550_800, accuracy: 0.001, "milliseconds since the epoch")

        let unknown = list[4]
        XCTAssertNil(unknown.kind, "a kind added later is kept, not dropped")
        XCTAssertEqual(unknown.kindRaw, "survey")
        XCTAssertTrue(unknown.isOpen)
    }

    func testBoard() throws {
        let b = try JSONDecoder().decode(Board.self, from: fixture("board"))
        XCTAssertEqual(b.tasks.count, 3)
        let t = b.tasks[0]
        XCTAssertEqual(t.status, .needsYou)
        XCTAssertEqual(t.steps.count, 2)
        XCTAssertEqual(t.steps.leaves.map(\.text), ["Reproduce", "Cookie"])
        XCTAssertEqual(t.agents.first?.role, "assigned")
        XCTAssertEqual(t.openMessages.first?.id, "msg_1")
        XCTAssertEqual(t.blockingRequests, 2)
        XCTAssertEqual(t.reason, "Pick a SameSite policy")
        XCTAssertNil(t.doneAt)

        let done = b.tasks[1]
        XCTAssertEqual(done.status, .done)
        XCTAssertEqual(done.steps, [], "null steps read as none")
        XCTAssertEqual(done.reportMessage?.id, "msg_9")

        let goal = b.tasks[2]
        XCTAssertEqual(goal.status, .working, "a status the app does not know reads as Working")
        XCTAssertTrue(goal.isGoal)
        XCTAssertEqual(TaskState.progress(goal), "1/2")

        XCTAssertEqual(b.agents["ses_api"]?.needsYou, 1)
        XCTAssertEqual(b.agents["ses_web"]?.requests, 0)
        XCTAssertEqual(b.requests.first?.id, "req_q1")
    }

    func testSessionsAndProjects() throws {
        let s = try JSONDecoder().decode([Session].self, from: fixture("sessions"))
        XCTAssertEqual(s.map(\.id), ["ses_api", "ses_chief", "ses_sh", "ses_old"])
        XCTAssertEqual(s[0].hostName, "mac")
        XCTAssertEqual(s[0].openQuestions, 2)
        XCTAssertTrue(s[1].isChief)
        XCTAssertEqual(s[1].displayName, "Chief")
        XCTAssertTrue(s[2].isShell)
        XCTAssertFalse(s[3].isLive)

        let p = try JSONDecoder().decode([Project].self, from: fixture("projects"))
        XCTAssertEqual(p.first?.liveSessions, 2)
        XCTAssertNotNil(p.first?.pinnedAt)
    }

    func testConflictBody() throws {
        let c = try JSONDecoder().decode(RequestConflict.self, from: fixture("conflict"))
        XCTAssertEqual(c.code, "request_conflict")
        XCTAssertEqual(c.requestId, "req_q1")
        XCTAssertEqual(c.version, 4)
    }

    func testAnswerEncodingLeavesOutEmptyFields() throws {
        let a = RequestAnswer(id: "req_1", selected: ["Lax"], version: 3)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(a)) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["id", "selected", "version"])
        let skip = RequestAnswer(id: "req_1", note: "later", skipped: true)
        let j2 = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(skip)) as? [String: Any])
        XCTAssertEqual(Set(j2.keys), ["id", "note", "skipped"])
    }

    func testServerEvent() throws {
        let e = try JSONDecoder().decode(ServerEvent.self, from: Data(#"{"type":"requests","session_id":"ses_1","task_id":"tsk_1","project_id":"prj_1","extra":1}"#.utf8))
        XCTAssertEqual(e.type, "requests")
        XCTAssertEqual(e.taskId, "tsk_1")
        XCTAssertEqual(AppStore.resources(for: "requests"), ["requests", "board"])
        XCTAssertEqual(AppStore.resources(for: "thread"), ["board"])
        XCTAssertEqual(AppStore.resources(for: "usage"), [])
    }

    func testDates() {
        XCTAssertNotNil(MBDate.parse("2026-12-01T10:22:33Z"))
        XCTAssertNotNil(MBDate.parse("2026-12-01T10:22:33.5+09:00"))
        XCTAssertNotNil(MBDate.parse("2026-12-01T10:22:33.123456789Z"))
        XCTAssertNil(MBDate.parse(""))
        XCTAssertNil(MBDate.parse("yesterday"))
    }
}
