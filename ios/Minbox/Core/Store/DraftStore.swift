import Foundation
import Observation

// The reply boxes' drafts, kept outside the views (web/src/lib/drafts.ts): the words, the files being
// attached and the reply help's answers, by box ("v3:agent:<id>", "v3:task:<id>"). A view rebuilt by a
// size change (an iPhone Duo folding, an iPad window resized, compact ↔ regular) finds its draft
// where it left it. The words also survive a relaunch (UserDefaults).

/// A file attached in a reply box.
struct ComposeFile: Identifiable, Hashable, Sendable {
    enum State: Hashable, Sendable { case uploading, done(uploadId: String), failed(String) }
    var id = UUID()
    var name: String
    var size: Int
    var isImage: Bool
    var thumbnail: Data?
    var state: State = .uploading

    var uploadId: String? {
        if case .done(let id) = state { return id }
        return nil
    }
}

struct ReplyDraft: Hashable, Sendable {
    var words = ""
    var files: [ComposeFile] = []
    /// The reply help's answers, by question.
    var help: [String: ReplyHelpAnswer] = [:]
    /// The reply help dismissed for this agent message.
    var helpDismissedFor: String?
    /// Comments on attached files (the viewer's), kept by the file's thread (web drafts.ts: by thread id)
    /// and sent with the next reply that gathers that thread.
    var annotations: [Annotation] = []
}

@MainActor
@Observable
final class DraftStore {
    private(set) var drafts: [String: ReplyDraft] = [:]
    @ObservationIgnored private let defaults: UserDefaults?
    private static let prefix = "minbox.draft."

    init(defaults: UserDefaults? = .standard) {
        self.defaults = defaults
    }

    func draft(_ key: String) -> ReplyDraft {
        if let d = drafts[key] { return d }
        var d = ReplyDraft()
        d.words = defaults?.string(forKey: Self.prefix + key) ?? ""
        if let data = defaults?.data(forKey: Self.annotationsPrefix + key), let list = try? JSONDecoder().decode([Annotation].self, from: data) {
            d.annotations = list
        }
        return d
    }

    func update(_ key: String, _ f: (inout ReplyDraft) -> Void) {
        var d = draft(key)
        f(&d)
        drafts[key] = d
        if d.words.isEmpty { defaults?.removeObject(forKey: Self.prefix + key) } else { defaults?.set(d.words, forKey: Self.prefix + key) }
        if d.annotations.isEmpty { defaults?.removeObject(forKey: Self.annotationsPrefix + key) } else if let data = try? JSONEncoder().encode(d.annotations) {
            defaults?.set(data, forKey: Self.annotationsPrefix + key)
        }
    }

    private static let annotationsPrefix = "minbox.annotations."

    /// The comments on files of these drafts (the reply box's own key and the threads it shows).
    func annotations(_ keys: [String]) -> [Annotation] {
        unique(keys).flatMap { draft($0).annotations }
    }

    /// Clears the comments of these drafts (sent, or removed with the chip's ×).
    func clearAnnotations(_ keys: [String]) {
        for k in unique(keys) where !draft(k).annotations.isEmpty { update(k) { $0.annotations = [] } }
    }

    private func unique(_ keys: [String]) -> [String] {
        var seen = Set<String>()
        return keys.filter { !$0.isEmpty && seen.insert($0).inserted }
    }

    /// After a send: the words, files and help answers go.
    func clear(_ key: String) {
        update(key) { d in
            d.words = ""
            d.files = []
            d.help = [:]
        }
    }
}
