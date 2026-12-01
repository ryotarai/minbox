import Observation
import SwiftUI

// New message (web ComposeDialog.tsx): pick the agent first (the sidebar's agents in the person's order,
// Chief left out; a field filters them by name or project, case-insensitive; the open agent first), then
// the agent's reply box (files, drawing, /goal), its "To" chip back to the list. The draft stays across a
// change of agent and a close. Send posts to the agent's stream and opens it. A full-height sheet.

@MainActor
@Observable
final class ComposeModel: Identifiable {
    let id = UUID()
    /// The agent picked (nil: the list shows).
    var agent: String?
    var filter = ""
    /// The open agent, listed first.
    let preselect: String?

    /// One draft for the dialog, whoever it goes to.
    nonisolated static let draftKey = "v3:compose"

    init(store: AppStore, preselect: String?) {
        self.preselect = preselect
    }

    /// The agents to pick from: in the person's order, the open one first, filtered by name or project.
    static func agents(_ all: [Session], projects: [Project], filter: String, first: String?) -> [Session] {
        let q = filter.trimmingCharacters(in: .whitespaces)
        let name: (Session) -> String = { s in projects.first { $0.id == s.projectId }?.name ?? "" }
        var list = all.filter { !$0.isChief }
        if !q.isEmpty {
            list = list.filter { $0.displayName.localizedCaseInsensitiveContains(q) || name($0).localizedCaseInsensitiveContains(q) }
        }
        if let first, let i = list.firstIndex(where: { $0.id == first }) {
            list.insert(list.remove(at: i), at: 0)
        }
        return list
    }
}

struct ComposeSheet: View {
    @Bindable var model: ComposeModel
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @FocusState private var typing: Bool
    @FocusState private var filtering: Bool

    var body: some View {
        NavigationStack {
            Group {
                if let id = model.agent, let s = store.session(id) {
                    writer(s)
                } else {
                    picker
                }
            }
            .background(MB.bg)
            .navigationTitle("New message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { nav.compose = nil }
                        .accessibilityIdentifier("compose-cancel")
                }
            }
        }
        .presentationDetents([.large])
    }

    // MARK: Pick the agent

    private var picker: some View {
        let list = ComposeModel.agents(store.orderedAgents, projects: store.projects, filter: model.filter, first: model.preselect)
        let ny = store.needsYou().byAgent
        return List {
            TextField("Filter agents by name or project", text: $model.filter)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .focused($filtering)
                .submitLabel(.go)
                .onSubmit { if let f = list.first { pick(f.id) } }
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusCard, style: .continuous))
                .mbRow()
                .accessibilityIdentifier("compose-filter")
            Text("To which agent?")
                .font(MBFont.listHead)
                .foregroundStyle(MB.subtle)
                .padding(.top, 6)
                .mbRow()
            ForEach(list) { s in
                Button { pick(s.id) } label: {
                    HStack(spacing: 10) {
                        Circle().fill(dot(s, needs: (ny[s.id]?.total ?? 0) > 0)).frame(width: 8, height: 8)
                        Text(s.displayName).font(MBFont.rowTitle.weight(.medium)).foregroundStyle(MB.fg)
                        if let p = store.project(s.projectId) {
                            Text(p.name).font(MBFont.meta).foregroundStyle(MB.faint).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .mbRow(selected: s.id == model.preselect)
                .accessibilityIdentifier("compose-agent-\(s.name)")
            }
            if list.isEmpty {
                Text(model.filter.isEmpty ? "No agents yet. Start one from minbox in a browser." : "No agent matches.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.subtle)
                    .mbRow()
            }
        }
        .mbList()
        .onAppear { filtering = true }
    }

    private func dot(_ s: Session, needs: Bool) -> Color {
        if needs { return MB.wait }
        switch s.status {
        case "working", "starting": return MB.work
        default: return MB.faint
        }
    }

    private func pick(_ id: String) {
        model.agent = id
        typing = true
    }

    // MARK: Write to it

    private func writer(_ s: Session) -> some View {
        VStack(spacing: 0) {
            Spacer(minLength: 0)
            ComposerView(draftKey: ComposeModel.draftKey,
                         placeholder: "Message \(s.displayName)…",
                         onSend: { o in await send(o, to: s.id) },
                         focus: $typing,
                         agentName: s.displayName,
                         header: AnyView(toChip(s)))
        }
        .onAppear { typing = true }
    }

    /// "To <agent> ⌄": back to the list (the words stay).
    private func toChip(_ s: Session) -> some View {
        HStack {
            Button { model.agent = nil } label: {
                HStack(spacing: 4) {
                    Text("To").foregroundStyle(MB.subtle)
                    Text(s.displayName).foregroundStyle(MB.fg2).fontWeight(.semibold)
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(MB.faint)
                }
                .font(MBFont.meta)
                .padding(.horizontal, 10)
                .frame(minHeight: 30)
                .background(MB.chip, in: Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("To \(s.displayName)")
            .accessibilityHint("Pick another agent")
            .accessibilityIdentifier("compose-to")
            Spacer()
        }
    }

    private func send(_ o: Outgoing, to id: String) async -> Bool {
        let ok = await store.streamModel(id).send(o)
        if ok {
            nav.compose = nil
            nav.open(.agent(id))
        }
        return ok
    }
}
