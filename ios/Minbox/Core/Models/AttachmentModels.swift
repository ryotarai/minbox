import Foundation

// The attachment viewer's and the Files pane's data (docs/api-contract.md "Attachments v2", "Annotations
// in a reply", GET /api/sessions/{id}/tree…; web/src/api.ts AttachmentDetail, Annotation, TreeFile).
// Decoded leniently, like every model.

/// Which bytes of an attachment: the file as it is now, or as it was sent.
enum AttachmentVersion: String, Codable, Hashable, Sendable { case current, sent }

/// GET /api/attachments/{id}: the attachment and its state on disk.
struct AttachmentDetail: Decodable, Hashable, Sendable {
    var attachment: MessageAttachment
    var namedPath: String
    var exists: Bool
    var changed: Bool
    var modifiedAt: Date?
    var currentSize: Int
    var unavailableCode: String
    var unavailableMessage: String
    var textSent: String?
    var textCurrent: String?

    var id: String { attachment.id }
    var name: String { attachment.name }
    var threadId: String { attachment.threadId }
    var path: String { attachment.path }
    var unavailable: Bool { !unavailableCode.isEmpty }

    init(attachment: MessageAttachment, exists: Bool = true, changed: Bool = false, modifiedAt: Date? = nil, currentSize: Int = 0, unavailableCode: String = "", unavailableMessage: String = "", textSent: String? = nil, textCurrent: String? = nil, namedPath: String = "") {
        self.attachment = attachment; self.exists = exists; self.changed = changed; self.modifiedAt = modifiedAt
        self.currentSize = currentSize; self.unavailableCode = unavailableCode; self.unavailableMessage = unavailableMessage
        self.textSent = textSent; self.textCurrent = textCurrent; self.namedPath = namedPath
    }

    init(from decoder: Decoder) throws {
        attachment = try MessageAttachment(from: decoder)
        let c = try decoder.container(keyedBy: AnyKey.self)
        namedPath = c.lenient(AnyKey("named_path"), "")
        exists = c.lenient(AnyKey("exists"), true)
        changed = c.lenient(AnyKey("changed"), false)
        modifiedAt = c.lenientDate(AnyKey("modified_at"))
        currentSize = c.lenient(AnyKey("current_size"), 0)
        let u: Unavailable? = c.lenient(AnyKey("unavailable"))
        unavailableCode = u?.code ?? ""
        unavailableMessage = u?.message ?? ""
        textSent = c.lenient(AnyKey("text_sent"))
        textCurrent = c.lenient(AnyKey("text_current"))
    }

    private struct Unavailable: Decodable {
        var code: String, message: String
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: AnyKey.self)
            code = c.lenient(AnyKey("code"), "")
            message = c.lenient(AnyKey("message"), "")
        }
    }

    /// The text of a version (the current one falls back to the sent one, as the web reads it).
    func text(_ v: AttachmentVersion) -> String {
        v == .current ? (textCurrent ?? textSent ?? "") : (textSent ?? "")
    }

    /// The version that opens first: as it is now, unless it is gone or no longer that kind of file.
    var openingVersion: AttachmentVersion { exists && !unavailable ? .current : .sent }
}

/// GET /api/attachments/{id}/view: the text, and for an HTML page the document with its <base>.
struct AttachmentView: Decodable, Hashable, Sendable {
    var text: String
    var html: String?
    init(text: String, html: String? = nil) { self.text = text; self.html = html }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        text = c.lenient(AnyKey("text"), "")
        html = c.lenient(AnyKey("html"))
    }
}

/// GET /api/attachments/{id}/linked: a sibling page a Markdown file links to (read-only).
struct LinkedPage: Decodable, Hashable, Sendable {
    var name: String
    var path: String
    var text: String
    init(name: String, path: String, text: String) { self.name = name; self.path = path; self.text = text }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        name = c.lenient(AnyKey("name"), "")
        path = c.lenient(AnyKey("path"), "")
        text = c.lenient(AnyKey("text"), "")
    }
}

/// POST /api/markups: a drawn-on image (or a comment's picture) saved where the agent can read it.
struct Markup: Decodable, Hashable, Sendable {
    var path: String
    var name: String
    init(path: String, name: String) { self.path = path; self.name = name }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        path = c.lenient(AnyKey("path"), "")
        name = c.lenient(AnyKey("name"), "")
    }
}

/// A picture that goes with a comment.
struct AnnotationImage: Codable, Hashable, Sendable {
    var path: String
    var name: String
}

/// A comment on an attached file, kept in the reply's draft until it is sent with the reply
/// (web Annotation; the server composes "# Feedback on the attached files" from them).
struct Annotation: Codable, Hashable, Sendable, Identifiable {
    /// comment | region | pen | video | element | diagram.
    var kind: String
    var attachmentId: String?
    var version: AttachmentVersion?
    var name: String?
    /// The words, element or part the comment is on.
    var quote: String?
    var lineStart: Int?
    var lineEnd: Int?
    /// Video: seconds into it.
    var time: Double?
    var comment: String
    var images: [AnnotationImage]?
    /// When it was written (ms since 1970), as the web keeps it.
    var at: Double?
    /// Local only: tells two comments apart in lists.
    var localId = UUID()

    var id: UUID { localId }

    enum CodingKeys: String, CodingKey {
        case kind, version, name, quote, time, comment, images, at
        case attachmentId = "attachment_id", lineStart = "line_start", lineEnd = "line_end"
    }

    init(kind: String = "comment", attachmentId: String? = nil, version: AttachmentVersion? = nil, name: String? = nil, quote: String? = nil, lineStart: Int? = nil, lineEnd: Int? = nil, time: Double? = nil, comment: String, images: [AnnotationImage]? = nil, at: Double? = nil) {
        self.kind = kind; self.attachmentId = attachmentId; self.version = version; self.name = name; self.quote = quote
        self.lineStart = lineStart; self.lineEnd = lineEnd; self.time = time; self.comment = comment; self.images = images; self.at = at
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = c.lenient(.kind, "comment")
        attachmentId = c.lenient(.attachmentId)
        version = c.lenient(.version)
        name = c.lenient(.name)
        quote = c.lenient(.quote)
        lineStart = c.lenient(.lineStart)
        lineEnd = c.lenient(.lineEnd)
        time = c.lenient(.time)
        comment = c.lenient(.comment, "")
        images = c.lenient(.images)
        at = c.lenient(.at)
    }

    /// "line 4", "lines 4–9", "1:05", or "".
    var location: String {
        if let s = lineStart {
            if let e = lineEnd, e != s { return "lines \(s)–\(e)" }
            return "line \(s)"
        }
        if let t = time { return AttachmentKinds.videoTime(t) }
        return ""
    }

    /// The word the list heads it with (Comment, Mark-up, Moment).
    var label: String { kind == "pen" ? "Mark-up" : kind == "video" ? "Moment" : "Comment" }
}

// MARK: - Files pane

/// GET /api/sessions/{id}/tree: every file under the agent's folder, relative, "/"-separated.
struct FileTreeListing: Decodable, Hashable, Sendable {
    var root: String
    var git: Bool
    var paths: [String]
    var truncated: Bool
    init(root: String = "", git: Bool = false, paths: [String] = [], truncated: Bool = false) {
        self.root = root; self.git = git; self.paths = paths; self.truncated = truncated
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        root = c.lenient(AnyKey("root"), "")
        git = c.lenient(AnyKey("git"), false)
        paths = c.lenient(AnyKey("paths"), [])
        truncated = c.lenient(AnyKey("truncated"), false)
    }
}

/// git's status of a changed file (GET …/tree/status).
enum GitStatus: String, Decodable, Hashable, Sendable {
    case added, modified, deleted, renamed, untracked

    /// The one letter the row shows.
    var letter: String {
        switch self {
        case .added: "A"
        case .modified: "M"
        case .deleted: "D"
        case .renamed: "R"
        case .untracked: "U"
        }
    }
}

struct TreeStatusEntry: Decodable, Hashable, Sendable {
    var path: String
    var status: GitStatus?
    init(path: String, status: GitStatus?) { self.path = path; self.status = status }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        path = c.lenient(AnyKey("path"), "")
        status = c.lenient(AnyKey("status"))
    }
}

/// GET /api/sessions/{id}/tree/file: one file for the viewer.
struct TreeFile: Decodable, Hashable, Sendable {
    var path: String
    var size: Int
    /// text | image | binary | too_large | hidden.
    var kind: String
    var text: String?
    init(path: String, size: Int, kind: String, text: String? = nil) { self.path = path; self.size = size; self.kind = kind; self.text = text }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        path = c.lenient(AnyKey("path"), "")
        size = c.lenient(AnyKey("size"), 0)
        kind = c.lenient(AnyKey("kind"), "binary")
        text = c.lenient(AnyKey("text"))
    }
}
