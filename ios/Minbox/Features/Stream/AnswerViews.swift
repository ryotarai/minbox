import SwiftUI

// Answering in context, beside a stream or a task:
// - compact width (or regular without room for the pane): the answer dock above the reply box
//   (ActionsPager.swift AnswerDock): only this agent's requests in a stream, only this task's in a task,
//   "1 of 3 here · 2 more elsewhere"; with none left here only "N waiting elsewhere ›". It folds to a
//   pill while the person types. A Catch up card folded to one line sits at the top of the conversation.
// - regular width: the Catch up / Actions inspector (CatchupPane.tsx): Catch up on top (watched every
//   30 s while it shows, Refresh; shown whole, clamped with More only when the pane is short), then the
//   Actions pager (ActionsPager: one request at a time, oldest first, ‹ 2 of 5 ›, a list to jump, a
//   sideways swipe, "Answered elsewhere").
// The cards are QuestionCard and ConfirmCard (5 s hold with Undo, notes, Other…, Snooze).

/// A request's title and its meta line, under it: the kind as a word, its agent (every agent's list: a
/// link that opens it where it is), its task (a link to the task, except on the task's own page), how
/// long it has waited.
struct RequestHead: View {
    let request: AgentRequest
    var lines: Int? = nil
    var agent: String = ""
    var onAgent: (() -> Void)?
    var task: String = ""
    var onTask: (() -> Void)?
    /// Plain words after the kind (the agent's name on a task's page).
    var sub: String = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(inlineMarkdown(request.displayTitle))
                .font(MBFont.cardTitle)
                .foregroundStyle(MB.fg)
                .lineLimit(lines)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            HStack(spacing: 6) {
                Text(request.kind?.cardLabel ?? "Request")
                    .font(MBFont.meta.weight(.semibold))
                    .foregroundStyle(request.kind == .question ? MB.waitInk : MB.work)
                if request.fromChief { ChiefConfirmTag() }
                if !agent.isEmpty, let onAgent {
                    Button(agent, action: onAgent)
                        .buttonStyle(MetaLinkStyle(tone: MB.fg2))
                        .accessibilityHint("Opens it where it is")
                        .accessibilityIdentifier("request-open")
                }
                if !task.isEmpty, let onTask {
                    Button(task, action: onTask)
                        .buttonStyle(MetaLinkStyle(tone: MB.subtle, underline: true))
                        .accessibilityHint("Opens the task")
                        .accessibilityIdentifier("request-task-link")
                        .layoutPriority(-1)
                } else if !sub.isEmpty {
                    Text(sub).font(MBFont.meta).foregroundStyle(MB.faint).lineLimit(1)
                }
                Text(ago(request.createdAt)).font(MBFont.meta).foregroundStyle(MB.faint)
            }
        }
    }
}

/// A link in a meta line: the line's size, one line, a 44 pt tall hit area around it.
struct MetaLinkStyle: ButtonStyle {
    var tone: Color
    var underline = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(MBFont.meta.weight(.medium))
            .underline(underline, color: tone.opacity(0.5))
            .foregroundStyle(tone)
            .lineLimit(1)
            .truncationMode(.tail)
            .opacity(configuration.isPressed ? 0.6 : 1)
            .padding(.vertical, 12)
            .contentShape(Rectangle())
            .padding(.vertical, -12)
    }
}

// MARK: - Catch up (compact): a card at the top of the conversation

struct CatchupCard: View {
    let target: CatchupTarget
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @AppStorage("minbox:v3-phone-catchup") private var openRaw = "folded"

    var body: some View {
        let model = store.catchupModel(target)
        let bullets = model.state?.bullets ?? []
        let status = model.state?.status ?? ""
        let open = openRaw == "open"
        Group {
            if !bullets.isEmpty, status != "unavailable" {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Button { openRaw = open ? "folded" : "open" } label: {
                            HStack(spacing: 8) {
                                Text("CATCH UP").font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.subtle)
                                if !open {
                                    Text(InlineMarkdown.attributed(bullets[0]))
                                        .font(MBFont.rowSub)
                                        .foregroundStyle(MB.body)
                                        .lineLimit(1)
                                } else if let at = model.state?.updatedAt {
                                    Text(ago(at) == "now" ? "just now" : ago(at) + " ago").font(MBFont.meta).foregroundStyle(MB.faint)
                                }
                                if status == "generating" { ProgressView().controlSize(.mini) }
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.down")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(MB.faint)
                                    .rotationEffect(.degrees(open ? 180 : 0))
                            }
                            .frame(minHeight: 40)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Catch up")
                        .accessibilityValue(open ? "Open" : bullets[0])
                        .accessibilityIdentifier("phone-catchup-toggle")
                        if open {
                            Button { Task { await model.refresh() } } label: {
                                Image(systemName: "arrow.clockwise").font(.caption.weight(.semibold)).frame(width: 40, height: 40)
                            }
                            .disabled(status == "generating")
                            .accessibilityLabel("Refresh the catch-up")
                        }
                    }
                    if open { BulletList(bullets: bullets, stale: status == "stale" || status == "generating") }
                }
                .padding(.horizontal, 12)
                .padding(.bottom, open ? 8 : 0)
                .background(MB.surface)
                .overlay(alignment: .bottom) { Rectangle().fill(MB.line).frame(height: 1) }
            }
        }
        .onAppear { if phase == .active { model.start() } }
        .onDisappear { model.stop() }
        .onChange(of: phase) { _, p in if p == .active { model.start() } else { model.stop() } }
        .onChange(of: store.catchupTicks[model.key]) { _, _ in Task { await model.reload() } }
    }
}

private struct BulletList: View {
    let bullets: [String]
    var stale = false
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(bullets.enumerated()), id: \.offset) { _, b in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Circle().fill(MB.subtle).frame(width: 4, height: 4).alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + 4 }
                    Text(InlineMarkdown.attributed(b))
                        .font(MBFont.rowSub)
                        .foregroundStyle(stale ? MB.muted : MB.body)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("catchup-bullets")
    }
}

// MARK: - The inspector (regular width)

struct InspectorPane: View {
    let target: CatchupTarget
    let name: String
    var revealId: String?
    var revealSerial: Int = 0

    @State private var height: CGFloat = 600

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CatchupSection(target: target, name: name, paneHeight: height)
            Rectangle().fill(MB.line).frame(height: 1)
            ActionsSection(target: target, revealId: revealId, revealSerial: revealSerial)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(MB.bg)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Catch up and actions for \(name)")
    }
}

private struct SectionHead<Trailing: View>: View {
    let title: String
    let note: String
    @ViewBuilder let trailing: () -> Trailing
    var body: some View {
        HStack(spacing: 6) {
            Text(title).font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.subtle).accessibilityAddTraits(.isHeader)
            if !note.isEmpty { Text(note).font(MBFont.meta).foregroundStyle(MB.faint).lineLimit(1) }
            Spacer(minLength: 0)
            trailing()
        }
        .frame(minHeight: 36)
    }
}

private struct CatchupSection: View {
    let target: CatchupTarget
    let name: String
    let paneHeight: CGFloat
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var more = false
    @State private var natural: CGFloat = 0

    var body: some View {
        let model = store.catchupModel(target)
        let st = model.state
        let status = st?.status ?? (model.failed ? "error" : "loading")
        let bullets = st?.bullets ?? []
        let when = st?.updatedAt.map { ago($0) == "now" ? "updated just now" : "updated \(ago($0)) ago" } ?? ""
        let limit = paneHeight * 0.4
        let over = natural > limit + 1
        VStack(alignment: .leading, spacing: 8) {
            SectionHead(title: "CATCH UP", note: [name, when].filter { !$0.isEmpty }.joined(separator: " · ")) {
                if status == "generating" { ProgressView().controlSize(.small).accessibilityLabel("Writing the catch-up") }
                Button { Task { await model.refresh() } } label: {
                    Image(systemName: "arrow.clockwise").font(.caption.weight(.semibold)).frame(width: 36, height: 36)
                }
                .disabled(status == "generating" || status == "unavailable")
                .accessibilityLabel("Refresh the catch-up")
                .accessibilityIdentifier("cu-refresh")
            }
            if st == nil && !model.failed {
                Text("Loading…").font(MBFont.rowSub).foregroundStyle(MB.subtle)
            } else if status == "unavailable" {
                Text("Catch up needs a coding agent on this computer (the claude CLI, Pi or OpenCode).").font(MBFont.rowSub).foregroundStyle(MB.subtle)
            } else if bullets.isEmpty, status != "generating", status != "error" {
                Text(status == "stale" ? "Not written yet: it is written once the conversation settles." : "Nothing to catch up on yet.").font(MBFont.rowSub).foregroundStyle(MB.subtle)
            }
            if !bullets.isEmpty, status != "unavailable" {
                let list = BulletList(bullets: bullets, stale: status == "stale" || status == "generating")
                Group {
                    if more {
                        ScrollView { list }.frame(maxHeight: paneHeight * 0.6).fixedSize(horizontal: false, vertical: true)
                    } else {
                        list.frame(maxHeight: over ? limit : nil, alignment: .top).clipped()
                    }
                }
                .background {
                    list.fixedSize(horizontal: false, vertical: true).hidden()
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { natural = $0 }
                }
                if over || more {
                    Button(more ? "Less" : "More") { withAnimation(.snappy) { more.toggle() } }
                        .buttonStyle(LinkActionStyle(tone: MB.subtle))
                        .accessibilityIdentifier("cu-more")
                }
            }
            if status == "stale", !bullets.isEmpty {
                Text("New messages since: it rewrites itself shortly.").font(MBFont.meta).foregroundStyle(MB.faint)
            }
            if status == "error" {
                Text(st.map { "Could not update it" + ($0.error.isEmpty ? "" : ": " + $0.error) } ?? "Could not load it").font(MBFont.meta).foregroundStyle(MB.danger)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cu-catchup")
        .onAppear { if phase == .active { model.start() } }
        .onDisappear { model.stop() }
        .onChange(of: phase) { _, p in if p == .active { model.start() } else { model.stop() } }
        .onChange(of: store.catchupTicks[model.key]) { _, _ in Task { await model.reload() } }
    }
}

private struct ActionsSection: View {
    let target: CatchupTarget
    var revealId: String?
    var revealSerial: Int
    @Environment(AppStore.self) private var store

    var body: some View {
        let scope = ActionsScope(target)
        let ny = store.needsYou()
        let count: Int = {
            switch target {
            case .session(let s): ny.byAgent[s]?.total ?? 0
            case .task(let t): ny.byTask[t]?.total ?? 0
            }
        }()
        VStack(alignment: .leading, spacing: 8) {
            SectionHead(title: "ACTIONS", note: count > 0 ? "\(count)" : "") { EmptyView() }
            ActionsPager(scope: scope, revealId: revealId, revealSerial: revealSerial)
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cu-actions")
    }
}
