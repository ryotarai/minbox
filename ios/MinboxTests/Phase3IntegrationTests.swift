import XCTest
@testable import minbox

/// Phase 3 against a throwaway minbox (scripts/run-integration.sh): a new goal, and the agents' order
/// (PUT /api/v3/agents/order, sidebar_pos). Skipped without a server.
final class Phase3IntegrationTests: XCTestCase {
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

    func agent(_ name: String) async throws -> Session {
        let all = try await svc.sessions()
        return try XCTUnwrap(all.first { $0.name == name })
    }

    func testNewGoal() async throws {
        let api = try await agent("api-server")
        let g = try await svc.createTask(NewTaskRequest(projectId: api.projectId, title: "CI is green on main", kind: "goal",
                                                        criteria: [Step(text: "Tests pass"), Step(text: "Lint passes")], sessionId: api.id))
        XCTAssertEqual(g.kind, "goal")
        let b = try await svc.board(project: "")
        let t = try XCTUnwrap(b.tasks.first { $0.id == g.id })
        XCTAssertEqual(t.criteria.map(\.text), ["Tests pass", "Lint passes"])
        let sessions = try await svc.sessions()
        XCTAssertEqual(TaskState.owner(t, sessions: sessions), api.id)
    }

    func testAgentOrderIsSavedOnTheServer() async throws {
        let agents = try await svc.sessions().filter { $0.isLive && !$0.isChief && !$0.isShell }
            .sorted { ($0.lastActivity ?? .distantPast) > ($1.lastActivity ?? .distantPast) }
        XCTAssertGreaterThanOrEqual(agents.count, 2)
        let shown = AgentOrder.placed(agents).map(\.id)
        let wanted = Array(shown.reversed())
        try await svc.setAgentOrder(wanted)
        let after = try await svc.sessions().filter { $0.isLive && !$0.isChief && !$0.isShell }
        XCTAssertTrue(after.allSatisfy { $0.sidebarPos != nil }, "every session is placed after a reorder")
        XCTAssertEqual(AgentOrder.placed(after).map(\.id), wanted)
        // Refused: an unknown id changes nothing.
        do {
            try await svc.setAgentOrder(["ses_nope"])
            XCTFail("an unknown id is refused")
        } catch {}
        let again = try await svc.sessions()
        XCTAssertEqual(AgentOrder.placed(again.filter { $0.isLive && !$0.isChief && !$0.isShell }).map(\.id), wanted)
        try await svc.setAgentOrder(shown)
    }
}
