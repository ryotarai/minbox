import Observation
import SwiftUI

// New goal (web/src/v3/NewGoal.tsx; the web opens it from ⌘K › New goal, here the toolbar's target
// button in Now's and the Agents' toolbars and the sidebar's): a title, criteria one per line, the agent
// (or "No agent yet" in a project), and its autonomous run started at once (up to N turns). State lives in
// NewGoalModel (Navigator.newGoal), outside the views: a fold, a rotation or a size-class switch rebuilds
// the sheet and finds what was typed.

@MainActor
@Observable
final class NewGoalModel {
    var goalTitle = ""
    var criteria = ""
    /// The agent picked for the goal, or "none:<project>"; nil: the default.
    var goalTo: String?
    var run = false
    var turns = 20
    private(set) var busy = false

    @ObservationIgnored unowned let store: AppStore
    /// The agent open when the sheet was opened (the goal's default agent).
    @ObservationIgnored let opened: String?

    static let noAgent = "none:"

    init(store: AppStore, to: String? = nil) {
        self.store = store
        self.opened = to
    }

    private var lastProject: String? { UserDefaults.standard.string(forKey: NewGoalText.lastProjectKey) }

    /// The goal's agent: the picked one, else the open one, else the most recently active agent of the
    /// project used last (else any), else "No agent yet" in that project.
    var goalChoice: String {
        if let goalTo { return goalTo }
        let list = store.agents
        if let o = opened, list.contains(where: { $0.id == o }) { return o }
        let fallback = NewGoalText.defaultProject(store.projects, open: store.session(opened ?? ""), last: lastProject)
        return list.first { $0.projectId == fallback }?.id ?? list.first?.id ?? (fallback.isEmpty ? "" : Self.noAgent + fallback)
    }

    var goalAgent: String { goalChoice.hasPrefix(Self.noAgent) ? "" : goalChoice }

    var goalProject: String {
        if let p = store.session(goalAgent)?.projectId, !p.isEmpty { return p }
        if goalChoice.hasPrefix(Self.noAgent) { return String(goalChoice.dropFirst(Self.noAgent.count)) }
        return NewGoalText.defaultProject(store.projects, open: nil, last: lastProject)
    }

    var criteriaCount: Int { NewGoalText.parseCriteria(criteria).count }
    var maxTurns: Int { max(1, min(200, turns)) }
    var canCreate: Bool { !goalTitle.trimmingCharacters(in: .whitespaces).isEmpty && !busy && (!goalProject.isEmpty || !goalAgent.isEmpty) }

    func setGoalTo(_ v: String) {
        goalTo = v
        if v.hasPrefix(Self.noAgent) { run = false }
    }

    /// Creates the goal and opens it; true when it was created (the sheet closes).
    func createGoal(nav: Navigator) async -> Bool {
        guard canCreate else { return false }
        busy = true
        let to = goalAgent
        let pid = goalProject
        let running = run && !to.isEmpty
        do {
            let g = try await store.service.createTask(NewTaskRequest(
                projectId: pid, title: goalTitle.trimmingCharacters(in: .whitespaces), kind: "goal",
                criteria: NewGoalText.parseCriteria(criteria).map { Step(text: $0) },
                sessionId: to.isEmpty ? nil : to, autonomous: running ? true : nil, maxTurns: running ? maxTurns : nil))
            if !pid.isEmpty { UserDefaults.standard.set(pid, forKey: NewGoalText.lastProjectKey) }
            busy = false
            store.showToast(running ? "Goal set · its run started" : "Goal set")
            await store.reloadBoard()
            nav.open(.task(g.id))
            return true
        } catch {
            busy = false
            store.errorMessage = error.localizedDescription
            return false
        }
    }
}

extension NewGoalModel: Identifiable {
    nonisolated var id: ObjectIdentifier { ObjectIdentifier(self) }
}

struct NewGoalSheet: View {
    @Bindable var model: NewGoalModel
    @Environment(Navigator.self) private var nav
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            GoalForm(model: model)
                .background(MB.bg)
                .navigationTitle("New goal")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button { dismiss() } label: { Label("Cancel", systemImage: "xmark") }
                            .accessibilityIdentifier("new-cancel")
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button {
                            Task { if await model.createGoal(nav: nav) { dismiss() } }
                        } label: {
                            Label("Create goal", systemImage: "checkmark")
                        }
                        .disabled(!model.canCreate)
                        .keyboardShortcut(.return, modifiers: .command)
                        .accessibilityIdentifier("new-goal-create")
                    }
                }
        }
        .tint(MB.fg)
        .presentationSizing(.form)
    }
}

private struct GoalForm: View {
    @Bindable var model: NewGoalModel
    @Environment(AppStore.self) private var store
    @FocusState private var titleFocused: Bool

    var body: some View {
        Form {
            Section {
                TextField("The outcome, e.g. “CI is green on main”", text: $model.goalTitle)
                    .focused($titleFocused)
                    .submitLabel(.next)
                    .accessibilityLabel("Goal")
                    .accessibilityIdentifier("new-goal-title")
            }
            Section {
                TextField("Tests pass\nThe PR is merged\n(optional: add them later on the goal)", text: $model.criteria, axis: .vertical)
                    .lineLimit(3...8)
                    .accessibilityLabel("Done when, one criterion per line")
                    .accessibilityIdentifier("new-goal-criteria")
            } header: {
                Text("Done when") + Text(" · one criterion per line\(model.criteriaCount > 0 ? " · \(model.criteriaCount)" : "")").foregroundStyle(MB.faint)
            }
            Section {
                Picker("Agent", selection: Binding(get: { model.goalChoice }, set: { model.setGoalTo($0) })) {
                    let all = store.agents
                    ForEach(all) { a in
                        let hint = NewGoalText.hint(a, among: all)
                        Text(a.displayName + (hint.isEmpty ? "" : " (\(hint))") + " · " + (store.project(a.projectId)?.name ?? "")).tag(a.id)
                    }
                    ForEach(store.projects.filter { $0.archivedAt == nil }) { p in
                        Text("No agent yet" + (store.projects.count > 1 ? " · \(p.name)" : "")).tag(NewGoalModel.noAgent + p.id)
                    }
                }
                .accessibilityIdentifier("new-goal-agent")
                Toggle("Start the autonomous run now", isOn: $model.run)
                    .disabled(model.goalAgent.isEmpty)
                    .accessibilityHint(model.goalAgent.isEmpty ? "Pick an agent to run the goal" : "minbox continues the agent whenever it is idle, until the criteria are met")
                    .accessibilityIdentifier("new-goal-run")
                if model.run {
                    Stepper("Up to \(model.maxTurns) turns", value: $model.turns, in: 1...200)
                        .accessibilityIdentifier("new-goal-turns")
                }
            } footer: {
                Text("The agent ticks the criteria as it meets them; you can edit them on the goal.")
            }
        }
        .scrollContentBackground(.hidden)
        // A form sheet in a short landscape window (the unfolded iPhone Duo): the form already ends at
        // the keyboard and scrolls; a drag down also puts the keyboard away to show the whole sheet.
        .scrollDismissesKeyboard(.interactively)
        .background(MB.bg)
        .onAppear { titleFocused = true }
    }
}

/// The New goal button of a toolbar (Now, Agents, the sidebar).
struct NewGoalButton: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        Button { nav.newGoal = NewGoalModel(store: store) } label: {
            Label("New goal", systemImage: "target")
        }
        .accessibilityIdentifier("new-goal")
    }
}
