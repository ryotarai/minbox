import PhotosUI
import SwiftUI

// New message (⌘N, the compose button in Now's and the Agents' toolbars, an agent's menu): words to one
// agent of any project, with no To, project or task to fill in: minbox picks the agent from the words and
// the To line says which and why. "Choose agent" picks one by hand; Auto goes back. The Message / Goal
// switch turns it into a new goal. State lives in NewMessageModel (Navigator.compose), outside the views.

struct NewMessageSheet: View {
    @Bindable var model: NewMessageModel
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @Environment(\.dismiss) private var dismiss
    @State private var showPhotos = false
    @State private var showFiles = false
    @State private var photoItems: [PhotosPickerItem] = []

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("What to make", selection: $model.mode) {
                    ForEach(NewMessageModel.Mode.allCases) { m in Text(m.title).tag(m) }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 8)
                .accessibilityIdentifier("new-mode")
                switch model.mode {
                case .message: MessageForm(model: model)
                case .goal: GoalForm(model: model)
                }
            }
            .background(MB.bg)
            .navigationTitle(model.mode == .message ? "New message" : "New goal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .navigationDestination(isPresented: $model.choosing) { AgentPicker(model: model) }
        }
        .tint(MB.fg)
        .presentationSizing(.form)
        .photosPicker(isPresented: $showPhotos, selection: $photoItems, maxSelectionCount: 10, matching: .any(of: [.images, .screenshots]))
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            photoItems = []
            for (i, item) in items.enumerated() { FileAttacher(store: store, draftKey: NewMessageRules.draftKey).addPhoto(item, index: i) }
        }
        .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { r in
            if case .success(let urls) = r { urls.forEach { FileAttacher(store: store, draftKey: NewMessageRules.draftKey).addFile($0) } }
        }
        .onChange(of: model.mode) { _, _ in model.schedule() }
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button { dismiss() } label: { Label("Cancel", systemImage: "xmark") }
                .accessibilityIdentifier("new-cancel")
        }
        if model.mode == .message {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button { showPhotos = true } label: { Label("Photo Library", systemImage: "photo.on.rectangle") }
                    Button { showFiles = true } label: { Label("Choose File", systemImage: "folder") }
                } label: {
                    Label("Attach", systemImage: "paperclip")
                }
                .accessibilityIdentifier("new-attach")
            }
        }
        ToolbarItem(placement: .confirmationAction) {
            if model.mode == .message {
                Button {
                    Task { if await model.send(nav: nav) { dismiss() } }
                } label: {
                    Label("Send", systemImage: "arrow.up")
                }
                .disabled(!model.canSend)
                .keyboardShortcut(.return, modifiers: .command)
                .accessibilityHint(sendHint)
                .accessibilityIdentifier("new-send")
            } else {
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

    private var sendHint: String {
        if model.canSend { return "Sends to \(model.newIn.isEmpty ? (model.toAgent?.displayName ?? "") : "a new agent"). Command Return" }
        return model.toLine == .picking ? "Waiting for minbox to pick the agent" : "Choose the agent first"
    }
}

// MARK: - Message

private struct MessageForm: View {
    @Bindable var model: NewMessageModel
    @Environment(AppStore.self) private var store

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if store.projects.isEmpty && store.board != nil {
                Text("There is no project yet: start an agent in a folder first, then write to it.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.waitInk)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
            }
            ToLine(model: model)
                .padding(.horizontal, 16)
            if !model.newIn.isEmpty {
                TextField("Name (optional)", text: $model.newName)
                    .font(.callout)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .padding(.horizontal, 12)
                    .frame(minHeight: 44)
                    .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                    .accessibilityLabel("Agent name")
                    .accessibilityIdentifier("new-agent-name")
            }
            Rectangle().fill(MB.line).frame(height: 1)
            if !model.draft.files.isEmpty {
                ComposeFileTiles(draftKey: NewMessageRules.draftKey)
                    .padding(.horizontal, 16)
                    .padding(.top, 10)
            }
            ComposeTextView(
                text: Binding(get: { model.words }, set: { model.setWords($0) }),
                placeholder: "Ask or tell an agent something… minbox picks the agent from what you write (or @name it)",
                onComposing: { model.setComposing($0) }
            )
            .padding(.horizontal, 16)
            Text("The agent files it under a task when it is work.")
                .font(MBFont.meta)
                .foregroundStyle(MB.faint)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
        }
    }
}

/// "To  web-ui · web  [best guess]  — its work is about …   Change": minbox's pick and why, or the
/// person's own, or what is missing.
private struct ToLine: View {
    let model: NewMessageModel
    @Environment(AppStore.self) private var store
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let state = model.toLine
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("To")
                .font(MBFont.rowSub)
                .foregroundStyle(MB.subtle)
                .frame(width: 24, alignment: .leading)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                who(state)
                if state == .auto, !model.reason.isEmpty {
                    Text(model.reason)
                        .font(MBFont.meta)
                        .foregroundStyle(MB.muted)
                        .lineLimit(2)
                        .accessibilityIdentifier("new-route-reason")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(spoken(state))
            .accessibilityIdentifier("new-to")
            .accessibilityValue(stateName(state))
            HStack(spacing: 14) {
                Button(state == .auto || state == .manual ? "Change" : "Choose agent") { model.choosing = true }
                    .accessibilityIdentifier("new-choose")
                if state == .manual {
                    Button("Auto") { model.backToAuto() }
                        .accessibilityHint("Lets minbox pick the agent from what you write")
                        .accessibilityIdentifier("new-auto")
                }
            }
            .buttonStyle(LinkActionStyle())
        }
        .frame(minHeight: 44)
        .padding(.bottom, 6)
        .animation(reduceMotion ? nil : .snappy(duration: 0.2), value: state)
    }

    @ViewBuilder private func who(_ state: ToLineState) -> some View {
        switch state {
        case .idle:
            Text("minbox picks the agent from what you write")
                .font(MBFont.rowSub)
                .foregroundStyle(MB.muted)
        case .picking:
            HStack(spacing: 6) {
                ProgressView().controlSize(.mini)
                Text("Picking an agent…").font(MBFont.rowSub).foregroundStyle(MB.muted)
            }
            .accessibilityIdentifier("new-route-picking")
        case .auto, .manual:
            if let a = model.toAgent {
                agentLine(a.displayName, where: whereOf(a), guess: state == .auto && model.guess)
            } else if !model.newIn.isEmpty {
                agentLine("New agent", where: store.project(model.newIn)?.name ?? "", guess: false)
            } else {
                Text("—").font(MBFont.rowSub).foregroundStyle(MB.subtle)
            }
        case .unsure:
            Text(model.state.unsureText)
                .font(MBFont.rowSub)
                .foregroundStyle(MB.waitInk)
                .accessibilityIdentifier("new-route-notice")
        }
    }

    private func agentLine(_ name: String, where place: String, guess: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            (Text(name).fontWeight(.semibold).foregroundStyle(MB.fg)
                + Text(place.isEmpty ? "" : " · \(place)").foregroundStyle(MB.subtle))
                .font(MBFont.rowSub)
                .lineLimit(1)
                .accessibilityIdentifier("new-to-agent")
            if guess {
                Text("best guess")
                    .font(MBFont.meta)
                    .foregroundStyle(MB.subtle)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1)
                    .overlay(Capsule().strokeBorder(MB.line2))
                    .fixedSize()
                    .accessibilityIdentifier("new-route-guess")
            }
        }
    }

    private func whereOf(_ a: Session) -> String {
        a.isChief ? "every project" : (store.project(a.projectId)?.name ?? "")
    }

    private func spoken(_ state: ToLineState) -> String {
        switch state {
        case .idle: return "To: minbox picks the agent from what you write"
        case .picking: return "To: picking an agent"
        case .unsure: return "To: " + model.state.unsureText
        case .auto, .manual:
            let name = model.toAgent.map { "\($0.displayName), \(whereOf($0))" } ?? (model.newIn.isEmpty ? "" : "a new agent in \(store.project(model.newIn)?.name ?? "")")
            let tail = state == .auto ? (model.guess ? ", best guess" : "") + (model.reason.isEmpty ? "" : ", \(model.reason)") : ", chosen by you"
            return "To \(name)\(tail)"
        }
    }

    private func stateName(_ s: ToLineState) -> String {
        switch s {
        case .manual: "manual"
        case .idle: "idle"
        case .picking: "picking"
        case .auto: model.guess ? "guess" : "auto"
        case .unsure: "unsure"
        }
    }
}

// MARK: - Choose agent

/// Every agent (name, then its project, kind and what tells same-named ones apart; what it is doing),
/// Chief, and a new agent in each project, filtered by what is typed. Auto goes back to minbox's pick.
struct AgentPicker: View {
    let model: NewMessageModel
    @Environment(AppStore.self) private var store
    @State private var query = ""
    @FocusState private var searching: Bool

    private struct Item: Identifiable {
        var id: String
        var name: String
        var sub: String
        var doing: String
        var isNew = false
    }

    private var items: [Item] {
        let all = model.agents
        var out = all.map { a in
            let hint = NewMessageText.hint(a, among: all)
            let sub = a.isChief ? "every project" : [store.project(a.projectId)?.name ?? "", NewMessageText.kindLabel(a.agent), hint].filter { !$0.isEmpty }.joined(separator: " · ")
            return Item(id: a.id, name: a.displayName, sub: sub, doing: a.title)
        }
        for p in store.projects where p.archivedAt == nil {
            out.append(Item(id: NewMessageRules.newPrefix + p.id, name: "New agent…", sub: p.name, doing: "", isNew: true))
        }
        let words = query.lowercased().split(whereSeparator: \.isWhitespace).map(String.init)
        guard !words.isEmpty else { return out }
        return out.filter { it in
            let hay = (it.name + " " + it.sub + " " + it.doing).lowercased()
            return words.allSatisfy { hay.contains($0) }
        }
    }

    var body: some View {
        let list = items
        let current = model.state.dest(Set(model.agents.map(\.id)))
        List {
            Section {
                Button { model.backToAuto() } label: {
                    row(name: "Auto", sub: "minbox picks the agent from what you write", doing: "", on: model.state.auto, symbol: "sparkles")
                }
                .accessibilityIdentifier("new-agent-auto")
            }
            Section {
                if list.isEmpty {
                    Text("No agent matches “\(query.trimmingCharacters(in: .whitespaces))”.")
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.subtle)
                }
                ForEach(list) { it in
                    Button { model.choose(it.id) } label: {
                        row(name: it.name, sub: it.sub, doing: it.doing, on: !model.state.auto && it.id == current, symbol: it.isNew ? "plus.circle" : nil)
                    }
                    .accessibilityIdentifier("new-agent-option")
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(MB.bg)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Find an agent or a project")
        .searchFocused($searching)
        .navigationTitle("Choose agent")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { searching = true }
        .onSubmit(of: .search) { if let first = list.first { model.choose(first.id) } }
    }

    private func row(name: String, sub: String, doing: String, on: Bool, symbol: String?) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    if let symbol { Image(systemName: symbol).font(.footnote.weight(.semibold)).foregroundStyle(MB.subtle) }
                    Text(name).font(MBFont.rowTitle.weight(.semibold)).foregroundStyle(MB.fg).lineLimit(1)
                }
                if !sub.isEmpty {
                    Text(sub).font(MBFont.rowSub).foregroundStyle(MB.subtle).lineLimit(1)
                }
                if !doing.isEmpty {
                    Text(doing).font(MBFont.meta).foregroundStyle(MB.faint).lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            if on {
                Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(MB.fg).accessibilityHidden(true)
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - Goal

private struct GoalForm: View {
    @Bindable var model: NewMessageModel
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
                        let hint = NewMessageText.hint(a, among: all)
                        Text(a.displayName + (hint.isEmpty ? "" : " (\(hint))") + " · " + (store.project(a.projectId)?.name ?? "")).tag(a.id)
                    }
                    ForEach(store.projects.filter { $0.archivedAt == nil }) { p in
                        Text("No agent yet" + (store.projects.count > 1 ? " · \(p.name)" : "")).tag(NewMessageModel.noAgent + p.id)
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
        .background(MB.bg)
        .onAppear { titleFocused = true }
    }
}

extension NewMessageModel: Identifiable {
    nonisolated var id: ObjectIdentifier { ObjectIdentifier(self) }
}

/// The compose button of a toolbar (Now, Agents, the sidebar): New message.
struct NewMessageButton: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        Button { nav.compose = NewMessageModel(store: store) } label: {
            Label("New message", systemImage: "square.and.pencil")
        }
        .accessibilityIdentifier("new-message")
    }
}

/// ⌘N from a hardware keyboard (the scene's command), wherever the person is.
struct NewMessageActionKey: FocusedValueKey {
    typealias Value = NewMessageAction
}

struct NewMessageAction {
    let open: () -> Void
}

extension FocusedValues {
    var newMessage: NewMessageAction? {
        get { self[NewMessageActionKey.self] }
        set { self[NewMessageActionKey.self] = newValue }
    }
}

struct NewMessageCommands: Commands {
    @FocusedValue(\.newMessage) private var action

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("New Message") { action?.open() }
                .keyboardShortcut("n", modifiers: .command)
                .disabled(action == nil)
        }
    }
}
