import XCTest
@testable import minbox

/// Phase 4 against a throwaway minbox (scripts/run-integration.sh): the attachments test-server.mjs sends
/// from api-server's folder (Markdown changed after sending, HTML, PNG, Go, JSON, Mermaid, PDF), their
/// detail, versions, views, bytes, a Markdown image and a linked page, a markup upload, a reply with
/// annotations, and the Files pane's tree, git status and files. Skipped without a server.
@MainActor
final class Phase4IntegrationTests: XCTestCase {
    var svc: LiveMinboxService!

    override func setUp() async throws {
        let env = ProcessInfo.processInfo.environment
        guard let u = env["MINBOX_IT_URL"].flatMap(URL.init(string:)), let k = env["MINBOX_IT_KEY"].flatMap({ Data(base64Encoded: $0) }) else {
            throw XCTSkip("no test server (run scripts/run-integration.sh)")
        }
        let c = APIClient(baseURL: u, key: try SoftwareDeviceKey(rawPrivateKey: k), cookies: URLSessionConfiguration.ephemeral.httpCookieStorage!)
        try await c.auth.signIn()
        svc = LiveMinboxService(client: c)
    }

    func api() async throws -> String {
        let s = try await svc.sessions()
        return try XCTUnwrap(s.first { $0.name == "api-server" }?.id)
    }

    func files() async throws -> (StreamMessage, [String: MessageAttachment]) {
        let page = try await svc.stream(sessionId: try await api(), before: "", after: "", limit: 0)
        let m = try XCTUnwrap(page.messages.first { $0.body.contains("The plan and the files") })
        return (m, Dictionary(m.attachments.map { ($0.name, $0) }, uniquingKeysWith: { a, _ in a }))
    }

    func testAttachmentsOfEachKind() async throws {
        let (m, byName) = try await files()
        XCTAssertEqual(m.attachments.count, 7)
        let expect = ["plan.md": AttachmentKinds.Renderer.doc, "page.html": .html, "shot.png": .image, "backoff.go": .code, "config.json": .code, "flow.mmd": .diagram, "spec.pdf": .pdf]
        for (name, r) in expect {
            let a = try XCTUnwrap(byName[name], name)
            XCTAssertEqual(AttachmentKinds.renderer(a), r, "\(name) is \(a.type)")
            XCTAssertFalse(a.threadId.isEmpty)
            XCTAssertEqual(a.author, "agent")
        }
        // The stepping list holds them in order.
        XCTAssertEqual(AttachmentKinds.steppable([m]).map(\.name), m.attachments.map(\.name))

        // Text kinds carry their text; the Go file reads as code.
        let go = try await svc.attachment(id: byName["backoff.go"]!.id)
        XCTAssertTrue(go.text(.current).contains("func backoff"))
        XCTAssertFalse(go.changed)

        // Bytes: the image and the PDF, as sent.
        let png = try await svc.attachmentRaw(id: byName["shot.png"]!.id, version: .sent)
        XCTAssertNotNil(UIImage(data: png))
        let pdf = try await svc.attachmentRaw(id: byName["spec.pdf"]!.id, version: .current)
        XCTAssertTrue(String(decoding: pdf.prefix(5), as: UTF8.self).hasPrefix("%PDF"))
        let dl = try await svc.attachmentDownload(id: byName["spec.pdf"]!.id, version: .current)
        XCTAssertEqual(dl, pdf)

        // The HTML page: its document with a <base> for its folder, and its stylesheet loads without a cookie.
        let view = try await svc.attachmentView(id: byName["page.html"]!.id, version: .current)
        let html = try XCTUnwrap(view.html)
        let base = try XCTUnwrap(html.range(of: #"/api/html-assets/[0-9a-f]+/"#, options: .regularExpression).map { String(html[$0]) })
        let cssURL = svc.pageBaseURL!.appendingPathComponent(base + "style.css")
        let (css, res) = try await URLSession(configuration: .ephemeral).data(from: cssURL)
        XCTAssertEqual((res as? HTTPURLResponse)?.statusCode, 200)
        XCTAssertEqual(String(decoding: css, as: UTF8.self), "h1{color:#333}")
        XCTAssertTrue(HTMLPageView.sandboxed(html).contains("connect-src 'none'"))
    }

    func testVersionsImagesAndLinkedPages() async throws {
        let (_, byName) = try await files()
        let plan = try XCTUnwrap(byName["plan.md"])
        let d = try await svc.attachment(id: plan.id)
        XCTAssertTrue(d.changed, "the file changed on disk after it was sent")
        XCTAssertEqual(d.openingVersion, .current)
        XCTAssertTrue(d.text(.sent).contains("**12**"))
        XCTAssertTrue(d.text(.current).contains("**10**"))
        XCTAssertNotNil(AttachmentKinds.changeState(d))
        let sent = try await svc.attachmentRaw(id: plan.id, version: .sent)
        let now = try await svc.attachmentRaw(id: plan.id, version: .current)
        XCTAssertNotEqual(sent, now)
        // Its image, relative to its folder, and the page it links to.
        let img = try await svc.markdownImage(id: plan.id, path: "img/chart.png", version: .current)
        XCTAssertNotNil(UIImage(data: img))
        XCTAssertTrue(AttachmentKinds.isLinkedPage("notes.md"))
        let linked = try await svc.linkedPage(id: plan.id, path: "notes.md")
        XCTAssertEqual(linked.name, "notes.md")
        XCTAssertTrue(linked.text.contains("A sibling page"))
    }

    func testAnnotationsRoundTrip() async throws {
        let api = try await api()
        let (m, byName) = try await files()
        let go = try XCTUnwrap(byName["backoff.go"])
        let plan = try XCTUnwrap(byName["plan.md"])
        // The viewer keeps the comments in the draft of the file's thread.
        let drafts = DraftStore(defaults: nil)
        let v = ViewerModel(attachment: go, siblings: m.attachments, agentName: "api-server", fallbackKey: "v3:agent:" + api)
        await v.load(svc)
        XCTAssertEqual(v.draftKey, go.threadId)
        v.tapLine(5)
        v.tapLine(6)
        let lines = AttachmentKinds.lines(v.text)
        let q = AttachmentKinds.lineQuote(lines, v.lineRange!.lowerBound, v.lineRange!.upperBound)
        v.save(PendingComment(quote: q.quote, lineStart: q.start, lineEnd: q.end), comment: "Cap it at a minute.", quote: q.quote, drafts: drafts)
        // A marked-up image goes to /api/markups first.
        let up = try await svc.uploadMarkup(UIImage(systemName: "circle")!.pngData()!, mime: "image/png")
        XCTAssertTrue(up.path.hasPrefix("/"))
        v.show(plan, service: svc)
        await v.load(svc)
        v.setVersion(.sent)
        v.save(PendingComment(quote: "Retries stop after 12 attempts."), comment: "Why 12?", quote: "Retries stop after 12 attempts.", drafts: drafts)
        v.add(Annotation(kind: "pen", quote: "plan.md", comment: MarkupCanvas.markupOnly, images: [AnnotationImage(path: up.path, name: "plan, marked up")]), drafts: drafts)
        let annos = drafts.annotations(["v3:agent:" + api, go.threadId])
        XCTAssertEqual(annos.count, 3)
        XCTAssertEqual(annos[0].lineStart, 5)
        XCTAssertEqual(annos[0].lineEnd, 6)
        XCTAssertEqual(annos[1].version, .sent)

        // Sent with a reply: the server takes them and the agent reads them (the stored message keeps them).
        let id = try await svc.post(sessionId: api, Outgoing(words: "Comments on the files", annotations: annos))
        XCTAssertFalse(id.isEmpty)
        let raw = try await svc.client.get("/api/v3/sessions/\(api)/stream") as JSONValue
        guard case .array(let msgs)? = raw["messages"], let mine = msgs.first(where: { $0["id"]?.string == id }) else { return XCTFail("the reply is in the stream") }
        guard case .array(let stored)? = mine["annotations"] else { return XCTFail("the reply keeps its annotations: \(mine)") }
        XCTAssertEqual(stored.count, 3)
        XCTAssertEqual(stored[0]["attachment_id"]?.string, go.id)
        XCTAssertEqual(stored[1]["version"]?.string, "sent")
        XCTAssertTrue((mine["body"]?.string ?? "").contains("Feedback on the attached files") || (mine["words"]?.string ?? "") == "Comments on the files")
    }

    func testFilesPane() async throws {
        let api = try await api()
        let t = try await svc.tree(sessionId: api)
        XCTAssertTrue(t.root.hasSuffix("/api"))
        XCTAssertTrue(t.paths.contains("internal/queue/backoff.go"))
        XCTAssertTrue(t.paths.contains("docs/img/chart.png"))
        XCTAssertFalse(t.truncated)
        let tree = FileTree.build(t.paths)
        XCTAssertTrue(tree.contains { $0.isDir && $0.name == "internal/queue" }, "a folder holding one folder is one row")
        XCTAssertFalse(FileTree.filter(t.paths, "BACKOFF").isEmpty)
        _ = try await svc.treeStatus(sessionId: api) // outside git: empty
        let text = try await svc.treeFile(sessionId: api, path: "internal/queue/backoff.go")
        XCTAssertEqual(text.kind, "text")
        XCTAssertTrue(text.text?.contains("package queue") ?? false)
        let img = try await svc.treeFile(sessionId: api, path: "docs/img/chart.png")
        XCTAssertEqual(img.kind, "image")
        let bytes = try await svc.treeRaw(sessionId: api, path: "docs/img/chart.png", download: false)
        XCTAssertNotNil(UIImage(data: bytes))
        let env = try await svc.treeFile(sessionId: api, path: ".env")
        XCTAssertEqual(env.kind, "hidden")
        let dl = try await svc.treeRaw(sessionId: api, path: "config.json", download: true)
        XCTAssertEqual(String(decoding: dl, as: UTF8.self), #"{"base_ms":250,"max_ms":60000}"#)
        do {
            _ = try await svc.treeFile(sessionId: api, path: "../outside")
            XCTFail("a path outside the folder is refused")
        } catch let e as APIError { XCTAssertEqual(e.status, 400) }
    }
}
