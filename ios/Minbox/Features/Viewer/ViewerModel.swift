import Foundation
import Observation

// The attachment viewer's state (web/src/components/AttachmentViewer.tsx), kept in the Navigator, outside
// the views: an iPhone Duo folding mid-comment, or the viewer moving between the side pane and the full
// screen cover, finds the file, its version, the open panel and the comment being written where they were.
// Comments go into the reply's draft of the file's thread (DraftStore), as the web keeps them, and leave
// with the next reply that gathers that thread.

/// A comment being written: what it is on.
struct PendingComment: Identifiable, Hashable {
    var id = UUID()
    var kind = "comment"
    var quote: String
    var lineStart: Int?
    var lineEnd: Int?
    var time: Double?
    var images: [AnnotationImage] = []
    /// The whole block the quote came from: the sheet lets the person narrow the quote to words of it.
    var context: String?
}

@MainActor
@Observable
final class ViewerModel: Identifiable {
    let id = UUID()
    private(set) var attachmentId: String
    /// The conversation's files, in order (the n/N menu steps through them).
    var siblings: [MessageAttachment]
    /// The agent that sent it ("from api-server").
    var agentName: String
    /// The agent the conversation is with.
    var sessionId = ""
    /// Where comments go when the file's thread is unknown.
    var fallbackKey: String

    var detail: AttachmentDetail?
    var loadError: String?
    var version: AttachmentVersion = .current
    /// The Annotations panel shows.
    var notesShown = false
    var pending: PendingComment?

    // The renderers' own state (kept here so a fold keeps it).
    enum DocTool: String, Hashable { case select, comment }
    var docTool: DocTool = .select
    var linked: LinkedPage?
    enum HTMLMode: String, Hashable { case interact, annotate }
    var htmlMode: HTMLMode = .interact
    var lineAnchor: Int?
    var lineEnd: Int?
    var pretty = false
    var wrap = false
    var imageActual = false
    var markup = false

    /// Loaded bytes and views, by "id:version".
    private(set) var bytes: [String: Data] = [:]
    private(set) var views: [String: AttachmentView] = [:]
    private(set) var failures: [String: String] = [:]

    init(attachment: MessageAttachment, siblings: [MessageAttachment], agentName: String, fallbackKey: String) {
        attachmentId = attachment.id
        self.siblings = siblings.contains(where: { $0.id == attachment.id }) ? siblings : [attachment] + siblings
        self.agentName = agentName
        self.fallbackKey = fallbackKey
        detailStub = attachment
    }

    /// The attachment as the message carried it, until its detail loads.
    private(set) var detailStub: MessageAttachment

    var attachment: MessageAttachment { detail?.attachment ?? detailStub }
    var renderer: AttachmentKinds.Renderer { AttachmentKinds.renderer(attachment) }
    var index: Int { siblings.firstIndex { $0.id == attachmentId } ?? 0 }
    var draftKey: String { detail.map { $0.threadId.isEmpty ? fallbackKey : $0.threadId } ?? fallbackKey }
    var from: String { attachment.author == "user" ? "from you" : agentName.isEmpty ? "from the agent" : "from \(agentName)" }
    private var key: String { "\(attachmentId):\(version.rawValue)" }

    func load(_ service: MinboxService) async {
        loadError = nil
        let id = attachmentId
        do {
            let d = try await service.attachment(id: id)
            guard id == attachmentId else { return }
            detail = d
            version = d.openingVersion
        } catch {
            guard id == attachmentId else { return }
            loadError = error.localizedDescription
        }
    }

    /// Another file of the conversation.
    func show(_ a: MessageAttachment, service: MinboxService) {
        guard a.id != attachmentId else { return }
        attachmentId = a.id
        detailStub = a
        detail = nil
        pending = nil
        linked = nil
        lineAnchor = nil
        lineEnd = nil
        markup = false
        pretty = false
        Task { await load(service) }
    }

    func step(_ d: Int, service: MinboxService) {
        guard siblings.count > 1 else { return }
        show(siblings[(index + d + siblings.count) % siblings.count], service: service)
    }

    func setVersion(_ v: AttachmentVersion) {
        guard v != version else { return }
        version = v
        lineAnchor = nil
        lineEnd = nil
        linked = nil
    }

    // MARK: Bytes

    func data(_ service: MinboxService) async -> Data? {
        let k = key
        if let d = bytes[k] { return d }
        do {
            let d = try await service.attachmentRaw(id: attachmentId, version: version)
            bytes[k] = d
            failures[k] = nil
            return d
        } catch {
            failures[k] = error.localizedDescription
            return nil
        }
    }

    func view(_ service: MinboxService) async -> AttachmentView? {
        let k = key
        if let v = views[k] { return v }
        do {
            let v = try await service.attachmentView(id: attachmentId, version: version)
            views[k] = v
            failures[k] = nil
            return v
        } catch {
            failures[k] = error.localizedDescription
            return nil
        }
    }

    var failure: String? { failures[key] }

    /// The text of the version shown (the detail carries text files up to 16 MiB).
    var text: String { detail?.text(version) ?? "" }

    // MARK: Comments

    func annotations(_ drafts: DraftStore) -> [Annotation] {
        drafts.draft(draftKey).annotations.filter { $0.attachmentId == attachmentId }
    }

    func comment(_ p: PendingComment) {
        lineAnchor = nil
        lineEnd = nil
        notesShown = false
        pending = p
    }

    /// Saves the comment being written (the Annotations panel then shows it, as the web does on a wide screen).
    func save(_ p: PendingComment, comment: String, quote: String, drafts: DraftStore) {
        add(Annotation(kind: p.kind, quote: quote.isEmpty ? nil : quote, lineStart: p.lineStart, lineEnd: p.lineEnd, time: p.time, comment: comment, images: p.images.isEmpty ? nil : p.images), drafts: drafts)
        pending = nil
    }

    func add(_ a: Annotation, drafts: DraftStore) {
        var a = a
        a.attachmentId = attachmentId
        a.name = attachment.name
        a.version = version
        a.at = (Date().timeIntervalSince1970 * 1000).rounded()
        drafts.update(draftKey) { $0.annotations.append(a) }
    }

    func edit(_ a: Annotation, comment: String, drafts: DraftStore) {
        drafts.update(draftKey) { d in
            if let i = d.annotations.firstIndex(where: { $0.localId == a.localId }) { d.annotations[i].comment = comment }
        }
    }

    func remove(_ a: Annotation, drafts: DraftStore) {
        drafts.update(draftKey) { d in d.annotations.removeAll { $0.localId == a.localId } }
    }

    // MARK: Lines (the code view)

    /// A tap on a line: the first picks it, a second on another line makes a range, a tap on the only
    /// picked line clears it.
    func tapLine(_ n: Int) {
        if let a = lineAnchor {
            if lineEnd == nil || lineEnd == a {
                if n == a { lineAnchor = nil; lineEnd = nil } else { lineEnd = n }
            } else {
                lineAnchor = n
                lineEnd = n
            }
        } else {
            lineAnchor = n
            lineEnd = n
        }
    }

    var lineRange: ClosedRange<Int>? {
        guard let a = lineAnchor else { return nil }
        let b = lineEnd ?? a
        return min(a, b)...max(a, b)
    }
}
