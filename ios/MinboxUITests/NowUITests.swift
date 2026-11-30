import XCTest

/// The app against its in-memory demo server (-MinboxDemo YES): Now's count, a one-tap answer held 5 s
/// with Undo, then sent; the Agents tab.
@MainActor
final class NowUITests: XCTestCase {
    var app: XCUIApplication!

    override func setUp() async throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES", "-MinboxTab", "now"]
        app.launch()
    }

    func testUndoThenAnswer() throws {
        let summary = app.staticTexts["now-summary"]
        XCTAssertTrue(summary.waitForExistence(timeout: 10))
        XCTAssertTrue(summary.label.hasPrefix("6 need you"), summary.label)

        // The first request (the auto question) shows its answers; the recommended one is only tagged.
        let strict = app.buttons["choice-Strict"]
        XCTAssertTrue(strict.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Recommended"].exists)
        strict.tap()
        let undo = app.buttons["Undo"]
        XCTAssertTrue(undo.waitForExistence(timeout: 2), "a one-tap answer is held with Sent · Undo")
        undo.tap()
        XCTAssertFalse(undo.exists)
        XCTAssertTrue(app.buttons["choice-Lax"].isEnabled, "Undo takes it back")

        app.buttons["choice-Lax"].tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 2))
        // After the 5 s hold it is sent: the request leaves Now and the count drops by one.
        let deadline = Date().addingTimeInterval(12)
        while !summary.label.hasPrefix("5 need you") && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
        XCTAssertTrue(summary.label.hasPrefix("5 need you"), summary.label)
    }

    func testAgentsTabListsAgentsWithTheirTasks() {
        // A tab bar, or the iPhone Duo's side rail.
        let tab = app.tabBars.buttons["Agents"].exists ? app.tabBars.buttons["Agents"] : app.buttons["Agents"].firstMatch
        tab.tap()
        XCTAssertTrue(app.buttons["agent-api-server"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Fix the Safari login loop"].exists)
        XCTAssertFalse(app.buttons["agent-Chief"].exists, "Chief has its own tab")
        app.staticTexts["Fix the Safari login loop"].tap()
        XCTAssertTrue(app.otherElements["task-card"].waitForExistence(timeout: 5) || app.buttons["task-status"].waitForExistence(timeout: 5))
    }
}
