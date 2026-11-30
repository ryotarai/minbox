import SwiftUI

// The scrolling history of a stream or a task: oldest at the top, newest at the bottom, vertical only
// (code and tables scroll sideways inside themselves). It sticks to the bottom while the person is
// there, never moves while they read further up (new agent messages raise "↓ N new messages" instead),
// keeps what they read in place when older messages load above, and lands on the "New" rule (the first
// unread message) when opened (conversation.tsx useFollow / useKeepPosition).

struct ConversationList<Header: View, Footer: View>: View {
    let items: [StreamItem]
    @Binding var follow: FollowState
    let scrollCommand: ScrollCommand?
    let scrollSerial: Int
    let hasMore: Bool
    let loadingOlder: Bool
    var inTask: String?
    var showAgent = false
    var highlight: String?
    let actions: ConversationActions
    var onLoadOlder: () -> Void = {}
    var contextShown: Set<String> = []
    /// The message rows on screen now (the read rule), and the messages that have a row.
    var onSeen: (Set<String>, Set<String>) -> Void = { _, _ in }
    @ViewBuilder var header: () -> Header
    @ViewBuilder var footer: () -> Footer

    @State private var position = ScrollPosition(idType: String.self)
    @State private var flash: String?
    /// Older pages load by themselves only once the person has scrolled (never while the view lands).
    @State private var userScrolled = false
    /// The rows on screen now.
    @State private var visible: Set<String> = []
    /// The rows at least half on screen.
    @State private var half: Set<String> = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(AppStore.self) private var store

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 0) {
                header()
                if hasMore {
                    Button {
                        onLoadOlder()
                    } label: {
                        HStack(spacing: 6) {
                            if loadingOlder { ProgressView().controlSize(.small) }
                            Text("Show earlier messages").font(MBFont.rowSub.weight(.semibold))
                        }
                        .foregroundStyle(MB.subtle)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .onAppear { if userScrolled { onLoadOlder() } }
                    .accessibilityIdentifier("earlier")
                }
                ForEach(items) { item in
                    row(item).id(item.id)
                }
                footer()
                Color.clear.frame(height: 12).id("end")
            }
            .scrollTargetLayout()
            .frame(maxWidth: .infinity)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        // While following, any change of size (the dock, the reply box, an image, a new row) keeps
        // the end in view; scrolled up, nothing moves.
        .defaultScrollAnchor(follow.atBottom ? .bottom : .top, for: .sizeChanges)
        .scrollDismissesKeyboard(.interactively)
        .onScrollGeometryChange(for: ScrollMetrics.self) { g in
            ScrollMetrics(distance: g.contentSize.height - g.visibleRect.maxY, height: g.contentSize.height, container: g.containerSize.height)
        } action: { old, new in
            if new.height != old.height || new.container != old.container {
                // The content grew or the view shrank (the reply box, an image): at the bottom, stay.
                if follow.atBottom {
                    scrollToBottom(animated: false)
                    return
                }
            }
            follow.scrolled(distanceFromBottom: new.distance)
        }
        .onScrollTargetVisibilityChange(idType: String.self, threshold: 0.01) { ids in
            visible = Set(ids)
            reportSeen()
        }
        .onScrollTargetVisibilityChange(idType: String.self, threshold: 0.5) { ids in
            half = Set(ids)
            reportSeen()
        }
        .onChange(of: items.count) { _, _ in reportSeen() }
        .onScrollPhaseChange { _, phase in
            if phase == .interacting { userScrolled = true }
        }
        .overlay(alignment: .top) { pill }
        .onChange(of: scrollSerial, initial: true) { _, _ in apply(scrollCommand) }
    }

    @ViewBuilder private func row(_ item: StreamItem) -> some View {
        switch item {
        case .day(_, let date):
            DayDivider(date: date)
        case .segment(_, let subject):
            Text("— \(subject.prefix(70)) —")
                .font(MBFont.meta)
                .foregroundStyle(MB.subtle)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 8)
        case .newRule:
            HStack(spacing: 8) {
                Rectangle().fill(MB.danger.opacity(0.6)).frame(height: 1)
                Text("New").font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.danger)
                Rectangle().fill(MB.danger.opacity(0.6)).frame(height: 1)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("New messages")
            .accessibilityIdentifier("new-rule")
        case .streamEvent(let e):
            StreamEventLine(event: e) { actions.openTask(e.taskId) }
        case .taskEvent(let e):
            EventLine(symbol: e.kind == "title" ? "pencil" : e.kind == "auto" ? "arrow.clockwise" : "arrow.right", tone: MB.faint) {
                Text(e.text).font(MBFont.rowSub).foregroundStyle(MB.subtle) + timeText(e.at)
            }
        case .gap(_, let m, let session, let count):
            Button { actions.toggleContext(m) } label: {
                Text("\(store.session(session)?.displayName ?? "Agent") · \(count) other message\(count > 1 ? "s" : "") · ")
                    .foregroundStyle(MB.subtle)
                    + Text(contextShown.contains(m.id) ? "hide context" : "show context").bold().foregroundStyle(MB.fg2)
            }
            .font(MBFont.rowSub)
            .frame(maxWidth: .infinity, minHeight: 40)
            .buttonStyle(.plain)
        case .message(let r):
            MessageRowView(row: r, inTask: inTask, showAgent: showAgent, highlighted: flash == r.message.id, unread: r.message.isAgent && r.message.readAt == nil && !r.message.pending, actions: actions)
        }
    }

    @ViewBuilder private var pill: some View {
        if follow.unseen > 0 {
            HStack(spacing: 0) {
                Button {
                    follow.toBottom()
                    scrollToBottom(animated: true)
                } label: {
                    Label(follow.pillLabel, systemImage: "arrow.down")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(MB.onWork)
                        .padding(.leading, 14)
                        .padding(.trailing, 8)
                        .frame(minHeight: 36)
                }
                .accessibilityIdentifier("new-message-pill")
                Button { follow.dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(MB.onWork)
                        .frame(width: 36, height: 36)
                }
                .accessibilityLabel("Dismiss")
            }
            .background(MB.work, in: Capsule())
            .shadow(color: .black.opacity(0.25), radius: 10, y: 4)
            .padding(.top, 8)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }

    /// A message is seen when at least half of its row shows, or when it is the only message on screen
    /// (a tall one filling the view: the web's "half the scroller").
    private func reportSeen() {
        let drawn = Set(items.compactMap { if case .message(let r) = $0 { r.message.id } else { nil } })
        var seen = half.intersection(drawn)
        let shown = visible.intersection(drawn)
        if shown.count == 1, let only = shown.first { seen.insert(only) }
        onSeen(seen, drawn)
    }

    private func apply(_ c: ScrollCommand?) {
        guard let c else { return }
        switch c {
        case .bottom(let animated):
            scrollToBottom(animated: animated)
            // Lazy rows measure themselves as they come in: settle on the real end once they have.
            Task { @MainActor in
                try? await Task.sleep(for: .milliseconds(120))
                if follow.atBottom { scrollToBottom(animated: false) }
            }
        case .keep(let id):
            Task { @MainActor in
                await Task.yield()
                position.scrollTo(id: id, anchor: .top)
            }
        case .item(let id):
            Task { @MainActor in
                // One layout pass first: the row must exist before it can be scrolled to.
                await Task.yield()
                // Lazy rows above it measure themselves as they come in, so the first jump can fall
                // short: go again until the row is on screen (about 2 s at most).
                for _ in 0..<15 {
                    position.scrollTo(id: id, anchor: id.hasPrefix("n-") ? .top : .center)
                    try? await Task.sleep(for: .milliseconds(140))
                    if visible.contains(id) { break }
                }
                position.scrollTo(id: id, anchor: id.hasPrefix("n-") ? .top : .center)
                if !id.hasPrefix("n-") {
                    flash = id
                    try? await Task.sleep(for: .seconds(1.6))
                    withAnimation(reduceMotion ? nil : .easeOut(duration: 0.4)) { flash = nil }
                }
            }
        }
    }

    private func scrollToBottom(animated: Bool) {
        if animated && !reduceMotion {
            withAnimation(.easeOut(duration: 0.25)) { position.scrollTo(edge: .bottom) }
        } else {
            position.scrollTo(edge: .bottom)
        }
    }
}

struct ScrollMetrics: Equatable {
    var distance: CGFloat
    var height: CGFloat
    var container: CGFloat
}

/// The date as a centred pill on a hairline.
struct DayDivider: View {
    let date: Date
    var body: some View {
        ZStack {
            Rectangle().fill(MB.line).frame(height: 1)
            Text(StreamLayout.dayLabel(date))
                .font(MBFont.meta.weight(.semibold))
                .foregroundStyle(MB.subtle)
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
                .background(MB.bg, in: Capsule())
                .overlay(Capsule().strokeBorder(MB.line))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// A stream's task line (StreamEvents.tsx): "New task: X", "X → done", "Renamed “a” → b".
struct StreamEventLine: View {
    let event: StreamTaskEvent
    let onOpen: () -> Void

    var body: some View {
        let st = event.status ?? .working
        let (symbol, tone): (String, Color) = switch event.kind {
        case "created": ("plus", MB.work)
        case "title": ("pencil", MB.faint)
        default: st == .done && !event.reopened ? ("checkmark", MB.ok) : ("circle.fill", st.tone.color)
        }
        EventLine(symbol: symbol, tone: tone) {
            Button(action: onOpen) {
                line + (event.byYou ? Text(" · by you").foregroundStyle(MB.faint) : Text("")) + timeText(event.at)
            }
            .buttonStyle(.plain)
            .font(MBFont.rowSub)
            .accessibilityHint("Opens the task")
        }
    }

    private var title: Text { Text(event.title).fontWeight(.semibold).foregroundStyle(MB.fg2) }

    private var line: Text {
        let goal = event.taskKind == "goal"
        switch event.kind {
        case "created":
            return Text("New \(goal ? "goal" : "task"): ").bold().foregroundStyle(MB.subtle) + title
        case "title":
            return Text(event.oldTitle.isEmpty ? "Renamed to " : "Renamed “\(event.oldTitle.prefix(50))” → ").foregroundStyle(MB.subtle) + title
        default:
            let st = event.status ?? .working
            let word = st.label.lowercased()
            let tail = event.reopened ? (st == .working ? " reopened" : " reopened → \(word)") : " → \(word)"
            return title + Text(tail).foregroundStyle(MB.subtle)
        }
    }
}
