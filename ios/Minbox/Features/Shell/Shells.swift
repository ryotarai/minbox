import SwiftUI
import UIKit

// The two shells. Structure follows the width class only (never the device, the orientation or the
// screen): compact width (an iPhone, an iPhone Duo folded, an iPad's narrow Split View window) gets
// bottom tabs, Now · Agents · Chief, one stack each; regular width (an iPad, an iPhone Duo unfolded,
// 669 × 951 pt) gets a sidebar (Now, Chief, the agents and their tasks) beside the detail where 700 pt
// are left beside it, else behind ☰ as a drawer (Navigator.placement). Both read the same Navigator, so
// the place survives a fold, a rotation or a window resize. There is no back button anywhere.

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
        if model.options.sidebarHidden { nav.sidebarHidden = true }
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
            seedViewer()
            if model.options.reorder { nav.reordering = true }
            if model.options.settings { showSettings = true }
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
        .sheet(item: $nav.newGoal) { m in
            NewGoalSheet(model: m)
                .environment(store)
                .environment(nav)
        }
        .sheet(isPresented: $showSettings) {
            SettingsView(model: model).environment(store)
        }
        // The attachment viewer where there is no side pane for it (compact width, no room, Full screen).
        .fullScreenCover(isPresented: Binding(get: { nav.viewerCovers }, set: { if !$0 && nav.viewerCovers { nav.closeViewer() } })) {
            if let v = nav.viewer {
                NavigationStack {
                    AttachmentViewerScreen(model: v) { nav.closeViewer() }
                }
                .environment(store)
                .environment(nav)
            }
        }
        // An agent's files where there is no side pane for them.
        .sheet(isPresented: Binding(get: { nav.filesInSheet && !nav.viewerCovers }, set: { if !$0, nav.filesInSheet { nav.closeFiles() } })) {
            if let f = nav.files {
                FilesPaneView(model: f) { nav.closeFiles() }
                    .environment(store)
                    .environment(nav)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { nav.windowWidth = $0 }
        .onGeometryChange(for: CGFloat.self) { $0.size.width + $0.safeAreaInsets.leading + $0.safeAreaInsets.trailing } action: { nav.fullWidth = $0 }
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

    /// -MinboxCompose goal / -MinboxComposeTo <agent id>: the New goal sheet open at launch (screenshots,
    /// UI tests), that agent preselected.
    func seedCompose() {
        guard model.options.compose == "goal" else { return }
        nav.newGoal = NewGoalModel(store: store, to: model.options.composeTo)
    }

    /// -MinboxOpenFile / -MinboxViewer / -MinboxFiles: the viewer or the Files pane open at launch
    /// (screenshots, UI tests).
    func seedViewer() {
        guard let d = model.options.detail else { return }
        let o = model.options
        if let f = o.files, !d.hasPrefix("tsk_") {
            nav.openFiles(d)
            if f != "open" {
                let path = f
                nav.files?.expanded = Set(Self.folders(of: path))
                nav.files?.path = [path]
            }
        }
        guard let id = o.openFile else { return }
        Task {
            // A landscape launch rotates the window first: a cover presented before it would stay upright.
            if o.landscape { try? await Task.sleep(for: .seconds(1.5)) }
            // Once the window is measured (pane or cover is decided by its width), and the shell has
            // settled: a cover presented during the first layout passes was sometimes dropped.
            for _ in 0..<30 where nav.fullWidth == 0 { try? await Task.sleep(for: .milliseconds(100)) }
            try? await Task.sleep(for: .milliseconds(400))
            let messages: [StreamMessage]
            if d.hasPrefix("tsk_") {
                let m = store.taskModel(d)
                await m.load()
                messages = m.messages
            } else {
                let m = store.streamModel(d)
                await m.load()
                messages = m.messages
            }
            guard let a = AttachmentKinds.steppable(messages).first(where: { $0.id == id }) else { return }
            let key = (d.hasPrefix("tsk_") ? "v3:task:" : "v3:agent:") + d
            AttachmentOpener(store: store, nav: nav, messages: messages, draftKey: key).open(a)
            guard let v = nav.viewer else { return }
            await v.load(store.service)
            let w = o.viewer
            if w.contains("clean") { store.drafts.clearAnnotations([v.draftKey, key]) }
            if w.contains("sent") { v.setVersion(.sent) }
            if w.contains("comment") { v.docTool = .comment; v.htmlMode = .annotate }
            if w.contains("lines") { v.tapLine(3); v.tapLine(5) }
            if w.contains("markup") { v.markup = true }
            if w.contains("full") { nav.viewerFull = true }
            if w.contains("seed") {
                let name = v.attachment.name
                store.drafts.update(v.draftKey) { $0.annotations.removeAll { $0.attachmentId == v.attachmentId } }
                v.add(Annotation(quote: "It now waits between attempts, doubling from 250 ms up to a minute", comment: "Say why a minute: the provider's rate limit resets every 60 s."), drafts: store.drafts)
                v.add(Annotation(quote: "Ship it behind a flag first?", lineStart: nil, comment: "Yes, off by default for a week."), drafts: store.drafts)
                _ = name
            }
            if w.contains("notes") {
                try? await Task.sleep(for: .milliseconds(600))
                v.notesShown = true
            }
        }
    }

    static func folders(of path: String) -> [String] {
        let parts = path.split(separator: "/").dropLast()
        var out: [String] = []
        var cur = ""
        for p in parts {
            cur += p + "/"
            out.append(cur)
        }
        return out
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
                        .toolbar { newGoalItem; settingsItem }
                        .withRoutes()
                }
            }
            .badge(ny.all.total)
            .accessibilityLabel(ny.all.total > 0 ? "Now, \(ny.all.title)" : "Now")

            Tab("Agents", systemImage: "terminal", value: AppTab.agents) {
                NavigationStack(path: nav.path(.agents)) {
                    AgentsView()
                        .toolbar { newGoalItem; settingsItem }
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

    private var newGoalItem: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) { NewGoalButton() }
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
            .navigationSplitViewColumnWidth(min: Navigator.sidebarWidth, ideal: Navigator.sidebarWidth, max: 320)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { NewGoalButton() }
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
            // The side pane of the stream or the task shown (on the column, so the detail's toolbar stays its
            // own): the file open in the viewer (web: the file pane at the right edge) first, else the
            // agent's Files, else the Catch up / Actions inspector. With no room the file covers the screen
            // and the files open in a sheet.
            .inspector(isPresented: Binding(get: { inspectorRoute != nil && (nav.viewerInPane || nav.filesInPane || nav.inspectorShown) }, set: { shown in
                guard !shown else { return }
                if nav.viewerInPane { nav.closeViewer() } else if nav.filesInPane { nav.closeFiles() } else if nav.inspectorFits { nav.inspector = false }
            })) {
                Group {
                    if nav.viewerInPane, let v = nav.viewer {
                        NavigationStack {
                            AttachmentViewerScreen(model: v, inPane: true) { nav.closeViewer() }
                        }
                        .inspectorColumnWidth(min: 360, ideal: max(400, min(820, nav.detailWidth / 2)), max: 1000)
                    } else if nav.filesInPane, let f = nav.files {
                        FilesPaneView(model: f, inPane: true) { nav.closeFiles() }
                            .inspectorColumnWidth(min: 300, ideal: 380, max: 560)
                    } else {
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
                }
            }
            // Measured around the inspector: the conversation and the pane together.
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { nav.detailWidth = $0 }
        }
        // Another agent or task: the file closes; the Files stay only on the same agent.
        .onChange(of: nav.selection) { _, sel in
            nav.closeViewer()
            if let f = nav.files {
                let same: Bool = switch sel {
                case .route(.agent(let id)): id == f.sessionId
                case .route(.task(let id)): store.taskModel(id).recipient == f.sessionId
                default: false
                }
                if !same { nav.closeFiles() }
            }
        }
        // Beside: the columns side by side; the drawer: the sidebar over the detail (☰ brings it).
        .navigationSplitViewStyle(SidebarPlacementStyle(placement: nav.sidebarPlacement))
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
            if nav.sidebarPlacement == .drawer {
                // No sidebar beside it: the Agents list itself (the web's phone home), not an empty pick.
                AgentsView()
            } else {
                ContentUnavailableView("Pick an agent", systemImage: "terminal", description: Text("Its tasks and what waits on you show here."))
            }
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

/// The split view's style for the sidebar's placement: side by side (balanced) where it stays beside,
/// over the detail (prominent detail: the ☰ drawer) where it does not.
struct SidebarPlacementStyle: NavigationSplitViewStyle {
    let placement: Navigator.SidebarPlacement

    @ViewBuilder func makeBody(configuration: Configuration) -> some View {
        switch placement {
        case .beside: BalancedNavigationSplitViewStyle().makeBody(configuration: configuration)
        case .drawer: ProminentDetailNavigationSplitViewStyle().makeBody(configuration: configuration)
        }
    }
}
