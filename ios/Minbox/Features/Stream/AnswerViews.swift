import SwiftUI

// Answering in context, beside a stream or a task:
// - compact width: the answer dock above the reply box (PhoneNow.tsx ActionDock): the open request
//   here, "1 of 3 here · 2 more elsewhere", Next; once one is answered here it moves on to what waits
//   elsewhere ("Next · agent › task", Skip). It folds to a pill while the person types. A Catch up card
//   folded to one line sits at the top of the conversation.
// - regular width: the Catch up / Actions inspector (CatchupPane.tsx): Catch up on top (watched every
//   30 s while it shows, Refresh; shown whole, clamped with More only when the pane is short), then the
//   Actions pager (one request at a time, oldest first, ‹ 2 of 5 ›, a list to jump, auto-advance after
//   an answer, "Answered elsewhere").
// The cards are the ones of Now (QuestionCard, ConfirmCard: 5 s hold with Undo, notes, Other…).

// MARK: - The dock

struct AnswerDock: View {
    let target: CatchupTarget
    /// The composer has the keyboard: fold to a pill.
    let typing: Bool
    /// A request the history's "Open" asked for (id, serial).
    var revealId: String?
    var revealSerial: Int = 0
    /// The whole dock's height at most (its head included); the card scrolls inside.
    var maxHeight: CGFloat = 320

    /// Never taller than 35% of the screen (web catchup.css `.cu-dock` max-height: 35dvh), so the
    /// conversation keeps most of a short landscape screen; at least room for a title and one answer.
    static func maxHeight(screen: CGFloat) -> CGFloat { max(200, screen * 0.35) }

    @Environment(AppStore.self) private var store
    @State private var state = DockState()
    @State private var peek = false
    @State private var titleFull = false

    private func mine(_ r: AgentRequest) -> Bool {
        switch target {
        case .session(let s): r.sessionId == s
        case .task(let t): r.taskId == t
        }
    }

    var body: some View {
        let list = store.dockRequests()
        let view = state.view(list, mine: mine)
        Group {
            if let v = view {
                if typing && !peek {
                    Button { peek = true } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "questionmark.circle.fill").foregroundStyle(MB.wait)
                            Text("\(max(v.hereCount, 1)) waiting").foregroundStyle(MB.fg)
                            Image(systemName: "chevron.up").font(.caption.weight(.semibold)).foregroundStyle(MB.subtle)
                        }
                        .font(.footnote.weight(.semibold))
                        .padding(.horizontal, 14)
                        .frame(minHeight: 32)
                        .background(MB.wait.opacity(0.16), in: Capsule())
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("dock-pill")
                } else {
                    dock(v, list: list)
                }
            } else if let note = store.changedNote {
                NoteBanner(text: note).padding(.horizontal, 12)
            }
        }
        .onChange(of: typing) { _, _ in peek = false }
        .onChange(of: revealSerial) { _, _ in
            if let id = revealId {
                state.pin = id
                peek = true
            }
        }
        .onChange(of: store.answeredHere) { _, done in
            if let shown = view?.request.id, done.contains(shown) { state.answered() }
        }
        .onChange(of: view?.request.id) { _, _ in titleFull = false }
    }

    private func dock(_ v: DockState.View, list: [AgentRequest]) -> some View {
        let r = v.request
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                if v.isNext {
                    Text("Next").font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.waitInk)
                    Text([store.session(r.sessionId)?.displayName ?? "", r.taskTitle].filter { !$0.isEmpty }.joined(separator: " › "))
                        .font(MBFont.meta)
                        .foregroundStyle(MB.subtle)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    Button("Skip") { state.skip(r.id) }
                        .buttonStyle(LinkActionStyle(tone: MB.subtle))
                        .accessibilityIdentifier("dock-skip")
                } else {
                    Text(v.count).font(MBFont.meta).foregroundStyle(MB.subtle).accessibilityIdentifier("dock-count")
                    Spacer(minLength: 0)
                    if v.hereCount > 1 {
                        Button { state.nextHere(list, mine: mine) } label: {
                            HStack(spacing: 2) { Text("Next"); Image(systemName: "chevron.right").font(.caption2.weight(.bold)) }
                        }
                        .buttonStyle(LinkActionStyle())
                        .accessibilityIdentifier("dock-next-here")
                    }
                }
                if r.displayTitle.count > 90 {
                    Button(titleFull ? "Less" : "More") { titleFull.toggle() }
                        .buttonStyle(LinkActionStyle(tone: MB.subtle))
                }
            }
            .frame(minHeight: 32)
            if let note = store.changedNote { NoteBanner(text: note) }
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    RequestHead(request: r, lines: titleFull ? nil : 2)
                    RequestCard(request: r)
                        .id(r.id + ":\(r.version ?? 0)")
                }
                .padding(.bottom, 4)
            }
            // The head line (32 pt), the note and the paddings above and below take the rest.
            .frame(maxHeight: max(120, maxHeight - (store.changedNote == nil ? 50 : 90)))
            .fixedSize(horizontal: false, vertical: true)
            .scrollBounceBehavior(.basedOnSize)
            // A card taller than the dock: the indicator shows once that there is more below.
            .scrollIndicatorsFlash(trigger: r.id)
            .scrollIndicatorsFlash(onAppear: true)
        }
        .padding(.horizontal, 12)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .background(MB.surface)
        .shadow(color: .black.opacity(0.18), radius: 7, y: -4)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Waiting on you")
        .accessibilityIdentifier("action-dock")
    }
}

/// A request's title and its meta line: the kind as a word, its task or agent, how long it has waited.
struct RequestHead: View {
    let request: AgentRequest
    var lines: Int? = nil
    var sub: String = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(inlineMarkdown(request.displayTitle))
                .font(MBFont.cardTitle)
                .foregroundStyle(MB.fg)
                .lineLimit(lines)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 6) {
                Text(request.kind?.cardLabel ?? "Request")
                    .font(MBFont.meta.weight(.semibold))
                    .foregroundStyle(request.kind == .question ? MB.waitInk : MB.work)
                if !sub.isEmpty { Text(sub).font(MBFont.meta).foregroundStyle(MB.faint).lineLimit(1) }
                Text(ago(request.createdAt)).font(MBFont.meta).foregroundStyle(MB.faint)
            }
        }
        .accessibilityElement(children: .combine)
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
    @State private var pager = PagerState()
    @State private var goneTask: Task<Void, Never>?

    private var list: [AgentRequest] {
        store.liveRequests
            .filter { r in
                switch target {
                case .session(let s): r.sessionId == s
                case .task(let t): r.taskId == t
                }
            }
            .filter { !store.answeredHere.contains($0.id) }
            .sorted { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }
    }

    var body: some View {
        let items = list
        let r = pager.shown(in: items)
        let ny = store.needsYou()
        let count: Int = {
            switch target {
            case .session(let s): ny.byAgent[s]?.total ?? items.count
            case .task(let t): ny.byTask[t]?.total ?? items.count
            }
        }()
        VStack(alignment: .leading, spacing: 8) {
            SectionHead(title: "ACTIONS", note: count > 0 ? "\(count)" : "") { EmptyView() }
            if let note = store.changedNote { NoteBanner(text: note) }
            if items.count > 1 {
                HStack(spacing: 4) {
                    Button { pager.go(pager.index(in: items) - 1, in: items) } label: {
                        Image(systemName: "chevron.left").frame(width: 36, height: 36)
                    }
                    .disabled(pager.atFirst(in: items))
                    .accessibilityLabel("Previous request")
                    .accessibilityIdentifier("cu-prev")
                    Text(pager.position(in: items))
                        .font(MBFont.rowSub.monospacedDigit())
                        .foregroundStyle(MB.fg2)
                        .accessibilityIdentifier("cu-pos")
                    Button { pager.go(pager.index(in: items) + 1, in: items) } label: {
                        Image(systemName: "chevron.right").frame(width: 36, height: 36)
                    }
                    .disabled(pager.atLast(in: items))
                    .accessibilityLabel("Next request")
                    .accessibilityIdentifier("cu-next")
                    Spacer(minLength: 0)
                    Menu {
                        Picker("Open requests", selection: Binding(get: { r?.id ?? "" }, set: { pager.show($0, in: items) })) {
                            ForEach(items) { x in
                                Text(x.displayTitle).tag(x.id)
                            }
                        }
                    } label: {
                        Image(systemName: "list.bullet").frame(width: 36, height: 36)
                    }
                    .accessibilityLabel("All open requests")
                    .accessibilityIdentifier("cu-list")
                }
                .font(.footnote.weight(.semibold))
                .tint(MB.fg2)
            }
            if pager.gone {
                Text("Answered elsewhere").font(MBFont.meta).foregroundStyle(MB.faint).accessibilityIdentifier("cu-gone")
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if let r {
                        RequestHead(request: r, sub: sub(r))
                        RequestCard(request: r).id(r.id + ":\(r.version ?? 0)")
                    } else if store.openRequests != nil {
                        Text("Nothing to answer.").font(MBFont.rowSub).foregroundStyle(MB.subtle).accessibilityIdentifier("cu-empty")
                    }
                }
                .padding(.bottom, 16)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cu-actions")
        .onAppear { pager.sync(items, answeredHere: store.answeredHere) }
        .onChange(of: items.map(\.id)) { _, _ in
            if pager.sync(items, answeredHere: store.answeredHere) {
                goneTask?.cancel()
                goneTask = Task {
                    try? await Task.sleep(for: .seconds(4))
                    if !Task.isCancelled { pager.gone = false }
                }
            }
        }
        .onChange(of: revealSerial) { _, _ in if let id = revealId { pager.show(id, in: items) } }
    }

    private func sub(_ r: AgentRequest) -> String {
        switch target {
        case .session: r.taskTitle
        case .task: store.session(r.sessionId)?.displayName ?? ""
        }
    }
}
