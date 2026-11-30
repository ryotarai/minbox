import SwiftUI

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
        if let d = model.options.detail {
            nav.paths[tab] = [d.hasPrefix("tsk_") ? .task(d) : .agent(d)]
        }
        _nav = State(initialValue: nav)
    }

    var body: some View {
        @Bindable var store = store
        Group {
            if sizeClass == .regular {
                RegularShell(showSettings: $showSettings)
            } else {
                CompactShell(showSettings: $showSettings)
            }
        }
        .environment(nav)
        .onAppear { nav.setRegular(sizeClass == .regular) }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { nav.windowWidth = $0 }
        .onChange(of: sizeClass) { _, c in nav.setRegular(c == .regular) }
        .overlay(alignment: .bottom) {
            if let t = store.toast {
                ToastView(text: t)
                    .padding(.bottom, 72)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: store.toast)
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
                        .toolbar { settingsItem }
                        .withRoutes()
                }
            }
            .badge(ny.all.total)
            .accessibilityLabel(ny.all.total > 0 ? "Now, \(ny.all.title)" : "Now")

            Tab("Agents", systemImage: "terminal", value: AppTab.agents) {
                NavigationStack(path: nav.path(.agents)) {
                    AgentsView()
                        .toolbar { settingsItem }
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
        NavigationSplitView {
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
            .refreshable { await store.refreshAll() }
            .navigationTitle("minbox")
            .navigationSplitViewColumnWidth(min: 280, ideal: 320, max: 400)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    GroupingMenu(grouping: $nav.grouping)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                }
            }
        } detail: {
            NavigationStack {
                detail
                    .withRoutes()
            }
        }
        .tint(MB.fg)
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
