import SwiftUI
import UIKit

// The Agents list (web: SidebarTree.tsx, the phone's Agents tab): by agent (each agent in the person's
// own order, its tasks one indent step in beneath it, foldable) or by status (Needs you, Working,
// Done · unread, Blocked, Done, Later). Tapping an agent or a task opens it. The same list is the regular
// width's sidebar (with Now and Chief above it), where the open item's row carries the current-row tint.
//
// Order: "Reorder agents" in the filter menu puts the list in its edit mode, the agents alone with drag
// handles (List's own reordering, `.onMove`), until Done; an agent's menu (touch and hold) has Move to
// top / up / down, and VoiceOver its actions. (The web drags a row after a 400 ms hold; here the hold
// opens the row's menu and preview, so dragging has the system's own reorder mode.) The order is saved on the server (PUT /api/v3/agents/order) and shared with every device.
// Tasks follow "Sort tasks" in the filter menu. A task row's menu (touch and hold) previews it as the
// web's hover card does: status, agent and project, summary, open requests, next steps, cached Catch up.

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
        let tree = store.agentTree(sort: nav.taskSort)
        return Group {
            if tree.isEmpty && store.board != nil {
                Text("No agents yet. Start one from minbox in a browser.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.subtle)
                    .padding(.vertical, 12)
                    .mbRow()
            }
            if nav.reordering && nav.grouping == .byAgent {
                ForEach(tree) { node in
                    AgentRowView(node: node, folded: true, onFold: nil)
                        .mbRow()
                        .accessibilityIdentifier("agent-\(node.agent.name)")
                }
                .onMove { from, to in store.moveAgents(from: from, to: to) }
            } else {
                ForEach(Array(tree.enumerated()), id: \.element.id) { index, node in
                    AgentGroupRow(node: node, index: index, count: tree.count, selected: selected)
                }
            }
        }
    }

    private var byStatus: some View {
        let rows = store.tasks(in: Set(TaskColumn.allCases), sort: nav.taskSort)
            .filter { r in TaskState.owner(r.task, sessions: store.sessions).flatMap { store.session($0) }?.isChief != true }
        // The web's heads, in its order (STATUS_HEADS).
        let groups: [(TaskColumn, String)] = [(.needs, "Needs you"), (.work, "Working"), (.read, "Done · unread"), (.wait, "Blocked"), (.done, "Done"), (.later, "Later")]
        return ForEach(groups, id: \.0) { col, title in
            let mine = rows.filter { $0.column == col }
            if !mine.isEmpty {
                Section {
                    ForEach(mine, id: \.task.id) { row in
                        TaskRowButton(row: TaskRow(task: row.task, column: row.column), agentName: agentName(row.task))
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

    private func agentName(_ t: BoardTask) -> String {
        TaskState.owner(t, sessions: store.sessions).flatMap { store.session($0)?.displayName } ?? ""
    }
}

/// An agent and its tasks as one row of the list (they move together when the agent is dragged).
private struct AgentGroupRow: View {
    let node: AgentNode
    let index: Int
    let count: Int
    let selected: SidebarItem?
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    // Each its own list row: a list row has one context menu (the agent's, or the task's with its preview).
    var body: some View {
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
        .contextMenu { agentMenu }
        .accessibilityIdentifier("agent-\(node.agent.name)")
        .accessibilityHint("Touch and hold for Move up, Move down and Move to top")
        .accessibilityActions { moveActions }
        if !folded {
            ForEach(node.tasks) { row in
                TaskRowButton(row: row, agentName: "")
                    .mbRow(selected: selected == .route(.task(row.task.id)), leading: 16 + 15)
            }
        }
    }

    @ViewBuilder private var agentMenu: some View {
        Button { nav.compose = NewMessageModel(store: store, to: node.id) } label: {
            Label("New message to \(node.agent.displayName)", systemImage: "square.and.pencil")
        }
        Divider()
        Button { store.moveAgent(node.id, to: 0) } label: { Label("Move to top", systemImage: "arrow.up.to.line") }
            .disabled(index <= 0)
        Button { store.moveAgent(node.id, to: index - 1) } label: { Label("Move up", systemImage: "arrow.up") }
            .disabled(index <= 0)
        Button { store.moveAgent(node.id, to: index + 1) } label: { Label("Move down", systemImage: "arrow.down") }
            .disabled(index >= count - 1)
    }

    @ViewBuilder private var moveActions: some View {
        if index > 0 {
            Button("Move to top") { store.moveAgent(node.id, to: 0) }
            Button("Move up") { store.moveAgent(node.id, to: index - 1) }
        }
        if index < count - 1 {
            Button("Move down") { store.moveAgent(node.id, to: index + 1) }
        }
    }
}

/// A task's row as a button that opens it, with its menu and its preview (touch and hold).
struct TaskRowButton: View {
    let row: TaskRow
    var agentName = ""
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        Button { nav.open(.task(row.task.id)) } label: {
            TaskRowView(task: row.task, column: row.column, agentName: agentName)
        }
        .buttonStyle(.plain)
        .contextMenu {
            RowTaskMenu(task: row.task)
        } preview: {
            TaskPreviewCard(task: row.task, column: row.column)
                .environment(store)
        }
        .accessibilityIdentifier("task-\(row.task.id)")
    }
}

/// A task row's menu (the task page's menu, less what needs the page): Later, Mark done / Reopen, open its
/// agent, copy its title or ID.
struct RowTaskMenu: View {
    let task: BoardTask
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        let later = TaskState.laterOf(at: task.laterAt, until: task.laterUntil) != nil
        let svc = store.service
        let id = task.id
        Button { nav.open(.task(id)) } label: { Label("Open", systemImage: "arrow.up.right") }
        if later {
            Button { Task { await store.act("Back from Later") { try await svc.unlater(id: id) } } } label: { Label("Back from Later", systemImage: "arrow.uturn.up") }
        } else {
            Button { Task { await store.act("Set aside") { try await svc.later(taskId: id, until: nil) } } } label: { Label("Later", systemImage: "arrow.down.to.line") }
            Button { Task { await store.act("Set aside until tomorrow") { try await svc.later(taskId: id, until: TaskMenuItems.tomorrow()) } } } label: { Label("Later until tomorrow 9:00", systemImage: "sunrise") }
        }
        let done = task.status == .done
        Button { Task { await store.act(done ? "Reopened" : "Marked done") { try await svc.patchTask(id: id, TaskPatch(status: done ? .working : .done)) } } } label: {
            Label(done ? "Reopen" : "Mark done", systemImage: done ? "arrow.uturn.backward.circle" : "checkmark.circle")
        }
        Divider()
        if let owner = TaskState.owner(task, sessions: store.sessions) {
            Button { nav.open(.agent(owner)) } label: { Label("Open \(store.session(owner)?.displayName ?? "the agent")", systemImage: "terminal") }
        }
        Button {
            UIPasteboard.general.string = task.title
            store.showToast("Copied")
        } label: { Label("Copy title", systemImage: "doc.on.doc") }
        Button {
            UIPasteboard.general.string = id
            store.showToast("ID copied")
        } label: { Label("Copy ID", systemImage: "number") }
    }
}

/// The Agents tab (compact).
struct AgentsView: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        List {
            AgentsList(selected: nil)
        }
        .mbList()
        .refreshable { await store.refreshAll() }
        .reorderMode(nav.reordering)
        .navigationTitle("Agents")
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                AgentsFilterMenu()
            }
            ReorderDoneItem()
        }
    }
}

/// The filter menu: the grouping (By agent / By status) and "Sort tasks" (kept on this device); Reset to
/// default.
struct AgentsFilterMenu: View {
    @Environment(Navigator.self) private var nav

    var body: some View {
        @Bindable var nav = nav
        Menu {
            Picker("Group", selection: $nav.grouping) {
                ForEach(AgentGrouping.allCases) { g in
                    Label(g.rawValue, systemImage: g == .byAgent ? "person.2" : "circle.grid.2x1").tag(g)
                }
            }
            .pickerStyle(.inline)
            // A submenu named for what it sets, showing the order chosen ("Sort tasks · Status").
            Picker(selection: $nav.taskSort) {
                ForEach(TaskSort.allCases) { s in Text(s.label).tag(s) }
            } label: {
                Label("Sort tasks", systemImage: "arrow.up.arrow.down.circle")
                Text(nav.taskSort.label)
            }
            .pickerStyle(.menu)
            .accessibilityIdentifier("agents-sort")
            Button { nav.taskSort = .default } label: { Label("Reset to default", systemImage: "arrow.counterclockwise") }
                .disabled(nav.taskSort == .default)
            Divider()
            Button {
                nav.grouping = .byAgent
                nav.reordering = true
            } label: { Label("Reorder agents", systemImage: "arrow.up.arrow.down") }
                .accessibilityIdentifier("agents-reorder")
        } label: {
            Label("Filter and sort", systemImage: "line.3.horizontal.decrease")
        }
        .accessibilityValue("\(nav.grouping.rawValue), tasks sorted by \(nav.taskSort.label)")
        .accessibilityIdentifier("agents-filter")
    }
}
