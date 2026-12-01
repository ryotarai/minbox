import SwiftUI

// An agent's page: its stream (web/src/v3/StreamView.tsx). One conversation, oldest to newest, each
// message with its task; the task lines between them; the reply box at the bottom. Compact width: the
// Catch up card on top and the answer dock above the reply box; regular width: the Catch up / Actions
// inspector beside it. The agent's details and its tasks are one tap away (Tasks).

struct StreamScreen: View {
    let sessionId: String
    /// In Chief's floating panel (ChiefPanel): its own Catch up card and answer dock whatever the page's
    /// inspector does, no toolbar (the panel has its header).
    var panel = false
    /// Whether it may mark messages read: in the panel only while the person is turned to it
    /// (READ_ON_ENGAGE: it sits open beside whatever they do).
    var engaged = true
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    @FocusState private var typing: Bool
    @State private var showInfo = false
    @State private var showAudit = false
    @State private var height: CGFloat = 700

    private var model: StreamModel { store.streamModel(sessionId) }
    private var regular: Bool { sizeClass == .regular }
    /// The page's inspector answers for it (not in the panel).
    private var inspected: Bool { !panel && nav.inspectorShown }
    private var isChief: Bool { store.session(sessionId)?.isChief == true || store.chiefId == sessionId }

    var body: some View {
        @Bindable var model = model
        @Bindable var nav = nav
        let session = store.session(sessionId)
        let labels = store.refLabels()
        let opener = RefOpener(store: store, nav: nav)
        let items = StreamLayout.build(messages: model.shown, streamEvents: model.events, firstNew: model.firstNew, statusOf: { store.task($0)?.status })
        ConversationList(items: items, follow: $model.follow, scrollCommand: model.scrollCommand, scrollSerial: model.scrollSerial, hasMore: model.hasMore, loadingOlder: model.loadingOlder, highlight: model.highlight, actions: actions(opener), onLoadOlder: { Task { await model.loadOlder() } }, onSeen: { model.setOnScreen($0, drawn: $1) }) {
            if !inspected { CatchupCard(target: .session(sessionId)) }
            if model.loaded && model.messages.isEmpty {
                Text("No messages yet. Say something below: the agent decides whether it is a task.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.subtle)
                    .padding(24)
            } else if !model.loaded, let e = model.loadError {
                ContentUnavailableView("Could not load the stream", systemImage: "wifi.exclamationmark", description: Text(e))
            } else if !model.loaded {
                ProgressView().frame(maxWidth: .infinity).padding(40)
            }
        } footer: {
            EmptyView()
        }
        .background(MB.bg)
        .environment(\.refLabeler, { id, _ in labels[id] })
        .environment(\.openURL, OpenURLAction { opener.open($0) })
        .conversationBottom {
            VStack(spacing: 0) {
                if !inspected {
                    AnswerDock(scope: .session(sessionId), typing: typing, revealId: model.reveal?.id, revealSerial: model.reveal?.serial ?? 0, maxHeight: AnswerDock.maxHeight(screen: height))
                }
                ComposerView(draftKey: "v3:agent:" + sessionId,
                             placeholder: "Message \(session?.displayName ?? "the agent")…",
                             help: ReplyHelpConfig(last: ReplyHelp.wanted(model.messages, ended: session?.status == "ended"), threadId: model.threadId),
                             annotationKeys: Array(Set(model.messages.map(\.threadId) + [model.threadId])).sorted(),
                             onSend: { await model.send($0) },
                             focus: $typing,
                             agentName: session?.displayName ?? "")
            }
        }
        // Chief gave up after repeated crashes: one line over its stream, Restart.
        .safeAreaInset(edge: .top, spacing: 0) { if isChief { ChiefNotice() } }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .toolbar(regular ? .automatic : .hidden, for: .tabBar)
        .navigationTitle(session?.displayName ?? "Agent")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          if !panel {
            if isChief {
                // Chief's own items in its header's menu: the audit log (Chief.tsx ChiefMenuItems).
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button { showAudit = true } label: { Label("Audit log…", systemImage: "list.bullet.rectangle") }
                            .accessibilityIdentifier("chief-audit-open")
                    } label: {
                        Label("Chief actions", systemImage: "ellipsis.circle")
                    }
                    .accessibilityIdentifier("chief-menu")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { showInfo = true } label: { Label("Tasks", systemImage: "checklist") }
                    .accessibilityIdentifier("agent-tasks")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { nav.toggleFiles(sessionId) } label: { Label(nav.files?.sessionId == sessionId ? "Hide Files" : "Files", systemImage: "folder") }
                    .accessibilityIdentifier("files-toggle")
                    .accessibilityValue(nav.files?.sessionId == sessionId ? "Shown" : "Hidden")
            }
            if nav.inspectorFits {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { nav.inspector.toggle() } label: { Label("Catch up", systemImage: "sidebar.trailing") }
                        .accessibilityValue(nav.inspector ? "Shown" : "Hidden")
                }
            }
          }
        }
        .sheet(isPresented: $showAudit) {
            NavigationStack {
                ChiefAuditView()
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button { showAudit = false } label: { Label("Done", systemImage: "checkmark") }
                        }
                    }
            }
            .environment(store)
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $showInfo) {
            NavigationStack {
                AgentDetailView(id: sessionId, onOpenTask: { id in
                    showInfo = false
                    nav.open(.task(id))
                })
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button { showInfo = false } label: { Label("Close", systemImage: "xmark") }
                    }
                }
            }
            .environment(store)
            .environment(nav)
            .presentationDetents([.medium, .large])
        }
        .task(id: sessionId) { await model.load() }
        .onChange(of: store.conversationTick) { _, _ in Task { await model.load() } }
        .onAppear {
            model.setActive(phase == .active)
            model.setVisible(engaged)
            if let h = model.highlight, model.loaded { Task { await model.reach(h) } }
        }
        // -MinboxChiefAudit: once the sessions say this is Chief.
        .onChange(of: isChief, initial: true) { _, chief in
            if chief && nav.chiefAuditAtLaunch && !panel {
                nav.chiefAuditAtLaunch = false
                showAudit = true
            }
        }
        .onDisappear { model.setVisible(false) }
        .onChange(of: engaged) { _, e in model.setVisible(e) }
        .onChange(of: phase) { _, p in model.setActive(p == .active) }
    }

    private var files: AttachmentOpener {
        AttachmentOpener(store: store, nav: nav, messages: model.messages, draftKey: "v3:agent:" + sessionId)
    }

    private func actions(_ opener: RefOpener) -> ConversationActions {
        let model = self.model
        return ConversationActions(
            openTask: { nav.open(.task($0)) },
            openAgent: { id in if id != sessionId { nav.open(.agent(id)) } },
            openMessage: { s, m, _ in opener.openMessage(session: s, message: m, task: "") },
            openAttachment: { files.open($0) },
            openImage: { m, src in files.openImage(m, source: src, openURL: openURL) },
            showRequest: { id in
                if nav.inspectorFits && !panel { nav.inspector = true }
                model.showRequest(id)
            },
            retry: { model.retry($0) },
            markUnread: { m in Task { await model.markUnread(from: m) } },
            reply: { typing = true }
        )
    }
}
