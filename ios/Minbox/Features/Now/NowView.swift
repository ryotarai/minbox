import SwiftUI

// Now (web: PhoneNow.tsx NowHome): everything waiting on the person, across every agent and task, as
// rows apart by whitespace: each open request (a question answered by tapping a choice; a command, an
// action or an approval to confirm), and each task set to Needs you with nothing to answer (a tap opens
// it). The first request shows its answers under its row (one tap answers it); a tap on another row
// unfolds its own. More than four fold behind "+N more". Under them, the tasks in progress.
// The list is always the server's open requests, so nothing stale stays.

struct NowView: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    /// Rows unfolded or folded by hand (the first request is unfolded unless folded).
    @State private var unfold: [String: Bool] = [:]
    @State private var showAll = false

    static let maxRows = 4

    private enum Item: Identifiable {
        case request(AgentRequest)
        case task(BoardTask)
        var id: String {
            switch self {
            case .request(let r): "r:\(r.id):\(r.version ?? 0)"
            case .task(let t): "t:\(t.id)"
            }
        }
    }

    var body: some View {
        let requests = store.nowRequests()
        let items: [Item] = requests.map(Item.request) + store.needsTasks().map(Item.task)
        let shown = !showAll && items.count > Self.maxRows ? Array(items.prefix(Self.maxRows)) : items
        let top = requests.first?.id
        let inProgress = store.tasks(in: [.read, .work])
        List {
            Section {
                summary
                    .mbRow()
                if let note = store.changedNote {
                    NoteBanner(text: note).mbRow()
                }
                if store.connection == .reconnecting {
                    NoteBanner(text: "Reconnecting to \(store.serverLabel)…", symbol: "wifi.exclamationmark").mbRow()
                }
                if let err = store.loadError, store.openRequests == nil {
                    NoteBanner(text: "Could not load: \(err)", symbol: "exclamationmark.triangle").mbRow()
                }
                if store.openRequests != nil && items.isEmpty {
                    Text("Nothing waiting on you")
                        .font(MBFont.rowTitle)
                        .foregroundStyle(MB.subtle)
                        .padding(.vertical, 12)
                        .mbRow()
                }
                ForEach(shown) { item in
                    switch item {
                    case .request(let r):
                        requestRow(r, open: unfold[r.id] ?? (r.id == top))
                            .mbRow()
                    case .task(let t):
                        Button { nav.open(.task(t.id)) } label: {
                            TaskRowView(task: t, column: .needs, agentName: agentName(t))
                        }
                        .buttonStyle(.plain)
                        .mbRow()
                    }
                }
                if items.count > shown.count {
                    Button("+\(items.count - shown.count) more") { showAll = true }
                        .buttonStyle(LinkActionStyle())
                        .padding(.leading, 26)
                        .mbRow()
                } else if showAll && items.count > Self.maxRows {
                    Button("Show fewer") { showAll = false }
                        .buttonStyle(LinkActionStyle())
                        .padding(.leading, 26)
                        .mbRow()
                }
            }
            if !inProgress.isEmpty {
                Section {
                    ForEach(inProgress, id: \.task.id) { row in
                        Button { nav.open(.task(row.task.id)) } label: {
                            TaskRowView(task: row.task, column: row.column, agentName: agentName(row.task))
                        }
                        .buttonStyle(.plain)
                        .mbRow()
                    }
                } header: {
                    ListHead(title: "In progress")
                }
            }
        }
        .mbList()
        .refreshable { await store.refreshAll() }
        .navigationTitle("Now")
        .animation(.snappy, value: items.map(\.id))
    }

    private var summary: some View {
        let ny = store.needsYou().all
        let working = store.tasks(in: [.work]).count
        let parts = [ny.total > 0 ? NeedsYouCount.words(ny.total) : "Nothing waiting on you", working > 0 ? "\(working) working" : ""].filter { !$0.isEmpty }
        return Text(parts.joined(separator: " · "))
            .font(MBFont.rowSub)
            .foregroundStyle(MB.subtle)
            .accessibilityLabel(ny.total > 0 ? ny.title + (working > 0 ? ", \(working) working" : "") : parts.joined(separator: ", "))
            .accessibilityIdentifier("now-summary")
    }

    private func requestRow(_ r: AgentRequest, open: Bool) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.snappy) { unfold[r.id] = !open }
            } label: {
                // The mark alone says the kind; its name is the state word (Needs you, Allow?, To do, Approve?).
                RowContent(
                    mark: .symbol(r.kind?.symbol ?? "questionmark.circle", r.kind == .question ? .needsYou : .idle),
                    markLabel: r.kind?.nowWord ?? "Needs you",
                    title: r.displayTitle, strong: true, time: r.createdAt,
                    detail: whereFrom(r)
                )
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            .accessibilityHint(open ? "Hides the answers" : "Shows the answers")
            .accessibilityAddTraits(open ? .isSelected : [])
            if open {
                VStack(alignment: .leading, spacing: 4) {
                    RequestCard(request: r)
                    Button {
                        nav.open(.task(r.taskId))
                    } label: {
                        Label("Open", systemImage: "chevron.right").labelStyle(TrailingIconLabelStyle())
                    }
                    .buttonStyle(LinkActionStyle())
                    .disabled(r.taskId.isEmpty)
                }
                .padding(.leading, 26)
                .padding(.bottom, 12)
                .transition(.opacity)
            }
        }
        .accessibilityIdentifier("now-request-\(r.id)")
    }

    /// "agent › task".
    private func whereFrom(_ r: AgentRequest) -> String {
        let agent = store.session(r.sessionId)?.displayName ?? ""
        let task = r.taskTitle.isEmpty ? (store.task(r.taskId)?.title ?? "") : r.taskTitle
        return [agent, task].filter { !$0.isEmpty }.joined(separator: " › ")
    }

    private func agentName(_ t: BoardTask) -> String {
        TaskState.owner(t, sessions: store.sessions).flatMap { store.session($0)?.displayName } ?? ""
    }
}

/// A list head ("In progress"): 13 pt semibold, subtle, no line under it.
struct ListHead: View {
    let title: String
    var body: some View {
        Text(title)
            .font(MBFont.listHead)
            .foregroundStyle(MB.subtle)
            .textCase(nil)
            .padding(.top, 8)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A label with its icon after the title ("Open ›").
struct TrailingIconLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 3) {
            configuration.title
            configuration.icon.font(.caption2.weight(.bold))
        }
    }
}
