import Foundation

// The Files pane's tree (web/src/components/FilesPane.tsx with @pierre/trees): the flat listing of
// GET /api/sessions/{id}/tree as folders and files, folders first then by name, a folder holding only
// one folder shown as one row ("src/internal"), git's status on the changed files and on the folders
// that hold them, and the filter (type to find by name; non-matches hidden).

struct FileNode: Identifiable, Hashable, Sendable {
    /// The path relative to the agent's folder; folders end in "/".
    var path: String
    /// What the row shows: the name, or "a/b" for a folder chain.
    var name: String
    var isDir: Bool
    var children: [FileNode]?
    var status: GitStatus?

    var id: String { path }
}

enum FileTree {
    /// The listing as a tree. `status`: git's status by path.
    static func build(_ paths: [String], status: [String: GitStatus] = [:]) -> [FileNode] {
        final class Dir {
            var dirs: [String: Dir] = [:]
            var files: Set<String> = []
        }
        let root = Dir()
        for raw in paths {
            let isDir = raw.hasSuffix("/")
            let parts = raw.split(separator: "/").map(String.init)
            guard !parts.isEmpty else { continue }
            var d = root
            for (i, p) in parts.enumerated() {
                let last = i == parts.count - 1
                if last && !isDir {
                    d.files.insert(p)
                } else {
                    if d.dirs[p] == nil { d.dirs[p] = Dir() }
                    d = d.dirs[p]!
                }
            }
        }
        // Folders that hold a changed file carry the strongest status below them (modified wins).
        func rollup(_ s: GitStatus?, _ t: GitStatus?) -> GitStatus? {
            guard let t else { return s }
            guard let s else { return t }
            return s == t ? s : .modified
        }
        func nodes(_ d: Dir, prefix: String) -> [FileNode] {
            var out: [FileNode] = []
            for name in d.dirs.keys.sorted(by: { $0.localizedStandardCompare($1) == .orderedAscending }) {
                var sub = d.dirs[name]!
                var label = name
                var path = prefix + name + "/"
                // A chain of folders that each hold only one folder reads as one row.
                while sub.files.isEmpty, sub.dirs.count == 1, let only = sub.dirs.first {
                    label += "/" + only.key
                    path += only.key + "/"
                    sub = only.value
                }
                let kids = nodes(sub, prefix: path)
                let st = kids.reduce(nil as GitStatus?) { rollup($0, $1.status) }
                out.append(FileNode(path: path, name: label, isDir: true, children: kids, status: st))
            }
            for f in d.files.sorted(by: { $0.localizedStandardCompare($1) == .orderedAscending }) {
                let p = prefix + f
                out.append(FileNode(path: p, name: f, isDir: false, children: nil, status: status[p]))
            }
            return out
        }
        return nodes(root, prefix: "")
    }

    /// Files whose name or path holds the words (case and accents ignored), in listing order.
    static func filter(_ paths: [String], _ query: String, status: [String: GitStatus] = [:], limit: Int = 500) -> [FileNode] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return [] }
        var out: [FileNode] = []
        for p in paths where !p.hasSuffix("/") {
            if p.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil {
                out.append(FileNode(path: p, name: (p as NSString).lastPathComponent, isDir: false, children: nil, status: status[p]))
                if out.count >= limit { break }
            }
        }
        return out
    }

    /// The agent's folder as the header shows it (~ for the home folder).
    static func displayRoot(_ cwd: String) -> String {
        cwd.replacingOccurrences(of: #"^/(Users|home)/[^/]+"#, with: "~", options: .regularExpression)
    }

    /// "4.1 KB" (the Files viewer's sizeLabel: 1024-based, one decimal).
    static func sizeLabel(_ n: Int) -> String {
        if n < 1024 { return "\(n) B" }
        if n < 1024 * 1024 { return String(format: "%.1f KB", Double(n) / 1024) }
        return String(format: "%.1f MB", Double(n) / 1024 / 1024)
    }

    /// "@path", or "@\"a path\"" when it has spaces (Mentions.tsx mentionOf).
    static func mention(_ path: String) -> String {
        path.rangeOfCharacter(from: .whitespacesAndNewlines) != nil ? "@\"\(path)\"" : "@\(path)"
    }

    /// The reply's words with the mention added at the end (insertFileMention).
    static func inserting(_ path: String, into words: String) -> String {
        let m = mention(path)
        if let last = words.last, !last.isWhitespace { return "\(words) \(m) " }
        return "\(words)\(m) "
    }
}
