import Foundation

// What "needs you" counts, everywhere it is counted (the Now tab's badge and line, each agent's badge,
// the sidebar): one unit, the decisions waiting on the person (a port of web/src/v3/needsYou.ts). Each
// open request is one; each task set to Needs you with no open request is one more. A task with two
// questions is two, never three. Requests set aside (Later) count nowhere, and their task with them.

struct NeedsYouCount: Hashable, Sendable {
    var total = 0
    var questions = 0
    var confirms = 0
    var tasks = 0

    static let none = NeedsYouCount()

    /// "3 need you" (the count's words where a number stands alone).
    static func words(_ n: Int) -> String { "\(n) need\(n == 1 ? "s" : "") you" }

    /// "3 need you: 2 questions, 1 to confirm" (VoiceOver labels; the parts that are not zero).
    var title: String {
        var parts: [String] = []
        if questions > 0 { parts.append("\(questions) \(questions == 1 ? "question" : "questions")") }
        if confirms > 0 { parts.append("\(confirms) to confirm") }
        if tasks > 0 { parts.append("\(tasks) \(tasks == 1 ? "task" : "tasks") waiting on you") }
        return Self.words(total) + (parts.isEmpty ? "" : ": " + parts.joined(separator: ", "))
    }

    fileprivate mutating func add(question: Bool) {
        if question { questions += 1 } else { confirms += 1 }
        total += 1
    }

    fileprivate mutating func addTask() {
        tasks += 1
        total += 1
    }
}

struct NeedsYouTally: Sendable {
    var all = NeedsYouCount()
    var byAgent: [String: NeedsYouCount] = [:]
    var byTask: [String: NeedsYouCount] = [:]
}

enum NeedsYou {
    /// A task as counted: its column (needs = Needs you) and the agent that shows it.
    struct CountedTask: Sendable { var id: String; var column: TaskColumn?; var owner: String? }
    /// An open request as counted.
    struct CountedRequest: Sendable { var id: String; var taskId: String; var sessionId: String; var isQuestion: Bool; var later: Bool }

    static func count(tasks: [CountedTask], requests: [CountedRequest]) -> NeedsYouTally {
        var out = NeedsYouTally()
        // Every task with an open request, set aside or not: a task whose requests are all in Later is
        // set aside with them.
        var asking = Set<String>()
        for r in requests {
            asking.insert(r.taskId)
            if r.later { continue }
            out.all.add(question: r.isQuestion)
            out.byAgent[r.sessionId, default: .none].add(question: r.isQuestion)
            if !r.taskId.isEmpty { out.byTask[r.taskId, default: .none].add(question: r.isQuestion) }
        }
        for t in tasks where t.column == .needs && !asking.contains(t.id) {
            out.all.addTask()
            if let o = t.owner { out.byAgent[o, default: .none].addTask() }
            out.byTask[t.id, default: .none].addTask()
        }
        return out
    }

    /// The Board's count (taskState.ts needsYouOf): its tasks by column, its open requests. owner: the
    /// agent a task shows under (default: the agent that spoke on it last).
    static func of(board: Board?, requests: [AgentRequest]? = nil, now: Date = .now, owner: ((BoardTask) -> String?)? = nil) -> NeedsYouTally {
        guard let board else { return NeedsYouTally() }
        let tasks = board.tasks.map { t in
            CountedTask(id: t.id, column: TaskState.column(t, now: now), owner: owner.map { $0(t) } ?? (t.lastAgent.isEmpty ? nil : t.lastAgent))
        }
        let reqs = (requests ?? board.requests).filter(\.isOpen).map { r in
            CountedRequest(id: r.id, taskId: r.taskId, sessionId: r.sessionId, isQuestion: r.kind == .question,
                           later: TaskState.laterOf(at: r.laterAt, until: r.laterUntil, now: now) != nil)
        }
        return count(tasks: tasks, requests: reqs)
    }
}
