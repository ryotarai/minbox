import XCTest

/// The stream, the task view and the reply box against the demo server (-MinboxDemo YES).
@MainActor
final class StreamUITests: XCTestCase {
    var app: XCUIApplication!

    func launch(_ detail: String) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES", "-MinboxShowsDetail", detail] + HomeUITests.defaultSidebar
        app.launch()
    }

    func testStreamSendsAReplyAndAnswersInTheDock() {
        launch("ses_api")
        XCTAssertTrue(app.buttons["agent-tasks"].waitForExistence(timeout: 10), "the agent's stream")
        // Lands on the first unread message (the New rule) with its request's line.
        XCTAssertTrue(app.descendants(matching: .any)["new-rule"].waitForExistence(timeout: 5), "lands on the New rule")
        // The dock shows this agent's open requests (or the Actions pane beside it, where it fits).
        let dock = app.staticTexts["dock-count"]
        if dock.waitForExistence(timeout: 5) {
            XCTAssertTrue(dock.label.hasPrefix("1 of 2 here"), dock.label)
        } else {
            XCTAssertEqual(app.staticTexts["cu-pos"].label, "1 of 2", "the Actions pane beside the stream")
        }

        let field = composerField()
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        field.typeText("Go with Lax, thanks")
        // Typing folds the dock to a pill.
        if dock.exists || app.buttons["dock-pill"].exists { XCTAssertTrue(app.buttons["dock-pill"].waitForExistence(timeout: 3)) }
        app.buttons["composer-send"].tap()
        XCTAssertTrue(app.staticTexts["Go with Lax, thanks"].waitForExistence(timeout: 5), "the message shows in the stream")
        XCTAssertFalse(((composerField().value as? String) ?? "").contains("Go with Lax"), "the box is empty again")
    }

    func testTaskViewTicksAStepAndChangesStatus() {
        launch("tsk_backoff")
        let status = app.buttons["task-status"]
        XCTAssertTrue(status.waitForExistence(timeout: 10))
        XCTAssertTrue(status.label.contains("Working"), status.label)
        XCTAssertTrue(app.buttons["ask-status"].waitForExistence(timeout: 5), "a working task offers Ask for status")
        // The details open with the checklist; a tap ticks a step.
        app.buttons["task-card-more"].tap()
        let step = app.buttons["step-Write it"]
        XCTAssertTrue(step.waitForExistence(timeout: 3))
        XCTAssertEqual(step.value as? String, "In progress")
        step.tap()
        let deadline = Date().addingTimeInterval(5)
        while (app.buttons["step-Write it"].value as? String) != "Done" && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        XCTAssertEqual(app.buttons["step-Write it"].value as? String, "Done")
        // Status through its menu.
        status.tap()
        app.buttons["Blocked"].tap()
        let d2 = Date().addingTimeInterval(5)
        while !app.buttons["task-status"].label.contains("Blocked") && Date() < d2 { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        XCTAssertTrue(app.buttons["task-status"].label.contains("Blocked"))
    }

    func testTaskChipOpensTheTask() {
        launch("ses_web")
        let chips = app.buttons.matching(identifier: "task-chip-tsk_settings")
        XCTAssertTrue(chips.firstMatch.waitForExistence(timeout: 10))
        // The newest one (the view lands at the end; an older one may sit under the bar).
        chips.element(boundBy: chips.count - 1).tap()
        XCTAssertTrue(app.buttons["task-status"].waitForExistence(timeout: 5))
        XCTAssertGreaterThan(app.navigationBars.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Devices screen' OR value CONTAINS 'Devices screen'")).count, 0, "the task's page, titled by it")
    }

    private func composerField() -> XCUIElement {
        let tv = app.textViews["composer-field"]
        if tv.waitForExistence(timeout: 3) { return tv }
        return app.textFields["composer-field"]
    }
}
