import XCTest

/// Phase 3 in demo mode: New message (minbox picks the agent, Choose agent, Auto, Send), the agents'
/// order (Move to top from an agent's menu, dragging in the reorder mode), a task row's preview, and
/// icon-only rows. With MINBOX_SHOT_DIR set (TEST_RUNNER_MINBOX_SHOT_DIR), testScreenshots saves the
/// review screenshots.
@MainActor
final class Phase3UITests: XCTestCase {
    var app: XCUIApplication!

    func launch(_ args: [String]) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES"] + args
        app.launch()
    }

    func waitFor(_ el: XCUIElement, value: String, timeout: TimeInterval = 6) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if el.exists, (el.value as? String) == value { return true }
            RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        return false
    }

    func testNewMessagePicksAnAgentAndSends() throws {
        // A blank draft first (drafts outlive the sheet), then the toolbar's compose button.
        launch(["-MinboxTab", "now", "-MinboxCompose", "message", "-MinboxComposeText", " "])
        XCTAssertTrue(app.buttons["new-cancel"].waitForExistence(timeout: 10))
        app.buttons["new-cancel"].tap()
        let compose = app.buttons["new-message"]
        XCTAssertTrue(compose.waitForExistence(timeout: 10))
        compose.tap()
        let body = app.textViews["new-body"]
        XCTAssertTrue(body.waitForExistence(timeout: 5))
        let to = app.descendants(matching: .any)["new-to"]
        XCTAssertTrue(waitFor(to, value: "idle"), "\(to.value ?? "")")
        XCTAssertFalse(app.buttons["new-send"].isEnabled, "nothing to send yet")
        body.typeText("Add jitter to the webhook backoff")
        XCTAssertTrue(waitFor(to, value: "auto", timeout: 8), "minbox picks after the pause: \(to.value ?? "")")
        XCTAssertTrue(to.label.contains("api-server"), to.label)
        XCTAssertTrue(app.buttons["new-send"].isEnabled)
        // Edited: Send waits for the new pick.
        body.typeText(" today")
        XCTAssertFalse(app.buttons["new-send"].isEnabled, "the pick is for the older words")
        XCTAssertTrue(waitFor(to, value: "auto", timeout: 8))
        app.buttons["new-send"].tap()
        XCTAssertTrue(app.staticTexts["Sent to api-server"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["toast-action"].exists, "View opens the message")
    }

    func testChooseAgentThenAuto() throws {
        launch(["-MinboxTab", "agents", "-MinboxCompose", "message", "-MinboxComposeText", "zzz qqq"])
        let to = app.descendants(matching: .any)["new-to"]
        XCTAssertTrue(waitFor(to, value: "guess", timeout: 10), "an unsure pick is a best guess: \(to.value ?? "")")
        XCTAssertTrue(app.staticTexts["new-route-guess"].exists)
        app.buttons["new-choose"].tap()
        let options = app.buttons.matching(identifier: "new-agent-option")
        XCTAssertTrue(options.firstMatch.waitForExistence(timeout: 5))
        app.searchFields.firstMatch.typeText("web")
        let web = options.element(boundBy: 0)
        XCTAssertTrue(web.label.contains("web-ui"), web.label)
        web.tap()
        XCTAssertTrue(waitFor(to, value: "manual"))
        XCTAssertTrue(to.label.contains("web-ui"), to.label)
        XCTAssertTrue(app.buttons["new-send"].isEnabled, "a hand pick is ready whatever the words")
        app.buttons["new-auto"].tap()
        XCTAssertTrue(waitFor(to, value: "guess", timeout: 8))
    }

    func testMoveAgentToTopAndPreviewATask() throws {
        launch(["-MinboxTab", "agents"])
        let docs = app.buttons["agent-docs"]
        XCTAssertTrue(docs.waitForExistence(timeout: 10))
        let api = app.buttons["agent-api-server"]
        XCTAssertLessThan(api.frame.minY, docs.frame.minY)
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
        launch(["-MinboxTab", "agents"])
        let filter = app.buttons["agents-filter"]
        XCTAssertTrue(filter.waitForExistence(timeout: 10))
        filter.tap()
        app.buttons["agents-reorder"].tap()
        XCTAssertTrue(app.buttons["agents-reorder-done"].waitForExistence(timeout: 5))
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
