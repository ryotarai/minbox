import Foundation

// The rules around a conversation that the web keeps in hooks, as plain values the views drive and
// the tests check: following new messages (conversation.tsx useFollow), marking read (data.ts
// useMarkRead), the Actions pane's pager (CatchupPane.tsx ActionsPager), the phone's answer dock
// (PhoneNow.tsx ActionDock), the reply help's text (ReplyHelp.tsx) and a checklist tick (parts.tsx
// toggled).

// MARK: - Stick to the bottom

/// Follows new messages while the view is at the bottom; scrolled up, it counts the agent's new
/// messages for the "↓ N new messages" pill instead of moving the view.
struct FollowState: Equatable {
    /// Within this distance of the end the view counts as at the bottom (the web's 60 px).
    static let threshold: CGFloat = 60

    var atBottom = true
    /// New agent messages that arrived below while scrolled up.
    var unseen = 0
    /// The newest message seen (by time: a window that slides says nothing by its length).
    private var newest: Date?
    private var seenAny = false

    /// The scroll position changed.
    mutating func scrolled(distanceFromBottom d: CGFloat) {
        atBottom = d < Self.threshold
        if atBottom { unseen = 0 }
    }

    /// The messages changed; true when the view should go to the bottom. The first load lands at the
    /// bottom; later, new messages follow only while at the bottom, or when they are all the person's
    /// own (they just sent it).
    mutating func arrived(_ messages: [StreamMessage]) -> Bool {
        let latest = messages.compactMap(\.createdAt).max()
        guard seenAny, let prev = newest else {
            seenAny = !messages.isEmpty
            newest = latest
            return true
        }
        let added = messages.filter { ($0.createdAt ?? .distantPast) > prev }
        if let latest { newest = max(prev, latest) }
        guard !added.isEmpty else { return false }
        if atBottom || added.allSatisfy(\.isMine) {
            atBottom = true
            return true
        }
        unseen += added.filter(\.isAgent).count
        return false
    }

    /// The content grew or the view shrank (the reply box grows, an image loads): a view at the
    /// bottom stays there.
    func keepsBottomOnResize() -> Bool { atBottom }

    /// The pill (or the person) took the view to the end.
    mutating func toBottom() {
        unseen = 0
        atBottom = true
    }

    /// The pill's ×: put it away without scrolling (it comes back with the next new message).
    mutating func dismiss() { unseen = 0 }

    /// The person sent a message: follow it.
    mutating func willSend() { atBottom = true }

    var pillLabel: String { unseen == 1 ? "New message" : "\(unseen) new messages" }
}

// MARK: - Read state

/// The read rule (docs/v3/usecases.md UC12, data.ts useMarkRead): an agent message becomes read only
/// once the person has seen it, that is when all of these hold for 400 ms: its conversation is the one
/// shown (never a prefetch, never under a task pushed on top), the app is active, and its row is on
/// screen (at least half of it, or a tall one filling the view: ConversationList). One the view draws
/// no row for goes with the view. Nothing else reads: Now, the dock, the Actions pane, answering a
/// request, Catch up, a fetch. Each is sent once; a send that failed lets them be tried again.
struct ReadMarker {
    /// How long a message must stay shown before it counts as read (the web's 400 ms).
    static let delay: Duration = .milliseconds(400)
    private(set) var sent: Set<String> = []

    /// The ids to mark now; empty unless the view is visible, the app active and the list has said
    /// which rows are on screen (`onScreen`; `drawn`: the messages that have a row at all).
    func due(_ messages: [StreamMessage], visible: Bool, active: Bool, onScreen: Set<String>?, drawn: Set<String> = []) -> [String] {
        guard visible, active, let onScreen else { return [] }
        return messages.filter {
            $0.isAgent && $0.readAt == nil && !$0.pending && !sent.contains($0.id) && (onScreen.contains($0.id) || !drawn.contains($0.id))
        }.map(\.id)
    }

    mutating func commit(_ ids: [String]) { sent.formUnion(ids) }
    mutating func rollback(_ ids: [String]) { sent.subtract(ids) }
}

// MARK: - The Actions pane's pager

/// The target's open requests one at a time, oldest first, no wrap. It opens on the oldest; an answer
/// from here moves on (the one after it, else the one before); one closed elsewhere does the same and
/// says "Answered elsewhere"; new requests join the end without moving the one shown.
struct PagerState: Equatable {
    /// The one shown (by id).
    private(set) var current: String?
    private var lastIndex = 0
    /// "Answered elsewhere" (for 4 s).
    var gone = false

    /// The index shown in `list` (-1: nothing).
    func index(in list: [AgentRequest]) -> Int {
        guard !list.isEmpty else { return -1 }
        if let current, let i = list.firstIndex(where: { $0.id == current }) { return i }
        return current == nil ? 0 : min(lastIndex, list.count - 1)
    }

    func shown(in list: [AgentRequest]) -> AgentRequest? {
        let i = index(in: list)
        return i >= 0 ? list[i] : nil
    }

    /// The list changed (loaded, answered, closed elsewhere). `answeredHere`: closed from this pane.
    /// Returns true when the one shown went away without being answered here.
    @discardableResult
    mutating func sync(_ list: [AgentRequest], answeredHere: Set<String>) -> Bool {
        let i = index(in: list)
        if let current, list.contains(where: { $0.id == current }) {
            lastIndex = i
            return false
        }
        var elsewhere = false
        if let current, !answeredHere.contains(current) {
            gone = true
            elsewhere = true
        }
        current = i >= 0 ? list[i].id : nil
        if i >= 0 { lastIndex = i }
        return elsewhere
    }

    mutating func go(_ i: Int, in list: [AgentRequest]) {
        guard !list.isEmpty else { return }
        let j = max(0, min(list.count - 1, i))
        gone = false
        current = list[j].id
        lastIndex = j
    }

    mutating func show(_ id: String, in list: [AgentRequest]) {
        guard let i = list.firstIndex(where: { $0.id == id }) else { return }
        go(i, in: list)
    }

    func position(in list: [AgentRequest]) -> String {
        let i = index(in: list)
        return i < 0 ? "" : "\(i + 1) of \(list.count)"
    }

    func atFirst(in list: [AgentRequest]) -> Bool { index(in: list) <= 0 }
    func atLast(in list: [AgentRequest]) -> Bool { index(in: list) >= list.count - 1 }
}

// MARK: - The answer dock (compact width)

/// The current open request of a stream or a task above the reply box: the ones here first; once one
/// is answered here, it moves on to what waits elsewhere ("Next · agent › task", Skip) until none is
/// left.
struct DockState: Equatable {
    var pin: String?
    var advanced = false
    var skipped: [String] = []

    struct View: Equatable {
        var request: AgentRequest
        /// "Next" from another agent or task.
        var isNext: Bool
        var hereIndex: Int
        var hereCount: Int
        var elsewhere: Int

        /// "2 of 3 here · 4 more elsewhere".
        var count: String {
            (hereCount > 1 ? "\(hereIndex + 1) of \(hereCount) here" : "1 here") + (elsewhere > 0 ? " · \(elsewhere) more elsewhere" : "")
        }
    }

    /// What the dock shows: `list` every open request in Now's order, `mine` the ones of this target.
    func view(_ list: [AgentRequest], mine: (AgentRequest) -> Bool) -> View? {
        let here = list.filter(mine)
        let curIdx = max(0, here.firstIndex { $0.id == pin } ?? 0)
        let cur = here.isEmpty ? nil : here[curIdx]
        let away = list.filter { !mine($0) && !skipped.contains($0.id) }
        let next = cur == nil && advanced ? away.first : nil
        guard let r = cur ?? next else { return nil }
        return View(request: r, isNext: next != nil, hereIndex: curIdx, hereCount: here.count, elsewhere: away.count - (next == nil ? 0 : 1))
    }

    /// Answered here: move on.
    mutating func answered() {
        advanced = true
        pin = nil
    }

    /// "Next ›" among the ones here (wraps, as the web's dock does).
    mutating func nextHere(_ list: [AgentRequest], mine: (AgentRequest) -> Bool) {
        let here = list.filter(mine)
        guard here.count > 1 else { return }
        let i = max(0, here.firstIndex { $0.id == pin } ?? 0)
        pin = here[(i + 1) % here.count].id
    }

    mutating func skip(_ id: String) { skipped.append(id) }
}

// MARK: - Help me reply

/// The person's answer to one reply-help question.
struct ReplyHelpAnswer: Hashable, Sendable {
    var picked: [String] = []
    var other = false
    var text = ""

    var touched: Bool { !picked.isEmpty || other || !text.trimmed.isEmpty }
}

enum ReplyHelp {
    /// The parts of one answer, in option order; the Other text last.
    static func parts(_ q: ReplyQuestion, _ a: ReplyHelpAnswer?) -> [String] {
        guard let a else { return [] }
        var out = q.options.map(\.label).filter { a.picked.contains($0) }
        let free = q.options.isEmpty
        let t = a.text.trimmed.replacingOccurrences(of: #"\s*\n\s*"#, with: " ", options: .regularExpression)
        if (a.other || free) && !t.isEmpty { out.append(t) }
        return out
    }

    /// The answered questions as reply text: one "Q: … → A: …" line each.
    static func compose(_ qs: [ReplyQuestion], _ answers: [String: ReplyHelpAnswer]) -> String {
        qs.compactMap { q in
            let p = parts(q, answers[q.question])
            return p.isEmpty ? nil : "Q: \(q.question) → A: \(p.joined(separator: ", "))"
        }.joined(separator: "\n")
    }

    /// The reply as delivered: the answers, a blank line, then what the person typed.
    static func with(_ help: String, words: String) -> String {
        let w = words.trimmed
        if help.isEmpty { return w }
        return w.isEmpty ? help : "\(help)\n\n\(w)"
    }

    /// Whether the reply help applies: the agent spoke last (minbox's own messages to it left out),
    /// it asked nothing still open, no command waits, the agent has not ended.
    static func wanted(_ messages: [StreamMessage], ended: Bool) -> StreamMessage? {
        let last = messages.last { !$0.pending && !["continue", "run_result", "idle_nudge", "chief_digest", "prompt_update"].contains($0.kind) }
        guard let last, last.isAgent, last.segment == nil, !ended else { return nil }
        if messages.contains(where: { $0.isAgent && $0.open > 0 }) { return nil }
        if messages.contains(where: \.commandsWaiting) { return nil }
        return last
    }
}

// MARK: - Checklists

extension [Step] {
    /// Ticks or unticks a step by its path (one level of nesting); a parent is done when its
    /// sub-steps are (parts.tsx toggled).
    func toggled(_ path: [Int]) -> [Step] {
        var next = self
        guard let a = path.first, next.indices.contains(a) else { return next }
        if path.count == 1 {
            next[a].done.toggle()
        } else if next[a].steps.indices.contains(path[1]) {
            next[a].steps[path[1]].done.toggle()
            next[a].done = next[a].steps.allSatisfy(\.done)
        }
        return next
    }
}

extension TaskState {
    /// A checklist's progress (a goal: its criteria) as done / all; nil when it has none
    /// (ProgressRing.tsx progressOf).
    static func progressOf(_ t: BoardTask) -> (done: Int, all: Int)? {
        let items = t.isGoal && !t.criteria.isEmpty ? t.criteria : t.steps.leaves
        return items.isEmpty ? nil : (items.filter(\.done).count, items.count)
    }

    /// "2 of 10 steps" (a goal: criteria).
    static func progressText(done: Int, all: Int, goal: Bool) -> String {
        "\(done) of \(all) \(goal ? (all == 1 ? "criterion" : "criteria") : (all == 1 ? "step" : "steps"))"
    }

    /// The ring's tone: the task's status colour (amber only while it needs the person).
    static func ringTone(_ t: BoardTask) -> StateTone {
        switch t.status {
        case .needsYou: .needsYou
        case .blocked: .blocked
        case .done: .done
        case .working: .working
        }
    }

    /// What it is doing now with where it comes from (data.ts standing): "now: " for a step.
    static func standingLine(_ t: BoardTask) -> String {
        for s in [t.summary, t.report, t.lastLine] {
            let p = plainText(s)
            if !p.isEmpty { return p.count > 280 ? String(p.prefix(279)) + "…" : p }
        }
        if !t.isGoal, t.status != .done, let cur = t.steps.current { return "now: " + cur.text }
        return ""
    }
}

/// The words "Ask for status" sends (TaskView.tsx ASK_STATUS).
let askStatusWords = """
What's the status of this task? Reply with a short Markdown report:
- **Status**: one line on where it stands
- **Done**: what's finished
- **Now**: what you're doing right now
- **Next**: what comes after
- **Blocked on**: anything you need from me (or "nothing")
"""
