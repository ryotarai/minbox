import SwiftUI
import UIKit

// The two shells. Structure follows the width class only (never the device, the orientation or the
// screen): compact width (an iPhone, an iPhone Duo folded, an iPad's narrow Split View window) gets
// bottom tabs, Now · Agents · Chief, one stack each; regular width (an iPad, an iPhone Duo unfolded,
// ~951 pt) gets a sidebar (Now, Chief, the agents and their tasks) beside the detail. Both read the
// same Navigator, so the place survives a fold, a rotation or a window resize.

struct MainShell: View {
    let model: AppModel
    @Environment(AppStore.self) private var store
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var nav: Navigator
    @State private var showSettings = false

    init(model: AppModel) {
        self.model = model
        let tab = AppTab(rawValue: model.options.tab ?? "") ?? .now
        let nav = Navigator(tab: tab)
        if model.options.sidebarHidden { nav.columns = .detailOnly }
        if model.options.inspectorOff { nav.inspector = false }
        if let d = model.options.detail {
            nav.paths[tab] = [d.hasPrefix("tsk_") ? .task(d) : .agent(d)]
        }
        _nav = State(initialValue: nav)
    }

    var body: some View {
        @Bindable var store = store
        @Bindable var nav = nav
        Group {
            if sizeClass == .regular {
                RegularShell(showSettings: $showSettings)
            } else {
                CompactShell(showSettings: $showSettings)
            }
        }
        .environment(nav)
        .onAppear {
            nav.setRegular(sizeClass == .regular)
            seedDraft()
            seedCompose()
        }
        .onChange(of: sizeClass) { _, c in nav.setRegular(c == .regular) }
        .overlay(alignment: .bottom) {
            if let t = store.toast {
                ToastView(text: t, action: store.toastAction.map { a in (a.label, { openToast(a) }) })
                    .padding(.bottom, 72)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: store.toast)
        .sheet(item: $nav.compose, onDismiss: { nav.compose?.close() }) { m in
            NewMessageSheet(model: m)
                .environment(store)
                .environment(nav)
        }
        .focusedSceneValue(\.newMessage, NewMessageAction { if nav.compose == nil { nav.compose = NewMessageModel(store: store) } })
        .sheet(isPresented: $showSettings) {
            SettingsView(model: model).environment(store)
        }
        .alert("Could not send", isPresented: Binding(get: { store.errorMessage != nil }, set: { if !$0 { store.errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.errorMessage ?? "")
        }
    }
}

extension MainShell {
    /// The toast's action: View opens the message just sent, in its agent's stream.
    func openToast(_ a: ToastAction) {
        store.dismissToast()
        if case .agent(let sid) = a.route, let m = a.highlight {
            RefOpener(store: store, nav: nav).openMessage(session: sid, message: m, task: "")
        } else {
            nav.open(a.route)
        }
    }

    /// -MinboxCompose message|goal / -MinboxComposeText <words> / -MinboxComposeTo <id|choose>: the
    /// sheet open at launch (screenshots, UI tests).
    func seedCompose() {
        guard let mode = model.options.compose else { return }
        let m = NewMessageModel(store: store, mode: mode == "goal" ? .goal : .message)
        if let w = model.options.composeText { m.setWords(w) }
        if let to = model.options.composeTo {
            if to == "choose" { m.choosing = true } else { m.choose(to) }
        }
        nav.compose = m
    }

    /// -MinboxDraft / -MinboxDraftFile: a reply box filled at launch (screenshots, UI tests).
    func seedDraft() {
        guard let d = model.options.detail, model.options.draft != nil || model.options.draftFile != nil else { return }
        let key = (d.hasPrefix("tsk_") ? "v3:task:" : "v3:agent:") + d
        store.drafts.update(key) { draft in
            if let w = model.options.draft { draft.words = w }
            if let f = model.options.draftFile, !draft.files.contains(where: { $0.name == f }) {
                let thumb = UIGraphicsImageRenderer(size: CGSize(width: 96, height: 96)).jpegData(withCompressionQuality: 0.8) { ctx in
                    UIColor(red: 0.15, green: 0.35, blue: 0.75, alpha: 1).setFill()
                    ctx.fill(CGRect(x: 0, y: 0, width: 96, height: 96))
                    UIColor(red: 0.95, green: 0.69, blue: 0.29, alpha: 1).setFill()
                    ctx.fill(CGRect(x: 14, y: 52, width: 68, height: 22))
                    UIColor.white.withAlphaComponent(0.85).setFill()
                    ctx.fill(CGRect(x: 14, y: 20, width: 52, height: 10))
                }
                draft.files.append(ComposeFile(name: f, size: 184_320, isImage: true, thumbnail: thumb, state: .done(uploadId: "upl_seed")))
            }
        }
    }
}

/// Bottom tabs (compact width).
struct CompactShell: View {
    @Binding var showSettings: Bool
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        let ny = store.needsYou()
        let chiefCount = store.chief.flatMap { ny.byAgent[$0.id]?.total } ?? 0
        TabView(selection: $nav.tab) {
            Tab("Now", systemImage: "checklist", value: AppTab.now) {
                NavigationStack(path: nav.path(.now)) {
                    NowView()
                        .toolbar { composeItem; settingsItem }
                        .withRoutes()
                }
            }
            .badge(ny.all.total)
            .accessibilityLabel(ny.all.total > 0 ? "Now, \(ny.all.title)" : "Now")

            Tab("Agents", systemImage: "terminal", value: AppTab.agents) {
                NavigationStack(path: nav.path(.agents)) {
                    AgentsView()
                        .toolbar { composeItem; settingsItem }
                        .withRoutes()
                }
            }

            Tab("Chief", systemImage: "sparkles", value: AppTab.chief) {
                NavigationStack(path: nav.path(.chief)) {
                    ChiefView()
                        .toolbar { settingsItem }
                        .withRoutes()
                }
            }
            .badge(chiefCount)
        }
        .tint(MB.fg)
    }

    private var composeItem: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) { NewMessageButton() }
    }

    private var settingsItem: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
        }
    }
}

/// A sidebar and a detail (regular width).
struct RegularShell: View {
    @Binding var showSettings: Bool
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        let ny = store.needsYou()
        NavigationSplitView(columnVisibility: $nav.columns) {
            List {
                sidebarItem(.tab(.now), title: "Now", symbol: "checklist", count: ny.all.total, label: ny.all.title)
                sidebarItem(.tab(.chief), title: "Chief", symbol: "sparkles", count: store.chief.flatMap { ny.byAgent[$0.id]?.total } ?? 0, label: "")
                Section {
                    AgentsList(selected: nav.selection)
                } header: {
                    ListHead(title: "Agents")
                }
            }
            .mbList()
            .reorderMode(nav.reordering)
            .refreshable { await store.refreshAll() }
            .navigationTitle("minbox")
            .navigationSplitViewColumnWidth(min: 280, ideal: 320, max: 400)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { NewMessageButton() }
                ToolbarItem(placement: .topBarTrailing) {
                    AgentsFilterMenu()
                }
                ReorderDoneItem()
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                }
            }
        } detail: {
            NavigationStack {
                detail
                    .withRoutes()
            }
            // The Catch up / Actions inspector of the stream or the task shown (on the column, so the
            // detail's toolbar stays its own).
            .inspector(isPresented: Binding(get: { nav.inspectorShown && inspectorRoute != nil }, set: { if nav.inspectorFits { nav.inspector = $0 } })) {
                Group {
                    switch inspectorRoute {
                    case .agent(let id):
                        let m = store.streamModel(id)
                        InspectorPane(target: .session(id), name: store.session(id)?.displayName ?? "", revealId: m.reveal?.id, revealSerial: m.reveal?.serial ?? 0)
                    case .task(let id):
                        let m = store.taskModel(id)
                        InspectorPane(target: .task(id), name: m.task?.title ?? "", revealId: m.reveal?.id, revealSerial: m.reveal?.serial ?? 0)
                    case nil:
                        EmptyView()
                    }
                }
                .inspectorColumnWidth(min: 300, ideal: 340, max: 480)
            }
            // Measured around the inspector: the conversation and the pane together.
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { nav.detailWidth = $0 }
        }
        .tint(MB.fg)
    }

    /// The stream or task the detail shows (its inspector's target).
    private var inspectorRoute: Route? {
        if case .route(let r) = nav.selection { return r }
        return nil
    }

    @ViewBuilder private var detail: some View {
        switch nav.selection {
        case .tab(.now), nil: NowView()
        case .tab(.agents):
            ContentUnavailableView("Pick an agent", systemImage: "terminal", description: Text("Its tasks and what waits on you show here."))
        case .tab(.chief): ChiefView()
        case .route(.agent(let id)): StreamScreen(sessionId: id).id(id)
        case .route(.task(let id)): TaskScreen(taskId: id).id(id)
        }
    }

    private func sidebarItem(_ item: SidebarItem, title: String, symbol: String, count: Int, label: String) -> some View {
        Button { nav.selection = item } label: {
            HStack(spacing: 10) {
                Image(systemName: symbol)
                    .font(.body)
                    .foregroundStyle(MB.fg2)
                    .frame(width: 24)
                Text(title).font(.body.weight(.medium)).foregroundStyle(MB.fg)
                Spacer()
                if count > 0 {
                    CountBadge(count: count, style: .needsYou).accessibilityLabel(label.isEmpty ? NeedsYouCount.words(count) : label)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .mbRow(selected: nav.selection == item)
        .accessibilityAddTraits(nav.selection == item ? .isSelected : [])
    }
}

extension View {
    /// The pushed screens of a stack: an agent's page and a task's page.
    func withRoutes() -> some View {
        navigationDestination(for: Route.self) { route in
            switch route {
            case .agent(let id): StreamScreen(sessionId: id)
            case .task(let id): TaskScreen(taskId: id)
            }
        }
    }
}
