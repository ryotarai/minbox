import SwiftUI

// The Actions (web CatchupPane.tsx ActionsPager / ActionsDock): open requests one at a time, oldest
// first, "2 of 5" between ‹ and › (no wrap), a list to jump to one (its end: "Snoozed (N)" with when each
// comes back and Unsnooze), "Answered elsewhere" when the one shown closed elsewhere. A sideways swipe
// steps it like ‹ › (the card follows the finger; a rubber-band nudge at an end); vertical scrolling of a
// long card is unaffected. One view, two hosts: the inspector pane beside a stream or a task, and the
// dock at the bottom of a screen (the phone's home: every request; a stream: its agent's; a task: its
// own), never moving on to another agent's request by itself.

/// Whose requests the Actions show.
enum ActionsScope: Hashable, Sendable {
    /// Every open request (the phone's home).
    case all
    case session(String)
    case task(String)

    func contains(_ r: AgentRequest) -> Bool {
        switch self {
        case .all: true
        case .session(let s): r.sessionId == s
        case .task(let t): r.taskId == t
        }
    }

    init(_ t: CatchupTarget) {
        switch t {
        case .session(let s): self = .session(s)
        case .task(let t): self = .task(t)
        }
    }
}

/// The pager's sideways swipe (useSwipePager.ts): a step past 56 pt or a flick, horizontal-dominant.
enum SwipeStep {
    static let distance: CGFloat = 56
    static let flick: CGFloat = 160

    /// The step a drag asks for: +1 (next: swiped left), -1 (previous), 0 (none).
    static func step(dx: CGFloat, dy: CGFloat, predicted: CGFloat) -> Int {
        guard abs(dx) > abs(dy) * 1.2 else { return 0 }
        guard abs(dx) >= distance || abs(predicted) >= flick else { return 0 }
        return dx < 0 ? 1 : -1
    }
}

struct ActionsPager: View {
    let scope: ActionsScope
    /// The dock host: its head ("Needs you", "2 of 3 here · 1 more elsewhere"), how many wait elsewhere.
    var dockAway: Int?
    /// The card's height at most (the dock); nil: it fills the pane.
    var maxCardHeight: CGFloat?
    /// A request the history's "Open" asked for (id, serial).
    var revealId: String?
    var revealSerial: Int = 0

    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pager = PagerState()
    @State private var goneTask: Task<Void, Never>?
    @State private var enter = 0
    @State private var dragX: CGFloat = 0
    @State private var titleFull = false

    private var dock: Bool { dockAway != nil }

    var body: some View {
        let items = store.actionRequests().filter(scope.contains)
        let snoozed = store.snoozedRequests().filter(scope.contains)
        let r = pager.shown(in: items)
        VStack(alignment: .leading, spacing: 6) {
            if dock {
                dockHead(items)
            } else if items.count > 1 || !snoozed.isEmpty {
                bar(items, snoozed: snoozed, current: r)
            }
            if pager.gone {
                Text("Answered elsewhere").font(MBFont.meta).foregroundStyle(MB.faint).accessibilityIdentifier("cu-gone")
            }
            if let note = store.changedNote, !dock { NoteBanner(text: note) }
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if let r {
                        card(r)
                            .id(r.id + ":\(r.version ?? 0)")
                            .transition(cardTransition)
                    } else if store.openRequests != nil, !dock {
                        Text("Nothing to answer.").font(MBFont.rowSub).foregroundStyle(MB.subtle).accessibilityIdentifier("cu-empty")
                    }
                }
                .offset(x: dragX)
                .padding(.bottom, dock ? 4 : 16)
            }
            .frame(maxHeight: maxCardHeight)
            .fixedSize(horizontal: false, vertical: maxCardHeight != nil)
            .scrollBounceBehavior(.basedOnSize)
            .scrollIndicatorsFlash(trigger: r?.id)
            .simultaneousGesture(items.count > 1 ? swipe(items) : nil)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cu-pager")
        .accessibilityAction(named: "Next request") { step(1, items) }
        .accessibilityAction(named: "Previous request") { step(-1, items) }
        .onAppear { pager.sync(items, answeredHere: store.answeredHere) }
        .onChange(of: items.map(\.id)) { _, _ in
            let away = store.answeredHere.union(store.snoozedRequests().map(\.id))
            if pager.sync(items, answeredHere: away) {
                goneTask?.cancel()
                goneTask = Task {
                    try? await Task.sleep(for: .seconds(4))
                    if !Task.isCancelled { pager.gone = false }
                }
            }
        }
        .onChange(of: revealSerial) { _, _ in if let id = revealId { pager.show(id, in: items) } }
        .onChange(of: r?.id) { _, _ in titleFull = false }
    }

    // MARK: Pieces

    private func card(_ r: AgentRequest) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            RequestHead(request: r, lines: dock && !titleFull ? 2 : nil,
                        agent: scope == .all ? store.session(r.sessionId)?.displayName ?? "" : "",
                        onAgent: { openWhere(r) },
                        task: taskLinked(r) ? r.taskTitle : "",
                        onTask: { nav.open(.task(r.taskId)) },
                        sub: scope.isTask ? store.session(r.sessionId)?.displayName ?? "" : "")
            if dock, r.displayTitle.count > 90 {
                Button(titleFull ? "Less" : "More") { titleFull.toggle() }
                    .buttonStyle(LinkActionStyle(tone: MB.subtle))
            }
            RequestCard(request: r)
        }
        .contentShape(Rectangle())
    }

    /// The task's name links to the task, except on that task's own page (or with no task).
    private func taskLinked(_ r: AgentRequest) -> Bool {
        !r.taskId.isEmpty && !r.taskTitle.isEmpty && scope != .task(r.taskId)
    }

    /// Every agent's requests: its agent's name opens it where it is (its task, else the agent's
    /// stream), shown there first.
    private func openWhere(_ r: AgentRequest) {
        if !r.taskId.isEmpty {
            nav.open(.task(r.taskId))
            store.taskModel(r.taskId).showRequest(r.id)
        } else {
            nav.open(.agent(r.sessionId))
            store.streamModel(r.sessionId).showRequest(r.id)
        }
    }

    private func dockHead(_ items: [AgentRequest]) -> some View {
        let here = scope == .all ? "" : " here"
        let i = pager.index(in: items)
        let count = (items.count > 1 ? "\(i + 1) of \(items.count)\(here)" : "1\(here)") + ((dockAway ?? 0) > 0 ? " · \(dockAway!) more elsewhere" : "")
        return HStack(spacing: 8) {
            Text("Needs you").font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.waitInk)
            Text(count).font(MBFont.meta).foregroundStyle(MB.subtle).lineLimit(1).accessibilityIdentifier("dock-count")
            Spacer(minLength: 0)
            if items.count > 1 || !store.snoozedRequests().filter(scope.contains).isEmpty {
                bar(items, snoozed: store.snoozedRequests().filter(scope.contains), current: pager.shown(in: items), compact: true)
            }
        }
        .frame(minHeight: 36)
    }

    private func bar(_ items: [AgentRequest], snoozed: [AgentRequest], current: AgentRequest?, compact: Bool = false) -> some View {
        HStack(spacing: 2) {
            if items.count > 1 {
                Button { step(-1, items) } label: {
                    Image(systemName: "chevron.left").frame(width: 36, height: 36)
                }
                .disabled(pager.atFirst(in: items))
                .accessibilityLabel("Previous request")
                .accessibilityIdentifier("cu-prev")
                if !compact {
                    Text(pager.position(in: items))
                        .font(MBFont.rowSub.monospacedDigit())
                        .foregroundStyle(MB.fg2)
                        .accessibilityIdentifier("cu-pos")
                }
                Button { step(1, items) } label: {
                    Image(systemName: "chevron.right").frame(width: 36, height: 36)
                }
                .disabled(pager.atLast(in: items))
                .accessibilityLabel("Next request")
                .accessibilityIdentifier("cu-next")
            } else if !compact {
                Text("\(snoozed.count) snoozed").font(MBFont.rowSub).foregroundStyle(MB.subtle)
            }
            if !compact { Spacer(minLength: 0) }
            listMenu(items, snoozed: snoozed, current: current)
        }
        .font(.footnote.weight(.semibold))
        .tint(MB.fg2)
    }

    /// Every one to jump to, then "Snoozed (N)" with when each comes back and Unsnooze.
    private func listMenu(_ items: [AgentRequest], snoozed: [AgentRequest], current: AgentRequest?) -> some View {
        Menu {
            Section {
                ForEach(items) { x in
                    Button {
                        pager.show(x.id, in: items)
                    } label: {
                        if x.id == current?.id { Label(x.displayTitle, systemImage: "checkmark") } else { Text(x.displayTitle) }
                        Text(who(x))
                    }
                }
            }
            if !snoozed.isEmpty {
                Section("Snoozed (\(snoozed.count))") {
                    ForEach(snoozed) { x in
                        Menu {
                            if let u = x.laterUntil { Text("Back \(Snooze.wakeWords(u))") }
                            Button { Task { await store.unsnooze(x) } } label: { Label("Unsnooze", systemImage: "bell") }
                        } label: {
                            Text(x.displayTitle)
                            if let u = x.laterUntil { Text("Back \(Snooze.wakeWords(u))") }
                        }
                    }
                }
            }
        } label: {
            Image(systemName: "list.bullet").frame(width: 36, height: 36)
        }
        .accessibilityLabel("All open requests")
        .accessibilityIdentifier("cu-list")
    }

    private func who(_ x: AgentRequest) -> String {
        let agent = store.session(x.sessionId)?.displayName ?? ""
        switch scope {
        case .task: return agent
        case .all: return [agent, x.taskTitle].filter { !$0.isEmpty }.joined(separator: " › ")
        case .session: return x.taskTitle
        }
    }

    // MARK: Stepping

    private var cardTransition: AnyTransition {
        if reduceMotion { return .opacity }
        return .asymmetric(insertion: .offset(x: CGFloat(enter) * 20).combined(with: .opacity), removal: .identity)
    }

    private func step(_ d: Int, _ items: [AgentRequest]) {
        let i = pager.index(in: items) + d
        guard i >= 0, i < items.count else { return nudge(d) }
        enter = d
        withAnimation(.easeOut(duration: reduceMotion ? 0.12 : 0.18)) { pager.go(i, in: items) }
    }

    /// At an end (no wrap): a small rubber-band nudge.
    private func nudge(_ d: Int) {
        guard !reduceMotion else { return }
        withAnimation(.easeOut(duration: 0.12)) { dragX = CGFloat(-d) * 10 }
        withAnimation(.easeOut(duration: 0.12).delay(0.12)) { dragX = 0 }
    }

    private func swipe(_ items: [AgentRequest]) -> some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { v in
                let dx = v.translation.width
                guard abs(dx) > abs(v.translation.height) * 1.2 else { return }
                let edge = dx < 0 ? pager.atLast(in: items) : pager.atFirst(in: items)
                dragX = dx * (edge ? 0.15 : 0.4)
            }
            .onEnded { v in
                let d = SwipeStep.step(dx: v.translation.width, dy: v.translation.height, predicted: v.predictedEndTranslation.width)
                withAnimation(.easeOut(duration: 0.16)) { dragX = 0 }
                if d != 0 { step(d, items) }
            }
    }
}

extension ActionsScope {
    var isTask: Bool { if case .task = self { true } else { false } }
}

// MARK: - The dock

/// The Actions at the bottom of a screen (compact width, or regular without room for the pane): only the
/// scope's requests; with none left here no card, only "N waiting elsewhere ›" while something waits
/// elsewhere (a tap opens the phone's home; regular width: the next one, where it is); nothing when
/// nothing waits anywhere. While the person types it folds to a "N waiting" pill.
struct AnswerDock: View {
    let scope: ActionsScope
    /// The composer has the keyboard: fold to a pill.
    var typing = false
    var revealId: String?
    var revealSerial: Int = 0
    /// The whole dock's height at most (its head included); the card scrolls inside.
    var maxHeight: CGFloat = 320

    /// Never taller than 35% of the screen (web catchup.css `.cu-dock` max-height: 35dvh), so the
    /// conversation keeps most of a short landscape screen; at least room for a title and one answer.
    static func maxHeight(screen: CGFloat) -> CGFloat { max(200, screen * 0.35) }

    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var peek = false

    var body: some View {
        let open = store.actionRequests()
        let mine = open.filter(scope.contains)
        let away = open.filter { !scope.contains($0) }
        Group {
            if mine.isEmpty {
                if !away.isEmpty || store.changedNote != nil {
                    VStack(alignment: .leading, spacing: 4) {
                        if !away.isEmpty {
                            Button {
                                if sizeClass == .regular, let r = away.first {
                                    if !r.taskId.isEmpty { nav.open(.task(r.taskId)); store.taskModel(r.taskId).showRequest(r.id) } else { nav.open(.agent(r.sessionId)); store.streamModel(r.sessionId).showRequest(r.id) }
                                } else {
                                    nav.home()
                                }
                            } label: {
                                HStack(spacing: 4) {
                                    Text("\(away.count) waiting").foregroundStyle(MB.waitInk).fontWeight(.semibold)
                                    Text("elsewhere").foregroundStyle(MB.subtle)
                                    Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(MB.subtle)
                                    Spacer(minLength: 0)
                                }
                                .font(MBFont.meta)
                                .frame(minHeight: 44)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("dock-elsewhere")
                        }
                        if let note = store.changedNote { NoteBanner(text: note) }
                    }
                    .padding(.horizontal, 16)
                    .background(MB.surface)
                }
            } else if typing && !peek {
                Button { peek = true } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "questionmark.circle.fill").foregroundStyle(MB.wait)
                        Text("\(mine.count) waiting").foregroundStyle(MB.fg)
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
                VStack(alignment: .leading, spacing: 4) {
                    if let note = store.changedNote { NoteBanner(text: note) }
                    ActionsPager(scope: scope, dockAway: away.count, maxCardHeight: max(120, maxHeight - (store.changedNote == nil ? 50 : 90)), revealId: revealId, revealSerial: revealSerial)
                }
                .padding(.horizontal, 12)
                .padding(.top, 4)
                .padding(.bottom, 8)
                .background(
                    UnevenRoundedRectangle(topLeadingRadius: 14, topTrailingRadius: 14, style: .continuous)
                        .fill(MB.surface)
                        .shadow(color: .black.opacity(0.18), radius: 7, y: -4)
                        .ignoresSafeArea(edges: .bottom)
                )
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Waiting on you")
                .accessibilityIdentifier("action-dock")
            }
        }
        .onChange(of: typing) { _, _ in peek = false }
        .onChange(of: revealSerial) { _, _ in if revealId != nil { peek = true } }
    }
}
