import QuickLook
import SwiftUI

// What the stream and the task screens share: opening minbox ids from links, the basic file viewer
// (Quick Look; the full viewer with annotations is a later phase), and the per-screen read and watch
// lifecycle.

extension View {
    /// The answer dock and the reply box under the conversation. They take their own room (the list
    /// ends above them, so its size changes when they grow and the list follows its end), and the
    /// keyboard lifts them with the list.
    func conversationBottom<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        VStack(spacing: 0) {
            self
            bar()
        }
    }
}

extension AppStore {
    /// The titles and names minbox ids in messages show (refLinks.ts labels), as a snapshot.
    func refLabels() -> [String: String] {
        var out: [String: String] = [:]
        for t in board?.tasks ?? [] { out[t.id] = t.title }
        for s in sessions { out[s.id] = s.displayName }
        for r in liveRequests { out[r.id] = r.displayTitle }
        return out
    }

    /// An attachment's bytes as a temporary file for Quick Look.
    func attachmentFile(_ a: MessageAttachment) async throws -> URL {
        let data = try await service.attachmentData(id: a.id)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("mbx-attachments/\(a.id)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let name = a.name.isEmpty ? a.id : (a.name as NSString).lastPathComponent
        let url = dir.appendingPathComponent(name)
        try data.write(to: url, options: .atomic)
        return url
    }
}

/// Opens links in messages: minbox ids in the app (a task, an agent, a message in its stream, a request
/// on its task), anything else in the browser.
@MainActor
struct RefOpener {
    let store: AppStore
    let nav: Navigator

    func open(_ url: URL) -> OpenURLAction.Result {
        guard let (kind, id) = InlineMarkdown.ref(url) else { return .systemAction }
        switch kind {
        case .tsk: nav.open(.task(id))
        case .ses: nav.open(.agent(id))
        case .msg:
            Task {
                do {
                    let loc = try await store.service.locate(messageId: id)
                    openMessage(session: loc.sessionId, message: id, task: "")
                } catch { store.showToast("That message is not here anymore") }
            }
        case .req:
            Task {
                do {
                    let loc = try await store.service.locate(requestId: id)
                    if !loc.taskId.isEmpty {
                        store.taskModel(loc.taskId).showRequest(id)
                        nav.open(.task(loc.taskId))
                    } else {
                        store.streamModel(loc.sessionId).showRequest(id)
                        nav.open(.agent(loc.sessionId))
                    }
                } catch { store.showToast("That request is not here anymore") }
            }
        }
        return .handled
    }

    /// A message in its task (when it has one and the person is in a task view), else in its stream.
    func openMessage(session: String, message: String, task: String) {
        if !task.isEmpty {
            store.taskModel(task).highlight = message
            nav.open(.task(task))
        } else {
            let m = store.streamModel(session)
            if m.loaded { Task { await m.reach(message) } } else { m.highlight = message }
            nav.open(.agent(session))
        }
    }
}

/// The files of a screen: a tap opens the attachment viewer (beside the conversation where it fits, else
/// covering the screen), stepping through the conversation's files.
@MainActor
struct AttachmentOpener {
    let store: AppStore
    let nav: Navigator
    /// The conversation's messages (their files are the viewer's n/N).
    let messages: [StreamMessage]
    /// The reply box's draft: where comments go when a file's thread is unknown.
    let draftKey: String

    func open(_ a: MessageAttachment, from m: StreamMessage? = nil) {
        let sid = m?.sessionId ?? messages.first { $0.attachments.contains(a) || $0.inlineImages.contains(a) }?.sessionId ?? ""
        var a = a
        if a.threadId.isEmpty, let m { a.threadId = m.threadId }
        let model = ViewerModel(attachment: a, siblings: AttachmentKinds.steppable(messages), agentName: store.session(sid)?.displayName ?? "", fallbackKey: draftKey)
        model.sessionId = sid
        nav.openViewer(model)
    }

    /// An image the Markdown shows: the message's captured inline image, else the web address.
    func openImage(_ m: StreamMessage, source: String, openURL: OpenURLAction) {
        if let a = m.inlineImages.first(where: { $0.ref == source }) ?? m.attachments.first(where: { $0.path.hasSuffix(source) || $0.name == (source as NSString).lastPathComponent }) {
            open(a, from: m)
        } else if let u = URL(string: source), u.scheme == "https" || u.scheme == "http" {
            openURL(u)
        } else {
            store.showToast("This image is not available here")
        }
    }
}

/// "Working on this…" under a working task, with what sits beside it (Ask for status).
struct WorkingLine<After: View>: View {
    @ViewBuilder var after: () -> After
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pulse = false

    var body: some View {
        HStack(spacing: 10) {
            Circle()
                .fill(MB.work)
                .frame(width: 8, height: 8)
                .opacity(pulse ? 0.35 : 1)
                .frame(width: 28)
                .accessibilityHidden(true)
            Text("Working on this…").font(MBFont.rowSub).foregroundStyle(MB.muted)
            Spacer(minLength: 0)
            after()
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .onAppear {
            guard !reduceMotion else { return }
            withAnimation(.easeInOut(duration: 1).repeatForever(autoreverses: true)) { pulse = true }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("working-line")
    }
}

/// "Ask for status": asks the agent for a short report; "Sent" for a few seconds after.
struct AskStatusButton: View {
    let ask: () async -> Bool
    @State private var state = 0 // 0 idle, 1 sending, 2 sent

    var body: some View {
        Button {
            guard state == 0 else { return }
            state = 1
            Task {
                let ok = await ask()
                state = ok ? 2 : 0
                if ok {
                    try? await Task.sleep(for: .seconds(4))
                    state = 0
                }
            }
        } label: {
            Label(state == 2 ? "Sent" : "Ask for status", systemImage: state == 2 ? "checkmark" : "questionmark.bubble")
                .font(MBFont.rowSub.weight(.semibold))
        }
        .buttonStyle(SecondaryButtonStyle())
        .disabled(state != 0)
        .accessibilityHint("Asks the agent for a short status report on this task")
        .accessibilityIdentifier("ask-status")
    }
}
