import XCTest

/// Chief against the demo (-MinboxDemo YES; -MinboxChief for its state), web v3: the sidebar's Chief row
/// (phone width) or the bottom bar with Ask Chief, its chips and the floating panel (700 pt and wider);
/// the start screen; its stream's audit log; Restart after it gave up; Chief's proposals on a request's
/// card; Settings › Chief.
@MainActor
final class ChiefUITests: XCTestCase {
    var app: XCUIApplication!

    func launch(_ args: [String] = []) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES"] + HomeUITests.defaultSidebar + args
        app.launch()
    }

    private func any(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    private func wait(_ what: String, _ cond: () -> Bool, timeout: TimeInterval = 10) {
        let deadline = Date().addingTimeInterval(timeout)
        while !cond() && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
        XCTAssertTrue(cond(), what)
    }

    /// Phone width: the Chief row opens Chief's stream; its ⋯ menu opens the audit log.
    func testChiefRowOpensItsStreamAndAuditLog() throws {
        try XCTSkipIf(isPad, "an iPad has the bottom bar instead of the row")
        launch()
        let row = app.buttons["nav-chief"]
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        XCTAssertTrue(app.staticTexts["Five requests wait on you. I proposed answers for two; nothing happens until you approve them on their cards:"].waitForExistence(timeout: 5)
            || any("chief-menu").waitForExistence(timeout: 5), "Chief's stream")
        XCTAssertTrue(app.buttons["drawer-open"].exists, "☰, no back button")
        any("chief-menu").tap()
        app.buttons["chief-audit-open"].tap()
        XCTAssertTrue(any("chief-audit").waitForExistence(timeout: 5))
        XCTAssertTrue(any("chief-audit-row").waitForExistence(timeout: 5), "every call Chief made")
        XCTAssertTrue(app.staticTexts["chief_agent"].exists || app.staticTexts["chief_answer"].exists)
    }

    /// Never started: the row opens the start screen; Start Chief gives way to its stream.
    func testStartChiefFromItsScreen() throws {
        try XCTSkipIf(isPad, "an iPad starts Chief from Settings › Chief")
        launch(["-MinboxChief", "none"])
        let row = app.buttons["nav-chief"]
        XCTAssertTrue(row.waitForExistence(timeout: 10))
        row.tap()
        let start = app.buttons["chief-dialog-start"]
        XCTAssertTrue(start.waitForExistence(timeout: 5))
        start.tap()
        XCTAssertTrue(any("chief-menu").waitForExistence(timeout: 5), "Chief's stream took the screen's place")
        XCTAssertFalse(start.exists)
    }

    /// Gave up after repeated crashes: one line over its stream, Restart.
    func testRestartAfterItGaveUp() {
        launch(["-MinboxChief", "gaveup", "-MinboxShowsDetail", "ses_chief"])
        let notice = any("chief-notice")
        XCTAssertTrue(notice.waitForExistence(timeout: 10))
        app.buttons["chief-restart"].tap()
        wait("running again: the line goes", { !self.any("chief-notice").exists })
    }

    /// Chief's proposed answer on a request's card: Reject keeps the request open; Approve answers it.
    func testProposalOnTheRequestsCard() {
        launch(["-MinboxShowsDetail", "tsk_backoff", "-MinboxInspector", "off"])
        let bar = any("chief-proposal")
        XCTAssertTrue(bar.waitForExistence(timeout: 10))
        XCTAssertEqual(any("chief-proposal-answer").label, "Allow")
        let approve = app.buttons["chief-proposal-approve"]
        if !approve.isHittable { any("action-dock").swipeUp() }
        approve.tap()
        wait("approved: the request is answered and its card goes", { !self.any("chief-proposal").exists })
    }

    func testRejectKeepsTheRequest() {
        launch(["-MinboxShowsDetail", "tsk_backoff", "-MinboxInspector", "off"])
        XCTAssertTrue(any("chief-proposal").waitForExistence(timeout: 10))
        let reject = app.buttons["chief-proposal-reject"]
        if !reject.isHittable { any("action-dock").swipeUp() }
        reject.tap()
        wait("rejected: the proposal goes", { !self.any("chief-proposal").exists })
        XCTAssertTrue(app.buttons["Allow"].exists, "the request stays, to answer yourself")
    }

    /// Chief's own confirmation: "Chief wants to…" on its card.
    func testChiefsConfirmationSaysSo() {
        launch(["-MinboxChief", "confirm", "-MinboxShowsDetail", "ses_chief", "-MinboxInspector", "off"])
        XCTAssertTrue(any("request-chief-confirm").waitForExistence(timeout: 10))
    }

    /// Settings › Chief: Stop (confirmed), then Start.
    func testStopAndStartInSettings() {
        launch(["-MinboxSettings", "YES"])
        let stop = app.buttons["settings-chief-stop"]
        XCTAssertTrue(stop.waitForExistence(timeout: 10))
        stop.tap()
        let confirm = app.buttons.matching(NSPredicate(format: "label == 'Stop Chief'")).allElementsBoundByIndex.last { $0.isHittable && $0.identifier != "settings-chief-stop" }
        XCTAssertNotNil(confirm)
        confirm?.tap()
        let start = app.buttons["settings-chief-start"]
        XCTAssertTrue(start.waitForExistence(timeout: 5), "off: Start")
        start.tap()
        XCTAssertTrue(app.buttons["settings-chief-stop"].waitForExistence(timeout: 5), "running again")
    }

    /// 700 pt and wider: no Chief row; the bottom bar's Ask Chief opens the panel, a chip opens a task of
    /// Chief's in it, Minimize folds it back.
    func testBottomBarAndPanelOnAWideWindow() throws {
        try XCTSkipUnless(isPad, "the bottom bar is a wide window's")
        launch()
        let ask = app.buttons["chief-float-ask"]
        XCTAssertTrue(ask.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["nav-chief"].exists, "no Chief row where the bar is")
        ask.tap()
        let panel = any("chief-float-panel")
        XCTAssertTrue(panel.waitForExistence(timeout: 5))
        XCTAssertEqual(any("chief-float-title").label, "Chief")
        app.buttons.matching(identifier: "chief-float-chip").firstMatch.tap()
        wait("a chip shows its task in the panel", { self.any("chief-float-title").label == "Clear what waits on me" })
        XCTAssertTrue(app.buttons["chief-float-all"].exists, "Chief › back to its whole stream")
        app.buttons["chief-float-min"].tap()
        wait("minimized: back to the bar", { !self.any("chief-float-panel").exists })
        app.buttons["chief-float-history"].tap()
        wait("Chief's page: the bar's items hide", { !self.app.buttons["chief-float-ask"].exists })
        XCTAssertTrue(any("bottom-bar").exists, "the bar stays")
    }
}
