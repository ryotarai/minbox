import SwiftUI

// A task's details as the preview of its row's menu (touch and hold; web: TaskHoverCard.tsx, the
// desktop's hover card). What the list already has (the Board: title, status, agent, project, summary,
// checklist, the newest agent line, the open requests) plus the task's cached Catch up, read once per
// task for the session with GET /api/v3/catchup (never watch or refresh: a preview never starts a
// summary) and dropped on its `catchup` events. It holds no controls.

struct TaskPreviewCard: View {
    let task: BoardTask
    let column: TaskColumn
    @Environment(AppStore.self) private var store

    static let nextSteps = 4

    var body: some View {
        let t = task
        let owner = TaskState.owner(t, sessions: store.sessions).flatMap { store.session($0) }
        let project = store.project(t.projectId)?.name ?? ""
        let summary = TaskState.plainText(t.summary).isEmpty ? TaskState.plainText(t.report) : TaskState.plainText(t.summary)
        // What it needs or waits on; with open requests, those say what it needs.
        let reason = t.status == .blocked || (t.status == .needsYou && t.requests == 0) ? t.reason : ""
        let last = TaskState.plainText(t.lastLine)
        let goal = t.isGoal && !t.criteria.isEmpty
        let items = goal ? t.criteria : t.steps.leaves
        let todo = items.filter { !$0.done }
        let requests = store.liveRequests.filter { $0.taskId == t.id }.sorted { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }
        let nReq = max(t.requests, requests.count)
        let cached = store.previewCatchups[t.id]

        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if t.isGoal {
                    Image(systemName: "scope").font(.footnote.weight(.semibold)).foregroundStyle(MB.purple).accessibilityLabel("Goal")
                }
                Text(inlineMarkdown(t.title))
                    .font(.headline)
                    .foregroundStyle(MB.fg)
                    .fixedSize(horizontal: false, vertical: true)
            }
            meta(t, owner: owner, project: project)
            if !reason.isEmpty || !summary.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    if !reason.isEmpty {
                        Text(reason).font(MBFont.rowSub.weight(.medium)).foregroundStyle(MB.fg2)
                    }
                    if !summary.isEmpty && summary != reason {
                        Text(summary).font(MBFont.rowSub).foregroundStyle(MB.body).lineLimit(4)
                    }
                }
            }
            if nReq > 0 {
                section("Open requests", count: "\(nReq)", amber: true) {
                    if let r = requests.first {
                        Text(r.displayTitle).font(MBFont.rowSub).foregroundStyle(MB.body).lineLimit(2)
                    }
                }
            }
            if !items.isEmpty {
                section(goal ? "Criteria" : "Checklist", count: "\(items.count - todo.count)/\(items.count)") {
                    if todo.isEmpty {
                        Text("All done").font(MBFont.rowSub).foregroundStyle(MB.subtle)
                    } else {
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(Array(todo.prefix(Self.nextSteps).enumerated()), id: \.offset) { i, s in
                                let doing = i == 0 && !goal && t.status != .done
                                HStack(alignment: .firstTextBaseline, spacing: 8) {
                                    Image(systemName: doing ? "circle.lefthalf.filled" : "circle")
                                        .font(.caption2)
                                        .foregroundStyle(doing ? MB.work : MB.faint)
                                        .accessibilityHidden(true)
                                    Text(s.text).font(MBFont.rowSub).foregroundStyle(doing ? MB.fg : MB.body).lineLimit(2)
                                }
                            }
                            if todo.count > Self.nextSteps {
                                Text("\(todo.count - Self.nextSteps) more to do").font(MBFont.meta).foregroundStyle(MB.subtle)
                            }
                        }
                    }
                }
            }
            catchup(cached)
            if !last.isEmpty && last != summary {
                section("Last message") {
                    Text(last).font(MBFont.rowSub).foregroundStyle(MB.body).lineLimit(3)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(16)
        .frame(width: 340, alignment: .leading)
        .background(MB.overlay)
        .task { await store.loadPreviewCatchup(t.id) }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("task-preview")
    }

    private func meta(_ t: BoardTask, owner: Session?, project: String) -> some View {
        let w = TaskState.word(t, column: column)
        let when = t.lastActivity ?? t.updatedAt
        let parts = [owner?.displayName ?? "", project, when.map { "updated \(ago($0) == "now" ? "just now" : ago($0) + " ago")" } ?? ""].filter { !$0.isEmpty }
        return (Text(w.label).fontWeight(.semibold).foregroundStyle(w.tone.color)
            + Text(parts.isEmpty ? "" : "  ·  " + parts.joined(separator: "  ·  ")).foregroundStyle(MB.subtle))
            .font(MBFont.meta)
    }

    @ViewBuilder private func catchup(_ cached: CatchupState??) -> some View {
        let state: CatchupState? = cached ?? nil
        let bullets = state?.bullets ?? []
        section("Catch up", count: bullets.isEmpty ? "" : state?.updatedAt.map { ago($0) == "now" ? "just now" : ago($0) + " ago" } ?? "") {
            if bullets.isEmpty {
                Text(cached == nil ? "Loading…" : "No catch up yet").font(MBFont.rowSub).foregroundStyle(MB.subtle)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(bullets.enumerated()), id: \.offset) { _, b in
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text("•").foregroundStyle(MB.faint).accessibilityHidden(true)
                            Text(inlineMarkdown(b)).foregroundStyle(MB.body)
                        }
                        .font(MBFont.rowSub)
                    }
                }
            }
        }
    }

    private func section<C: View>(_ title: String, count: String = "", amber: Bool = false, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(title).font(MBFont.meta.weight(.semibold)).foregroundStyle(amber ? MB.waitInk : MB.subtle)
                if !count.isEmpty { Text(count).font(MBFont.meta.monospacedDigit()).foregroundStyle(MB.faint) }
            }
            .accessibilityAddTraits(.isHeader)
            content()
        }
    }
}
