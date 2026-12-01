import Foundation
import Observation

// An agent's Files pane (web/src/components/FilesPane.tsx): its folder as a tree from
// GET /api/sessions/{id}/tree with git's status, refreshed every 15 s while shown and when the agent's
// conversation moves, the filter, the open folders and the file open in it. Kept in the Navigator (outside
// the views) so a fold or a resize keeps the open folders and the file.

@MainActor
@Observable
final class FilesModel: Identifiable {
    let sessionId: String
    nonisolated var id: String { sessionId }

    var listing: FileTreeListing?
    var status: [String: GitStatus] = [:]
    var failed: String?
    var loading = false
    var query = ""
    var expanded: Set<String> = []
    /// The files opened, as a navigation path (the last one shows).
    var path: [String] = []
    private(set) var tree: [FileNode] = []
    private var pathsKey = ""

    nonisolated static let refreshEvery: Duration = .seconds(15)

    init(sessionId: String) { self.sessionId = sessionId }

    func load(_ service: MinboxService, manual: Bool = false) async {
        if manual { loading = true }
        defer { if manual { loading = false } }
        do {
            async let t = service.tree(sessionId: sessionId)
            async let st = service.treeStatus(sessionId: sessionId)
            let listing = try await t
            let entries = (try? await st) ?? []
            failed = nil
            var map: [String: GitStatus] = [:]
            for e in entries { if let s = e.status { map[e.path] = s } }
            let key = listing.paths.joined(separator: "\n")
            if key != pathsKey || map != status {
                pathsKey = key
                status = map
                tree = FileTree.build(listing.paths, status: map)
            }
            self.listing = listing
        } catch {
            failed = error.localizedDescription
        }
    }

    var matches: [FileNode] { FileTree.filter(listing?.paths ?? [], query, status: status) }

    func toggle(_ node: FileNode) {
        if expanded.contains(node.path) { expanded.remove(node.path) } else { expanded.insert(node.path) }
    }

    func open(_ path: String) {
        if path.hasSuffix("/") { return }
        self.path = [path]
    }
}
