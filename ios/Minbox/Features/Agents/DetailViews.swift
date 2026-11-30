import SwiftUI

// An agent's page and a task's page, phase 1: what the app already knows of them (status, reason,
// checklist, report, where it runs), its open requests answered in place, and a placeholder where the
// stream (the conversation and the reply box) comes in phase 2.

struct AgentDetailView: View {
    let id: String
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        let node = store.agentTree().first { $0.id == id }
        let session = store.session(id)
        List {
            if let session {
                Section {
                    LabeledContent("Status", value: session.status.isEmpty ? "—" : session.status.capitalized)
                    if !session.title.isEmpty { LabeledContent("Doing", value: session.title) }
                    LabeledContent("Coding agent", value: agentKind(session.agent))
                    if let p = store.project(session.projectId) { LabeledContent("Project", value: p.name) }
                    if !session.cwd.isEmpty {
                        LabeledContent("Folder") { Text(session.cwd).font(MBFont.mono).textSelection(.enabled) }
                    }
                    if !session.hostName.isEmpty { LabeledContent("Host", value: session.hostName) }
                }
                let requests = store.nowRequests().filter { $0.sessionId == id }
                if !requests.isEmpty {
                    Section("Waiting on you") {
                        ForEach(requests, id: \.id) { r in RequestBlock(request: r) }
                    }
                }
                if let node, !node.tasks.isEmpty {
                    Section("Tasks") {
                        ForEach(node.tasks) { row in
                            Button { nav.open(.task(row.task.id)) } label: {
                                TaskRowView(task: row.task, column: row.column)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                Section {
                    PhaseNote(text: "Stream view comes in phase 2: the agent's messages, its terminal and the reply box.")
                }
            } else {
                PhaseNote(text: "This agent is not in the list anymore.")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(MB.bg)
        .navigationTitle(session?.displayName ?? "Agent")
        .navigationBarTitleDisplayMode(.inline)
    }

    private func agentKind(_ a: String) -> String {
        switch a {
        case "pi": "Pi"
        case "opencode": "OpenCode"
        case "", "claude": "Claude Code"
        default: a
        }
    }
}

struct TaskDetailView: View {
    let id: String
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        let task = store.task(id)
        List {
            if let task {
                let column = TaskState.column(task) ?? .done
                let word = TaskState.word(task, column: column)
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(task.title)
                            .font(.title3.weight(.semibold))
                            .foregroundStyle(MB.fg)
                        HStack(spacing: 6) {
                            StatusMark(symbol: column.mark.symbol, tone: column.mark.tone)
                            StateWord(label: word.label, tone: word.tone)
                            if task.isGoal { Text("Goal").font(MBFont.rowSub.weight(.medium)).foregroundStyle(MB.purple) }
                        }
                        if !task.reason.isEmpty, column == .needs || column == .wait {
                            Text(task.reason).font(.subheadline).foregroundStyle(MB.muted)
                        }
                    }
                    .padding(.vertical, 4)
                    if let owner = TaskState.owner(task, sessions: store.sessions), let s = store.session(owner) {
                        Button { nav.open(.agent(owner)) } label: {
                            LabeledContent("Agent", value: s.displayName)
                        }
                        .buttonStyle(.plain)
                    }
                    if let p = store.project(task.projectId) { LabeledContent("Project", value: p.name) }
                }
                let requests = store.nowRequests().filter { $0.taskId == id }
                if !requests.isEmpty {
                    Section("Waiting on you") {
                        ForEach(requests, id: \.id) { r in RequestBlock(request: r) }
                    }
                }
                if !task.summary.isEmpty || !task.detail.isEmpty {
                    Section("Summary") {
                        if !task.summary.isEmpty { Text(inlineMarkdown(task.summary)).foregroundStyle(MB.body) }
                        if !task.detail.isEmpty { Text(inlineMarkdown(task.detail)).font(.subheadline).foregroundStyle(MB.muted) }
                    }
                }
                let items = task.isGoal && !task.criteria.isEmpty ? task.criteria : task.steps
                if !items.isEmpty {
                    Section {
                        ForEach(Array(items.enumerated()), id: \.offset) { _, s in
                            StepRow(step: s, current: s == items.leaves.first { !$0.done } && task.status != .done)
                            ForEach(Array(s.steps.enumerated()), id: \.offset) { _, sub in
                                StepRow(step: sub, current: false).padding(.leading, 22)
                            }
                        }
                    } header: {
                        HStack {
                            Text(task.isGoal ? "Done when" : "Checklist")
                            Spacer()
                            Text(TaskState.progress(task)).monospacedDigit()
                        }
                    }
                }
                if !task.report.isEmpty {
                    Section("Report") { Text(inlineMarkdown(task.report)).foregroundStyle(MB.body) }
                }
                Section {
                    PhaseNote(text: "Stream view comes in phase 2: the task's messages, its timeline and the reply box.")
                }
            } else {
                PhaseNote(text: "This task is not on the Board anymore (done over a week ago, or removed).")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(MB.bg)
        .navigationTitle(task?.title ?? "Task")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// A request in a page: its title and its card.
struct RequestBlock: View {
    let request: AgentRequest
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StatusMark(symbol: request.kind?.symbol ?? "questionmark.circle", tone: request.kind == .question ? .needsYou : .idle)
                VStack(alignment: .leading, spacing: 2) {
                    Text(request.displayTitle).font(MBFont.cardTitle).foregroundStyle(MB.fg)
                    Text([request.kind?.cardLabel ?? "Request", ago(request.createdAt)].filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(MBFont.meta)
                        .foregroundStyle(MB.subtle)
                }
            }
            RequestCard(request: request)
        }
        .padding(.vertical, 6)
    }
}

/// A checklist step: a ring, green and filled when done, half-filled blue when in progress.
struct StepRow: View {
    let step: Step
    let current: Bool
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: step.done ? "checkmark.circle.fill" : current ? "circle.lefthalf.filled" : "circle")
                .foregroundStyle(step.done ? MB.ok : current ? MB.work : MB.faint)
                .accessibilityHidden(true)
            Text(step.text)
                .font(.subheadline)
                .foregroundStyle(step.done ? MB.subtle : MB.body)
                .strikethrough(step.done, color: MB.faint)
            if current {
                Text("now").font(.caption.weight(.semibold)).foregroundStyle(MB.work)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(step.done ? "Done" : current ? "In progress" : "To do")
    }
}

/// What a later phase brings.
struct PhaseNote: View {
    let text: String
    var body: some View {
        Label(text, systemImage: "hammer")
            .font(.footnote)
            .foregroundStyle(MB.subtle)
    }
}
