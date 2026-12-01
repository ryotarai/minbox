import XCTest
@testable import minbox

/// Phase 4: the attachment words and kinds (attachments.ts), the viewer's lines and comments, the
/// annotations kept in the drafts and their JSON, and the Files pane's tree.
@MainActor
final class Phase4Tests: XCTestCase {
    func att(_ name: String, type: String = "", mime: String = "", size: Int = 0, w: Int = 0, h: Int = 0) -> MessageAttachment {
        MessageAttachment(id: "att_" + name, name: name, type: type, mime: mime, size: size, threadId: "thr_1", width: w, height: h)
    }

    func testKindsAndWords() {
        XCTAssertEqual(AttachmentKinds.type(att("a.png", mime: "image/png")), "image")
        XCTAssertEqual(AttachmentKinds.type(att("notes.MD", mime: "application/octet-stream")), "markdown")
        XCTAssertEqual(AttachmentKinds.type(att("x.go", mime: "text/x-go")), "code")
        XCTAssertEqual(AttachmentKinds.type(att("x.bin")), "file")
        XCTAssertEqual(AttachmentKinds.kindLabel(att("main.go", type: "code")), "Code (.go)")
        XCTAssertEqual(AttachmentKinds.kindLabel(att("a.png", type: "image", mime: "image/png")), "PNG image")
        XCTAssertEqual(AttachmentKinds.kindLabel(att("data.yaml", type: "text")), "YAML")
        XCTAssertEqual(AttachmentKinds.kindLabel(att("x.zip", type: "file")), "ZIP file")
        XCTAssertEqual(AttachmentKinds.formatBytes(512), "512 B")
        XCTAssertEqual(AttachmentKinds.formatBytes(4300), "4.2 KB")
        XCTAssertEqual(AttachmentKinds.sizeLine(att("s.png", type: "image", mime: "image/png", size: 80_000, w: 1280, h: 800)), "1280 × 800, 78.1 KB")
        XCTAssertEqual(AttachmentKinds.videoTime(461), "7:41")
        XCTAssertEqual(AttachmentKinds.videoTime(3725), "1:02:05")
        XCTAssertTrue(AttachmentKinds.viewsAsCode(att("c.json", type: "text")))
        XCTAssertTrue(AttachmentKinds.viewsAsCode(att(".env.example", type: "text")))
        XCTAssertFalse(AttachmentKinds.viewsAsCode(att("README.txt", type: "text")))
        XCTAssertEqual(AttachmentKinds.renderer(att("r.md", type: "markdown")), .doc)
        XCTAssertEqual(AttachmentKinds.renderer(att("f.mmd", type: "mermaid")), .diagram)
        XCTAssertEqual(AttachmentKinds.renderer(att("s.pdf", type: "pdf")), .pdf)
        XCTAssertEqual(AttachmentKinds.renderer(att("x.zip", type: "file")), .download)
        XCTAssertFalse(AttachmentKinds.opensBeside(att("s.pdf", type: "pdf")))
    }

    func testChangeStateAndVersions() {
        var d = AttachmentDetail(attachment: att("p.md", type: "markdown"), changed: true, modifiedAt: nil, textSent: "old", textCurrent: "new")
        XCTAssertEqual(AttachmentKinds.changeState(d)?.short, "Changed")
        XCTAssertEqual(d.text(.sent), "old")
        XCTAssertEqual(d.text(.current), "new")
        XCTAssertEqual(d.openingVersion, .current)
        d.unavailableCode = "attachment_missing"
        d.exists = false
        XCTAssertEqual(AttachmentKinds.changeState(d)?.short, "No longer on disk")
        XCTAssertEqual(d.openingVersion, .sent, "a file that is gone opens as sent")
        let noCurrent = AttachmentDetail(attachment: att("p.md"), textSent: "sent only")
        XCTAssertEqual(noCurrent.text(.current), "sent only")
    }

    func testDetailDecodes() throws {
        let json = #"{"id":"att_1","thread_id":"thr_9","message_id":"msg_2","author":"agent","kind":"file","type":"markdown","name":"plan.md","path":"/x/plan.md","mime":"text/markdown","size":10,"created_at":"2026-12-01T10:00:00Z","exists":true,"changed":true,"modified_at":"2026-12-01T10:05:00.123456789+09:00","unavailable":null,"text_sent":"a","text_current":"b"}"#
        let d = try JSONDecoder().decode(AttachmentDetail.self, from: Data(json.utf8))
        XCTAssertEqual(d.threadId, "thr_9")
        XCTAssertTrue(d.changed)
        XCTAssertNotNil(d.modifiedAt)
        XCTAssertNotNil(d.attachment.createdAt)
        XCTAssertFalse(d.unavailable)
        let gone = try JSONDecoder().decode(AttachmentDetail.self, from: Data(#"{"id":"a","exists":false,"unavailable":{"code":"attachment_missing","message":"Gone."}}"#.utf8))
        XCTAssertEqual(gone.unavailableMessage, "Gone.")
    }

    func testSteppableAndHelpers() {
        let a = att("a.md", type: "markdown"), b = att("b.png", type: "image")
        var review = att("r", type: "file")
        review.kind = "review"
        let m1 = StreamMessage(id: "m1", sessionId: "s", author: "agent", body: "", createdAt: nil, attachments: [a, review], inlineImages: [b])
        let m2 = StreamMessage(id: "m2", sessionId: "s", author: "agent", body: "", createdAt: nil, attachments: [a])
        XCTAssertEqual(AttachmentKinds.steppable([m1, m2]).map(\.name), ["b.png", "a.md"], "inline images first, reviews and repeats left out")
        XCTAssertEqual(AttachmentKinds.stripFrontmatter("---\ntitle: x\n---\n# Hi\n"), "# Hi\n")
        XCTAssertEqual(AttachmentKinds.lines("a\nb\n"), ["a", "b"])
        XCTAssertEqual(AttachmentKinds.prettyJSON(#"{"a":1}"#), "{\n  \"a\" : 1\n}")
        XCTAssertNil(AttachmentKinds.prettyJSON("not json"))
        XCTAssertTrue(AttachmentKinds.isLinkedPage("other.md#top"))
        XCTAssertFalse(AttachmentKinds.isLinkedPage("https://x.dev/a.md"))
        XCTAssertTrue(AttachmentKinds.isLocalImage("img/a.png"))
        XCTAssertFalse(AttachmentKinds.isLocalImage("data:image/png;base64,xx"))
        let q = AttachmentKinds.lineQuote(["", "  first()", "second()"], 3, 1)
        XCTAssertEqual(q.start, 1)
        XCTAssertEqual(q.end, 3)
        XCTAssertEqual(q.quote, "first() …")
        XCTAssertEqual(AttachmentKinds.commentedLines([Annotation(lineStart: 2, lineEnd: 4, comment: "x")]), [2, 3, 4])
        XCTAssertEqual(MDBlock.paragraph("A **bold** `x`").plainText, "A bold x")
    }

    func testViewerLinesAndComments() {
        let drafts = DraftStore(defaults: nil)
        let a = att("main.go", type: "code"), b = att("plan.md", type: "markdown")
        let v = ViewerModel(attachment: a, siblings: [b], agentName: "api-server", fallbackKey: "v3:agent:s")
        XCTAssertEqual(v.siblings.map(\.name), ["main.go", "plan.md"], "the opened file joins the list")
        XCTAssertEqual(v.draftKey, "v3:agent:s", "the fallback until the detail says the thread")
        v.tapLine(4)
        XCTAssertEqual(v.lineRange, 4...4)
        v.tapLine(2)
        XCTAssertEqual(v.lineRange, 2...4)
        v.tapLine(9)
        XCTAssertEqual(v.lineRange, 9...9, "a new pick after a range")
        v.tapLine(9)
        XCTAssertNil(v.lineRange)
        v.detail = AttachmentDetail(attachment: a)
        XCTAssertEqual(v.draftKey, "thr_1")
        v.setVersion(.sent)
        v.save(PendingComment(quote: "x", lineStart: 2, lineEnd: 3), comment: "Why?", quote: "x", drafts: drafts)
        var list = v.annotations(drafts)
        XCTAssertEqual(list.count, 1)
        XCTAssertEqual(list[0].attachmentId, "att_main.go")
        XCTAssertEqual(list[0].name, "main.go")
        XCTAssertEqual(list[0].version, .sent)
        XCTAssertNotNil(list[0].at)
        XCTAssertEqual(list[0].location, "lines 2–3")
        v.edit(list[0], comment: "Why 3?", drafts: drafts)
        list = v.annotations(drafts)
        XCTAssertEqual(list[0].comment, "Why 3?")
        v.remove(list[0], drafts: drafts)
        XCTAssertTrue(v.annotations(drafts).isEmpty)
    }

    func testAnnotationsInDraftsAndJSON() throws {
        let defaults = UserDefaults(suiteName: "phase4-\(UUID())")!
        let drafts = DraftStore(defaults: defaults)
        drafts.update("thr_1") { $0.annotations.append(Annotation(attachmentId: "att_1", version: .current, name: "a.go", quote: "q", lineStart: 3, comment: "c", at: 1)) }
        drafts.update("v3:agent:s") { $0.annotations.append(Annotation(kind: "pen", comment: "d", images: [AnnotationImage(path: "/m.png", name: "m")])) }
        XCTAssertEqual(drafts.annotations(["v3:agent:s", "thr_1", "thr_1", ""]).count, 2, "each draft once")
        // A relaunch finds them.
        let again = DraftStore(defaults: defaults)
        XCTAssertEqual(again.draft("thr_1").annotations.first?.comment, "c")
        again.clearAnnotations(["thr_1", "v3:agent:s"])
        XCTAssertTrue(DraftStore(defaults: defaults).draft("thr_1").annotations.isEmpty)
        // The JSON the server reads: snake keys, no local id, no nulls.
        let data = try JSONEncoder().encode(Annotation(attachmentId: "att_1", version: .sent, quote: "q", lineStart: 3, lineEnd: 4, comment: "c"))
        let obj = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(obj["attachment_id"] as? String, "att_1")
        XCTAssertEqual(obj["line_start"] as? Int, 3)
        XCTAssertEqual(obj["version"] as? String, "sent")
        XCTAssertNil(obj["localId"])
        XCTAssertNil(obj["time"])
        XCTAssertEqual(Set(obj.keys), ["kind", "attachment_id", "version", "quote", "line_start", "line_end", "comment"])
    }

    func testFileTree() {
        let paths = ["README.md", "src/internal/queue/a.go", "src/internal/queue/b.go", "docs/", "docs/x.md", "empty/", "Zeta.txt", "app.go"]
        let tree = FileTree.build(paths, status: ["src/internal/queue/a.go": .modified, "docs/x.md": .added])
        XCTAssertEqual(tree.map(\.name), ["docs", "empty", "src/internal/queue", "app.go", "README.md", "Zeta.txt"], "folders first, then by name; one-folder chains as one row")
        let src = tree[2]
        XCTAssertEqual(src.path, "src/internal/queue/")
        XCTAssertEqual(src.status, .modified, "a folder shows its changed files")
        XCTAssertEqual(src.children?.map(\.path), ["src/internal/queue/a.go", "src/internal/queue/b.go"])
        XCTAssertEqual(tree[0].status, .added)
        XCTAssertNil(tree[1].status)
        XCTAssertEqual(FileTree.filter(paths, "QUEUE").map(\.name), ["a.go", "b.go"])
        XCTAssertTrue(FileTree.filter(paths, "  ").isEmpty)
        XCTAssertEqual(FileTree.displayRoot("/Users/me/src/api"), "~/src/api")
        XCTAssertEqual(FileTree.mention("a b.go"), "@\"a b.go\"")
        XCTAssertEqual(FileTree.inserting("x.go", into: "see"), "see @x.go ")
        XCTAssertEqual(FileTree.inserting("x.go", into: "see "), "see @x.go ")
        XCTAssertEqual(FileTree.inserting("x.go", into: ""), "@x.go ")
        XCTAssertEqual(GitStatus.untracked.letter, "U")
    }

    func testDemoServesEveryKind() async throws {
        let demo = DemoMinboxService()
        for a in DemoFiles.attachments(at: nil) {
            let d = try await demo.attachment(id: a.id)
            XCTAssertEqual(d.name, a.name)
            let bytes = try await demo.attachmentRaw(id: a.id, version: .current)
            XCTAssertFalse(bytes.isEmpty)
        }
        XCTAssertNotNil(UIImage(data: DemoFiles.screenshot()))
        XCTAssertTrue(String(decoding: DemoFiles.pdf().prefix(4), as: UTF8.self) == "%PDF")
        let t = try await demo.tree(sessionId: "ses_api")
        XCTAssertTrue(t.paths.contains("internal/queue/backoff.go"))
        let f = try await demo.treeFile(sessionId: "ses_api", path: ".env")
        XCTAssertEqual(f.kind, "hidden")
    }

    func testNavigatorPanes() {
        let nav = Navigator()
        let v = ViewerModel(attachment: att("a.md"), siblings: [], agentName: "", fallbackKey: "k")
        nav.openViewer(v)
        XCTAssertTrue(nav.viewerCovers, "compact: the viewer covers the screen")
        nav.setRegular(true)
        nav.detailWidth = 1000
        XCTAssertTrue(nav.viewerInPane, "regular with room: the side pane")
        nav.viewerFull = true
        XCTAssertTrue(nav.viewerCovers)
        nav.closeViewer()
        XCTAssertNil(nav.viewer)
        XCTAssertFalse(nav.viewerFull)
        nav.detailWidth = 600
        nav.windowWidth = 1000
        nav.fullWidth = 1000
        XCTAssertEqual(nav.columns, .doubleColumn)
        nav.openFiles("ses_1")
        XCTAssertEqual(nav.columns, .detailOnly, "the sidebar folds away to make room")
        nav.toggleFiles("ses_1")
        XCTAssertNil(nav.files)
        XCTAssertEqual(nav.columns, .doubleColumn, "and comes back")
    }

    /// The web's tablet rule: the sidebar stays beside while 700 pt are left beside it; a window of 700 pt
    /// or more keeps it beside the lists only; narrower, the ☰ drawer.
    func testSidebarPlacement() {
        let agent = SidebarItem.route(.agent("ses_1"))
        // An iPad in landscape, an unfolded iPhone Duo in landscape (951 pt with its 84 pt camera inset).
        XCTAssertEqual(Navigator.placement(fullWidth: 1133, selection: agent), .beside)
        XCTAssertEqual(Navigator.placement(fullWidth: 951, selection: agent), .beside)
        // A portrait iPad: beside the home and Chief, a drawer on an agent's page.
        XCTAssertEqual(Navigator.placement(fullWidth: 744, selection: .home), .beside)
        XCTAssertEqual(Navigator.placement(fullWidth: 744, selection: .route(.chief)), .beside)
        XCTAssertEqual(Navigator.placement(fullWidth: 744, selection: agent), .drawer)
        // An unfolded iPhone Duo in portrait (669 pt): always the drawer.
        XCTAssertEqual(Navigator.placement(fullWidth: 669, selection: .home), .drawer)

        let nav = Navigator()
        nav.setRegular(true)
        nav.fullWidth = 669
        XCTAssertEqual(nav.columns, .detailOnly, "the drawer starts closed")
        nav.columns = .doubleColumn
        XCTAssertTrue(nav.drawerOpen, "☰ opens it")
        nav.open(.agent("ses_1"))
        XCTAssertFalse(nav.drawerOpen, "a pick closes it")
        nav.fullWidth = 951
        XCTAssertEqual(nav.columns, .doubleColumn, "wide: beside")
        nav.columns = .detailOnly
        XCTAssertTrue(nav.sidebarHidden, "its toggle folds it away")
        XCTAssertEqual(nav.columns, .detailOnly)
    }
}
