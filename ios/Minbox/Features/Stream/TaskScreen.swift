import SwiftUI
import UIKit

// A task's page (web/src/v3/TaskView.tsx): one line under the title (its status as a chip with a menu
// to change it, its checklist's progress ring, what it is doing now, a chevron that opens the summary
// and the checklist to tick), the task's messages from every agent's stream with its timeline between
// them, "Working on this…" with Ask for status while it works, and the reply box, which writes to the
// task's agent about this task. The title renames in place (the title menu); the task's menu has Later,
// Mark done, Mark unread and the copies.

struct TaskScreen: View {
    let taskId: String
    /// In Chief's floating panel: its own Catch up card and answer dock, no toolbar (the panel's header).
    var panel = false
    /// Whether it may mark messages read (the panel: only while the person is turned to it).
    var engaged = true
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.scenePhase) private var phase
    @Environment(\.openURL) private var openURL
    @FocusState private var typing: Bool
    @State private var renaming = false
    @State private var newTitle = ""
    @State private var height: CGFloat = 700

    private var model: TaskModel { store.taskModel(taskId) }
    private var regular: Bool { sizeClass == .regular }
    /// The page's inspector answers for it (not in the panel).
    private var inspected: Bool { !panel && nav.inspectorShown }

    var body: some View {
        @Bindable var model = model
        @Bindable var nav = nav
        let task = model.task
        let labels = store.refLabels()
        let opener = RefOpener(store: store, nav: nav)
        let items = StreamLayout.build(messages: model.shown, taskEvents: model.detail?.events ?? [], firstNew: model.firstNew, statusOf: { id in id == taskId ? task?.status : store.task(id)?.status }, context: model.context, gapSessions: true)
        let mixed = Set(model.shown.map(\.sessionId)).count > 1
        ConversationList(items: items, follow: $model.follow, scrollCommand: model.scrollCommand, scrollSerial: model.scrollSerial, hasMore: false, loadingOlder: false, inTask: taskId, showAgent: mixed, highlight: model.highlight, actions: actions(opener), contextShown: Set(model.context.keys), onSeen: { model.setOnScreen($0, drawn: $1) }) {
            if !inspected { CatchupCard(target: .task(taskId)) }
            if model.detail != nil && items.isEmpty {
                Text("No messages about this task yet. Write to an agent below: your message is about this task.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.subtle)
                    .padding(24)
            } else if model.detail == nil, let e = model.loadError {
                ContentUnavailableView("Could not load the task", systemImage: "wifi.exclamationmark", description: Text(e))
            } else if model.detail == nil {
                ProgressView().frame(maxWidth: .infinity).padding(40)
            }
        } footer: {
            if task?.status == .working {
                WorkingLine {
                    if !model.askTo.isEmpty { AskStatusButton { await model.askStatus() } }
                }
            }
        }
        .background(MB.bg)
        .environment(\.refLabeler, { id, _ in labels[id] })
        .environment(\.openURL, OpenURLAction { opener.open($0) })
        .safeAreaInset(edge: .top, spacing: 0) {
            if let task { TaskHeader(task: task, model: model) }
        }
        .conversationBottom {
            VStack(spacing: 0) {
                if !inspected {
                    AnswerDock(scope: .task(taskId), typing: typing, revealId: model.reveal?.id, revealSerial: model.reveal?.serial ?? 0, maxHeight: AnswerDock.maxHeight(screen: height))
                }
                ComposerView(draftKey: "v3:task:" + taskId,
                             placeholder: "Message \(store.session(model.recipient)?.displayName ?? "the agent") about this \(task?.isGoal == true ? "goal" : "task")…",
                             recipients: model.recipients,
                             recipient: model.recipient,
                             onRecipient: { model.to = $0 },
                             help: ReplyHelpConfig(last: ReplyHelp.wanted(model.messages, ended: store.session(model.recipient)?.status == "ended"), threadId: "", taskId: taskId),
                             annotationKeys: Array(Set(model.messages.map(\.threadId))).sorted(),
                             onSendPlain: { await model.send($0, to: TaskState.owner(task ?? BoardTask(id: "", title: ""), sessions: store.sessions) ?? model.recipient, plain: true) },
                             onSend: { await model.send($0) },
                             focus: $typing,
                             agentName: store.session(model.recipient)?.displayName ?? "",
                             servesTask: task.map { !$0.isGoal && $0.parentId.isEmpty } ?? false)
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .toolbar(regular ? .automatic : .hidden, for: .tabBar)
        .navigationTitle(Binding(get: { task?.title ?? "Task" }, set: { t in Task { await model.rename(t) } }))
        .navigationBarTitleDisplayMode(.inline)
        .toolbarRole(.editor)
        .toolbarTitleMenu {
            RenameButton()
            if let task { TaskMenuItems(task: task, model: model, renaming: $renaming, newTitle: $newTitle) }
        }
        .toolbar {
          if !panel {
            // "☰ agent › task": the agent's name a link to its stream (the title is the task's).
            if let task, let owner = TaskState.owner(task, sessions: store.sessions), let s = store.session(owner) {
                ToolbarItem(placement: .topBarLeading) {
                    Button { nav.open(.agent(owner)) } label: {
                        HStack(spacing: 4) {
                            Text(s.displayName).lineLimit(1)
                            Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(MB.faint)
                        }
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(MB.fg2)
                        .frame(maxWidth: 140, alignment: .leading)
                    }
                    .accessibilityLabel("\(s.displayName): open its stream")
                    .accessibilityIdentifier("task-agent-link")
                }
            }
            if let task {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        TaskMenuItems(task: task, model: model, renaming: $renaming, newTitle: $newTitle)
                    } label: {
                        Label("Task actions", systemImage: "ellipsis.circle")
                    }
                    .accessibilityIdentifier("task-menu")
                }
            }
            if !model.recipient.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { nav.toggleFiles(model.recipient) } label: { Label(nav.files?.sessionId == model.recipient ? "Hide Files" : "Files", systemImage: "folder") }
                        .accessibilityIdentifier("files-toggle")
                }
            }
            if nav.inspectorFits {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { nav.inspector.toggle() } label: { Label("Catch up", systemImage: "sidebar.trailing") }
                        .accessibilityValue(nav.inspector ? "Shown" : "Hidden")
                }
            }
          }
        }
        .renameAction { renaming = true; newTitle = task?.title ?? "" }
        .alert("Rename the task", isPresented: $renaming) {
            TextField("Title", text: $newTitle)
            Button("Cancel", role: .cancel) {}
            Button("Rename") { Task { await model.rename(newTitle) } }
        }
        .task(id: taskId) { await model.load() }
        .onChange(of: store.conversationTick) { _, _ in Task { await model.load() } }
        .onAppear {
            model.setActive(phase == .active)
            model.setVisible(engaged)
        }
        .onDisappear { model.setVisible(false) }
        .onChange(of: engaged) { _, e in model.setVisible(e) }
        .onChange(of: phase) { _, p in model.setActive(p == .active) }
    }

    private var files: AttachmentOpener {
        AttachmentOpener(store: store, nav: nav, messages: model.messages, draftKey: "v3:task:" + taskId)
    }

    private func actions(_ opener: RefOpener) -> ConversationActions {
        let model = self.model
        return ConversationActions(
            openTask: { id in if id != taskId { nav.open(.task(id)) } },
            openAgent: { nav.open(.agent($0)) },
            openMessage: { s, m, t in
                if t == taskId { model.highlight = m; model.scroll(.item(m)) } else { opener.openMessage(session: s, message: m, task: t) }
            },
            openAttachment: { files.open($0) },
            openImage: { m, src in files.openImage(m, source: src, openURL: openURL) },
            showRequest: { id in
                if nav.inspectorFits && !panel { nav.inspector = true }
                model.showRequest(id)
            },
            retry: { model.retry($0) },
            markUnread: { m in Task { await model.markUnread(from: m) } },
            reply: { typing = true },
            toggleContext: { m in Task { await model.toggleContext(m) } }
        )
    }
}

/// The task's menu (TaskMenu.tsx / the task bar's ⋯): Later, done, unread, rename, copies.
struct TaskMenuItems: View {
    let task: BoardTask
    let model: TaskModel
    @Binding var renaming: Bool
    @Binding var newTitle: String
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav

    var body: some View {
        let later = TaskState.laterOf(at: task.laterAt, until: task.laterUntil) != nil
        if later {
            Button { Task { await model.unlater() } } label: { Label("Back from Later", systemImage: "arrow.uturn.up") }
        } else {
            Button { Task { await model.later(until: nil) } } label: { Label("Later", systemImage: "arrow.down.to.line") }
            Button { Task { await model.later(until: Self.tomorrow()) } } label: { Label("Later until tomorrow 9:00", systemImage: "sunrise") }
        }
        Button { Task { await model.setStatus(task.status == .done ? .working : .done) } } label: {
            Label(task.status == .done ? "Reopen" : "Mark done", systemImage: task.status == .done ? "arrow.uturn.backward.circle" : "checkmark.circle")
        }
        if let last = model.messages.last(where: \.isAgent) {
            Button { Task { await model.markUnread(from: last) } } label: { Label("Mark unread", systemImage: "envelope.badge") }
        }
        Divider()
        Button { newTitle = task.title; renaming = true } label: { Label("Rename…", systemImage: "pencil") }
        if let owner = TaskState.owner(task, sessions: store.sessions) {
            Button { nav.open(.agent(owner)) } label: { Label("Open \(store.session(owner)?.displayName ?? "the agent")", systemImage: "terminal") }
        }
        Button {
            UIPasteboard.general.string = task.title
            store.showToast("Copied")
        } label: { Label("Copy title", systemImage: "doc.on.doc") }
        Button {
            UIPasteboard.general.string = task.id
            store.showToast("ID copied")
        } label: { Label("Copy ID", systemImage: "number") }
    }

    static func tomorrow(now: Date = .now, calendar: Calendar = .current) -> Date {
        let d = calendar.date(byAdding: .day, value: 1, to: now) ?? now
        return calendar.date(bySettingHour: 9, minute: 0, second: 0, of: d) ?? d
    }
}

/// The line under the title: the status chip (a menu to change it), the progress ring, what it is
/// doing now, and a chevron opening the summary and the checklist.
struct TaskHeader: View {
    let task: BoardTask
    let model: TaskModel
    @State private var showAll = false

    var body: some View {
        let progress = TaskState.progressOf(task)
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                StatusChip(status: task.status) { s in Task { await model.setStatus(s) } }
                if task.isGoal {
                    Label("Goal", systemImage: "scope").font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.purple).labelStyle(.titleAndIcon)
                }
                if let p = progress {
                    HStack(spacing: 4) {
                        ProgressRing(done: p.done, all: p.all, tone: TaskState.ringTone(task), goal: task.isGoal)
                        Text("\(p.done)/\(p.all)").font(MBFont.meta.monospacedDigit()).foregroundStyle(MB.subtle).accessibilityHidden(true)
                    }
                    .accessibilityElement(children: .combine)
                }
                Text(TaskState.standingLine(task))
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.muted)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button { withAnimation(.snappy) { model.expanded.toggle() } } label: {
                    Image(systemName: "chevron.down")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(MB.fg2)
                        .rotationEffect(.degrees(model.expanded ? 180 : 0))
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(model.expanded ? "Hide the details" : "Show where it stands and the steps")
                .accessibilityIdentifier("task-card-more")
            }
            .frame(minHeight: 44)
            if model.expanded { details }
        }
        .padding(.leading, 12)
        .padding(.trailing, 2)
        .background(MB.surface)
        .overlay(alignment: .bottom) { Rectangle().fill(MB.line).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("task-card")
    }

    @ViewBuilder private var details: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if !task.reason.isEmpty, task.status == .needsYou || task.status == .blocked {
                    Text(task.reason).font(MBFont.rowSub.weight(.semibold)).foregroundStyle(task.status == .needsYou ? MB.waitInk : MB.danger)
                }
                if !task.summary.isEmpty { MarkdownView(task.summary, font: MBFont.rowSub) }
                if task.isGoal && task.criteria.isEmpty {
                    // A /goal is free text: its whole text under Done when, and how it ends (web Criteria.tsx).
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Done when").font(MBFont.listHead).foregroundStyle(MB.subtle).accessibilityAddTraits(.isHeader)
                        if !task.detail.isEmpty {
                            Text(task.detail)
                                .font(MBFont.rowSub)
                                .foregroundStyle(MB.body)
                                .textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityIdentifier("goal-text")
                        }
                        Text("Done when \(task.detail.isEmpty ? "the goal is" : "this is") met, as its agent judges.")
                            .font(MBFont.meta)
                            .foregroundStyle(MB.faint)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("criteria-free")
                } else if !task.detail.isEmpty {
                    MarkdownView(task.detail, font: MBFont.rowSub).foregroundStyle(MB.muted)
                }
                let items = task.isGoal && !task.criteria.isEmpty ? task.criteria : task.steps
                if !items.isEmpty {
                    let leaves = items.leaves.count
                    let folded = leaves > 3 && !showAll
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(visible(items, folded: folded).enumerated()), id: \.offset) { _, e in
                            CheckRow(step: e.step, current: e.step == items.current && task.status != .done) {
                                Task { await model.toggle(e.path) }
                            }
                            .padding(.leading, e.path.count > 1 ? 24 : 0)
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel(task.isGoal ? "Done when" : "Checklist")
                    if leaves > 3 {
                        Button(showAll ? "Show less" : "Show all \(leaves)") { withAnimation(.snappy) { showAll.toggle() } }
                            .buttonStyle(LinkActionStyle(tone: MB.subtle))
                    }
                }
            }
            .padding(.trailing, 10)
            .padding(.bottom, 10)
        }
        .frame(maxHeight: 320)
        .fixedSize(horizontal: false, vertical: true)
    }

    /// The steps with their paths; folded: three rows around the current step (one done step above).
    private func visible(_ items: [Step], folded: Bool) -> [(step: Step, path: [Int])] {
        var all: [(Step, [Int])] = []
        for (i, s) in items.enumerated() {
            if s.steps.isEmpty { all.append((s, [i])) } else {
                all.append((s, [i]))
                for (j, c) in s.steps.enumerated() { all.append((c, [i, j])) }
            }
        }
        guard folded else { return all.map { ($0.0, $0.1) } }
        let cur = all.firstIndex { !$0.0.done && $0.0.steps.isEmpty } ?? all.count - 1
        let from = max(0, min(cur - 1, all.count - 3))
        return all[from..<min(all.count, from + 3)].map { ($0.0, $0.1) }
    }
}

/// The status as a chip; its menu sets it (Needs you, Working, Blocked, Done).
struct StatusChip: View {
    let status: TaskStatus
    let onSet: (TaskStatus) -> Void

    var body: some View {
        Menu {
            Picker("Status", selection: Binding(get: { status }, set: onSet)) {
                ForEach(TaskStatus.allCases, id: \.self) { s in
                    Text(s.label).tag(s)
                }
            }
        } label: {
            HStack(spacing: 5) {
                Circle().fill(status.tone.color).frame(width: 7, height: 7)
                Text(status.label).font(MBFont.meta.weight(.semibold)).foregroundStyle(status.tone.wordColor)
                Image(systemName: "chevron.down").font(.caption2.weight(.bold)).foregroundStyle(MB.faint)
            }
            .padding(.horizontal, 8)
            .frame(height: 26)
            .background(MB.chip, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Status: \(status.label)")
        .accessibilityHint("Changes the task's status")
        .accessibilityIdentifier("task-status")
    }
}

/// A checklist step to tick: a ring, green and filled when done, half-filled blue when in progress.
struct CheckRow: View {
    let step: Step
    let current: Bool
    let onToggle: () -> Void

    var body: some View {
        Button(action: onToggle) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: step.done ? "checkmark.circle.fill" : current ? "circle.lefthalf.filled" : "circle")
                    .foregroundStyle(step.done ? MB.ok : current ? MB.work : MB.faint)
                Text(step.text)
                    .font(MBFont.rowSub)
                    .foregroundStyle(step.done ? MB.subtle : MB.body)
                    .strikethrough(step.done, color: MB.faint)
                    .multilineTextAlignment(.leading)
                if current { Text("now").font(.caption.weight(.semibold)).foregroundStyle(MB.work) }
                Spacer(minLength: 0)
            }
            .frame(minHeight: 40)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!step.steps.isEmpty)
        .accessibilityValue(step.done ? "Done" : current ? "In progress" : "To do")
        .accessibilityHint(step.steps.isEmpty ? (step.done ? "Unticks it" : "Ticks it") : "")
        .accessibilityIdentifier("step-\(step.text)")
    }
}
