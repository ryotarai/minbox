import AVKit
import QuickLook
import SwiftUI
import UniformTypeIdentifiers

// The attachment viewer (web/src/components/AttachmentViewer.tsx): an attached file in its own viewer,
// with comments that go back in the reply. Regular width: a side pane beside the conversation (the split
// view's inspector column, as the web's right pane) with Full screen; compact width: a full-screen cover.
// The header is the system toolbar (every item a Label, so the iPhone Duo's side rail can show it):
// Close, the file's name and who sent it, the conversation's files (n/N), the version (now / as sent),
// Annotations with their count, Open in (the share sheet: Save to Files, other apps), and More.

struct AttachmentViewerScreen: View {
    let model: ViewerModel
    /// In the side pane (regular width), not covering the screen.
    var inPane = false
    var onClose: () -> Void

    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        @Bindable var model = model
        let annotations = model.annotations(store.drafts)
        VStack(spacing: 0) {
            if inPane { paneHeader }
            VersionLine(model: model)
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                // The Annotations panel hangs from the file's top corner under its tool row (from the bar's
                // button it covered the name, the version line and the tools); a sheet on a compact width.
                .overlay(alignment: .topTrailing) {
                    Color.clear
                        .frame(width: 1, height: 1)
                        .padding(.top, 50)
                        .padding(.trailing, 24)
                        .popover(isPresented: $model.notesShown, arrowEdge: .top) {
                            AnnotationsPanel(model: model)
                                .environment(store)
                                .frame(idealWidth: 340, idealHeight: 420)
                                .presentationCompactAdaptation(.sheet)
                                .presentationDetents([.medium, .large])
                        }
                        .accessibilityHidden(true)
                }
        }
        .background(MB.bg)
        // Everything stays in the pane: a long line, a picked line's tint or a scrolled tool row never
        // runs under the window's side safe area (the iPhone Duo's toolbar rail beside the camera). Only
        // the sides: the content still runs under the home indicator.
        .clipShape(SidesClip())
        .modifier(TitleModifier(title: model.attachment.name, subtitle: subtitle, on: !inPane))
        .toolbar {
            // In the side pane the bar is shared with the conversation's: Close goes last, beside the file's items.
            if !inPane {
                ToolbarItem(placement: .cancellationAction) { closeButton }
            }
            if model.siblings.count > 1 {
                // A menu in the bar (on the iPhone Duo's side rail too): the files, Previous and Next.
                ToolbarItem(placement: .topBarTrailing) { filesMenu }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { model.notesShown.toggle() } label: {
                    Label(annotations.isEmpty ? "Annotations" : "Annotations, \(annotations.count)", systemImage: annotations.isEmpty ? "text.bubble" : "text.bubble.fill")
                }
                .badge(annotations.count)
                .accessibilityIdentifier("annotations-toggle")
                .accessibilityValue(model.notesShown ? "Shown" : "Hidden")
            }
            // Below 700 pt the bar shares its row with the status bar's clock: Open In goes in More so the
            // file's name keeps its room.
            if !narrow {
                ToolbarItem(placement: .topBarTrailing) { OpenInButton(model: model) }
            }
            ToolbarItem(placement: .topBarTrailing) { moreMenu }
            if inPane {
                ToolbarItem(placement: .topBarTrailing) { closeButton }
            }
        }
        .sheet(item: $model.pending) { p in
            CommentSheet(pending: p, model: model)
                .environment(store)
        }
        .task(id: model.attachmentId) {
            if model.detail == nil { await model.load(store.service) }
        }
        .onChange(of: store.sessions.count, initial: true) { _, _ in
            if let n = store.session(model.sessionId)?.displayName, !n.isEmpty, n != model.agentName { model.agentName = n }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("attachment-viewer")
    }

    private var closeButton: some View {
        Button(action: onClose) { Label("Close", systemImage: "xmark") }
            .accessibilityIdentifier("close-file")
    }

    /// The pane's own head: the file's name and who sent it (the bar above belongs to the conversation).
    private var paneHeader: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(model.attachment.name).font(MBFont.cardTitle).foregroundStyle(MB.fg).lineLimit(1).truncationMode(.middle)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("viewer-file-name")
            Text(subtitle).font(MBFont.meta).foregroundStyle(MB.subtle).lineLimit(1)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MB.surface)
        .overlay(alignment: .bottom) { Rectangle().fill(MB.line).frame(height: 1) }
    }

    private var subtitle: String {
        var parts = [model.from]
        if let d = model.detail { parts.append(AttachmentKinds.sizeLine(d.attachment)) }
        return parts.joined(separator: " · ")
    }

    // MARK: Body

    @ViewBuilder private var content: some View {
        if let e = model.loadError, model.detail == nil {
            ContentUnavailableView {
                Label("Could not open the file", systemImage: "exclamationmark.triangle")
            } description: {
                Text(e)
            } actions: {
                Button("Try Again") { Task { await model.load(store.service) } }
            }
        } else if model.detail == nil {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            switch model.renderer {
            case .doc: DocRenderer(model: model)
            case .code: CodeRenderer(model: model)
            case .diagram: CodeRenderer(model: model, diagram: true)
            case .html: HTMLRenderer(model: model)
            case .image: ImageRenderer(model: model)
            case .video: VideoRenderer(model: model)
            case .pdf: PDFRenderer(model: model)
            case .download: DownloadCard(model: model)
            }
        }
    }

    // MARK: Toolbar pieces

    private var filesMenu: some View {
        Menu {
            Section("Files in this conversation") {
                ForEach(Array(model.siblings.enumerated()), id: \.element.id) { i, a in
                    Button {
                        model.show(a, service: store.service)
                    } label: {
                        Label("\(a.name) (\(i + 1) of \(model.siblings.count))", systemImage: a.id == model.attachmentId ? "checkmark" : a.symbol)
                    }
                }
            }
            Divider()
            Button { model.step(-1, service: store.service) } label: { Label("Previous File", systemImage: "chevron.up") }
                .keyboardShortcut(.leftArrow, modifiers: [])
            Button { model.step(1, service: store.service) } label: { Label("Next File", systemImage: "chevron.down") }
                .keyboardShortcut(.rightArrow, modifiers: [])
        } label: {
            Label("File \(model.index + 1) of \(model.siblings.count)", systemImage: "doc.on.doc")
        }
        .accessibilityLabel("File \(model.index + 1) of \(model.siblings.count)")
        .accessibilityIdentifier("viewer-files")
    }

    /// A window under 700 pt (a phone, an unfolded iPhone Duo in portrait) covered by the viewer.
    private var narrow: Bool { !inPane && nav.fullWidth > 0 && nav.fullWidth < Navigator.sidebarRoom }

    private var moreMenu: some View {
        Menu {
            if narrow { OpenInButton(model: model) }
            if let d = model.detail, d.changed || d.unavailable {
                Picker("Version", selection: Binding(get: { model.version }, set: { model.setVersion($0) })) {
                    Label("As sent\(d.attachment.createdAt.map { " at \(hm($0))" } ?? "") (1 of 2)", systemImage: "paperplane").tag(AttachmentVersion.sent)
                    Label("As it is now\(d.modifiedAt.map { ", edited \(hm($0))" } ?? "") (2 of 2)", systemImage: "clock").tag(AttachmentVersion.current)
                        .disabled(d.unavailable)
                }
                .pickerStyle(.inline)
            }
            if nav.regular {
                Button {
                    nav.viewerFull.toggle()
                } label: {
                    Label(nav.viewerFull ? "Exit Full Screen" : "Full Screen", systemImage: nav.viewerFull ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
                }
                .accessibilityIdentifier("fullscreen")
            }
            Button {
                UIPasteboard.general.string = model.detail?.path ?? model.attachment.path
                store.showToast("Copied the path")
            } label: { Label("Copy Path", systemImage: "doc.on.clipboard") }
            if !model.text.isEmpty {
                Button {
                    UIPasteboard.general.string = model.text
                    store.showToast("Copied the file")
                } label: { Label("Copy File", systemImage: "doc.on.doc") }
            }
        } label: {
            Label(versionLabel, systemImage: "ellipsis.circle")
        }
        .accessibilityIdentifier("viewer-more")
    }

    private var versionLabel: String {
        guard let d = model.detail, d.changed || d.unavailable else { return "More" }
        return model.version == .sent ? "More, version 1 of 2 (as sent)" : "More, version 2 of 2 (now)"
    }
}

/// A clip at a view's left and right edges only (its top and bottom stay open).
struct SidesClip: Shape {
    func path(in rect: CGRect) -> Path {
        Path(CGRect(x: rect.minX, y: rect.minY - 4000, width: rect.width, height: rect.height + 8000))
    }
}

// MARK: - Header pieces

private struct TitleModifier: ViewModifier {
    let title: String
    let subtitle: String
    let on: Bool
    func body(content: Content) -> some View {
        if !on {
            content
        } else if #available(iOS 26.0, *) {
            content.navigationTitle(title).navigationBarTitleDisplayMode(.inline).navigationSubtitle(subtitle)
        } else {
            content.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        }
    }
}

/// "Changed since … sent it", "The version … sent", "No longer on disk…" with the way to the other version
/// (VersionLine).
private struct VersionLine: View {
    let model: ViewerModel

    var body: some View {
        if let d = model.detail {
            let sender = d.attachment.author == "user" ? "you" : model.agentName.isEmpty ? "the agent" : model.agentName
            let sentAt = d.attachment.createdAt.map(hm) ?? ""
            if d.unavailable {
                line(icon: "exclamationmark.circle", text: "\(d.unavailableMessage) This is the version \(sender) sent\(sentAt.isEmpty ? "" : " at \(sentAt)").", action: nil)
            } else if model.version == .sent && d.changed {
                line(icon: "info.circle", text: "The version \(sender) sent\(sentAt.isEmpty ? "" : " at \(sentAt)").", action: ("Open the file as it is now", { model.setVersion(.current) }))
            } else if d.changed {
                line(icon: "info.circle", text: "Changed since \(sender) sent it\(sentAt.isEmpty ? "" : " at \(sentAt)").\(d.modifiedAt.map { " Edited \(hm($0))." } ?? "")",
                     action: (d.attachment.author == "user" ? "Open the version you sent" : "Open the version it sent", { model.setVersion(.sent) }))
            }
        }
    }

    private func line(icon: String, text: String, action: (String, () -> Void)?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: icon).foregroundStyle(MB.wait).accessibilityHidden(true)
                Text(text).font(MBFont.rowSub).foregroundStyle(MB.fg2).fixedSize(horizontal: false, vertical: true)
            }
            if let action {
                Button(action.0, action: action.1)
                    .buttonStyle(LinkActionStyle())
                    .padding(.leading, 24)
                    .accessibilityIdentifier("version-switch")
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MB.wait.opacity(0.08))
        .overlay(alignment: .bottom) { Rectangle().fill(MB.wait.opacity(0.25)).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("changed-banner")
    }
}

/// Open in…: the share sheet with the file (Save to Files, AirDrop, other apps), its bytes fetched when
/// the person picks a destination (GET …/download?v=).
private struct OpenInButton: View {
    let model: ViewerModel
    @Environment(AppStore.self) private var store

    var body: some View {
        let file = SharedAttachment(id: model.attachmentId, name: model.attachment.name, version: model.version, service: store.service)
        ShareLink(item: file, preview: SharePreview(model.attachment.name, image: Image(systemName: model.attachment.symbol))) {
            Label("Open In…", systemImage: "square.and.arrow.up")
        }
        .accessibilityIdentifier("open-in")
    }
}

/// An attachment as a shareable file: downloaded into a temporary folder when it is shared.
struct SharedAttachment: Transferable {
    let id: String
    let name: String
    let version: AttachmentVersion
    let service: MinboxService

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(exportedContentType: .data) { a in
            let data = try await a.service.attachmentDownload(id: a.id, version: a.version)
            return SentTransferredFile(try TempFiles.write(data, name: a.name, folder: "share/\(a.id)-\(a.version.rawValue)"))
        }
        .suggestedFileName { $0.name }
    }
}

enum TempFiles {
    /// Writes bytes under the app's temporary folder; the file's URL.
    static func write(_ data: Data, name: String, folder: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("mbx-files/\(folder)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let safe = (name as NSString).lastPathComponent
        let url = dir.appendingPathComponent(safe.isEmpty ? "file" : safe)
        try data.write(to: url, options: .atomic)
        return url
    }
}

// MARK: - Renderers

/// A label in the viewer's control row: icon and title, tight.
private struct CompactLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 6) {
            configuration.icon
            configuration.title
        }
    }
}

/// The tool switch above a document: Select (read and copy) or Comment (tap a block to comment).
private struct ToolBar<Trailing: View>: View {
    let hint: String
    @ViewBuilder var trailing: () -> Trailing

    var body: some View {
        // The controls keep their size; the hint shows only where it fits beside them.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                HStack(spacing: 8) { trailing() }.fixedSize()
                Text(hint).font(MBFont.meta).foregroundStyle(MB.subtle).lineLimit(2).frame(minWidth: 140, alignment: .leading)
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                HStack(spacing: 8) { trailing() }.fixedSize()
                Spacer(minLength: 0)
            }
            // A narrow pane: the buttons as their icons (the words stay their accessibility labels).
            HStack(spacing: 8) {
                HStack(spacing: 8) { trailing() }.labelStyle(.iconOnly).fixedSize()
                Spacer(minLength: 0)
            }
            ScrollView(.horizontal) {
                HStack(spacing: 8) { trailing() }.fixedSize()
            }
            .scrollIndicators(.hidden)
        }
        .labelStyle(CompactLabelStyle())
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MB.surface)
        .overlay(alignment: .bottom) { Rectangle().fill(MB.line).frame(height: 1) }
    }
}

/// Markdown and plain text, drawn by the stream's own Markdown renderer, full width (DocView). Comment:
/// a tap on a paragraph, heading, item, row or block comments on it (the sheet narrows it to words).
private struct DocRenderer: View {
    @Bindable var model: ViewerModel
    @Environment(AppStore.self) private var store

    var body: some View {
        let annotations = model.annotations(store.drafts)
        let source = model.linked?.text ?? model.text
        let plain = model.attachment.name.lowercased().hasSuffix(".txt")
        let blocks = Markdown.parse(plain ? source : AttachmentKinds.stripFrontmatter(source))
        let quotes = model.linked == nil ? annotations.compactMap { $0.quote?.components(separatedBy: "\n").first?.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty } : []
        VStack(spacing: 0) {
            ToolBar(hint: model.linked != nil ? "" : model.docTool == .select ? "Switch to Comment, then tap a paragraph." : "Tap a paragraph, item or row to comment on it.") {
                Picker("Tool", selection: $model.docTool) {
                    Label("Select", systemImage: "character.cursor.ibeam").tag(ViewerModel.DocTool.select)
                    Label("Comment", systemImage: "text.bubble").tag(ViewerModel.DocTool.comment)
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .disabled(model.linked != nil)
                .accessibilityIdentifier("doc-tool")
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let l = model.linked {
                        HStack(spacing: 8) {
                            Button("Back to \(model.attachment.name)") { model.linked = nil }.buttonStyle(LinkActionStyle())
                            Text("\(l.name) is not attached, so comments are off.").font(MBFont.meta).foregroundStyle(MB.subtle)
                        }
                        .padding(10)
                        .background(MB.raised, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                    }
                    ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in
                        block(b, quotes: quotes)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 18)
                .frame(maxWidth: 820, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .accessibilityIdentifier("doc")
        }
        .environment(\.mdImageLoader, imageLoader)
        .environment(\.openURL, OpenURLAction { url in
            let href = url.scheme == nil ? url.relativeString : url.absoluteString
            if AttachmentKinds.isLinkedPage(href) {
                let id = model.attachmentId, service = store.service
                Task {
                    do { model.linked = try await service.linkedPage(id: id, path: href) } catch { store.showToast("That page is not available") }
                }
                return .handled
            }
            return .systemAction
        })
    }

    private var imageLoader: @Sendable (String) async -> UIImage? {
        let service = store.service, id = model.attachmentId, v = model.version
        return { src in
            if let u = URL(string: src), u.scheme == "https" || u.scheme == "http" {
                guard let (d, _) = try? await URLSession.shared.data(from: u) else { return nil }
                return UIImage(data: d)
            }
            guard AttachmentKinds.isLocalImage(src), let d = try? await service.markdownImage(id: id, path: src, version: v) else { return nil }
            return UIImage(data: d)
        }
    }

    @ViewBuilder private func block(_ b: MDBlock, quotes: [String]) -> some View {
        let text = b.plainText
        let commented = quotes.contains { text.contains($0) }
        let commenting = model.docTool == .comment && model.linked == nil
        MarkdownView(blocks: [b], font: .body)
            .padding(.horizontal, commenting || commented ? 6 : 0)
            .padding(.vertical, commenting || commented ? 3 : 0)
            .background {
                if commented {
                    RoundedRectangle(cornerRadius: 6, style: .continuous).fill(MB.wait.opacity(0.1))
                } else if commenting {
                    RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(MB.line, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                }
            }
            .overlay(alignment: .topTrailing) {
                if commented {
                    Image(systemName: "text.bubble.fill").font(.caption2).foregroundStyle(MB.wait).padding(4).accessibilityLabel("Commented")
                }
            }
            .contentShape(Rectangle())
            .allowsHitTesting(true)
            .onTapGesture {
                guard commenting, !text.isEmpty else { return }
                model.comment(PendingComment(quote: String(text.prefix(300)), context: text))
            }
            .accessibilityAction(named: "Comment on this") {
                guard model.linked == nil, !text.isEmpty else { return }
                model.comment(PendingComment(quote: String(text.prefix(300)), context: text))
            }
    }
}

/// Code and data files: line numbers, sideways scrolling (or wrapped), a tap on lines to comment on
/// them (CodeView). A Mermaid or Graphviz file shows its source the same way.
private struct CodeRenderer: View {
    @Bindable var model: ViewerModel
    var diagram = false
    @Environment(AppStore.self) private var store

    var body: some View {
        let json = AttachmentKinds.isJSON(model.attachment.name)
        let pretty = json && model.pretty ? AttachmentKinds.prettyJSON(model.text) : nil
        let lines = AttachmentKinds.lines(pretty ?? model.text)
        let fileLines = AttachmentKinds.lines(model.text)
        let annotations = model.annotations(store.drafts)
        VStack(spacing: 0) {
            ToolBar(hint: pretty != nil ? "Pretty shows the JSON indented; turn it off to comment on the file's own lines." : "Tap a line, then another, to comment on them.") {
                if json {
                    Toggle(isOn: $model.pretty) { Label("Pretty", systemImage: "curlybraces") }
                        .toggleStyle(.button)
                        .accessibilityIdentifier("json-pretty")
                }
                Toggle(isOn: $model.wrap) { Label("Wrap", systemImage: "text.word.spacing") }
                    .toggleStyle(.button)
                    .labelStyle(.iconOnly)
                    .accessibilityLabel("Wrap lines")
            }
            if diagram {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "point.3.connected.trianglepath.dotted").foregroundStyle(MB.subtle).accessibilityHidden(true)
                    Text("The app shows the diagram's source; the web app draws it.").font(MBFont.meta).foregroundStyle(MB.subtle)
                }
                .padding(.horizontal, 16).padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityIdentifier("diagram-note")
            }
            CodeLinesView(lines: lines, wrap: model.wrap, commented: pretty == nil ? AttachmentKinds.commentedLines(annotations) : [], selected: pretty == nil ? model.lineRange : nil,
                          onTapLine: pretty == nil ? { model.tapLine($0) } : nil)
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if let r = model.lineRange, pretty == nil {
                        LineBar(range: r, clear: { model.lineAnchor = nil; model.lineEnd = nil }) {
                            let q = AttachmentKinds.lineQuote(fileLines, r.lowerBound, r.upperBound)
                            model.comment(PendingComment(kind: diagram ? "diagram" : "comment", quote: q.quote, lineStart: q.start, lineEnd: q.end))
                        }
                    }
                }
        }
    }
}

/// "Lines 4–9 · Clear · Comment" under the code while lines are picked.
private struct LineBar: View {
    let range: ClosedRange<Int>
    let clear: () -> Void
    let comment: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            Text(range.count == 1 ? "Line \(range.lowerBound)" : "Lines \(range.lowerBound)–\(range.upperBound)")
                .font(MBFont.rowSub.weight(.semibold).monospacedDigit())
                .foregroundStyle(MB.fg)
            Spacer(minLength: 0)
            Button("Clear", action: clear).buttonStyle(SecondaryButtonStyle())
            Button(action: comment) { Label("Comment", systemImage: "text.bubble") }
                .buttonStyle(PrimaryButtonStyle())
                .accessibilityIdentifier("comment-lines")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(MB.surface)
        .overlay(alignment: .top) { Rectangle().fill(MB.line).frame(height: 1) }
    }
}

/// An HTML page with the web's Interact / Annotate switch (HtmlView).
private struct HTMLRenderer: View {
    @Bindable var model: ViewerModel
    @Environment(AppStore.self) private var store
    @State private var doc: String?
    @State private var failed: String?

    var body: some View {
        VStack(spacing: 0) {
            ToolBar(hint: model.htmlMode == .interact ? "The page works as it would in a browser." : "Tap an element to comment on it.") {
                Picker("Mode", selection: $model.htmlMode) {
                    Text("Interact").tag(ViewerModel.HTMLMode.interact)
                    Label("Annotate", systemImage: "text.bubble").tag(ViewerModel.HTMLMode.annotate)
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityIdentifier("html-mode")
            }
            if let doc {
                HTMLPageView(html: doc, baseURL: store.service.pageBaseURL, annotate: model.htmlMode == .annotate) { tag, text in
                    model.comment(PendingComment(kind: "element", quote: text.isEmpty ? "<\(tag)>" : "\(tag): \(text)"))
                }
                // Under the home indicator like the other viewers (the page's scroll view keeps its end above it).
                .ignoresSafeArea(.container, edges: .bottom)
            } else if let failed {
                ContentUnavailableView("Could not load the page", systemImage: "globe", description: Text(failed))
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: "\(model.attachmentId):\(model.version.rawValue)") {
            doc = nil
            failed = nil
            if let v = await model.view(store.service) { doc = v.html ?? v.text } else { failed = model.failure ?? "" }
        }
    }
}

/// An image: fits, zooms and pans; Comment on it, or Mark up (pen, arrow, circle) and send the drawn
/// image with the comment (ImageView).
private struct ImageRenderer: View {
    @Bindable var model: ViewerModel
    @Environment(AppStore.self) private var store
    @State private var image: UIImage?

    var body: some View {
        VStack(spacing: 0) {
            ToolBar(hint: AttachmentKinds.sizeLine(model.attachment)) {
                if !model.markup {
                    Picker("Zoom", selection: $model.imageActual) {
                        Text("Fit").tag(false)
                        Text("Actual Size").tag(true)
                    }
                    .pickerStyle(.segmented)
                    .fixedSize()
                    Button { model.comment(PendingComment(quote: model.attachment.name)) } label: { Label("Comment", systemImage: "text.bubble") }
                        .buttonStyle(SecondaryButtonStyle())
                        .accessibilityIdentifier("image-comment")
                }
                Button { model.markup.toggle() } label: { Label(model.markup ? "Stop Marking Up" : "Mark Up", systemImage: "pencil.tip.crop.circle") }
                    .buttonStyle(SecondaryButtonStyle())
                    .accessibilityIdentifier("image-markup")
            }
            if let image {
                if model.markup {
                    MarkupCanvas(image: image, name: model.attachment.name) { annotation in
                        model.add(annotation, drafts: store.drafts)
                        model.markup = false
                        model.notesShown = true
                        store.showToast("Added the marked-up image as a comment")
                    }
                } else {
                    ZoomableImage(image: image, actual: $model.imageActual)
                        .background(MB.sunken)
                        .accessibilityLabel(model.attachment.name)
                        .accessibilityIdentifier("image-view")
                }
            } else if let f = model.failure {
                ContentUnavailableView("Could not load the image", systemImage: "photo", description: Text(f))
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .task(id: "\(model.attachmentId):\(model.version.rawValue)") {
            image = nil
            if let d = await model.data(store.service) { image = UIImage(data: d) }
        }
    }
}

/// A PDF, drawn by PDFKit (the web offers it as a download).
private struct PDFRenderer: View {
    let model: ViewerModel
    @Environment(AppStore.self) private var store
    @State private var data: Data?

    var body: some View {
        Group {
            // Under the home indicator like the other viewers (PDFKit's scroll view keeps its end above it).
            if let data { PDFKitView(data: data).ignoresSafeArea(.container, edges: .bottom) }
            else if let f = model.failure { ContentUnavailableView("Could not load the PDF", systemImage: "doc.richtext", description: Text(f)) }
            else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .task(id: "\(model.attachmentId):\(model.version.rawValue)") {
            data = nil
            data = await model.data(store.service)
        }
    }
}

/// A video, played with AVKit from the server (the device cookie goes with it); Comment at this moment
/// takes the time and the frame (VideoView).
private struct VideoRenderer: View {
    let model: ViewerModel
    @Environment(AppStore.self) private var store
    @State private var player: AVPlayer?
    @State private var busy = false

    var body: some View {
        VStack(spacing: 0) {
            ToolBar(hint: AttachmentKinds.sizeLine(model.attachment)) {
                Button { Task { await commentHere() } } label: { Label("Comment at This Moment", systemImage: "text.bubble") }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(player == nil || busy)
            }
            if let player {
                VideoPlayer(player: player).background(.black)
            } else {
                ContentUnavailableView("Video", systemImage: "film", description: Text("Playing video needs the server; use Open In to save it."))
            }
        }
        .task(id: "\(model.attachmentId):\(model.version.rawValue)") {
            guard let live = store.service as? LiveMinboxService else { return }
            let url = live.client.url("/api/attachments/\(LiveMinboxService.path(model.attachmentId))/raw", query: ["v": model.version.rawValue])
            let cookies = live.client.cookies.cookies(for: url) ?? []
            player = AVPlayer(playerItem: AVPlayerItem(asset: AVURLAsset(url: url, options: [AVURLAssetHTTPCookiesKey: cookies])))
        }
    }

    private func commentHere() async {
        guard let player, let asset = player.currentItem?.asset else { return }
        busy = true
        defer { busy = false }
        player.pause()
        let t = player.currentTime()
        let seconds = (t.seconds * 1000).rounded() / 1000
        var images: [AnnotationImage] = []
        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.requestedTimeToleranceBefore = .zero
        gen.requestedTimeToleranceAfter = .zero
        let stem = (model.attachment.name as NSString).deletingPathExtension
        if let cg = try? await gen.image(at: t).image, let png = UIImage(cgImage: cg).pngData(),
           let up = try? await store.service.uploadMarkup(png, mime: "image/png") {
            images = [AnnotationImage(path: up.path, name: "\(stem) at \(AttachmentKinds.videoTime(seconds))")]
        }
        model.comment(PendingComment(kind: "video", quote: "\(model.attachment.name) at \(AttachmentKinds.videoTime(seconds))", time: seconds, images: images))
    }
}

/// A file minbox does not draw: what it is, and ways to open it elsewhere (DownloadCard).
private struct DownloadCard: View {
    let model: ViewerModel
    @Environment(AppStore.self) private var store
    @State private var preview: URL?
    @State private var loading = false

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: model.attachment.symbol).font(.largeTitle).foregroundStyle(MB.muted).accessibilityHidden(true)
            Text(model.attachment.name).font(MBFont.cardTitle).foregroundStyle(MB.fg).multilineTextAlignment(.center)
            Text("\(AttachmentKinds.kindLabel(model.attachment)), \(AttachmentKinds.formatBytes(model.attachment.size)). minbox does not show this kind of file; preview it or open it in another app.")
                .font(MBFont.rowSub).foregroundStyle(MB.muted).multilineTextAlignment(.center)
            HStack(spacing: 10) {
                Button {
                    loading = true
                    Task {
                        defer { loading = false }
                        do {
                            let d = try await store.service.attachmentDownload(id: model.attachmentId, version: model.version)
                            preview = try TempFiles.write(d, name: model.attachment.name, folder: "preview/\(model.attachmentId)")
                        } catch { store.showToast("Could not load the file") }
                    }
                } label: { Label(loading ? "Loading…" : "Quick Look", systemImage: "eye") }
                    .buttonStyle(PrimaryButtonStyle())
                    .disabled(loading)
                OpenInButton(model: model).buttonStyle(SecondaryButtonStyle())
            }
        }
        .padding(24)
        .frame(maxWidth: 460)
        .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusSheet, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: MB.radiusSheet, style: .continuous).strokeBorder(MB.line2))
        .padding(.top, 40)
        .padding(.horizontal, 16)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .quickLookPreview($preview)
        .accessibilityIdentifier("download-card")
    }
}

extension MDBlock {
    /// The block's words without Markdown marks (a comment's quote).
    var plainText: String {
        func inline(_ s: String) -> String {
            (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))).map { String($0.characters) } ?? s
        }
        switch self {
        case .heading(_, let t), .paragraph(let t): return inline(t).trimmingCharacters(in: .whitespacesAndNewlines)
        case .code(_, let t): return t
        case .list(_, _, let items): return items.map { inline($0.text) }.joined(separator: "\n")
        case .quote(let inner): return inner.map(\.plainText).joined(separator: "\n")
        case .table(let h, _, let rows): return ([h] + rows).map { $0.map(inline).joined(separator: " | ") }.joined(separator: "\n")
        case .rule: return ""
        case .image(let alt, let src): return alt.isEmpty ? src : alt
        }
    }
}
