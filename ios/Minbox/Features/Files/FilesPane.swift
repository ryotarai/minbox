import QuickLook
import SwiftUI

// An agent's Files pane (web/src/components/FilesPane.tsx): its folder as a tree, git's status on the
// changed files, search by name, a tap on a file shows it (text with line numbers, an image, or why
// not), and a file's menu: Open, Download (the share sheet), Insert @mention (into the agent's reply
// box), Copy path. Regular width: the side pane beside the stream; compact: a sheet.

struct FilesPaneView: View {
    let model: FilesModel
    var inPane = false
    var onClose: () -> Void

    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var phase

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.path) {
            list
                .navigationTitle("Files")
                .navigationBarTitleDisplayMode(.inline)
                .modifier(FilesSubtitle(text: FileTree.displayRoot(model.listing?.root ?? store.session(model.sessionId)?.cwd ?? "")))
                .searchable(text: $model.query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find a file by name")
                .toolbar {
                    ToolbarItem(placement: inPane ? .topBarTrailing : .cancellationAction) {
                        Button(action: onClose) { Label(inPane ? "Hide Files" : "Close", systemImage: "xmark") }
                            .accessibilityIdentifier("files-close")
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button { Task { await model.load(store.service, manual: true) } } label: { Label("Refresh", systemImage: "arrow.clockwise") }
                            .disabled(model.loading)
                            .accessibilityIdentifier("files-refresh")
                    }
                }
                .navigationDestination(for: String.self) { path in
                    TreeFileView(sessionId: model.sessionId, path: path)
                }
        }
        .task(id: model.sessionId) {
            // On open, every 15 s while shown and active, as the web's pane does.
            await model.load(store.service)
            while !Task.isCancelled {
                try? await Task.sleep(for: FilesModel.refreshEvery)
                if Task.isCancelled { break }
                if phase == .active { await model.load(store.service) }
            }
        }
        .onChange(of: store.conversationTick) { _, _ in
            // The agent wrote: its files may have changed.
            Task {
                try? await Task.sleep(for: .milliseconds(400))
                await model.load(store.service)
            }
        }
        .accessibilityIdentifier("files-pane")
    }

    @ViewBuilder private var list: some View {
        List {
            if let f = model.failed {
                Text(f).font(MBFont.rowSub).foregroundStyle(MB.danger).listRowBackground(Color.clear)
                    .accessibilityIdentifier("files-error")
            }
            if model.listing?.truncated == true {
                Text("Showing the first \((model.listing?.paths.count ?? 0).formatted()) files.").font(MBFont.meta).foregroundStyle(MB.subtle)
                    .listRowBackground(Color.clear)
            }
            if model.listing == nil && model.failed == nil {
                HStack { Spacer(); ProgressView(); Spacer() }.listRowBackground(Color.clear)
            } else if !model.query.trimmed.isEmpty {
                let found = model.matches
                if found.isEmpty {
                    Text("No file is named like that.").font(MBFont.rowSub).foregroundStyle(MB.subtle).listRowBackground(Color.clear)
                }
                ForEach(found) { n in FileRow(node: n, depth: 0, showPath: true, model: model) }
            } else if model.tree.isEmpty, model.listing != nil {
                Text("No files here.").font(MBFont.rowSub).foregroundStyle(MB.subtle).listRowBackground(Color.clear)
                    .accessibilityIdentifier("files-empty")
            } else {
                ForEach(visible(model.tree, depth: 0), id: \.node.id) { item in
                    FileRow(node: item.node, depth: item.depth, showPath: false, model: model)
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(MB.bg)
        .environment(\.defaultMinListRowHeight, 40)
    }

    /// The rows shown: each folder's children while it is open.
    private func visible(_ nodes: [FileNode], depth: Int) -> [(node: FileNode, depth: Int)] {
        var out: [(FileNode, Int)] = []
        for n in nodes {
            out.append((n, depth))
            if n.isDir, model.expanded.contains(n.path), let kids = n.children { out += visible(kids, depth: depth + 1) }
        }
        return out
    }
}

private struct FilesSubtitle: ViewModifier {
    let text: String
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) { content.navigationSubtitle(text) } else { content }
    }
}

private struct FileRow: View {
    let node: FileNode
    let depth: Int
    let showPath: Bool
    let model: FilesModel
    @Environment(AppStore.self) private var store

    var body: some View {
        Button {
            if node.isDir { withAnimation(.snappy(duration: 0.2)) { model.toggle(node) } } else { model.open(node.path) }
        } label: {
            HStack(spacing: 8) {
                if node.isDir {
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(MB.faint)
                        .rotationEffect(.degrees(model.expanded.contains(node.path) ? 90 : 0))
                        .frame(width: 12)
                        .accessibilityHidden(true)
                } else {
                    Color.clear.frame(width: 12).accessibilityHidden(true)
                }
                Image(systemName: node.isDir ? "folder" : AttachmentKinds.fileSymbol(node.name))
                    .font(.footnote)
                    .foregroundStyle(node.isDir ? MB.subtle : MB.fg2)
                    .frame(width: 18)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(node.name).font(MBFont.rowSub).foregroundStyle(node.status == .deleted ? MB.subtle : MB.fg).lineLimit(1).truncationMode(.middle)
                        .strikethrough(node.status == .deleted)
                    if showPath, node.path.contains("/") {
                        Text((node.path as NSString).deletingLastPathComponent).font(MBFont.meta).foregroundStyle(MB.subtle).lineLimit(1).truncationMode(.head)
                    }
                }
                Spacer(minLength: 4)
                if let s = node.status {
                    Text(node.isDir ? "•" : s.letter)
                        .font(MBFont.meta.weight(.semibold).monospaced())
                        .foregroundStyle(color(s))
                        .accessibilityHidden(true)
                }
            }
            .padding(.leading, CGFloat(depth) * 14)
            .frame(minHeight: 40)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 0, leading: 14, bottom: 0, trailing: 14))
        .accessibilityLabel(node.isDir ? "\(node.name), folder" : node.name)
        .accessibilityValue([node.status.map(\.rawValue) ?? "", node.isDir ? (model.expanded.contains(node.path) ? "open" : "closed") : ""].filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityIdentifier("files-row")
        .contextMenu {
            if !node.isDir {
                Button { model.open(node.path) } label: { Label("Open", systemImage: "doc.text.magnifyingglass") }
                ShareLink(item: SharedTreeFile(sessionId: model.sessionId, path: node.path, service: store.service), preview: SharePreview(node.name)) {
                    Label("Download", systemImage: "square.and.arrow.down")
                }
            }
            Button { mention(node.path) } label: { Label("Insert @mention", systemImage: "at") }
            Button {
                UIPasteboard.general.string = node.path
                store.showToast("Copied the path")
            } label: { Label("Copy Path", systemImage: "doc.on.clipboard") }
        }
    }

    private func color(_ s: GitStatus) -> Color {
        switch s {
        case .added, .untracked: MB.ok
        case .modified: MB.wait
        case .renamed: MB.work
        case .deleted: MB.danger
        }
    }

    private func mention(_ path: String) { FilesMention.insert(path, session: model.sessionId, store: store) }
}

enum FilesMention {
    /// Writes "@path " at the end of the agent's reply box (insertFileMention).
    @MainActor static func insert(_ path: String, session: String, store: AppStore) {
        let key = "v3:agent:" + session
        store.drafts.update(key) { $0.words = FileTree.inserting(path, into: $0.words) }
        store.showToast("Added \(FileTree.mention(path)) to the reply")
    }
}

/// A file of the agent's folder to share or save: its bytes fetched when shared (…/tree/raw?download=1).
struct SharedTreeFile: Transferable {
    let sessionId: String
    let path: String
    let service: MinboxService

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .data) { f in
            let data = try await f.service.treeRaw(sessionId: f.sessionId, path: f.path, download: true)
            return SentTransferredFile(try TempFiles.write(data, name: (f.path as NSString).lastPathComponent, folder: "tree/\(abs(f.path.hashValue))"))
        }
        .suggestedFileName { ($0.path as NSString).lastPathComponent }
    }
}

/// One file of the folder (FileViewer): text with line numbers (wrap, copy), an image, or why not.
struct TreeFileView: View {
    let sessionId: String
    let path: String
    @Environment(AppStore.self) private var store
    @State private var file: TreeFile?
    @State private var image: UIImage?
    @State private var error: String?
    @State private var actual = false
    @AppStorage("minbox.filesWrap") private var wrapPref = -1

    var body: some View {
        let name = (path as NSString).lastPathComponent
        let lines = AttachmentKinds.lines(file?.text ?? "")
        let wrap = wrapPref == -1 ? lines.contains { $0.count > 1000 } : wrapPref == 1
        Group {
            if let error { note(error) }
            else if let f = file {
                switch f.kind {
                case "text": CodeLinesView(lines: lines, wrap: wrap)
                case "image":
                    if let image { ZoomableImage(image: image, actual: $actual).background(MB.sunken).accessibilityIdentifier("file-viewer-image") }
                    else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
                case "too_large": note("Too large to show here (\(FileTree.sizeLabel(f.size))).")
                case "hidden": note(".env files are not shown (they hold secrets).")
                default: note("A binary file (\(FileTree.sizeLabel(f.size))): nothing to show.")
                }
            } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(MB.bg)
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
        .modifier(FilesSubtitle(text: [((path as NSString).deletingLastPathComponent), file.map { FileTree.sizeLabel($0.size) } ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")))
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { FilesMention.insert(path, session: sessionId, store: store) } label: { Label("Insert @mention", systemImage: "at") }
                    .accessibilityIdentifier("file-viewer-mention")
            }
            if file?.kind == "text" {
                ToolbarItem(placement: .primaryAction) {
                    Button { wrapPref = wrap ? 0 : 1 } label: { Label(wrap ? "Don't Wrap Lines" : "Wrap Lines", systemImage: "text.word.spacing") }
                        .accessibilityValue(wrap ? "On" : "Off")
                }
                ToolbarItem(placement: .primaryAction) {
                    Button {
                        UIPasteboard.general.string = file?.text ?? ""
                        store.showToast("Copied the contents")
                    } label: { Label("Copy Contents", systemImage: "doc.on.doc") }
                }
            }
            if let f = file, f.kind != "hidden" {
                ToolbarItem(placement: .primaryAction) {
                    ShareLink(item: SharedTreeFile(sessionId: sessionId, path: path, service: store.service), preview: SharePreview(name)) {
                        Label("Download", systemImage: "square.and.arrow.down")
                    }
                }
            }
        }
        .task(id: path) {
            do {
                let f = try await store.service.treeFile(sessionId: sessionId, path: path)
                file = f
                if f.kind == "image", let d = try? await store.service.treeRaw(sessionId: sessionId, path: path, download: false) { image = UIImage(data: d) }
            } catch { self.error = error.localizedDescription }
        }
        .accessibilityIdentifier("file-viewer")
    }

    private func note(_ s: String) -> some View {
        Text(s).font(MBFont.rowSub).foregroundStyle(MB.subtle).padding(16).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .accessibilityIdentifier("file-viewer-note")
    }
}
