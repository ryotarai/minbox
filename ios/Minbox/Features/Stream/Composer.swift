import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

// The reply box of a stream or a task (web/src/v3/Composer.tsx): the words (a draft kept outside the
// view), files (photos or any file, uploaded at once with POST /api/uploads and sent as `uploads`),
// the reply help's questions above it, and Send (⌘↵ on a hardware keyboard). A task's box can pick the
// agent it goes to, and send without the task (Send's menu). It sits in the screen's bottom safe-area
// inset, so the list scrolls above it and the keyboard lifts it.

struct ReplyHelpConfig {
    /// The agent message the help is for (nil: no help now).
    var last: StreamMessage?
    var threadId: String
    var taskId: String = ""
}

struct ComposerView: View {
    let draftKey: String
    let placeholder: String
    var recipients: [Session] = []
    var recipient: String = ""
    var onRecipient: ((String) -> Void)?
    var help: ReplyHelpConfig?
    var onSendPlain: ((Outgoing) async -> Bool)?
    let onSend: (Outgoing) async -> Bool
    var focus: FocusState<Bool>.Binding

    @Environment(AppStore.self) private var store
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var busy = false
    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var photoItems: [PhotosPickerItem] = []

    private var drafts: DraftStore { store.drafts }
    private var draft: ReplyDraft { drafts.draft(draftKey) }
    private var words: Binding<String> {
        Binding(get: { drafts.draft(draftKey).words }, set: { v in drafts.update(draftKey) { $0.words = v } })
    }

    private var helpQuestions: [ReplyQuestion] {
        guard let help, let last = help.last, draft.helpDismissedFor != last.id else { return [] }
        return store.replyHelpModel(helpKey(last)).result?.questions ?? []
    }

    private var helpText: String {
        ReplyHelp.compose(helpQuestions, draft.help)
    }

    private var uploading: Bool { draft.files.contains { $0.state == .uploading } }
    private var ready: [String] { draft.files.compactMap(\.uploadId) }
    private var canSend: Bool {
        !busy && !uploading && (!draft.words.trimmed.isEmpty || !ready.isEmpty || !helpText.isEmpty)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let help, let last = help.last, draft.helpDismissedFor != last.id {
                ReplyHelpPanel(model: store.replyHelpModel(helpKey(last)), draftKey: draftKey, messageId: last.id, startCollapsed: sizeClass == .compact)
                    .onAppear { fetchHelp(help, last) }
                    .onChange(of: last.id) { _, _ in fetchHelp(help, last) }
            }
            if !draft.files.isEmpty { tiles }
            VStack(spacing: 0) {
                if recipients.count > 1, let onRecipient {
                    HStack {
                        Menu {
                            Picker("Send to", selection: Binding(get: { recipient }, set: onRecipient)) {
                                ForEach(recipients) { s in Text(s.displayName).tag(s.id) }
                            }
                        } label: {
                            HStack(spacing: 4) {
                                Text("To").foregroundStyle(MB.subtle)
                                Text(store.session(recipient)?.displayName ?? "—").foregroundStyle(MB.fg2).fontWeight(.semibold)
                                Image(systemName: "chevron.up.chevron.down").font(.caption2).foregroundStyle(MB.faint)
                            }
                            .font(MBFont.meta)
                            .frame(minHeight: 30)
                        }
                        .accessibilityLabel("Send to \(store.session(recipient)?.displayName ?? "")")
                        Spacer()
                    }
                    .padding(.horizontal, 12)
                    .padding(.top, 4)
                }
                HStack(alignment: .bottom, spacing: 4) {
                    attachMenu
                    TextField(placeholder, text: words, axis: .vertical)
                        .font(.callout)
                        .lineLimit(1...6)
                        .focused(focus)
                        .padding(.vertical, 11)
                        .accessibilityIdentifier("composer-field")
                    sendButton
                }
                .padding(.horizontal, 4)
            }
            .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous).strokeBorder(focus.wrappedValue ? MB.lineStrong : MB.line2))
        }
        .padding(.horizontal, 10)
        .padding(.top, 6)
        .padding(.bottom, 6)
        .background(MB.bg)
        .photosPicker(isPresented: $showPhotos, selection: $photoItems, maxSelectionCount: 10, matching: .any(of: [.images, .screenshots]))
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            for (i, item) in items.enumerated() { addPhoto(item, index: i) }
        }
        .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
            if case .success(let urls) = r { urls.forEach(addFile) }
        }
    }

    // MARK: Pieces

    private var attachMenu: some View {
        Menu {
            Button { showPhotos = true } label: { Label("Photo Library", systemImage: "photo.on.rectangle") }
            Button { showFiles = true } label: { Label("Choose File", systemImage: "folder") }
        } label: {
            Image(systemName: "paperclip")
                .font(.body.weight(.medium))
                .foregroundStyle(MB.fg2)
                .frame(width: 44, height: 44)
        }
        .accessibilityLabel("Attach")
        .accessibilityIdentifier("composer-attach")
    }

    private var sendButton: some View {
        Button { send() } label: {
            Image(systemName: "arrow.up")
                .font(.body.weight(.bold))
                .foregroundStyle(canSend ? MB.onAccent : MB.faint)
                .frame(width: 34, height: 34)
                .background(canSend ? MB.accent : MB.chip, in: Circle())
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .keyboardShortcut(.return, modifiers: .command)
        .accessibilityLabel("Send")
        .accessibilityHint("Command Return")
        .accessibilityIdentifier("composer-send")
        .contextMenu {
            if let onSendPlain {
                Button { send(plain: onSendPlain) } label: { Label("Send without task", systemImage: "arrow.up.right") }
            }
        }
    }

    private var tiles: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(draft.files) { f in
                    HStack(spacing: 8) {
                        Group {
                            if let d = f.thumbnail, let img = UIImage(data: d) {
                                Image(uiImage: img).resizable().scaledToFill()
                            } else {
                                Image(systemName: f.isImage ? "photo" : "doc").foregroundStyle(MB.fg2)
                            }
                        }
                        .frame(width: 36, height: 36)
                        .background(MB.chip)
                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.name).font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.fg).lineLimit(1).truncationMode(.middle)
                            switch f.state {
                            case .uploading: Text("Uploading…").font(MBFont.meta).foregroundStyle(MB.subtle)
                            case .done: Text(ByteCountFormatter.string(fromByteCount: Int64(f.size), countStyle: .file)).font(MBFont.meta).foregroundStyle(MB.subtle)
                            case .failed: Text("Could not upload").font(MBFont.meta).foregroundStyle(MB.danger)
                            }
                        }
                        .frame(maxWidth: 140, alignment: .leading)
                        Button {
                            drafts.update(draftKey) { d in d.files.removeAll { $0.id == f.id } }
                        } label: {
                            Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(MB.subtle).frame(width: 32, height: 44)
                        }
                        .accessibilityLabel("Remove \(f.name)")
                    }
                    .padding(.leading, 6)
                    .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("compose-file")
                }
            }
        }
        .scrollIndicators(.hidden)
    }

    // MARK: Actions

    private func helpKey(_ last: StreamMessage) -> String { "\(draftKey):\(last.id)" }

    private func fetchHelp(_ h: ReplyHelpConfig, _ last: StreamMessage) {
        let service = store.service
        let thread = h.threadId, task = h.taskId
        guard !thread.isEmpty || !task.isEmpty else { return }
        store.replyHelpModel(helpKey(last)).fetch { try await service.suggestions(threadId: thread, taskId: task) }
    }

    private func send(plain: ((Outgoing) async -> Bool)? = nil) {
        guard canSend else { return }
        let o = Outgoing(words: ReplyHelp.with(helpText, words: draft.words), uploads: ready)
        let saved = draft
        busy = true
        drafts.clear(draftKey)
        Task {
            let ok = await (plain ?? onSend)(o)
            busy = false
            // Not sent: the words and files come back to the box.
            if !ok { drafts.update(draftKey) { d in if d.words.isEmpty { d = saved } } }
        }
    }

    private func addPhoto(_ item: PhotosPickerItem, index: Int) {
        let type = item.supportedContentTypes.first
        let ext = type?.preferredFilenameExtension ?? "jpg"
        let stamp = Int(Date().timeIntervalSince1970)
        let name = "photo-\(stamp)-\(index + 1).\(ext)"
        var f = ComposeFile(name: name, size: 0, isImage: true)
        drafts.update(draftKey) { $0.files.append(f) }
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self) else {
                setState(f.id, .failed("Could not read the photo"))
                return
            }
            f.size = data.count
            let thumb = UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 96, height: 96))?.jpegData(compressionQuality: 0.7)
            drafts.update(draftKey) { d in
                if let i = d.files.firstIndex(where: { $0.id == f.id }) { d.files[i].size = data.count; d.files[i].thumbnail = thumb }
            }
            await upload(f.id, name: name, data: data)
        }
    }

    private func addFile(_ url: URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: url) else { return }
        let isImage = UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) ?? false
        let f = ComposeFile(name: url.lastPathComponent, size: data.count, isImage: isImage, thumbnail: isImage ? UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 96, height: 96))?.jpegData(compressionQuality: 0.7) : nil)
        drafts.update(draftKey) { $0.files.append(f) }
        Task { await upload(f.id, name: f.name, data: data) }
    }

    private func upload(_ id: UUID, name: String, data: Data) async {
        do {
            let u = try await store.service.upload(name: name, data: data)
            setState(id, .done(uploadId: u.uploadId))
        } catch {
            setState(id, .failed(error.localizedDescription))
        }
    }

    private func setState(_ id: UUID, _ s: ComposeFile.State) {
        drafts.update(draftKey) { d in
            if let i = d.files.firstIndex(where: { $0.id == id }) { d.files[i].state = s }
        }
    }
}

/// "Questions to help you reply" above the reply box (ReplyHelp.tsx): one line folded (the phone's
/// default; a wide screen opens it unless the person folded it before), the questions with their options
/// as chips and an Other… field; the answers go first in the reply when it is sent.
struct ReplyHelpPanel: View {
    let model: ReplyHelpModel
    let draftKey: String
    let messageId: String
    let startCollapsed: Bool
    @Environment(AppStore.self) private var store
    @State private var collapsed: Bool?
    private static let collapsedKey = "minbox.replyHelp.collapsed"

    private var isCollapsed: Bool {
        collapsed ?? (startCollapsed || UserDefaults.standard.bool(forKey: Self.collapsedKey))
    }

    var body: some View {
        let answers = store.drafts.draft(draftKey).help
        if model.loading && (model.result?.questions ?? []).isEmpty {
            HStack(spacing: 8) {
                Image(systemName: "sparkles").foregroundStyle(MB.subtle)
                Text("Drafting questions to help you reply…").font(MBFont.meta).foregroundStyle(MB.subtle)
                ProgressView().controlSize(.mini)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("reply-help-loading")
        } else if let qs = model.result?.questions, !qs.isEmpty {
            let answered = qs.filter { !ReplyHelp.parts($0, answers[$0.question]).isEmpty }.count
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 4) {
                    Button { setCollapsed(!isCollapsed) } label: {
                        HStack(spacing: 6) {
                            Image(systemName: isCollapsed ? "chevron.right" : "chevron.down").font(.caption.weight(.semibold))
                            Image(systemName: "sparkles")
                            Text("\(qs.count == 1 ? "1 question" : "\(qs.count) questions") to help you reply" + (answered > 0 ? " · \(answered) answered" : ""))
                                .lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .font(MBFont.meta)
                        .foregroundStyle(MB.subtle)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(isCollapsed ? "Folded" : "Open")
                    .accessibilityIdentifier("reply-help-toggle")
                    Button {
                        store.drafts.update(draftKey) { d in
                            d.help = [:]
                            d.helpDismissedFor = messageId
                        }
                    } label: {
                        Image(systemName: "xmark").font(.caption.weight(.bold)).foregroundStyle(MB.subtle).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Dismiss the questions")
                }
                if !isCollapsed {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 12) {
                            ForEach(qs) { q in
                                HelpQuestionView(q: q, answer: answers[q.question] ?? ReplyHelpAnswer()) { a in
                                    store.drafts.update(draftKey) { d in
                                        if a.touched { d.help[q.question] = a } else { d.help[q.question] = nil }
                                    }
                                }
                            }
                        }
                    }
                    .frame(maxHeight: 260)
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(.horizontal, 10)
            .padding(.bottom, isCollapsed ? 0 : 10)
            .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Questions to help you reply")
        }
    }

    private func setCollapsed(_ v: Bool) {
        withAnimation(.snappy) { collapsed = v }
        // A wide screen remembers it; the phone's open holds for this panel only (as on the web).
        if !startCollapsed { UserDefaults.standard.set(v, forKey: Self.collapsedKey) }
    }
}

private struct HelpQuestionView: View {
    let q: ReplyQuestion
    let answer: ReplyHelpAnswer
    let onChange: (ReplyHelpAnswer) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(q.question).font(MBFont.rowSub.weight(.semibold)).foregroundStyle(MB.fg)
            FlowLayout(spacing: 6) {
                ForEach(q.options, id: \.label) { o in
                    chip(o.label, on: answer.picked.contains(o.label)) {
                        var a = answer
                        if let i = a.picked.firstIndex(of: o.label) { a.picked.remove(at: i) }
                        else if q.multi { a.picked.append(o.label) }
                        else { a.picked = [o.label]; a.other = false }
                        onChange(a)
                    }
                    .accessibilityAddTraits(q.multi ? [] : .isButton)
                }
                if !q.options.isEmpty {
                    chip("Other…", on: answer.other) {
                        var a = answer
                        a.other.toggle()
                        if a.other, !q.multi { a.picked = [] }
                        onChange(a)
                    }
                }
            }
            if answer.other || q.options.isEmpty {
                TextField("Your answer", text: Binding(get: { answer.text }, set: { v in var a = answer; a.text = v; onChange(a) }), axis: .vertical)
                    .lineLimit(1...3)
                    .fieldStyle()
            }
        }
    }

    private func chip(_ label: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(MBFont.rowSub.weight(.semibold))
                .foregroundStyle(on ? MB.work : MB.fg2)
                .padding(.horizontal, 12)
                .frame(minHeight: 36)
                .background(on ? MB.work.opacity(0.12) : MB.surface, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? MB.work : MB.line2))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// Chips that wrap onto as many lines as they need.
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width {
                y += line + spacing
                x = 0
                line = 0
            }
            x += size.width + spacing
            line = max(line, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, line: CGFloat = 0
        for s in subviews {
            let size = s.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX {
                y += line + spacing
                x = bounds.minX
                line = 0
            }
            s.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            line = max(line, size.height)
        }
    }
}
