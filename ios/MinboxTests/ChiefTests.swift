import XCTest
@testable import minbox

/// Chief (web Chief.tsx, ChiefProposal.tsx, ChiefFloat.tsx, chiefRoute.ts): its status, audit log and
/// proposals as the server sends them, the store's Chief actions against the demo, and where Chief is at
/// hand (the sidebar's row, or the bottom bar and its panel from 700 pt).
@MainActor
final class ChiefTests: XCTestCase {
    private func decode<T: Decodable>(_ json: String, as: T.Type = T.self) throws -> T {
        try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    // MARK: Decoding

    func testStatusReadsItsStateAsTheWebDoes() throws {
        let running: ChiefStatus = try decode(#"{"enabled":true,"state":"stopped","session_id":"ses_c","session":{"id":"ses_c","name":"chief","status":"idle","role":"chief"},"dir":"/d"}"#)
        XCTAssertEqual(running.state, .running, "a session that has not ended runs, whatever the word")
        XCTAssertEqual(running.sessionId, "ses_c")
        XCTAssertEqual(running.dir, "/d")
        let starting: ChiefStatus = try decode(#"{"enabled":true,"state":"running","session":{"id":"ses_c","status":"starting"}}"#)
        XCTAssertEqual(starting.state, .starting)
        XCTAssertEqual(starting.sessionId, "ses_c", "the id from the session when session_id is missing")
        let gaveUp: ChiefStatus = try decode(#"{"enabled":true,"state":"gave_up","session_id":"ses_c","session":{"id":"ses_c","status":"ended"}}"#)
        XCTAssertEqual(gaveUp.state, .gaveUp)
        let none: ChiefStatus = try decode(#"{"enabled":false,"state":"none","session":null,"dir":"/d"}"#)
        XCTAssertEqual(none.state, .none)
        XCTAssertEqual(none.sessionId, "")
        let odd: ChiefStatus = try decode(#"{"state":"later"}"#)
        XCTAssertEqual(odd.state, .none, "an unknown state reads as none")
    }

    func testAuditEntryAndItsWords() throws {
        let e: ChiefAuditEntry = try decode(#"{"id":"aud_1","at":"2026-12-02T10:00:00Z","session_id":"ses_c","tool":"chief_agent","args":{"session_id":"ses_w","action":"delete"},"outcome":"confirm","detail":"waits on the person"}"#)
        XCTAssertEqual(e.tool, "chief_agent")
        XCTAssertEqual(e.outcomeWords, "asked you")
        XCTAssertEqual(e.argsLine, #"{"action":"delete","session_id":"ses_w"}"#)
        XCTAssertNotNil(e.at)
        XCTAssertEqual(["done", "failed", "refused", "confirm", "approved", "rejected", "odd"].map(ChiefAuditEntry.outcomeWords),
                       ["done", "failed", "refused", "asked you", "you approved", "you rejected", "odd"])
    }

    func testRequestCarriesChiefsProposalAndSource() throws {
        let r: AgentRequest = try decode(#"{"id":"req_1","kind":"action","title":"Rotate","status":"open","source":"chief","chief_proposal":{"id":"ccf_1","answer":"Done; note: x⟦U+200B⟧","hidden":true,"command":"ls","created_at":"2026-12-02T10:00:00Z"}}"#)
        XCTAssertTrue(r.fromChief)
        XCTAssertEqual(r.chiefProposal?.id, "ccf_1")
        XCTAssertEqual(r.chiefProposal?.answer, "Done; note: x⟦U+200B⟧")
        XCTAssertEqual(r.chiefProposal?.hidden, true)
        XCTAssertEqual(r.chiefProposal?.command, "ls")
        let plain: AgentRequest = try decode(#"{"id":"req_2","kind":"question","title":"Q"}"#)
        XCTAssertNil(plain.chiefProposal)
        XCTAssertFalse(plain.fromChief)
    }

    func testProposalToastsAsTheWebSaysThem() {
        let one = [ProposalResult(id: "c", requestId: "r", state: "approved", result: "Done went to docs.")]
        XCTAssertEqual(ProposalResult.toast(one, approve: true), "Chief’s answer approved: Done went to docs.")
        let rej = [ProposalResult(id: "c", state: "rejected", result: "nothing was done")]
        XCTAssertEqual(ProposalResult.toast(rej, approve: false), "Chief’s answer rejected: nothing was done")
        let expired = [ProposalResult(id: "c", state: "expired", result: "It was proposed more than 24 hours ago")]
        XCTAssertEqual(ProposalResult.toast(expired, approve: true), "It was proposed more than 24 hours ago", "not approved: only why")
        let many = [ProposalResult(id: "a", state: "approved", result: ""), ProposalResult(id: "b", state: "gone", result: "")]
        XCTAssertEqual(ProposalResult.toast(many, approve: true), "1 of 2 of Chief’s answers approved")
        XCTAssertEqual(ProposalResult.toast(many.map { var r = $0; r.state = "rejected"; return r }, approve: false), "2 of Chief’s answers rejected")
    }

    func testChiefEventsReloadChiefAndSessions() {
        XCTAssertEqual(AppStore.resources(for: "chief"), ["chief", "sessions"])
        XCTAssertTrue(AppStore.resources(for: "sessions").contains("chief"), "Chief's session changing changes its state")
    }

    // MARK: The store against the demo

    private func demoStore(_ chief: String = "running") async -> AppStore {
        let store = AppStore(service: DemoMinboxService(chief: chief), serverLabel: "Demo")
        await store.refreshAll()
        return store
    }

    func testDemoChiefRunsWithItsTasksAndProposals() async {
        let store = await demoStore()
        XCTAssertEqual(store.chiefStatus?.state, .running)
        XCTAssertEqual(store.chiefId, "ses_chief")
        XCTAssertEqual(store.chiefOpenTasks().map(\.id), ["tsk_chief_triage", "tsk_chief_watch"], "Chief's open tasks, most recent first")
        XCTAssertTrue(store.isChiefTask("tsk_chief_watch"))
        XCTAssertFalse(store.isChiefTask("tsk_login"))
        XCTAssertTrue(store.chiefWaits, "an unread message of Chief's")
        let proposed = (store.openRequests ?? []).filter { $0.chiefProposal != nil }.map(\.id).sorted()
        XCTAssertEqual(proposed, ["req_cmd", "req_targets"])
        XCTAssertFalse(store.agents.contains { $0.isChief }, "Chief is not among the agents")
    }

    func testApprovingAProposalAnswersItsRequest() async {
        let store = await demoStore()
        let ok = await store.decideProposals(["ccf_targets"], approve: true)
        XCTAssertTrue(ok)
        XCTAssertFalse((store.openRequests ?? []).contains { $0.id == "req_targets" }, "answered: it leaves")
        XCTAssertTrue(store.toast?.hasPrefix("Chief’s answer approved: ") == true, store.toast ?? "")
        XCTAssertTrue(store.answeredHere.contains("req_targets"), "the pager moves on from it at once")
        let audit = (try? await store.service.chiefAudit(limit: 10)) ?? []
        XCTAssertEqual(audit.first?.outcome, "approved")
    }

    func testRejectingAProposalKeepsTheRequestOpen() async {
        let store = await demoStore()
        await store.decideProposals(["ccf_cmd"], approve: false)
        let r = (store.openRequests ?? []).first { $0.id == "req_cmd" }
        XCTAssertNotNil(r, "the request stays open")
        XCTAssertNil(r?.chiefProposal, "without the proposal")
        XCTAssertTrue(store.toast?.hasPrefix("Chief’s answer rejected") == true, store.toast ?? "")
    }

    func testStopAndStartChief() async {
        let store = await demoStore()
        await store.stopChief()
        XCTAssertEqual(store.chiefStatus?.state, .stopped)
        XCTAssertEqual(store.chiefStatus?.enabled, false)
        XCTAssertEqual(store.chiefId, "ses_chief", "its stream still opens while it is stopped")
        await store.startChief()
        XCTAssertEqual(store.chiefStatus?.state, .running)
    }

    func testNeverStartedChiefThenStarted() async {
        let store = await demoStore("none")
        XCTAssertNil(store.chiefId, "the Chief row opens the start screen")
        XCTAssertTrue(store.chiefOpenTasks().isEmpty)
        XCTAssertTrue((store.openRequests ?? []).allSatisfy { $0.chiefProposal == nil })
        await store.startChief()
        XCTAssertEqual(store.chiefId, "ses_chief")
    }

    func testGaveUpAndConfirmStates() async {
        let gaveUp = await demoStore("gaveup")
        XCTAssertEqual(gaveUp.chiefStatus?.state, .gaveUp)
        let confirm = await demoStore("confirm")
        let r = (confirm.openRequests ?? []).first { $0.fromChief }
        XCTAssertEqual(r?.sessionId, "ses_chief")
        XCTAssertEqual(confirm.needsYou().byAgent["ses_chief"]?.total, 1, "Chief's own confirmation counts as needs you")
    }

    // MARK: Where Chief is at hand

    func testChiefBarFrom700PointsOfWindow() {
        let nav = Navigator()
        nav.fullWidth = 1024
        XCTAssertFalse(nav.chiefBar, "compact: the sidebar's Chief row")
        nav.setRegular(true)
        XCTAssertTrue(nav.chiefBar, "an iPad: the bottom bar")
        nav.fullWidth = 951
        XCTAssertTrue(nav.chiefBar, "an unfolded Duo in landscape")
        nav.fullWidth = 669
        XCTAssertFalse(nav.chiefBar, "an unfolded Duo in portrait: the web's phone width, the row")
    }

    func testAChiefTaskOpensInThePanelWhileItIsAtHand() {
        let nav = Navigator()
        nav.setRegular(true)
        nav.chiefPanel = ChiefPanelState()
        nav.chiefTaskHandler = { id in
            guard id.hasPrefix("tsk_chief") else { return false }
            nav.chiefPanel = ChiefPanelState(open: true, task: id)
            return true
        }
        nav.open(.task("tsk_chief_watch"))
        XCTAssertEqual(nav.chiefPanel, ChiefPanelState(open: true, task: "tsk_chief_watch"))
        XCTAssertEqual(nav.selection, .home, "the page stays where it is")
        nav.open(.task("tsk_login"))
        XCTAssertEqual(nav.selection, .route(.task("tsk_login")), "another agent's task opens on the page")
        nav.open(.task("tsk_chief_watch"), inPanel: false)
        XCTAssertEqual(nav.selection, .route(.task("tsk_chief_watch")), "the panel's expand: on the page")
        nav.chiefPanel = ChiefPanelState()
    }

    func testStartScreenGivesWayToTheStream() {
        let nav = Navigator()
        nav.open(.chief)
        nav.replace(.chief, with: .agent("ses_chief"))
        XCTAssertEqual(nav.path, [.agent("ses_chief")], "no step in the history")
        nav.setRegular(true)
        nav.selection = .route(.chief)
        nav.replace(.chief, with: .agent("ses_chief"))
        XCTAssertEqual(nav.selection, .route(.agent("ses_chief")))
    }

    func testPanelStateIsKept() {
        let d = UserDefaults(suiteName: "chief-tests")!
        d.removePersistentDomain(forName: "chief-tests")
        XCTAssertEqual(ChiefPanelState.load(d), ChiefPanelState())
        ChiefPanelState(open: true, task: "tsk_x").save(d)
        XCTAssertEqual(ChiefPanelState.load(d), ChiefPanelState(open: true, task: "tsk_x"))
        d.set(Data("junk".utf8), forKey: ChiefPanelState.key)
        XCTAssertEqual(ChiefPanelState.load(d), ChiefPanelState(), "unreadable: closed")
    }

    func testChipTitlesAreShort() {
        XCTAssertEqual(ChiefBar.short("Clear what waits on me"), "Clear what waits on me")
        let long = ChiefBar.short("Watch the staging deploy and tell everyone")
        XCTAssertLessThanOrEqual(long.count, 30)
        XCTAssertTrue(long.hasSuffix("…"))
    }
}
