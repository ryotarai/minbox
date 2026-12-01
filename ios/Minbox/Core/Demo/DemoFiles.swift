import Foundation
import UIKit

// The demo server's files: the attachments on api-server's backoff message (one of each kind the viewer
// draws: Markdown with a changed version, an HTML page, a screenshot, code, JSON, a Mermaid diagram, a
// PDF) and api-server's folder for the Files pane. Bytes are made here (images and the PDF drawn with
// UIKit), so the demo needs no network and no bundled files.

enum DemoFiles {
    static let thread = "thr_ses_api"

    static func attachments(at: Date?) -> [MessageAttachment] {
        func a(_ id: String, _ name: String, _ type: String, _ mime: String, _ size: Int, w: Int = 0, h: Int = 0) -> MessageAttachment {
            MessageAttachment(id: id, name: name, type: type, kind: "file", mime: mime, size: size, path: "/Users/demo/src/api/" + name, threadId: thread, messageId: "msg_3", author: "agent", width: w, height: h, createdAt: at)
        }
        return [
            a("att_plan", "backoff-plan.md", "markdown", "text/markdown", planSent.utf8.count),
            a("att_diff", "backoff.go.diff", "code", "text/x-diff", 4210),
            a("att_page", "retry-dashboard.html", "html", "text/html", page.utf8.count),
            a("att_shot", "queue-dashboard.png", "image", "image/png", 79_000, w: 1280, h: 800),
            a("att_json", "retry-config.json", "text", "application/json", config.utf8.count),
            a("att_flow", "retry-flow.mmd", "mermaid", "text/plain", flow.utf8.count),
            a("att_pdf", "backoff-spec.pdf", "pdf", "application/pdf", 18_400),
        ]
    }

    static func detail(_ id: String, at: Date?) -> AttachmentDetail? {
        guard let a = attachments(at: at).first(where: { $0.id == id }) else { return nil }
        switch id {
        case "att_plan":
            return AttachmentDetail(attachment: a, changed: true, modifiedAt: Date().addingTimeInterval(-60), currentSize: planNow.utf8.count, textSent: planSent, textCurrent: planNow)
        case "att_diff": return AttachmentDetail(attachment: a, textSent: diff, textCurrent: diff)
        case "att_page": return AttachmentDetail(attachment: a, textSent: page, textCurrent: page)
        case "att_json": return AttachmentDetail(attachment: a, textSent: config, textCurrent: config)
        case "att_flow": return AttachmentDetail(attachment: a, textSent: flow, textCurrent: flow)
        default: return AttachmentDetail(attachment: a)
        }
    }

    static func bytes(_ id: String, version: AttachmentVersion) -> Data {
        switch id {
        case "att_shot": return screenshot()
        case "att_pdf": return pdf()
        case "att_plan": return Data((version == .sent ? planSent : planNow).utf8)
        case "att_diff": return Data(diff.utf8)
        case "att_page": return Data(page.utf8)
        case "att_json": return Data(config.utf8)
        case "att_flow": return Data(flow.utf8)
        default: return Data("Demo attachment \(id)\n".utf8)
        }
    }

    // MARK: Contents

    static let planSent = """
    # Retry backoff

    The webhook queue retried at once, forever. It now waits between attempts, doubling from **250 ms** up to a minute, with full jitter so a fleet of workers does not retry in step.

    ## What changes

    - `internal/queue/backoff.go`: the delay for attempt *n*.
    - `internal/queue/worker.go`: waits before a retry; a `Retry-After` header wins.
    - Retries stop after **12** attempts; the message goes to the dead-letter table.

    ## Delays

    | Attempt | Delay (max) |
    | ---: | ---: |
    | 1 | 250 ms |
    | 4 | 2 s |
    | 8 | 32 s |
    | 9+ | 60 s |

    > The flaky `TestDrain` fails on main too; it is not part of this change.

    ## Open questions

    1. Ship it behind a flag first?
    2. Should exports use the same queue settings?
    """

    static let planNow = planSent.replacingOccurrences(of: "Retries stop after **12** attempts", with: "Retries stop after **10** attempts")

    static let diff = """
    --- a/internal/queue/backoff.go
    +++ b/internal/queue/backoff.go
    @@ -1,12 +1,31 @@
     package queue

    -import "time"
    +import (
    +\t"math/rand"
    +\t"time"
    +)
    +
    +const (
    +\tbase     = 250 * time.Millisecond
    +\tmaxDelay = time.Minute
    +\tmaxTries = 12
    +)

    -// retryDelay is how long the worker waits before it tries a message again.
    -func retryDelay(attempt int) time.Duration {
    -\treturn 0
    +// backoff is how long the worker waits before attempt n (from 0): full jitter
    +// over a delay that doubles from base and stops at maxDelay.
    +func backoff(attempt int) time.Duration {
    +\td := base << attempt
    +\tif d > maxDelay || d <= 0 {
    +\t\td = maxDelay
    +\t}
    +\treturn time.Duration(rand.Int63n(int64(d)))
    +}
    +
    +// giveUp says whether a message has used its attempts (it goes to the dead-letter table).
    +func giveUp(attempt int) bool {
    +\treturn attempt >= maxTries
     }
    """

    static let page = """
    <!doctype html>
    <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Retry dashboard</title>
    <style>
    body{font:15px -apple-system,system-ui,sans-serif;margin:0;padding:20px;background:#fafafa;color:#1d1d1f}
    h1{font-size:20px;margin:0 0 4px} p{color:#555;margin:0 0 16px}
    .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
    .tile{background:#fff;border:1px solid #e3e3e8;border-radius:10px;padding:12px}
    .tile b{display:block;font-size:22px;margin-top:4px}
    button{margin-top:16px;font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #ccc;background:#fff}
    </style></head>
    <body>
    <h1>Webhook retries</h1>
    <p>Last hour, after the backoff shipped to staging.</p>
    <div class="grid">
    <div class="tile">Attempts<b>1,284</b></div>
    <div class="tile">Delivered<b>97.6%</b></div>
    <div class="tile">Dead-lettered<b>3</b></div>
    <div class="tile">Median wait<b>1.9 s</b></div>
    </div>
    <button onclick="this.textContent='Refreshed at '+new Date().toLocaleTimeString()">Refresh</button>
    </body></html>
    """

    static let config = #"{"queue":"webhooks","backoff":{"base_ms":250,"max_ms":60000,"jitter":"full"},"max_attempts":12,"dead_letter":"webhook_dead","respect_retry_after":true}"#

    static let flow = """
    flowchart LR
      A[Deliver] -->|2xx| B[Done]
      A -->|5xx or timeout| C{Attempts left?}
      C -->|yes| D[Wait: backoff]
      D --> A
      C -->|no| E[Dead-letter]
    """

    // MARK: Made bytes

    static func screenshot() -> Data {
        let size = CGSize(width: 1280, height: 800)
        let f = UIGraphicsImageRendererFormat()
        f.scale = 1
        return UIGraphicsImageRenderer(size: size, format: f).pngData { ctx in
            UIColor(red: 0.07, green: 0.07, blue: 0.09, alpha: 1).setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
            UIColor(red: 0.11, green: 0.11, blue: 0.13, alpha: 1).setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 260, height: 800))
            let title: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 34, weight: .semibold), .foregroundColor: UIColor.white]
            ("Webhook queue" as NSString).draw(at: CGPoint(x: 300, y: 40), withAttributes: title)
            let small: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 20), .foregroundColor: UIColor(white: 0.7, alpha: 1)]
            for (i, s) in ["Overview", "Retries", "Dead letters", "Settings"].enumerated() {
                (s as NSString).draw(at: CGPoint(x: 32, y: 48 + i * 48), withAttributes: small)
            }
            // Bars: attempts per minute.
            let bars: [CGFloat] = [0.9, 0.7, 0.45, 0.3, 0.22, 0.18, 0.15, 0.14, 0.12, 0.1, 0.1, 0.09]
            for (i, b) in bars.enumerated() {
                UIColor(red: 0.51, green: 0.68, blue: 0.99, alpha: 1).setFill()
                let h = 420 * b
                UIBezierPath(roundedRect: CGRect(x: 300 + CGFloat(i) * 78, y: 700 - h, width: 52, height: h), cornerRadius: 6).fill()
            }
            ("Attempts per minute after the deploy" as NSString).draw(at: CGPoint(x: 300, y: 110), withAttributes: small)
        }
    }

    static func pdf() -> Data {
        let page = CGRect(x: 0, y: 0, width: 612, height: 792)
        return UIGraphicsPDFRenderer(bounds: page).pdfData { ctx in
            for n in 1...2 {
                ctx.beginPage()
                let h: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 26, weight: .bold)]
                let b: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 14)]
                ((n == 1 ? "Retry backoff: spec" : "Appendix: delays") as NSString).draw(at: CGPoint(x: 60, y: 70), withAttributes: h)
                let text = n == 1
                    ? "The worker waits before it tries a message again. The delay doubles from 250 ms and stops at one minute; the wait is a random time below it (full jitter). A Retry-After header wins over the computed delay. After 12 attempts the message goes to the dead-letter table, where it can be replayed by hand."
                    : "Attempt 1: up to 250 ms. Attempt 4: up to 2 s. Attempt 8: up to 32 s. From attempt 9: up to 60 s each. The total wait before a message is dead-lettered is at most about seven minutes."
                (text as NSString).draw(in: CGRect(x: 60, y: 120, width: 492, height: 400), withAttributes: b)
            }
        }
    }

    // MARK: The Files pane (api-server's folder)

    static let tree: [String] = [
        ".gitignore", "README.md", "go.mod", "go.sum", "Makefile",
        "cmd/api/main.go",
        "internal/queue/backoff.go", "internal/queue/backoff_test.go", "internal/queue/worker.go", "internal/queue/dead_letter.go",
        "internal/auth/session.go", "internal/auth/cookie.go", "internal/auth/oauth.go",
        "internal/server/server.go", "internal/server/routes.go",
        "docs/backoff-plan.md", "docs/images/queue-dashboard.png",
        "config/retry.json", ".env",
    ]

    static let status: [TreeStatusEntry] = [
        TreeStatusEntry(path: "internal/queue/backoff.go", status: .modified),
        TreeStatusEntry(path: "internal/queue/backoff_test.go", status: .untracked),
        TreeStatusEntry(path: "internal/queue/worker.go", status: .modified),
        TreeStatusEntry(path: "docs/backoff-plan.md", status: .added),
    ]

    static func treeFile(_ path: String) -> TreeFile? {
        guard tree.contains(path) else { return nil }
        if path == ".env" { return TreeFile(path: path, size: 120, kind: "hidden") }
        if path.hasSuffix(".png") { return TreeFile(path: path, size: 79_000, kind: "image") }
        let text: String
        switch path {
        case "internal/queue/backoff.go":
            text = diff.components(separatedBy: "\n").filter { !$0.hasPrefix("-") && !$0.hasPrefix("@@") && !$0.hasPrefix("+++") }.map { $0.hasPrefix("+") || $0.hasPrefix(" ") ? String($0.dropFirst()) : $0 }.joined(separator: "\n").replacingOccurrences(of: "\\t", with: "\t")
        case "docs/backoff-plan.md": text = planNow
        case "config/retry.json": text = config
        case "README.md": text = "# api\n\nThe API server: auth, the webhook queue and its workers.\n\n    make run\n"
        default: text = "// \(path)\npackage \(((path as NSString).deletingLastPathComponent as NSString).lastPathComponent)\n"
        }
        return TreeFile(path: path, size: text.utf8.count, kind: "text", text: text)
    }
}
