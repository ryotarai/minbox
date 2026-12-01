import XCTest

/// Phase 4 in demo mode: an attachment card opens the viewer, stepping to another file, a comment on
/// lines of code, the Annotations panel, the reply's "N annotations" chip and Send; the agent's Files
/// and a file in them. testScreenshots saves review screenshots when MINBOX_SHOT_DIR is set.
@MainActor
final class Phase4UITests: XCTestCase {
    var app: XCUIApplication!

    func launch(_ args: [String]) {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-MinboxDemo", "YES"] + HomeUITests.defaultSidebar + args
        app.launch()
    }

    func el(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    func testOpenCommentOnLinesAndSend() throws {
        // clean: no comments left by an earlier run.
        launch(["-MinboxTab", "agents", "-MinboxShowsDetail", "ses_api", "-MinboxOpenFile", "att_diff", "-MinboxViewer", "clean"])
        XCTAssertTrue(el("code-view").waitForExistence(timeout: 10))
        // Pick lines 3 to 5 and comment.
        let line3 = app.buttons["Line 3"].firstMatch
        XCTAssertTrue(line3.waitForExistence(timeout: 5))
        // Rows are as wide as the longest line: tap near their start (the number).
        func tapLine(_ e: XCUIElement) { e.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 24, dy: 0)).tap() }
        tapLine(line3)
        tapLine(app.buttons["Line 5"].firstMatch)
        XCTAssertTrue(app.staticTexts["Lines 3–5"].waitForExistence(timeout: 3))
        app.buttons["comment-lines"].tap()
        let input = app.textViews["annotation-input"].exists ? app.textViews["annotation-input"] : app.textFields["annotation-input"]
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.typeText("Cap the delay at a minute.")
        app.buttons["annotation-save"].tap()
        // The panel opens with it.
        XCTAssertTrue(el("annotations-panel").waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Cap the delay at a minute."].waitForExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'lines 3–5'")).firstMatch.exists)
        app.buttons["Done"].tap()
        // Close the viewer: the reply box carries the comment and sends it.
        app.buttons["close-file"].tap()
        let chip = el("annotations-chip")
        XCTAssertTrue(chip.waitForExistence(timeout: 5))
        XCTAssertTrue(chip.label.contains("1 annotation"), chip.label)
        let send = app.buttons["composer-send"]
        XCTAssertTrue(send.isEnabled, "comments alone can be sent")
        send.tap()
        // Sent: the chip goes (the send takes a moment: wait for it to go, not for it to be there).
        let deadline = Date().addingTimeInterval(8)
        while chip.exists && Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.25)) }
        XCTAssertFalse(chip.exists, "sent: the chip goes")
    }

    func testCardOpensViewerAndSteps() throws {
        launch(["-MinboxTab", "agents", "-MinboxShowsDetail", "ses_api"])
        let card = app.buttons.containing(NSPredicate(format: "label CONTAINS 'backoff-plan.md'")).firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 10))
        card.tap()
        XCTAssertTrue(el("doc").waitForExistence(timeout: 8))
        XCTAssertTrue(el("changed-banner").exists, "the file changed since it was sent")
        app.buttons["version-switch"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Open the file as it is now"].waitForExistence(timeout: 3))
        // Comment mode: a tap on a paragraph opens the comment with its words.
        app.buttons["Comment"].firstMatch.tap()
        app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'The webhook queue retried'")).firstMatch.tap()
        XCTAssertTrue(el("comment-quote").waitForExistence(timeout: 5))
        app.buttons["Cancel"].tap()
        // The next file of the conversation.
        let next = app.buttons["Next File"].exists ? app.buttons["Next File"] : app.buttons["viewer-files"]
        if next.identifier == "viewer-files" {
            next.tap()
            app.buttons.containing(NSPredicate(format: "label BEGINSWITH 'backoff.go.diff'")).firstMatch.tap()
        } else {
            next.tap()
        }
        XCTAssertTrue(el("code-view").waitForExistence(timeout: 8))
    }

    func testFilesPane() throws {
        launch(["-MinboxTab", "agents", "-MinboxShowsDetail", "ses_api"])
        let toggle = app.buttons["files-toggle"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 10))
        toggle.tap()
        XCTAssertTrue(el("files-pane").waitForExistence(timeout: 5))
        let internalDir = app.buttons["internal, folder"]
        XCTAssertTrue(internalDir.waitForExistence(timeout: 5))
        // Search hides the rest.
        // The sheet's search drawer (compact), or the side pane's own field (regular width).
        let paneSearch = app.textFields["files-search"]
        let search = paneSearch.waitForExistence(timeout: 3) ? paneSearch : app.searchFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        search.tap()
        search.typeText("dead")
        XCTAssertTrue(app.buttons["dead_letter.go"].waitForExistence(timeout: 3))
        XCTAssertFalse(app.buttons["README.md"].exists)
        if search == paneSearch { app.buttons["Clear"].tap() } else {
            search.buttons.firstMatch.exists ? search.buttons.firstMatch.tap() : search.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 4))
        }
        // Folders open; a file opens; Insert @mention.
        if app.buttons["Cancel"].exists { app.buttons["Cancel"].tap() }
        XCTAssertTrue(internalDir.waitForExistence(timeout: 5))
        internalDir.tap()
        app.buttons["queue, folder"].tap()
        app.buttons["backoff.go"].tap()
        XCTAssertTrue(el("file-viewer").waitForExistence(timeout: 5))
        app.buttons["file-viewer-mention"].tap()
        XCTAssertTrue(app.staticTexts["Added @internal/queue/backoff.go to the reply"].waitForExistence(timeout: 3))
    }

    func testScreenshots() throws {
        guard let dir = ProcessInfo.processInfo.environment["MINBOX_SHOT_DIR"], !dir.isEmpty else { throw XCTSkip("no MINBOX_SHOT_DIR") }
        let prefix = ProcessInfo.processInfo.environment["MINBOX_SHOT_PREFIX"] ?? "shot"
        func save(_ name: String) {
            let png = XCUIScreen.main.screenshot().pngRepresentation
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent("\(prefix)-\(name).png"))
        }
        func pause(_ s: Double) { RunLoop.current.run(until: Date().addingTimeInterval(s)) }
        launch(["-MinboxTab", "agents", "-MinboxShowsDetail", "ses_api", "-MinboxOpenFile", "att_page", "-MinboxViewer", "comment"])
        XCTAssertTrue(el("html-view").waitForExistence(timeout: 10))
        pause(2)
        // Annotate: a tap on an element comments on it.
        el("html-view").coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.25)).tap()
        _ = el("comment-quote").waitForExistence(timeout: 5)
        pause(1)
        save("html-annotate-comment")
    }
}
