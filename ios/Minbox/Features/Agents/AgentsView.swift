import SwiftUI

// The Agents list (web: SidebarTree.tsx, the phone's Agents tab): by agent (each agent, attention
// first, its tasks one indent step in beneath it, foldable) or by status (Needs you, Done · unread,
// Working, Blocked, Later, Done). Tapping an agent or a task opens it. The same list is the regular
// width's sidebar (with Now and Chief above it), where the open item's row carries the current-row tint.

struct AgentsList: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    /// The selected item (regular width); nil in the compact shell.
    var selected: SidebarItem?

    var body: some View {
        switch nav.grouping {
        case .byAgent: byAgent
        case .byStatus: byStatus
        }
    }

    private var byAgent: some View {
        let tree = store.agentTree()
        return Group {
            if tree.isEmpty && store.board != nil {
                Text("No agents yet. Start one from minbox in a browser.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.subtle)
                    .padding(.vertical, 12)
                    .mbRow()
            }
            ForEach(tree) { node in
                let folded = nav.folded.contains(node.id)
                Button { nav.open(.agent(node.id)) } label: {
                    AgentRowView(node: node, folded: folded) {
                        withAnimation(.snappy) {
                            if folded { nav.folded.remove(node.id) } else { nav.folded.insert(node.id) }
                        }
                    }
                }
                .buttonStyle(.plain)
                .mbRow(selected: selected == .route(.agent(node.id)))
                .accessibilityIdentifier("agent-\(node.agent.name)")
                if !folded {
                    ForEach(node.tasks) { row in
                        taskButton(row, agentName: "")
                            .mbRow(selected: selected == .route(.task(row.task.id)), leading: 16 + 15)
                    }
                }
            }
        }
    }

    private var byStatus: some View {
        let rows = store.tasks(in: Set(TaskColumn.allCases))
        let groups: [(TaskColumn, String)] = [(.needs, "Needs you"), (.read, "Done · unread"), (.work, "Working"), (.wait, "Blocked"), (.later, "Later"), (.done, "Done")]
        return ForEach(groups, id: \.0) { col, title in
            let mine = rows.filter { $0.column == col }
            if !mine.isEmpty {
                Section {
                    ForEach(mine, id: \.task.id) { row in
                        taskButton(TaskRow(task: row.task, column: row.column), agentName: agentName(row.task))
                            .mbRow(selected: selected == .route(.task(row.task.id)))
                    }
                } header: {
                    HStack {
                        ListHead(title: title)
                        Text("\(mine.count)").font(MBFont.meta.monospacedDigit()).foregroundStyle(MB.faint).padding(.top, 8)
                    }
                }
            }
        }
    }

    private func taskButton(_ row: TaskRow, agentName: String) -> some View {
        Button { nav.open(.task(row.task.id)) } label: {
            TaskRowView(task: row.task, column: row.column, agentName: agentName)
        }
        .buttonStyle(.plain)
    }

    private func agentName(_ t: BoardTask) -> String {
        TaskState.owner(t, sessions: store.sessions).flatMap { store.session($0)?.displayName } ?? ""
    }
}

/// The Agents tab (compact).
struct AgentsView: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        List {
            AgentsList(selected: nil)
        }
        .mbList()
        .refreshable { await store.refreshAll() }
        .navigationTitle("Agents")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                GroupingMenu(grouping: $nav.grouping)
            }
        }
    }
}

/// "By agent" / "By status".
struct GroupingMenu: View {
    @Binding var grouping: AgentGrouping
    var body: some View {
        Menu {
            Picker("Group", selection: $grouping) {
                ForEach(AgentGrouping.allCases) { g in
                    Label(g.rawValue, systemImage: g == .byAgent ? "person.2" : "circle.grid.2x1").tag(g)
                }
            }
        } label: {
            Label("Group", systemImage: "line.3.horizontal.decrease")
        }
    }
}
