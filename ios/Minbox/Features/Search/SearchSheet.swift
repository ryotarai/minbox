import SwiftUI

// Search (web Search.tsx, 2026-12-01: a floating dialog over the current view, no page of its own; on a
// phone a full-height sheet with Cancel): tasks, then messages with the match marked, across every agent,
// as you type; the project chips (two projects or more) narrow it to one. A result opens (a task in its
// page, a message in its agent's stream scrolled to it) and closes the sheet.

struct SearchSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @State private var query = ""
    @State private var project = ""
    @State private var result: SearchResult?
    @State private var failed = false
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            List {
                if store.projects.count > 1 { chips.mbRow() }
                if query.trimmingCharacters(in: .whitespaces).isEmpty {
                    note("Type to search tasks and messages across all agents\(project.isEmpty ? "" : " of this project").")
                } else if failed {
                    note("Could not search. Try again.")
                } else if let r = result {
                    if r.tasks.isEmpty && r.messages.isEmpty { note("Nothing matches “\(query)”.") }
                    if !r.tasks.isEmpty {
                        head("Tasks")
                        ForEach(r.tasks) { t in
                            Button { open(.task(t.id)) } label: {
                                TaskRowView(task: t, column: TaskState.column(t) ?? .done, agentName: agentName(TaskState.owner(t, sessions: store.sessions)))
                            }
                            .buttonStyle(.plain)
                            .mbRow()
                            .accessibilityIdentifier("search-task-\(t.id)")
                        }
                    }
                    if !r.messages.isEmpty {
                        head("Messages")
                        ForEach(r.messages) { m in
                            Button { openMessage(m) } label: { hit(m) }
                                .buttonStyle(.plain)
                                .mbRow()
                                .accessibilityIdentifier("search-message-\(m.id)")
                        }
                    }
                }
            }
            .mbList()
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search tasks and messages")
            .searchFocused($focused)
            .navigationTitle("Search")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { nav.searching = false }
                        .accessibilityIdentifier("search-close")
                }
            }
            .task(id: query + "|" + project) { await run() }
            .onAppear { focused = true }
        }
        .presentationDetents([.large])
    }

    private var chips: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 6) {
                chip("All projects", id: "")
                ForEach(store.projects) { p in chip(p.name, id: p.id) }
            }
        }
        .scrollIndicators(.hidden)
        .accessibilityIdentifier("search-project-chips")
    }

    private func chip(_ title: String, id: String) -> some View {
        Button { project = id } label: {
            Text(title)
                .font(MBFont.meta.weight(.semibold))
                .foregroundStyle(project == id ? MB.fg : MB.subtle)
                .padding(.horizontal, 10)
                .frame(minHeight: 30)
                .background(project == id ? MB.rowCurrent : MB.chip, in: Capsule())
                .frame(minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(project == id ? .isSelected : [])
    }

    private func head(_ t: String) -> some View {
        Text(t).font(MBFont.listHead).foregroundStyle(MB.subtle).padding(.top, 8).accessibilityAddTraits(.isHeader).mbRow()
    }

    private func note(_ t: String) -> some View {
        Text(t).font(MBFont.rowSub).foregroundStyle(MB.subtle).padding(.vertical, 10).mbRow()
    }

    /// A message: who and when, then the words around the match, the match marked.
    private func hit(_ m: SearchHit) -> some View {
        let x = SearchHit.excerpt(m.text, query: query.trimmingCharacters(in: .whitespaces))
        let who = m.author == "user" ? "You" : agentName(m.sessionId)
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text(who).font(MBFont.meta.weight(.semibold)).foregroundStyle(MB.fg2)
                if let t = m.tasks.first { Text(t.title).font(MBFont.meta).foregroundStyle(MB.faint).lineLimit(1) }
                Spacer(minLength: 0)
                Text(ago(m.createdAt)).font(MBFont.meta).foregroundStyle(MB.faint)
            }
            (Text(x.before) + Text(x.match).fontWeight(.bold).foregroundColor(MB.fg) + Text(x.after))
                .font(MBFont.rowSub)
                .foregroundStyle(MB.body)
                .lineLimit(3)
        }
        .padding(.vertical, 8)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func agentName(_ id: String?) -> String {
        id.flatMap { store.session($0)?.displayName } ?? ""
    }

    private func run() async {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { result = nil; return }
        try? await Task.sleep(for: .milliseconds(150))
        if Task.isCancelled { return }
        do {
            result = try await store.service.search(q, project: project)
            failed = false
        } catch is CancellationError {
        } catch {
            failed = true
        }
    }

    private func open(_ r: Route) {
        nav.searching = false
        nav.open(r)
    }

    private func openMessage(_ m: SearchHit) {
        nav.searching = false
        RefOpener(store: store, nav: nav).openMessage(session: m.sessionId, message: m.id, task: "")
    }
}
