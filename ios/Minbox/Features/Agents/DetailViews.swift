import SwiftUI

// An agent's details (the stream's Tasks sheet): its state, where it runs, what waits on you, and its
// tasks. The stream itself is StreamScreen; a task's page is TaskScreen.

struct AgentDetailView: View {
    let id: String
    /// Opens a task (the stream's sheet closes first).
    var onOpenTask: ((String) -> Void)? = nil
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
                            Button { if let onOpenTask { onOpenTask(row.task.id) } else { nav.open(.task(row.task.id)) } } label: {
                                TaskRowView(task: row.task, column: row.column)
                            }
                            .buttonStyle(.plain)
                        }
                    }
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
