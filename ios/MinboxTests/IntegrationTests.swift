import XCTest
@testable import minbox

/// Against a real minbox: `scripts/run-integration.sh` starts a throwaway server with
/// `scripts/test-server.mjs --seed` (temporary data dir, free port, fake agents, no real LLM) and runs
/// these with MINBOX_IT_URL and MINBOX_IT_KEY (the harness device's raw P-256 key, base64). Without
/// them the tests are skipped.
final class IntegrationTests: XCTestCase {
    var url: URL!
    var harnessKey: DeviceKey!

    override func setUpWithError() throws {
        let env = ProcessInfo.processInfo.environment
        guard let u = env["MINBOX_IT_URL"].flatMap(URL.init(string:)), let k = env["MINBOX_IT_KEY"].flatMap({ Data(base64Encoded: $0) }) else {
            throw XCTSkip("no test server (run scripts/run-integration.sh)")
        }
        url = u
        harnessKey = try SoftwareDeviceKey(rawPrivateKey: k)
    }

    /// A client with cookies of its own (another device).
    func client(_ key: DeviceKey) -> APIClient {
        APIClient(baseURL: url, key: key, cookies: URLSessionConfiguration.ephemeral.httpCookieStorage!)
    }

    func signedIn() async throws -> (APIClient, LiveMinboxService) {
        let c = client(harnessKey)
        try await c.auth.signIn()
        return (c, LiveMinboxService(client: c))
    }

    /// Runs first (XCTest goes in name order): the other tests answer the requests it checks.
    func test0SignInAndLoadEverything() async throws {
        let (_, svc) = try await signedIn()
        let sessions = try await svc.sessions()
        XCTAssertTrue(sessions.contains { $0.name == "api-server" })
        XCTAssertTrue(sessions.contains { $0.name == "web-ui" })
        let projects = try await svc.projects()
        XCTAssertFalse(projects.isEmpty)
        let board = try await svc.board(project: "")
        XCTAssertTrue(board.tasks.contains { $0.title == "Fix the Safari login loop" && $0.status == .needsYou })
        XCTAssertTrue(board.tasks.contains { $0.title == "Wait for the staging deploy" && $0.status == .blocked })
        let open = try await svc.openRequests()
        XCTAssertTrue(open.contains { $0.kind == .question && $0.auto && $0.autoAnswersAt != nil })
        XCTAssertTrue(open.contains { $0.kind == .approval })
        XCTAssertTrue(open.contains { $0.kind == .command && !$0.commandId.isEmpty })
        XCTAssertTrue(open.allSatisfy { $0.version != nil })
        // The unified count: every open request, plus the task set to Needs you with none.
        let c = NeedsYou.of(board: board, requests: open)
        XCTAssertEqual(c.all.total, open.count + board.tasks.filter { $0.status == .needsYou && !open.map(\.taskId).contains($0.id) }.count)
        XCTAssertGreaterThanOrEqual(c.all.tasks, 1)
    }

    func testAnUnknownKeyIsNotPaired() async throws {
        let c = client(SoftwareDeviceKey())
        do {
            try await c.auth.signIn()
            XCTFail("an unknown key must not sign in")
        } catch APIError.deviceNotPaired {}
        // And the API refuses it (401 unpaired → sign-in → still unpaired).
        do {
            let _: [Session] = try await c.get("/api/sessions")
            XCTFail("unpaired")
        } catch APIError.deviceNotPaired {}
    }

    func testPairingEndToEnd() async throws {
        let (harness, _) = try await signedIn()
        let key = SoftwareDeviceKey()
        let app = client(key)
        let start = try await app.auth.startPairing(name: "minbox app integration test")
        XCTAssertEqual(start.fingerprint, key.fingerprint)
        XCTAssertNotNil(start.code.range(of: #"^\d{3}-\d{3}$"#, options: .regularExpression), start.code)
        // The person accepts it on a paired browser (Settings › Devices): the same API call.
        struct Devices: Decodable { var devices: [JSONValue]; var requests: [JSONValue] }
        let list: Devices = try await harness.get("/api/devices")
        XCTAssertTrue(list.requests.contains { $0["id"]?.string == start.requestId })
        do {
            let _: Empty = try await harness.post("/api/devices/requests/\(start.requestId)/accept", Empty())
        } catch APIError.http(let status, _, _) where status == 409 {
            // Already accepted (the harness runs with --accept-pairing).
        }
        var status = PairStatus.pending
        for _ in 0..<20 where status == .pending {
            status = try await app.auth.pairStatus(start.requestId)
            if status == .pending { try await Task.sleep(for: .milliseconds(250)) }
        }
        XCTAssertEqual(status, .accepted)
        try await app.auth.signIn()
        let me = try await app.auth.me()
        XCTAssertTrue(me.trusted)
        let sessions: [Session] = try await app.get("/api/sessions")
        XCTAssertFalse(sessions.isEmpty)
        // Clean up: revoke it.
        let after: Devices = try await harness.get("/api/devices")
        if let id = after.devices.first(where: { $0["fingerprint"]?.string == key.fingerprint })?["id"]?.string {
            let _: Empty = try await harness.call("DELETE", "/api/devices/\(id)", body: nil as Empty?)
            do {
                let _: [Session] = try await app.get("/api/sessions")
                XCTFail("a revoked device must be refused")
            } catch APIError.deviceNotPaired {}
        }
    }

    func testVersionedAnswerAndConflict() async throws {
        let (_, svc) = try await signedIn()
        let open1 = try await svc.openRequests()
        let r = try XCTUnwrap(open1.first { $0.title == "Which sections go in the release notes?" })
        XCTAssertEqual(r.style, .multi)
        try await svc.answer([RequestAnswer(id: r.id, selected: ["Breaking changes", "Fixes"], note: "from the iOS test", version: r.version)], words: "")
        do {
            try await svc.answer([RequestAnswer(id: r.id, selected: ["Thanks"], version: r.version)], words: "")
            XCTFail("a second answer to the same version must be refused")
        } catch APIError.conflict(let c) {
            XCTAssertEqual(c.requestId, r.id)
            XCTAssertEqual(c.code, "request_conflict")
        }
        let open2 = try await svc.openRequests()
        XCTAssertFalse(open2.contains { $0.id == r.id })
    }

    func testWaitForMeStopsTheCountdown() async throws {
        let (_, svc) = try await signedIn()
        let open3 = try await svc.openRequests()
        let r = try XCTUnwrap(open3.first { $0.auto })
        XCTAssertNotNil(r.autoAnswersAt)
        try await svc.waitForMe(requestId: r.id, version: r.version)
        let open4 = try await svc.openRequests()
        let after = try XCTUnwrap(open4.first { $0.id == r.id })
        XCTAssertTrue(after.autoStopped)
        XCTAssertNil(after.autoAnswersAt)
        XCTAssertEqual(after.version, (r.version ?? 0) + 1)
        do {
            try await svc.waitForMe(requestId: r.id, version: r.version)
            XCTFail("a stale version must be refused")
        } catch APIError.conflict {}
    }

    func testSilentReauthAfterTheCookieIsGone() async throws {
        let (c, svc) = try await signedIn()
        for cookie in c.cookies.cookies ?? [] { c.cookies.deleteCookie(cookie) }
        XCTAssertTrue(c.cookies.cookies?.isEmpty ?? true)
        let sessions = try await svc.sessions()
        XCTAssertFalse(sessions.isEmpty)
        XCTAssertTrue(c.cookies.cookies?.contains { $0.name == "minbox_device" } ?? false)
    }

    func testEventsArriveAfterAChange() async throws {
        let (_, svc) = try await signedIn()
        let stream = svc.events()
        let got = expectation(description: "a requests event")
        let connected = expectation(description: "connected")
        let reader = Task {
            var sawConnected = false
            for await ev in stream {
                if ev == .connected, !sawConnected {
                    sawConnected = true
                    connected.fulfill()
                }
                if case .event(let e) = ev, e.type == "requests" {
                    got.fulfill()
                    return
                }
            }
        }
        await fulfillment(of: [connected], timeout: 10)
        let open5 = try await svc.openRequests()
        let r = try XCTUnwrap(open5.first { $0.kind == .action })
        try await svc.answer([RequestAnswer(id: r.id, selected: ["Done"], version: r.version)], words: "")
        await fulfillment(of: [got], timeout: 10)
        reader.cancel()
    }

    func testCommandDenyWithANote() async throws {
        let (_, svc) = try await signedIn()
        let open6 = try await svc.openRequests()
        let r = try XCTUnwrap(open6.first { $0.kind == .command })
        try await svc.decideCommands(messageId: r.messageId, allow: [], deny: [r.commandId])
        try await svc.send(sessionId: r.sessionId, words: "Denied from the iOS test", taskId: r.taskId, thread: r.threadId)
        let open7 = try await svc.openRequests()
        XCTAssertFalse(open7.contains { $0.id == r.id && $0.isOpen })
    }
}
