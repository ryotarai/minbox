import SwiftUI
import UIKit

// The two shells (web 2026-12-01/02: one set of screens at every size, no back button). Structure follows
// the width class only (never the device, the orientation or the screen): compact width (an iPhone, an
// iPhone Duo folded, an iPad's narrow Split View window) gets one stack whose root is the home, the
// sidebar at full width with every open request in the Actions dock at its bottom; whatever is opened is
// pushed (the history the system's edge swipe walks back), and its header starts with ☰, the same sidebar
// as a drawer. Regular width (an iPad, an iPhone Duo unfolded, 669 × 951 pt) gets the sidebar beside the
// detail where 700 pt are left beside it, else behind ☰ as a drawer (Navigator.placement). Both read the
// same Navigator, so the place survives a fold, a rotation or a window resize.

struct MainShell: View {
    let model: AppModel
    @Environment(AppStore.self) private var store
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var nav: Navigator
    @State private var showSettings = false

    init(model: AppModel) {
        self.model = model
        let nav = Navigator()
        if model.options.sidebarHidden { nav.sidebarHidden = true }
        if model.options.inspectorOff { nav.inspector = false }
        // The demo starts with Chief's panel folded (a run before may have left it open), or as asked.
        if model.options.demo {
            nav.chiefPanel = model.options.chiefPanel.map { ChiefPanelState(open: true, task: $0 == "task" ? "tsk_chief_triage" : nil) } ?? ChiefPanelState()
        }
        nav.chiefAuditAtLaunch = model.options.chiefAudit
        if let d = model.options.detail {
            let r: Route = d.hasPrefix("tsk_") ? .task(d) : .agent(d)
            nav.path = [r]
            nav.selection = .route(r)
        } else if model.options.tab == "chief" {
            nav.path = [.chief]
            nav.selection = .route(.chief)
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
            if model.options.search { nav.searching = true }
            if model.options.drawer { nav.drawerOpen = true }
            if model.options.chooser || SidebarChooserLogic.due(UserDefaults.standard, version: Bundle.main.appVersion, demo: model.options.demo) {
                nav.choosing = true
            }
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
        .sheet(item: $nav.compose) { m in
            ComposeSheet(model: m)
                .environment(store)
                .environment(nav)
        }
        .sheet(isPresented: $nav.searching) {
            SearchSheet()
                .environment(store)
                .environment(nav)
        }
        .sheet(isPresented: $nav.choosing) {
            SidebarChooser()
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
        if let id = a.undoSnooze {
            Task { await store.unsnooze(id: id) }
        } else if case .agent(let sid) = a.route, let m = a.highlight {
            RefOpener(store: store, nav: nav).openMessage(session: sid, message: m, task: "")
        } else if let r = a.route {
            nav.open(r)
        }
    }

    /// -MinboxCompose message / -MinboxComposeTo <agent id>: the New message sheet open at launch
    /// (screenshots, UI tests), that agent picked.
    func seedCompose() {
        guard model.options.compose == "message" else { return }
        let m = ComposeModel(store: store, preselect: nil)
        if let to = model.options.composeTo { m.agent = to }
        nav.compose = m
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

/// One stack (compact width): the home, then what was opened from it.
struct CompactShell: View {
    @Binding var showSettings: Bool
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        NavigationStack(path: $nav.path) {
            HomeView(showSettings: $showSettings)
                .withRoutes(drawer: true)
        }
        .overlay { SidebarDrawer(showSettings: $showSettings) }
        .tint(MB.fg)
    }
}

/// The phone's home (web V3App phoneHome): the sidebar at full width, every open request in the Actions
/// dock at its bottom (oldest first, one at a time).
struct HomeView: View {
    @Binding var showSettings: Bool
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @State private var height: CGFloat = 700

    var body: some View {
        SidebarList()
            .safeAreaInset(edge: .top, spacing: 0) { ConnectionNotes() }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !nav.reordering {
                    // A short screen (a folded Duo on its side) keeps some of the list above it.
                    AnswerDock(scope: .all, maxHeight: height < 500 ? max(150, height * 0.35) : AnswerDock.maxHeight(screen: height))
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .navigationTitle("minbox")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ReorderDoneItem()
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                }
            }
    }
}

/// Reconnecting, a failed load, "This changed — refreshed": one line over the list.
struct ConnectionNotes: View {
    @Environment(AppStore.self) private var store

    var body: some View {
        VStack(spacing: 4) {
            if store.connection == .reconnecting {
                NoteBanner(text: "Reconnecting to \(store.serverLabel)…", symbol: "wifi.exclamationmark")
            }
            if let err = store.loadError, store.openRequests == nil {
                NoteBanner(text: "Could not load: \(err)", symbol: "exclamationmark.triangle")
            }
        }
        .padding(.horizontal, 12)
    }
}

/// The ☰ drawer (compact width, off the home): the same sidebar over the screen, min(340, 86%) wide,
/// a scrim behind; a tap outside or a pick closes it.
struct SidebarDrawer: View {
    @Binding var showSettings: Bool
    @Environment(Navigator.self) private var nav
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                if nav.drawerOpen {
                    Color.black.opacity(0.35)
                        .ignoresSafeArea()
                        .onTapGesture { nav.drawerOpen = false }
                        .accessibilityLabel("Close the sidebar")
                        .accessibilityAddTraits(.isButton)
                        .transition(.opacity)
                    NavigationStack {
                        SidebarList()
                            .navigationTitle("minbox")
                            .navigationBarTitleDisplayMode(.inline)
                            .toolbar {
                                ToolbarItem(placement: .topBarLeading) {
                                    Button { nav.home() } label: { Label("Home", systemImage: "house") }
                                        .accessibilityIdentifier("drawer-home")
                                }
                                ReorderDoneItem()
                                ToolbarItem(placement: .topBarTrailing) {
                                    Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                                }
                            }
                    }
                    .frame(width: min(340, geo.size.width * 0.86))
                    .background(MB.bg)
                    .transition(reduceMotion ? .opacity : .move(edge: .leading))
                    .accessibilityIdentifier("sidebar-drawer")
                    .accessibilityAddTraits(.isModal)
                }
            }
            .animation(.snappy(duration: 0.25), value: nav.drawerOpen)
        }
    }
}

/// ☰ at the start of a screen's header: the sidebar as a drawer (compact width; regular width has the
/// split view's own toggle).
struct DrawerButton: View {
    @Environment(Navigator.self) private var nav
    var body: some View {
        Button { nav.drawerOpen = true } label: { Label("Sidebar", systemImage: "line.3.horizontal") }
            .accessibilityIdentifier("drawer-open")
    }
}

/// A sidebar and a detail (regular width).
struct RegularShell: View {
    @Binding var showSettings: Bool
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        NavigationSplitView(columnVisibility: $nav.columns) {
            // Rebuilt when the reorder mode turns on or off: in the split view's sidebar column the List
            // kept its edit mode and toolbar from before (iPadOS 27).
            SidebarList()
                .id(nav.reordering)
                .chiefBarRoom()
                .navigationTitle("minbox")
                .navigationSplitViewColumnWidth(min: Navigator.sidebarWidth, ideal: Navigator.sidebarWidth, max: 320)
                .toolbar {
                    ReorderDoneItem()
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                    }
                }
        } detail: {
            NavigationStack {
                detail
                    .chiefBarRoom()
                    .withRoutes(drawer: false)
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
                            case .chief, nil:
                                EmptyView()
                            }
                        }
                        .inspectorColumnWidth(min: 300, ideal: 340, max: 480)
                    }
                }
                .chiefBarRoom()
            }
            // Measured around the inspector: the conversation and the pane together.
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { nav.detailWidth = $0 }
            // A side pane closed: the detail and its inspector are built again, so Catch up comes back as a
            // column of its own width (swapped in place it stayed an overlay at the file's width, the
            // conversation laid out under it and its Send out of reach: the iPad UI test "sent: the chip goes").
            .id(nav.paneEpoch)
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
        // 700 pt and wider: the bottom bar with Chief's chips, Ask Chief and its floating panel.
        .chiefFloat()
        .tint(MB.fg)
    }

    /// The stream or task the detail shows (its inspector's target).
    private var inspectorRoute: Route? {
        if case .route(let r) = nav.selection, r != .chief { return r }
        return nil
    }

    @ViewBuilder private var detail: some View {
        switch nav.selection {
        case .home, nil:
            if nav.sidebarPlacement == .drawer {
                // No sidebar beside it (an unfolded Duo in portrait: the web's phone width): the home is the
                // sidebar itself, as on a phone.
                HomeView(showSettings: $showSettings)
            } else {
                RegularHome()
            }
        case .route(.chief): ChiefView()
        case .route(.agent(let id)): StreamScreen(sessionId: id).id(id)
        case .route(.task(let id)): TaskScreen(taskId: id).id(id)
        }
    }
}

/// The regular width's detail before anything is opened: a pick prompt, and every open request in the
/// Actions dock at its bottom (the phone's home dock).
struct RegularHome: View {
    @State private var height: CGFloat = 700
    var body: some View {
        ContentUnavailableView("Pick an agent or a task", systemImage: "sidebar.left", description: Text("Its conversation shows here, with what waits on you beside it."))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(MB.bg)
            .safeAreaInset(edge: .top, spacing: 0) { ConnectionNotes() }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                AnswerDock(scope: .all, maxHeight: AnswerDock.maxHeight(screen: height))
                    .frame(maxWidth: 640)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
}

extension View {
    /// The pushed screens of a stack: an agent's page, a task's page, Chief. `drawer`: the compact stack,
    /// whose screens have no ‹ back button but ☰ (the edge swipe still walks back).
    func withRoutes(drawer: Bool) -> some View {
        navigationDestination(for: Route.self) { route in
            Group {
                switch route {
                case .agent(let id): StreamScreen(sessionId: id)
                case .task(let id): TaskScreen(taskId: id)
                case .chief: ChiefView()
                }
            }
            .navigationBarBackButtonHidden(drawer)
            .toolbar {
                if drawer {
                    ToolbarItem(placement: .topBarLeading) { DrawerButton() }
                }
            }
        }
    }
}

// The system's edge swipe back stays on where the back button is hidden (the history is the person's
// way back: no ‹ button anywhere).
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }

    public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        viewControllers.count > 1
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
