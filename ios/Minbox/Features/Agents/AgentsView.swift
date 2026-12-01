import SwiftUI
import UIKit

// The sidebar's list (web: SidebarTree.tsx; the phone's home at full width, the regular width's sidebar,
// the ☰ drawer). Grouped as the filter menu says (SidebarPrefs): by Agent (each agent in the person's own
// order, its shown tasks one indent step in beneath it, foldable; last, a quiet "Recent" fold of what the
// filter hides from the last 24 hours, with Recent off), by Status (Needs you, Working, Done · unread
// open; Blocked, Done, Later folded) or None (one flat list, each row naming its agent). "Show older"
// brings in ten older tasks a press. Tapping an agent or a task opens it; the open item's row is the only
// filled one.
//
// Order: "Reorder agents" in the filter menu puts the list in its edit mode, the agents alone with drag
// handles (List's own reordering, `.onMove`), until Done; an agent's menu (touch and hold) has Move to
// top / up / down, and VoiceOver its actions. (The web drags a row after a 400 ms hold; here the hold
// opens the row's menu and preview, so dragging has the system's own reorder mode.) The order is saved on the server (PUT /api/v3/agents/order) and shared with every device.
// A task row's menu (touch and hold) previews it as the web's hover card does: status, agent and
// project, summary, open requests, next steps, cached Catch up.

struct AgentsList: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    /// The current item (the only filled row).
    var selected: SidebarItem?
    /// Sample prefs for a preview (the sidebar chooser); nil: the person's.
    var prefs: SidebarPrefs?

    private var sb: SidebarPrefs { prefs ?? nav.sb }

    var body: some View {
        if nav.reordering && prefs == nil {
            reorder
        } else {
            switch sb.group {
            case .agent: byAgent
            case .status: byStatus
            case .all: byNone
            }
        }
    }

    /// The reorder mode: the agents alone, with drag handles.
    private var reorder: some View {
        let tree = store.agentTree(sort: sb.sort)
        return ForEach(tree) { node in
            AgentRowView(node: node, folded: true, onFold: nil)
                .mbRow()
                .accessibilityIdentifier("agent-\(node.agent.name)")
        }
        .onMove { from, to in store.moveAgents(from: from, to: to) }
    }

    private var byAgent: some View {
        let tree = store.agentTree(sort: sb.sort)
        let groups = SidebarFilter.agentGroups(tree, prefs: sb, more: nav.olderPresses, keep: prefs == nil ? nav.openTask : nil)
        let recentOn = sb.filter.contains(.recent)
        return Group {
            if tree.isEmpty && store.board != nil {
                Text("No agents yet. Start one from minbox in a browser.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.subtle)
                    .padding(.vertical, 12)
                    .mbRow()
            }
            ForEach(Array(groups.enumerated()), id: \.element.id) { index, g in
                AgentGroupRow(group: g, index: index, count: groups.count, selected: selected, density: sb.density)
                let folded = nav.folded.contains(g.id) && !g.visible.isEmpty
                if !folded {
                    if !g.recent.isEmpty {
                        RecentFoldRow(agentId: g.id, name: g.node.agent.displayName)
                        if nav.recentOpen[g.id] == true {
                            ForEach(g.recent) { row in
                                TaskRowButton(row: row, compact: sb.density == .compact)
                                    .mbRow(selected: selected == .route(.task(row.task.id)), leading: 16 + 15)
                            }
                            if g.older { ShowOlderRow(key: g.id, label: "Show older, \(g.node.agent.displayName)", indent: true) }
                        }
                    } else if recentOn && g.older {
                        ShowOlderRow(key: g.id, label: "Show older, \(g.node.agent.displayName)", indent: true)
                    }
                }
            }
        }
    }

    /// Every task but Chief's, in its column.
    private var listed: [TaskRow] {
        store.tasks(in: Set(TaskColumn.allCases))
            .filter { r in TaskState.owner(r.task, sessions: store.sessions).flatMap { store.session($0) }?.isChief != true }
            .map { TaskRow(task: $0.task, column: $0.column) }
    }

    private var byStatus: some View {
        let flat = SidebarFilter.flat(listed, prefs: sb, more: nav.olderPresses[""] ?? 0, keep: prefs == nil ? nav.openTask : nil)
        return Group {
            ForEach(SidebarFilter.statusHeads, id: \.column) { head in
                let mine = flat.rows.filter { $0.column == head.column }
                if !mine.isEmpty {
                    let fold = nav.statusFold[head.column.rawValue] ?? !head.open
                    StatusHeadRow(title: head.title, count: mine.count, folded: fold) {
                        withAnimation(.snappy) { nav.statusFold[head.column.rawValue] = !fold }
                    }
                    if !fold {
                        ForEach(mine) { row in
                            TaskRowButton(row: row, agentName: agentName(row.task), compact: sb.density == .compact)
                                .mbRow(selected: selected == .route(.task(row.task.id)))
                        }
                    }
                }
            }
            if flat.older { ShowOlderRow(key: "", label: "Show older tasks", indent: false) }
            if flat.rows.isEmpty && store.board != nil { emptyNote }
        }
    }

    private var byNone: some View {
        let flat = SidebarFilter.flat(listed, prefs: sb, more: nav.olderPresses[""] ?? 0, keep: prefs == nil ? nav.openTask : nil)
        return Group {
            ForEach(flat.rows) { row in
                TaskRowButton(row: row, agentName: agentName(row.task), compact: sb.density == .compact, tagAgent: true)
                    .mbRow(selected: selected == .route(.task(row.task.id)))
            }
            if flat.older { ShowOlderRow(key: "", label: "Show older tasks", indent: false) }
            if flat.rows.isEmpty && store.board != nil { emptyNote }
        }
    }

    private var emptyNote: some View {
        Text("No tasks to show. The filter decides which ones are listed.")
            .font(MBFont.rowSub)
            .foregroundStyle(MB.subtle)
            .padding(.vertical, 12)
            .mbRow()
    }

    private func agentName(_ t: BoardTask) -> String {
        TaskState.owner(t, sessions: store.sessions).flatMap { store.session($0)?.displayName } ?? ""
    }
}

/// A Status view's head ("Needs you · 3"), folding its tasks.
private struct StatusHeadRow: View {
    let title: String
    let count: Int
    let folded: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Text("\(title) · \(count)")
                    .font(MBFont.listHead)
                    .foregroundStyle(MB.subtle)
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(MB.faint)
                    .rotationEffect(.degrees(folded ? 0 : 90))
                Spacer(minLength: 0)
            }
            .padding(.top, 10)
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .mbRow()
        .accessibilityAddTraits(.isHeader)
        .accessibilityValue(folded ? "Folded" : "Open")
        .accessibilityIdentifier("status-head-\(title)")
    }
}

/// The quiet "Recent" fold at the end of an agent's tasks (no count): the recent ones the filter hides.
private struct RecentFoldRow: View {
    let agentId: String
    let name: String
    @Environment(Navigator.self) private var nav

    var body: some View {
        let open = nav.recentOpen[agentId] == true
        Button { withAnimation(.snappy) { nav.recentOpen[agentId] = !open } } label: {
            HStack(spacing: 4) {
                Text("Recent")
                Image(systemName: "chevron.right")
                    .rotationEffect(.degrees(open ? 90 : 0))
                Spacer(minLength: 0)
            }
            .font(.caption2)
            .foregroundStyle(MB.faint)
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .mbRow(leading: 16 + 15 + 26)
        .accessibilityLabel("Recent, \(name)")
        .accessibilityValue(open ? "Open" : "Folded")
        .accessibilityIdentifier("sb-recent-\(agentId)")
    }
}

/// "Show older": the next ten older tasks a press (no count; gone when none is left).
private struct ShowOlderRow: View {
    /// The agent's id, or "" for the flat lists.
    let key: String
    let label: String
    let indent: Bool
    @Environment(Navigator.self) private var nav

    var body: some View {
        Button { nav.olderPresses[key, default: 0] += SidebarFilter.olderPage } label: {
            HStack {
                Text("Show older")
                Spacer(minLength: 0)
            }
            .font(.caption2)
            .foregroundStyle(MB.faint)
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .mbRow(leading: indent ? 16 + 15 + 26 : 16 + 26)
        .accessibilityLabel(label)
        .accessibilityIdentifier("sb-show-older")
    }
}

/// An agent and its tasks as one row of the list (they move together when the agent is dragged).
private struct AgentGroupRow: View {
    let group: SidebarFilter.AgentGroup
    let index: Int
    let count: Int
    let selected: SidebarItem?
    var density: SbDensity = .rich
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    private var node: AgentNode {
        var n = group.node
        n.tasks = group.visible
        return n
    }

    // Each its own list row: a list row has one context menu (the agent's, or the task's with its preview).
    var body: some View {
        let node = self.node
        let folded = nav.folded.contains(node.id)
        Button { nav.open(.agent(node.id)) } label: {
            AgentRowView(node: node, folded: folded, compact: density == .compact) {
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
                TaskRowButton(row: row, agentName: "", compact: density == .compact)
                    .mbRow(selected: selected == .route(.task(row.task.id)), leading: 16 + 15)
            }
        }
    }

    @ViewBuilder private var agentMenu: some View {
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
    var compact = false
    var tagAgent = false
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        Button { nav.open(.task(row.task.id)) } label: {
            TaskRowView(task: row.task, column: row.column, agentName: agentName, compact: compact, tagAgent: tagAgent)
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
