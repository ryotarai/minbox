import XCTest

/// Phase 3 in demo mode: the agents'
/// order (Move to top from an agent's menu, dragging in the reorder mode), a task row's preview, and
/// icon-only rows. With MINBOX_SHOT_DIR set (TEST_RUNNER_MINBOX_SHOT_DIR), testScreenshots saves the
/// review screenshots.
@MainActor
final class Phase3UITests: XCTestCase {
    var app: XCUIApplication!

    func launch(_ args: [String]) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES"] + HomeUITests.defaultSidebar + args
        app.launch()
    }

    func testMoveAgentToTopAndPreviewATask() throws {
        launch(["-v3SbDensity", "compact", "-v3SbNoRecent", "YES"])  // short rows: docs above the dock on a small screen
        let docs = app.buttons["agent-docs"]
        XCTAssertTrue(docs.waitForExistence(timeout: 10))
        let api = app.buttons["agent-api-server"]
        XCTAssertLessThan(api.frame.minY, docs.frame.minY)
        // Above the Actions dock on a short screen.
        app.buttons["nav-search"].swipeUp()
        docs.press(forDuration: 1.2)
        let top = app.buttons["Move to top"]
        XCTAssertTrue(top.waitForExistence(timeout: 5))
        top.tap()
        let deadline = Date().addingTimeInterval(6)
        while docs.frame.minY > api.frame.minY && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        XCTAssertLessThan(docs.frame.minY, api.frame.minY, "docs moved to the top")

        // A task row's mark says its status for VoiceOver; touch and hold previews it.
        let task = app.buttons["task-tsk_backoff"]
        XCTAssertTrue(task.exists)
        XCTAssertTrue(task.label.hasPrefix("Working"), task.label)
        task.press(forDuration: 1.2)
        XCTAssertTrue(app.buttons["Mark done"].waitForExistence(timeout: 5), "the row's menu")
        XCTAssertTrue(app.staticTexts["Checklist"].exists || app.descendants(matching: .any)["task-preview"].exists, "the preview")
    }

    func testReorderModeDragsAnAgent() throws {
        // The filter menu's Reorder agents; on a screen too short for the whole menu, the launch argument.
        launch([])
        let filter = app.buttons["agents-filter"]
        XCTAssertTrue(filter.waitForExistence(timeout: 10))
        filter.tap()
        let reorder = app.buttons["agents-reorder"]
        if reorder.waitForExistence(timeout: 3) && reorder.isHittable {
            reorder.tap()
        } else {
            app.terminate()
            launch(["-MinboxReorder", "YES"])
        }
        XCTAssertTrue(app.buttons["agents-reorder-done"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["task-tsk_backoff"].exists, "only the agents while reordering")
        let handles = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Reorder'"))
        XCTAssertGreaterThanOrEqual(handles.count, 3)
        let docs = app.descendants(matching: .any)["agent-docs"].firstMatch
        let api = app.descendants(matching: .any)["agent-api-server"].firstMatch
        XCTAssertLessThan(api.frame.minY, docs.frame.minY)
        let from = handles.element(boundBy: handles.count - 1)
        let to = handles.element(boundBy: 0)
        from.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
            .press(forDuration: 0.6, thenDragTo: to.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
        let deadline = Date().addingTimeInterval(6)
        while docs.frame.minY > api.frame.minY && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        XCTAssertLessThan(docs.frame.minY, api.frame.minY, "docs dragged to the top")
        app.buttons["agents-reorder-done"].tap()
        XCTAssertTrue(app.buttons["task-tsk_backoff"].waitForExistence(timeout: 5))
    }

    // MARK: - Screenshots for review (only with MINBOX_SHOT_DIR)

    func testScreenshots() throws {
        guard let dir = ProcessInfo.processInfo.environment["MINBOX_SHOT_DIR"], !dir.isEmpty else { throw XCTSkip("no MINBOX_SHOT_DIR") }
        let prefix = ProcessInfo.processInfo.environment["MINBOX_SHOT_PREFIX"] ?? "shot"
        func save(_ name: String) {
            let png = XCUIScreen.main.screenshot().pngRepresentation
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(prefix)-\(name).png"))
        }
        func pause(_ s: Double) { RunLoop.current.run(until: Date().addingTimeInterval(s)) }
        launch(["-MinboxTab", "agents"])
        // An iPad shows the sidebar beside the detail in landscape.
        if ProcessInfo.processInfo.environment["MINBOX_SHOT_LANDSCAPE"] == "1" { XCUIDevice.shared.orientation = .landscapeLeft }
        let docs = app.descendants(matching: .any)["agent-docs"].firstMatch
        XCTAssertTrue(docs.waitForExistence(timeout: 10))
        pause(1)
        save("agents")
        app.buttons["agents-filter"].tap()
        pause(0.8)
        save("agents-filter-menu")
        app.buttons["agents-reorder"].tap()
        XCTAssertTrue(app.buttons["agents-reorder-done"].waitForExistence(timeout: 5))
        pause(0.8)
        save("agents-reorder-mode")
        app.buttons["agents-reorder-done"].tap()
        pause(0.8)
        docs.press(forDuration: 1.2)
        XCTAssertTrue(app.buttons["Move to top"].waitForExistence(timeout: 5))
        pause(0.6)
        save("agents-agent-menu")
        app.buttons["Move to top"].tap()
        pause(1.5)
        let task = app.descendants(matching: .any)["task-tsk_login"].firstMatch
        XCTAssertTrue(task.waitForExistence(timeout: 5))
        task.press(forDuration: 1.2)
        _ = app.buttons["Mark done"].waitForExistence(timeout: 5)
        pause(1.2)
        save("task-preview")
        XCTAssertTrue(app.buttons["Mark done"].exists)
    }
}
