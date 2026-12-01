import Foundation

// What an attachment is and how the viewer words it (web/src/lib/attachments.ts, AttachmentViewer.tsx),
// ported function by function so the app and the web agree: the type guessed for older attachments, the
// kind and size lines, which text reads as code, the files the viewer steps through, the "changed since
// it was sent" words, and the pieces the viewer's renderers share (front matter, pretty JSON).

enum AttachmentKinds {
    /// markdown | text | html | mermaid | graphviz | code | image | video | pdf | file (typeOf).
    static func type(_ a: MessageAttachment) -> String {
        if !a.type.isEmpty { return a.type }
        if a.mime.hasPrefix("image/") { return "image" }
        if a.mime.hasPrefix("video/") { return "video" }
        if a.mime == "application/pdf" { return "pdf" }
        if a.name.range(of: #"\.mdx?$"#, options: [.regularExpression, .caseInsensitive]) != nil { return "markdown" }
        if a.mime.hasPrefix("text/") { return "code" }
        return "file"
    }

    /// 1024-based, like the web's formatBytes: "512 B", "4.1 KB".
    static func formatBytes(_ n: Int) -> String {
        if n < 1024 { return "\(n) B" }
        let units = ["KB", "MB", "GB", "TB"]
        var v = Double(n) / 1024
        var i = 0
        while v >= 1024 && i < units.count - 1 {
            v /= 1024
            i += 1
        }
        return String(format: "%.1f %@", v, units[i])
    }

    static func ext(_ name: String) -> String {
        guard let dot = name.lastIndex(of: "."), dot != name.startIndex || name.count > 1 else { return "" }
        let e = name[name.index(after: dot)...]
        return e.contains("/") ? "" : e.lowercased()
    }

    private static let imageLabels = ["image/png": "PNG", "image/jpeg": "JPEG", "image/gif": "GIF", "image/webp": "WebP", "image/avif": "AVIF", "image/bmp": "BMP", "image/x-icon": "ICO", "image/vnd.microsoft.icon": "ICO", "image/svg+xml": "SVG"]

    /// "Markdown", "JSON", "Code (.go)", "PNG image", "MP4 video", "PDF", "ZIP file".
    static func kindLabel(_ a: MessageAttachment) -> String {
        let e = ext(a.name)
        switch type(a) {
        case "markdown": return "Markdown"
        case "html": return "HTML"
        case "mermaid": return "Mermaid"
        case "graphviz": return "Graphviz"
        case "text": return e == "txt" || e.isEmpty ? "Text" : e.uppercased()
        case "code": return e.isEmpty ? "Code (\(a.name))" : "Code (.\(e))"
        case "image": return imageLabels[a.mime].map { "\($0) image" } ?? "Image"
        case "video": return a.mime == "video/quicktime" ? "MOV video" : a.mime == "video/webm" ? "WebM video" : "MP4 video"
        case "pdf": return "PDF"
        default: return e.isEmpty ? "File" : "\(e.uppercased()) file"
        }
    }

    /// m:ss, h:mm:ss from an hour; floored.
    static func videoTime(_ seconds: Double) -> String {
        let s = max(0, Int(seconds.rounded(.down)))
        let h = s / 3600, m = (s % 3600) / 60, ss = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, ss) : String(format: "%d:%02d", m, ss)
    }

    /// "1280 × 800, 79 KB", "MP4 video · 7:41 · 1920 × 1080 · 461 MB", "Markdown, 4.2 KB".
    static func sizeLine(_ a: MessageAttachment) -> String {
        let t = type(a)
        let dims = a.width > 0 && a.height > 0 ? "\(a.width) × \(a.height)" : ""
        if t == "image" { return dims.isEmpty ? "\(kindLabel(a)), \(formatBytes(a.size))" : "\(dims), \(formatBytes(a.size))" }
        if t == "video" {
            return [kindLabel(a), a.durationMs > 0 ? videoTime(Double(a.durationMs) / 1000) : "", dims, formatBytes(a.size)].filter { !$0.isEmpty }.joined(separator: " · ")
        }
        return "\(kindLabel(a)), \(formatBytes(a.size))"
    }

    /// Types the web opens beside the conversation (pdf and file download there; the app shows a PDF too).
    static func opensBeside(_ a: MessageAttachment) -> Bool {
        let t = type(a)
        return t != "pdf" && t != "file"
    }

    /// Text that reads as code in the viewer (config and data files).
    static func viewsAsCode(_ a: MessageAttachment) -> Bool {
        let t = type(a)
        if t == "code" { return true }
        guard t == "text" else { return false }
        return a.name.range(of: #"\.(log|ya?ml|jsonc?|json5|toml|ini|cfg|conf|properties|csv|tsv|xml)$"#, options: [.regularExpression, .caseInsensitive]) != nil
            || a.name.range(of: #"\.env\.example$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// Whether the file is JSON (the code view's Pretty toggle).
    static func isJSON(_ name: String) -> Bool { ["json", "jsonc", "json5", "geojson"].contains(ext(name)) }

    /// How the viewer draws it.
    enum Renderer: Equatable { case doc, code, html, diagram, image, video, pdf, download }

    static func renderer(_ a: MessageAttachment) -> Renderer {
        switch type(a) {
        case "pdf": return .pdf
        case "file": return .download
        case "image": return .image
        case "video": return .video
        case "html": return .html
        case "mermaid", "graphviz": return .diagram
        default: return viewsAsCode(a) ? .code : .doc
        }
    }

    /// "No longer on disk", "Changed 14:05", or nil (changeState).
    static func changeState(_ d: AttachmentDetail?) -> (short: String, long: String)? {
        guard let d else { return nil }
        if d.unavailableCode == "attachment_missing" { return ("No longer on disk", "No longer on disk; the sent version opens") }
        if d.unavailableCode == "attachment_changed_type" { return ("Changed type", "Changed type; the sent version opens") }
        if d.changed {
            let at = d.modifiedAt.map(hm) ?? ""
            return ("Changed \(at)".trimmingCharacters(in: .whitespaces), "Changed since it was sent" + (at.isEmpty ? "" : ", edited \(at)"))
        }
        return nil
    }

    /// Every artifact of a conversation in its order: per message its inline images, then its files
    /// (threadArtifacts).
    static func artifacts(_ messages: [StreamMessage]) -> [MessageAttachment] {
        var out: [MessageAttachment] = []
        for m in messages {
            let paths = Set(m.attachments.map(\.path))
            for img in m.inlineImages where img.path.isEmpty || !paths.contains(img.path) { out.append(img) }
            out.append(contentsOf: m.attachments)
        }
        return out
    }

    /// The files the viewer steps through: no guided reviews (steppable). The app shows PDFs and other
    /// files in the viewer too, so they are steps as well.
    static func steppable(_ messages: [StreamMessage]) -> [MessageAttachment] {
        var seen = Set<String>()
        return artifacts(messages).filter { $0.kind != "review" && seen.insert($0.id).inserted }
    }

    /// A Markdown file without its YAML front matter.
    static func stripFrontmatter(_ s: String) -> String {
        guard s.hasPrefix("---\n") else { return s }
        let rest = s.dropFirst(4)
        guard let end = rest.range(of: "\n---\n") else { return s }
        return String(rest[end.upperBound...])
    }

    /// JSON pretty-printed (sorted keys stay as written: only whitespace changes), or nil when not JSON.
    static func prettyJSON(_ s: String) -> String? {
        guard let data = s.data(using: .utf8), let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
              let out = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .withoutEscapingSlashes]) else { return nil }
        return String(decoding: out, as: UTF8.self)
    }

    /// The file's lines as the code view numbers them (a final newline adds no line).
    static func lines(_ text: String) -> [String] {
        var t = text
        if t.hasSuffix("\n") { t.removeLast() }
        return t.components(separatedBy: "\n")
    }

    /// A comment on lines a…b: the quote is the first non-blank line (120 characters), " …" for several.
    static func lineQuote(_ lines: [String], _ a: Int, _ b: Int) -> (start: Int, end: Int, quote: String) {
        let s = min(a, b), e = max(a, b)
        let lo = max(1, s), hi = min(lines.count, e)
        let first = lo <= hi ? (lines[(lo - 1)..<hi].first { !$0.trimmingCharacters(in: .whitespaces).isEmpty } ?? "") : ""
        return (s, e, String(first.trimmingCharacters(in: .whitespaces).prefix(120)) + (e > s ? " …" : ""))
    }

    /// The lines comments are on.
    static func commentedLines(_ annotations: [Annotation]) -> Set<Int> {
        var out = Set<Int>()
        for a in annotations {
            guard let s = a.lineStart else { continue }
            let e = max(s, a.lineEnd ?? s)
            for i in s...e { out.insert(i) }
        }
        return out
    }

    /// A Markdown link the viewer opens as a sibling page (.md, .mdx, .html next to the file).
    static func isLinkedPage(_ href: String) -> Bool {
        if href.range(of: #"^[a-z][a-z0-9+.-]*:"#, options: [.regularExpression, .caseInsensitive]) != nil { return false }
        let bare = href.split(whereSeparator: { $0 == "?" || $0 == "#" }).first.map(String.init) ?? ""
        return bare.range(of: #"\.(mdx?|html?)$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// A Markdown image source the server serves from the file's folder (not remote, data: or blob:).
    static func isLocalImage(_ src: String) -> Bool {
        src.range(of: #"^(https?:|data:|blob:|//)"#, options: [.regularExpression, .caseInsensitive]) == nil && !src.isEmpty
    }

    /// The SF Symbol of a Files pane entry, by its name.
    static func fileSymbol(_ name: String) -> String {
        switch ext(name) {
        case "png", "jpg", "jpeg", "gif", "webp", "heic", "svg", "avif", "bmp", "ico": "photo"
        case "md", "mdx", "txt", "rst": "doc.text"
        case "pdf": "doc.richtext"
        case "json", "yaml", "yml", "toml", "ini", "conf", "cfg", "env", "lock": "curlybraces"
        case "html", "htm", "css": "globe"
        case "mp4", "mov", "webm": "film"
        case "zip", "gz", "tar", "tgz": "archivebox"
        case "": "doc"
        default: "chevron.left.forwardslash.chevron.right"
        }
    }
}

/// "14:05": a time of day (format.ts hm).
func hm(_ d: Date) -> String {
    let f = DateFormatter()
    f.locale = .current
    f.setLocalizedDateFormatFromTemplate("HH:mm")
    return f.string(from: d)
}
