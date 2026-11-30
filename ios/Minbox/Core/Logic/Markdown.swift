import Foundation

// An agent's Markdown as blocks the stream draws natively (the web renders it with lib/markdown):
// headings, paragraphs, lists (nested, task items), quotes, fenced code, tables, rules and images.
// Inline marks (bold, italics, code, links, strikethrough) stay inline and go through Foundation's
// Markdown parser. `:::question` / `:::actions` blocks are requests now (the tray, the dock and the pane
// answer them; the message keeps a line saying what was asked), so they are left out, as the web's
// splitQuestions does. minbox ids in the text (msg_…, ses_…, tsk_…, req_…) become in-app links
// (web/src/lib/refLinks.ts).

indirect enum MDBlock: Hashable, Sendable {
    case heading(level: Int, text: String)
    case paragraph(String)
    case code(language: String, text: String)
    case list(ordered: Bool, start: Int, items: [MDListItem])
    case quote([MDBlock])
    case table(header: [String], alignments: [MDAlign], rows: [[String]])
    case rule
    case image(alt: String, source: String)
}

struct MDListItem: Hashable, Sendable {
    var text: String
    /// nil: not a task item; true / false: [x] / [ ].
    var checked: Bool?
    var children: [MDBlock] = []
}

enum MDAlign: Hashable, Sendable { case leading, center, trailing }

enum Markdown {
    static func parse(_ source: String) -> [MDBlock] {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var p = Parser(lines: lines)
        return p.blocks()
    }

    private struct Parser {
        let lines: [String]
        var i = 0

        init(lines: [String]) { self.lines = lines }

        mutating func blocks() -> [MDBlock] {
            var out: [MDBlock] = []
            var para: [String] = []
            func flush() {
                let t = para.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                para = []
                guard !t.isEmpty else { return }
                if let img = Markdown.soleImage(t) { out.append(img) } else { out.append(.paragraph(t)) }
            }
            while i < lines.count {
                let line = lines[i]
                let t = line.trimmingCharacters(in: .whitespaces)
                if t.isEmpty {
                    flush()
                    i += 1
                    continue
                }
                // Fenced code.
                if let fence = Markdown.fence(t) {
                    flush()
                    let indent = line.prefix { $0 == " " }.count
                    let lang = String(t.dropFirst(fence.count)).trimmingCharacters(in: .whitespaces)
                    var body: [String] = []
                    i += 1
                    while i < lines.count {
                        let l = lines[i]
                        if l.trimmingCharacters(in: .whitespaces).hasPrefix(fence) && l.trimmingCharacters(in: .whitespaces).allSatisfy({ $0 == fence.first }) {
                            i += 1
                            break
                        }
                        body.append(String(l.dropFirst(min(indent, l.prefix { $0 == " " }.count))))
                        i += 1
                    }
                    out.append(.code(language: lang, text: body.joined(separator: "\n")))
                    continue
                }
                // Question and action blocks: answered elsewhere.
                if t.hasPrefix(":::") {
                    flush()
                    i += 1
                    while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces) != ":::" { i += 1 }
                    i += 1
                    continue
                }
                if let h = Markdown.heading(t) {
                    flush()
                    out.append(h)
                    i += 1
                    continue
                }
                if Markdown.isRule(t) {
                    flush()
                    out.append(.rule)
                    i += 1
                    continue
                }
                if t.hasPrefix(">") {
                    flush()
                    var inner: [String] = []
                    while i < lines.count {
                        let l = lines[i].trimmingCharacters(in: .whitespaces)
                        guard l.hasPrefix(">") else { break }
                        var rest = l.dropFirst()
                        if rest.first == " " { rest = rest.dropFirst() }
                        inner.append(String(rest))
                        i += 1
                    }
                    var sub = Parser(lines: inner)
                    out.append(.quote(sub.blocks()))
                    continue
                }
                if t.contains("|"), i + 1 < lines.count, let aligns = Markdown.tableSeparator(lines[i + 1]) {
                    flush()
                    let header = Markdown.cells(t)
                    i += 2
                    var rows: [[String]] = []
                    while i < lines.count {
                        let l = lines[i].trimmingCharacters(in: .whitespaces)
                        guard !l.isEmpty, l.contains("|") else { break }
                        var r = Markdown.cells(l)
                        if r.count < header.count { r += Array(repeating: "", count: header.count - r.count) }
                        rows.append(Array(r.prefix(max(header.count, 1))))
                        i += 1
                    }
                    let al = aligns.count >= header.count ? Array(aligns.prefix(header.count)) : aligns + Array(repeating: .leading, count: header.count - aligns.count)
                    out.append(.table(header: header, alignments: al, rows: rows))
                    continue
                }
                if Markdown.listMarker(line) != nil, para.isEmpty || Markdown.listMarker(line)?.ordered == false || Markdown.listMarker(line)?.number == 1 {
                    flush()
                    out.append(list())
                    continue
                }
                para.append(line)
                i += 1
            }
            flush()
            return out
        }

        /// A list starting at line i: its items, nested ones (indented further) as children.
        mutating func list() -> MDBlock {
            guard let first = Markdown.listMarker(lines[i]) else { return .paragraph("") }
            let base = first.indent
            var items: [MDListItem] = []
            while i < lines.count {
                let line = lines[i]
                if line.trimmingCharacters(in: .whitespaces).isEmpty {
                    // A blank line ends the list unless the next line continues it.
                    if i + 1 < lines.count, let m = Markdown.listMarker(lines[i + 1]), m.indent >= base, m.ordered == first.ordered || m.indent > base {
                        i += 1
                        continue
                    }
                    break
                }
                if let m = Markdown.listMarker(line) {
                    if m.indent < base { break }
                    if m.indent > base, !items.isEmpty {
                        // A nested list.
                        let nested = list()
                        items[items.count - 1].children.append(nested)
                        continue
                    }
                    if m.ordered != first.ordered { break }
                    var text = m.rest
                    var checked: Bool?
                    if text.hasPrefix("[ ] ") || text == "[ ]" { checked = false; text = String(text.dropFirst(3)).trimmingCharacters(in: .whitespaces) }
                    else if text.lowercased().hasPrefix("[x] ") || text.lowercased() == "[x]" { checked = true; text = String(text.dropFirst(3)).trimmingCharacters(in: .whitespaces) }
                    items.append(MDListItem(text: text, checked: checked))
                    i += 1
                    continue
                }
                // A continuation line of the item before (indented), or the end of the list.
                let indent = line.prefix { $0 == " " }.count
                if indent > base, !items.isEmpty {
                    items[items.count - 1].text += "\n" + line.trimmingCharacters(in: .whitespaces)
                    i += 1
                    continue
                }
                break
            }
            return .list(ordered: first.ordered, start: first.number, items: items)
        }
    }

    // MARK: - Line kinds

    static func fence(_ t: String) -> String? {
        if t.hasPrefix("```") { return String(t.prefix { $0 == "`" }) }
        if t.hasPrefix("~~~") { return String(t.prefix { $0 == "~" }) }
        return nil
    }

    static func heading(_ t: String) -> MDBlock? {
        let hashes = t.prefix { $0 == "#" }.count
        guard (1...6).contains(hashes) else { return nil }
        let rest = t.dropFirst(hashes)
        guard rest.isEmpty || rest.first == " " else { return nil }
        var text = rest.trimmingCharacters(in: .whitespaces)
        while text.hasSuffix("#") { text = String(text.dropLast()).trimmingCharacters(in: .whitespaces) }
        return .heading(level: hashes, text: text)
    }

    static func isRule(_ t: String) -> Bool {
        let s = t.replacingOccurrences(of: " ", with: "")
        guard s.count >= 3, let c = s.first, "-*_".contains(c) else { return false }
        return s.allSatisfy { $0 == c }
    }

    struct ListMarker: Equatable {
        var indent: Int
        var ordered: Bool
        var number: Int
        var rest: String
    }

    static func listMarker(_ line: String) -> ListMarker? {
        let expanded = line.replacingOccurrences(of: "\t", with: "    ")
        let indent = expanded.prefix { $0 == " " }.count
        let t = expanded.dropFirst(indent)
        if let c = t.first, "-*+".contains(c), t.dropFirst().first == " " {
            // "* * *" is a rule, not a list.
            if isRule(String(t)) { return nil }
            return ListMarker(indent: indent / 2, ordered: false, number: 1, rest: String(t.dropFirst(2)).trimmingCharacters(in: .whitespaces))
        }
        let digits = t.prefix { $0.isNumber }
        if !digits.isEmpty, digits.count <= 9 {
            let after = t.dropFirst(digits.count)
            if let d = after.first, d == "." || d == ")", after.dropFirst().first == " " {
                return ListMarker(indent: indent / 2, ordered: true, number: Int(digits) ?? 1, rest: String(after.dropFirst(2)).trimmingCharacters(in: .whitespaces))
            }
        }
        return nil
    }

    static func tableSeparator(_ line: String) -> [MDAlign]? {
        let t = line.trimmingCharacters(in: .whitespaces)
        guard t.contains("-"), t.allSatisfy({ "|:- ".contains($0) }) else { return nil }
        let cells = cells(t)
        guard !cells.isEmpty, cells.allSatisfy({ $0.contains("-") }) else { return nil }
        return cells.map { c in
            let l = c.hasPrefix(":"), r = c.hasSuffix(":")
            return l && r ? .center : r ? .trailing : .leading
        }
    }

    /// A table row's cells ("| a | b |" → ["a", "b"]); "\|" stays a bar inside a cell.
    static func cells(_ line: String) -> [String] {
        var t = line.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("|") { t.removeFirst() }
        if t.hasSuffix("|") && !t.hasSuffix("\\|") { t.removeLast() }
        var out: [String] = []
        var cur = ""
        var prev: Character?
        for ch in t {
            if ch == "|" && prev != "\\" {
                out.append(cur.trimmingCharacters(in: .whitespaces))
                cur = ""
            } else if ch == "|" {
                cur.removeLast()
                cur.append(ch)
            } else {
                cur.append(ch)
            }
            prev = ch
        }
        out.append(cur.trimmingCharacters(in: .whitespaces))
        return out
    }

    /// A paragraph that is one image ("![alt](src)").
    static func soleImage(_ t: String) -> MDBlock? {
        guard let r = t.range(of: #"^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)$"#, options: .regularExpression), r == t.startIndex..<t.endIndex else { return nil }
        let alt = t.range(of: #"(?<=!\[)[^\]]*"#, options: .regularExpression).map { String(t[$0]) } ?? ""
        let src = t.range(of: #"(?<=\]\()[^)\s]+"#, options: .regularExpression).map { String(t[$0]) } ?? ""
        return .image(alt: alt, source: src)
    }
}

// MARK: - Inline text and minbox ids

enum RefKind: String, Sendable { case msg, ses, tsk, req }

enum InlineMarkdown {
    /// The link scheme of an in-app id ("minbox-ref://tsk/tsk_…").
    static let scheme = "minbox-ref"
    /// A whole minbox id: its prefix, an underscore and the 20 hex digits store.NewID makes.
    static let refPattern = #"(?<![A-Za-z0-9_-])(msg|ses|tsk|req)_[0-9a-f]{20}(?![A-Za-z0-9_-])"#

    /// The word a linked id shows until its title is known (refLinks.ts REF_WORD; Japanese, as the person asked).
    static func word(_ k: RefKind) -> String {
        switch k {
        case .msg: "メッセージ"
        case .ses: "エージェント"
        case .tsk: "タスク"
        case .req: "依頼"
        }
    }

    static func kind(of id: String) -> RefKind? {
        guard id.range(of: #"^(msg|ses|tsk|req)_[0-9a-f]{20}$"#, options: .regularExpression) != nil else { return nil }
        return RefKind(rawValue: String(id.prefix(3)))
    }

    /// The id a link opens, or nil when it is not an in-app link.
    static func ref(_ url: URL) -> (kind: RefKind, id: String)? {
        guard url.scheme == scheme, let host = url.host(), let k = RefKind(rawValue: host) else { return nil }
        let id = url.lastPathComponent
        return kind(of: id) == k ? (k, id) : nil
    }

    /// A label: hidden characters dropped, whitespace folded, at most 40 characters (refLabelText).
    static func label(_ raw: String) -> String {
        let t = raw.unicodeScalars.filter { !($0.properties.isDefaultIgnorableCodePoint || $0.properties.generalCategory == .format || $0.properties.generalCategory == .control) }
        let s = String(String.UnicodeScalarView(t)).replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return s.count > 40 ? String(s.prefix(39)).trimmingCharacters(in: .whitespaces) + "…" : s
    }

    /// The Markdown with every minbox id outside code made a link (an inline code span that is only an
    /// id too), and bare http(s) addresses made links.
    static func linkify(_ s: String, label: (String, RefKind) -> String?) -> String {
        var out = ""
        var rest = Substring(s)
        // Split on inline code spans: ids in them stay as they are, unless the span is only an id.
        while let open = rest.firstIndex(of: "`") {
            out += linkifyText(String(rest[..<open]), label: label)
            let ticks = rest[open...].prefix { $0 == "`" }
            let afterOpen = rest.index(open, offsetBy: ticks.count)
            if let close = rest[afterOpen...].range(of: String(ticks)) {
                let code = String(rest[afterOpen..<close.lowerBound])
                if let k = kind(of: code.trimmingCharacters(in: .whitespaces)) {
                    let id = code.trimmingCharacters(in: .whitespaces)
                    out += link(id, k, label)
                } else {
                    out += String(ticks) + code + String(ticks)
                }
                rest = rest[close.upperBound...]
            } else {
                out += String(rest[open...])
                rest = ""
            }
        }
        out += linkifyText(String(rest), label: label)
        return out
    }

    private static func link(_ id: String, _ k: RefKind, _ label: (String, RefKind) -> String?) -> String {
        let text = label(id, k).map(Self.label).flatMap { $0.isEmpty ? nil : $0 } ?? word(k)
        let escaped = text.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
        return "[\(escaped)](\(scheme)://\(k.rawValue)/\(id))"
    }

    private static func linkifyText(_ s: String, label: (String, RefKind) -> String?) -> String {
        guard !s.isEmpty else { return s }
        let ns = s as NSString
        var out = ""
        var last = 0
        // Ids inside an existing link's text or target stay as they are.
        let linkRanges = (try? NSRegularExpression(pattern: #"\[[^\]]*\]\([^)]*\)|<https?://[^>]*>"#))?.matches(in: s, range: NSRange(location: 0, length: ns.length)).map(\.range) ?? []
        let re = try! NSRegularExpression(pattern: refPattern + #"|(?<![(<\[="'])\bhttps?://[^\s<>()\[\]]+[^\s<>()\[\].,;:!?'"]"#)
        for m in re.matches(in: s, range: NSRange(location: 0, length: ns.length)) {
            if linkRanges.contains(where: { NSIntersectionRange($0, m.range).length > 0 }) { continue }
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let token = ns.substring(with: m.range)
            if let k = kind(of: token) { out += link(token, k, label) } else { out += "<\(token)>" }
            last = m.range.location + m.range.length
        }
        out += ns.substring(from: last)
        return out
    }

    /// Inline Markdown as an attributed string (newlines kept); plain text when it does not parse.
    static func attributed(_ s: String, label: (String, RefKind) -> String? = { _, _ in nil }) -> AttributedString {
        let md = linkify(s, label: label)
        return (try? AttributedString(markdown: md, options: .init(allowsExtendedAttributes: false, interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible))) ?? AttributedString(s)
    }
}
