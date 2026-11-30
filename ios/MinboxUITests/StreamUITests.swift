import XCTest

/// The stream, the task view and the reply box against the demo server (-MinboxDemo YES).
@MainActor
final class StreamUITests: XCTestCase {
    var app: XCUIApplication!

    func launch(_ detail: String) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES", "-MinboxTab", "agents", "-MinboxShowsDetail", detail]
        app.launch()
    }

    func testStreamSendsAReplyAndAnswersInTheDock() {
        launch("ses_api")
        XCTAssertTrue(app.otherElements["stream-view"].waitForExistence(timeout: 10) || app.textViews["composer-field"].waitForExistence(timeout: 10) || app.textFields["composer-field"].waitForExistence(timeout: 10))
        // Lands on the first unread message (the New rule) with its request's line.
        XCTAssertTrue(app.staticTexts["New messages"].waitForExistence(timeout: 5) || app.buttons["request-ref-open"].waitForExistence(timeout: 5))
        // The dock shows the open request here.
        XCTAssertTrue(app.staticTexts["dock-count"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["dock-count"].label.hasPrefix("1 of 2 here"), app.staticTexts["dock-count"].label)

        let field = composerField()
        field.tap()
        field.typeText("Go with Lax, thanks")
        // Typing folds the dock to a pill.
        XCTAssertTrue(app.buttons["dock-pill"].waitForExistence(timeout: 3))
        app.buttons["composer-send"].tap()
        XCTAssertTrue(app.staticTexts["Go with Lax, thanks"].waitForExistence(timeout: 5), "the message shows in the stream")
        XCTAssertEqual((composerField().value as? String) ?? "", "Message api-server…", "the box is empty again")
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
        let chip = app.buttons["task-chip-tsk_settings"].firstMatch
        XCTAssertTrue(chip.waitForExistence(timeout: 10))
        chip.tap()
        XCTAssertTrue(app.buttons["task-status"].waitForExistence(timeout: 5))
        XCTAssertGreaterThan(app.navigationBars.firstMatch.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Devices screen' OR value CONTAINS 'Devices screen'")).count, 0, "the task's page, titled by it")
    }

    private func composerField() -> XCUIElement {
        let tv = app.textViews["composer-field"]
        return tv.exists ? tv : app.textFields["composer-field"]
    }
}
