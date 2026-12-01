import XCTest

/// The phone's home and its neighbours against the demo (-MinboxDemo YES), web v3 of 2026-12-01/02: the
/// sidebar at full width with every open request in the Actions dock (swipe, Done held with Undo,
/// Snooze), Group by in the filter menu, ☰ instead of a back button, Search as a sheet, New message.
@MainActor
final class HomeUITests: XCTestCase {
    var app: XCUIApplication!

    /// The sidebar's settings at their defaults (they are kept on the device: a test that changes them
    /// must not leak into the next). Read through the argument domain.
    static let defaultSidebar = ["-v3SbGroup", "agent", "-v3SbDensity", "rich", "-v3SbNoRecent", "NO", "-v3SbNoStrip", "NO", "-v3SbFilter", "(needs,working,unread)", "-v3SbSort", "status"]

    func launch(_ args: [String] = []) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES"] + Self.defaultSidebar + args
        app.launch()
    }

    private func any(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    private func wait(_ what: String, _ cond: () -> Bool, timeout: TimeInterval = 10) {
        let deadline = Date().addingTimeInterval(timeout)
        while !cond() && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
        XCTAssertTrue(cond(), what)
    }

    func testHomeIsTheSidebarWithEveryRequestInTheDock() {
        launch()
        XCTAssertTrue(app.buttons["agent-api-server"].waitForExistence(timeout: 10), "the sidebar's list at full width")
        XCTAssertTrue(app.buttons["nav-new-message"].exists)
        XCTAssertTrue(app.buttons["nav-search"].exists)
        // Chief: the sidebar's row at phone width; from 700 pt (an iPad) the bottom bar's Ask Chief instead.
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCTAssertTrue(app.buttons["chief-float-ask"].exists)
            XCTAssertFalse(app.buttons["nav-chief"].exists)
        } else {
            XCTAssertTrue(app.buttons["nav-chief"].exists)
        }
        XCTAssertFalse(app.tabBars.firstMatch.exists, "no bottom tabs")
        let count = any("dock-count")
        XCTAssertTrue(count.waitForExistence(timeout: 5))
        XCTAssertEqual(count.label, "1 of 5", "every request, oldest first")

        // ‹ › and a sideways swipe step the pager.
        app.buttons["cu-next"].tap()
        wait("next", { count.label == "2 of 5" })
        any("action-dock").swipeRight()
        wait("a swipe right goes back", { count.label == "1 of 5" })
        any("action-dock").swipeLeft()
        wait("a swipe left goes on", { count.label == "2 of 5" })
        app.buttons["cu-prev"].tap()
        wait("previous", { count.label == "1 of 5" })

        // The first is an action: Can't do it / Done, held 5 s with Undo, then sent.
        XCTAssertTrue(app.buttons["Can't do it"].exists)
        app.buttons["Done"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 3))
        wait("sent after the hold", { count.label == "1 of 4" }, timeout: 15)
    }

    func testSnoozeFromTheDockAndUnsnoozeFromTheList() {
        launch()
        let count = any("dock-count")
        XCTAssertTrue(count.waitForExistence(timeout: 10))
        XCTAssertEqual(count.label, "1 of 5")
        let snooze = app.buttons["snooze"].firstMatch
        if !snooze.isHittable { any("action-dock").swipeUp() }
        snooze.tap()
        app.buttons["1 hour"].tap()
        wait("snoozed: it leaves the Actions", { count.label == "1 of 4" })
        app.buttons["cu-list"].tap()
        XCTAssertTrue(app.staticTexts["Snoozed (1)"].waitForExistence(timeout: 5) || app.buttons.matching(NSPredicate(format: "label CONTAINS 'Back '")).firstMatch.exists)
    }

    func testGroupByStatusFromTheFilterMenuShowsTheStrip() {
        launch()
        let filter = app.buttons["agents-filter"]
        XCTAssertTrue(filter.waitForExistence(timeout: 10))
        filter.tap()
        app.buttons["Status"].firstMatch.tap()
        // The menu stays open while choosing (it changes several things); close it.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.95)).tap()
        XCTAssertTrue(any("status-head-Needs you").waitForExistence(timeout: 5), "grouped by Status")
        XCTAssertTrue(any("strip-api-server").exists, "the agent strip across the top")
        XCTAssertFalse(app.buttons["agent-api-server"].exists, "no agent rows")
        any("strip-web-ui").tap()
        XCTAssertTrue(app.buttons["agent-tasks"].waitForExistence(timeout: 5), "the strip opens the agent's stream")
    }

    func testNoBackButtonDrawerAndAgentLink() throws {
        launch(["-MinboxShowsDetail", "tsk_login"])
        let menu = app.buttons["drawer-open"]
        // Compact width only: regular width has the split view's own sidebar toggle.
        guard menu.waitForExistence(timeout: 10) else { throw XCTSkip("regular width: the split view's sidebar") }
        XCTAssertFalse(app.navigationBars.buttons["BackButton"].exists)
        XCTAssertFalse(app.navigationBars.buttons.matching(NSPredicate(format: "label == 'Back' OR label == 'minbox'")).firstMatch.exists, "no ‹ back")
        // "agent › task": the agent's name opens its stream.
        app.buttons["task-agent-link"].tap()
        XCTAssertTrue(app.buttons["agent-tasks"].waitForExistence(timeout: 5), "the agent's stream")
        // ☰: the sidebar as a drawer; a pick closes it.
        app.buttons["drawer-open"].tap()
        XCTAssertTrue(any("sidebar-drawer").waitForExistence(timeout: 5))
        app.buttons["task-tsk_backoff"].firstMatch.tap()
        wait("a pick closes the drawer", { !self.any("sidebar-drawer").exists })
        XCTAssertTrue(app.buttons["task-agent-link"].waitForExistence(timeout: 5))
        // Home from the drawer.
        app.buttons["drawer-open"].tap()
        app.buttons["drawer-home"].tap()
        XCTAssertTrue(app.buttons["nav-new-message"].waitForExistence(timeout: 5))
    }

    func testSearchSheetOpensAResult() {
        launch()
        let search = app.buttons["nav-search"]
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        search.tap()
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Safari")
        let task = app.buttons["search-task-tsk_login"]
        XCTAssertTrue(task.waitForExistence(timeout: 5))
        task.tap()
        XCTAssertTrue(app.buttons["task-agent-link"].waitForExistence(timeout: 5), "the task opens; the sheet goes")
        XCTAssertFalse(app.searchFields.firstMatch.exists)
    }

    func testNewMessagePicksTheAgentThenSends() {
        launch()
        let compose = app.buttons["nav-new-message"]
        XCTAssertTrue(compose.waitForExistence(timeout: 10))
        compose.tap()
        let filter = app.textFields["compose-filter"]
        XCTAssertTrue(filter.waitForExistence(timeout: 5))
        filter.typeText("web")
        XCTAssertFalse(app.buttons["compose-agent-api-server"].exists, "filtered by name")
        app.buttons["compose-agent-web-ui"].tap()
        XCTAssertTrue(app.buttons["compose-to"].waitForExistence(timeout: 5))
        let box = app.textFields["composer-field"].exists ? app.textFields["composer-field"] : app.textViews["composer-field"]
        box.tap()
        box.typeText("Ship the devices screen behind a flag")
        app.buttons["composer-send"].tap()
        XCTAssertTrue(app.buttons["agent-tasks"].waitForExistence(timeout: 5), "the agent's stream opens")
        XCTAssertTrue(app.staticTexts["Ship the devices screen behind a flag"].waitForExistence(timeout: 5))
    }

    func testGoalCommandHint() {
        launch(["-MinboxShowsDetail", "ses_web", "-MinboxDraft", "/goal Devices can be renamed"])
        XCTAssertTrue(any("goal-hint").waitForExistence(timeout: 10))
        XCTAssertTrue(any("goal-hint-how").label.hasPrefix("Say what should be true · done when it is, as web-ui judges"))
        XCTAssertEqual(app.buttons["composer-send"].label, "Set goal")
        app.buttons["Plain message"].tap()
        XCTAssertFalse(any("goal-hint").exists)
        XCTAssertEqual(app.buttons["composer-send"].label, "Send")
    }
}
