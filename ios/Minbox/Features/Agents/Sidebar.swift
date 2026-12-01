import SwiftUI

// The sidebar (web AgentNav.tsx SidebarNav + SidebarTree.tsx Frame): one at every size. Compact width:
// the home at full width (Actions dock at its bottom), and the ☰ drawer over every other screen; regular
// width: the column beside the detail (or its drawer). On top, New message, Search and Chief (the web
// lists them under the list; here they stay reachable above a long one); then the row above the list (what
// waits on the person, the density, the filter menu), the agent strip (grouped by Status or None), and
// the list.

/// The sidebar as a whole List.
struct SidebarList: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        List {
            SidebarNavRows()
            SidebarSummaryRow()
            if nav.sb.group != .agent && nav.sb.strip && !nav.reordering {
                AgentStrip()
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            AgentsList(selected: nav.current)
        }
        .mbList()
        .reorderMode(nav.reordering)
        .refreshable { await store.refreshAll() }
    }
}

/// New message, Search, Chief (its needs-you badge).
struct SidebarNavRows: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        let ny = store.needsYou()
        let chiefCount = store.chiefId.flatMap { ny.byAgent[$0]?.total } ?? 0
        Group {
            item("New message", symbol: "square.and.pencil", id: "nav-new-message") {
                nav.compose = ComposeModel(store: store, preselect: nav.openAgent)
            }
            item("Search", symbol: "magnifyingglass", id: "nav-search") { nav.searching = true }
            // Where there is no bottom bar with Chief's panel (a phone, an unfolded Duo in portrait): Chief's
            // stream in one tap, or (never started) the Chief screen to start it.
            if !nav.chiefBar {
                item("Chief", symbol: "sparkles", id: "nav-chief", count: chiefCount, selected: store.chiefId.map { nav.current == .route(.agent($0)) } ?? (nav.current == .route(.chief))) {
                    if let c = store.chiefId { nav.open(.agent(c)) } else { nav.open(.chief) }
                }
            }
        }
    }

    private func item(_ title: String, symbol: String, id: String, count: Int = 0, selected: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: symbol)
                    .font(.body)
                    .foregroundStyle(MB.fg2)
                    .frame(width: 24)
                Text(title).font(.body.weight(.medium)).foregroundStyle(MB.fg)
                Spacer()
                if count > 0 {
                    CountBadge(count: count, style: .needsYou).accessibilityLabel(NeedsYouCount.words(count))
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .mbRow(selected: selected)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(id)
    }
}

/// The row above the list: what waits on the person (as marks, said in full), the density, and the
/// filter menu (lit when the list is not the default one).
struct SidebarSummaryRow: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        let ny = store.needsYou()
        let read = store.tasks(in: [.read]).count
        // Chief is not listed, but what it waits on counts: said in the label (SidebarTree.tsx fromChief).
        let fromChief = store.chiefId.flatMap { ny.byAgent[$0]?.total } ?? 0
        let needs = ny.all.title + (fromChief > 0 ? " (\(fromChief) from Chief)" : "")
        let spoken = [ny.all.total > 0 ? needs : "", read > 0 ? "\(read) done, unread" : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        HStack(spacing: 10) {
            HStack(spacing: 10) {
                if ny.all.total == 0 && read == 0 {
                    Text("Nothing waits on you").font(MBFont.meta).foregroundStyle(MB.subtle).lineLimit(1)
                }
                if ny.all.total > 0 { mark("questionmark.circle.fill", MB.wait, ny.all.total) }
                if read > 0 { mark("circle.inset.filled", MB.work, read) }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken.isEmpty ? "Nothing waits on you" : spoken)
            .accessibilityIdentifier("sb-summary")
            Spacer(minLength: 4)
            ViewThatFits(in: .horizontal) {
                Picker("Density", selection: $nav.sb.density) {
                    ForEach(SbDensity.allCases) { d in Text(d.label).tag(d) }
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityIdentifier("sb-density")
                Color.clear.frame(width: 0, height: 0)
            }
            SidebarFilterMenu()
        }
        .padding(.top, 6)
        .frame(minHeight: 44)
        .mbRow()
    }

    private func mark(_ symbol: String, _ tone: Color, _ n: Int) -> some View {
        HStack(spacing: 3) {
            Image(systemName: symbol).foregroundStyle(tone)
            Text("\(n)").foregroundStyle(MB.fg2).monospacedDigit()
        }
        .font(MBFont.meta.weight(.semibold))
    }
}

/// The filter menu: which states show, Group by, Agents across the top, Sort tasks, Density, Reset to
/// default, Show all, Reorder agents. Kept as the web keeps them (SidebarPrefs).
struct SidebarFilterMenu: View {
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        let on = nav.sb.filterOn
        Menu {
            Section("Show tasks") {
                ForEach(SbState.allCases.filter { !$0.isMark }) { s in stateToggle(s) }
            }
            Section {
                ForEach(SbState.allCases.filter(\.isMark)) { s in stateToggle(s) }
            }
            Section("Group by") {
                Picker("Group by", selection: $nav.sb.group) {
                    ForEach(SbGroup.allCases) { g in Text(g.label).tag(g) }
                }
                .pickerStyle(.inline)
                Toggle("Agents across the top", isOn: $nav.sb.strip)
                    .disabled(nav.sb.group == .agent)
                    .accessibilityIdentifier("sb-strip-toggle")
            }
            Section {
                Picker(selection: $nav.sb.sort) {
                    ForEach(TaskSort.allCases) { s in Text(s.label).tag(s) }
                } label: {
                    Label("Sort tasks", systemImage: "arrow.up.arrow.down.circle")
                    Text(nav.sb.sort.label)
                }
                .pickerStyle(.menu)
                .accessibilityIdentifier("agents-sort")
                Picker(selection: $nav.sb.density) {
                    ForEach(SbDensity.allCases) { d in Text(d.label).tag(d) }
                } label: {
                    Label("Density", systemImage: "list.bullet.indent")
                    Text(nav.sb.density.label)
                }
                .pickerStyle(.menu)
            }
            Section {
                Button { nav.sb.reset() } label: { Label("Reset to default", systemImage: "arrow.counterclockwise") }
                    .accessibilityIdentifier("sb-filter-reset")
                Button { nav.sb.filter = Set(SbState.allCases) } label: { Label("Show all", systemImage: "eye") }
                    .accessibilityIdentifier("sb-filter-all")
                Button {
                    nav.sb.group = .agent
                    nav.reordering = true
                } label: { Label("Reorder agents", systemImage: "arrow.up.arrow.down") }
                    .accessibilityIdentifier("agents-reorder")
                Button { nav.choosing = true } label: { Label("Choose your sidebar…", systemImage: "sidebar.left") }
                    .accessibilityIdentifier("sb-choose")
            }
            // These act and close the menu (the toggles and pickers above keep it open).
            .menuActionDismissBehavior(.enabled)
        } label: {
            HStack(spacing: 3) {
                Image(systemName: "line.3.horizontal.decrease")
                Text("\(nav.sb.filter.count)").monospacedDigit()
            }
            .font(MBFont.meta.weight(.semibold))
            .foregroundStyle(on ? MB.fg : MB.subtle)
            .padding(.horizontal, 8)
            .frame(minWidth: 44, minHeight: 30)
            .background(on ? MB.rowCurrent : Color.clear, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .menuActionDismissBehavior(.disabled)
        .accessibilityLabel("Filter, group and sort tasks")
        .accessibilityValue(nav.sb.spoken)
        .accessibilityIdentifier("agents-filter")
    }

    private func stateToggle(_ s: SbState) -> some View {
        Toggle(s.label, isOn: Binding(
            get: { nav.sb.filter.contains(s) },
            set: { on in if on { nav.sb.filter.insert(s) } else { nav.sb.filter.remove(s) } }
        ))
        .accessibilityIdentifier("sb-filter-\(s.rawValue)")
    }
}

// MARK: - The agent strip

/// Every agent side by side across the top (web AgentStrip.tsx; grouped by Status or None): a round
/// neutral mark with its initials (a dot: blue working, amber needs you; nothing idle) and its name under
/// it. A tap opens its stream; the open agent's item (its stream or one of its tasks) is the only filled
/// one. Scrolls sideways with no indicator; the edge with more past it fades.
struct AgentStrip: View {
    /// A preview's own agents (the sidebar chooser); nil: the person's.
    var interactive = true
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @State private var more: (leading: Bool, trailing: Bool) = (false, false)

    var body: some View {
        let agents = store.orderedAgents
        let ny = store.needsYou().byAgent
        let open = openAgent
        if !agents.isEmpty {
            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    HStack(spacing: 4) {
                        ForEach(agents) { a in
                            item(a, needs: (ny[a.id]?.total ?? 0) > 0, selected: a.id == open)
                                .id(a.id)
                        }
                    }
                    .padding(.horizontal, 12)
                }
                .scrollIndicators(.hidden)
                .onScrollGeometryChange(for: [Bool].self) { g in
                    [g.contentOffset.x > 1, g.contentOffset.x + g.containerSize.width < g.contentSize.width - 1]
                } action: { _, v in more = (v[0], v[1]) }
                .mask(fade)
                .onAppear { if let open { proxy.scrollTo(open) } }
                .onChange(of: open) { _, o in if let o { withAnimation { proxy.scrollTo(o) } } }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Agents")
            .accessibilityIdentifier("sb-strip")
        }
    }

    /// The open agent: its stream, or the agent of the open task.
    private var openAgent: String? {
        if let a = nav.openAgent { return a }
        if let t = nav.openTask, let task = store.task(t) { return TaskState.owner(task, sessions: store.sessions) }
        return nil
    }

    private var fade: some View {
        HStack(spacing: 0) {
            LinearGradient(colors: [.black.opacity(more.leading ? 0 : 1), .black], startPoint: .leading, endPoint: .trailing).frame(width: 24)
            Rectangle().fill(.black)
            LinearGradient(colors: [.black, .black.opacity(more.trailing ? 0 : 1)], startPoint: .leading, endPoint: .trailing).frame(width: 24)
        }
    }

    private func item(_ a: Session, needs: Bool, selected: Bool) -> some View {
        let working = a.status == "working" || a.status == "starting"
        return Button { if interactive { nav.open(.agent(a.id)) } } label: {
            VStack(spacing: 4) {
                ZStack(alignment: .topTrailing) {
                    Circle()
                        .fill(MB.chip)
                        .frame(width: 40, height: 40)
                        .overlay(Text(Self.initials(a.displayName)).font(.footnote.weight(.semibold)).foregroundStyle(MB.fg2))
                    if needs || working {
                        Circle()
                            .fill(needs ? MB.wait : MB.work)
                            .frame(width: 10, height: 10)
                            .overlay(Circle().strokeBorder(MB.bg, lineWidth: 2))
                            .offset(x: 1, y: -1)
                    }
                }
                Text(a.displayName)
                    .font(.caption2)
                    .foregroundStyle(MB.fg2)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            .frame(width: 64)
            .padding(.vertical, 6)
            .background(selected ? MB.rowCurrent : Color.clear, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(a.displayName)
        .accessibilityValue(needs ? "Needs you" : working ? "Working" : "")
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("strip-\(a.name)")
    }

    /// The agent's initials: the first letters of its first two words, else its first two letters.
    static func initials(_ name: String) -> String {
        let words = name.split { !$0.isLetter && !$0.isNumber }.filter { !$0.isEmpty }
        if words.count >= 2 { return (String(words[0].prefix(1)) + String(words[1].prefix(1))).uppercased() }
        return String((words.first ?? Substring(name)).prefix(2)).uppercased()
    }
}
