import Foundation

// How the stream and the task view lay out their messages (web/src/v3/flatRows.tsx, StreamEvents.tsx,
// conversation.tsx), as pure functions the views and the tests share: date dividers, runs of one sender
// in one task (no avatar or name after the first), the task chip only when the task changes, the task
// lines between messages, the "New" rule, and the pills under agent messages.

/// One row of a conversation.
enum StreamItem: Identifiable, Hashable {
    case day(id: String, date: Date)
    case segment(id: String, subject: String)
    case newRule(id: String)
    case streamEvent(StreamTaskEvent)
    case taskEvent(TaskEvent)
    /// "agent · 3 other messages · show context" (task view).
    case gap(id: String, message: StreamMessage, sessionId: String, count: Int)
    case message(MessageRow)

    var id: String {
        switch self {
        case .day(let id, _), .segment(let id, _), .newRule(let id), .gap(let id, _, _, _): id
        case .streamEvent(let e): "se-" + e.id
        case .taskEvent(let e): "te-" + e.id
        case .message(let r): r.message.id
        }
    }
}

/// A message's row and how it sits among its neighbours.
struct MessageRow: Hashable {
    var message: StreamMessage
    /// Continues the run before it: no avatar, no name.
    var group: Bool
    /// Shows its task chip (the task changed since the message before).
    var chip: Bool
    /// The person's 👍 Looks good right after it.
    var thumbs: Int
    /// The agent's last message of a task now done.
    var done: Bool
    /// The person's latest message (its delivery shows).
    var latest: Bool
    /// A context message (task view: dimmed, of another task).
    var context: Bool = false
}

enum StreamLayout {
    /// Messages of one sender in one task this close together read as one run (flatRows GROUP_MS).
    static let groupWindow: TimeInterval = 10 * 60

    /// The rows of a conversation (oldest first): messages, the stream's task lines and the task's
    /// timeline events placed between them by time, date dividers, the "New" rule before `firstNew`.
    static func build(messages: [StreamMessage], streamEvents: [StreamTaskEvent] = [], taskEvents: [TaskEvent] = [], firstNew: String? = nil, statusOf: @escaping (String) -> TaskStatus? = { _ in nil }, calendar: Calendar = .current, context: [String: [StreamMessage]] = [:], gapSessions: Bool = false) -> [StreamItem] {
        let rx = Reactions(messages, statusOf: statusOf)
        let lastUser = messages.last { $0.isMine && !["note", "command", "run_result", "idle_nudge", "chief_result", "chief_digest", "prompt_update"].contains($0.kind) }
        let grouped = groupEvents(messages, streamEvents)
        // Task timeline events go in by time with the messages.
        var tevBefore: [String: [TaskEvent]] = [:]
        var tevTail: [TaskEvent] = []
        for e in taskEvents.filter(\.isShown).sorted(by: { ($0.at ?? .distantPast) < ($1.at ?? .distantPast) }) {
            if let m = messages.first(where: { ($0.createdAt ?? .distantPast) > (e.at ?? .distantPast) }) { tevBefore[m.id, default: []].append(e) } else { tevTail.append(e) }
        }
        var out: [StreamItem] = []
        var walker = Walker(calendar: calendar)
        var segment = ""
        var lastBySession: [String: StreamMessage] = [:]
        for (i, m) in messages.enumerated() {
            let at = m.createdAt ?? .distantPast
            if walker.day(at) { out.append(.day(id: "d-" + m.id, date: at)) }
            let evs = (grouped.before[m.id] ?? []).map(StreamItem.streamEvent) + (tevBefore[m.id] ?? []).map(StreamItem.taskEvent)
            if !evs.isEmpty {
                out += evs
                walker.cut()
            }
            let sg = m.segment?.id ?? ""
            if sg != segment {
                segment = sg
                walker.reset()
                if let s = m.segment {
                    let line = s.subject.split(separator: "\n").first.map(String.init) ?? ""
                    out.append(.segment(id: "s-" + m.id, subject: line.isEmpty ? "earlier conversation" : line))
                }
            }
            if gapSessions {
                let prev = lastBySession[m.sessionId]
                lastBySession[m.sessionId] = m
                if m.gap > 0, let prev {
                    walker.cut()
                    out.append(.gap(id: "g-" + m.id, message: m, sessionId: m.sessionId, count: m.gap))
                    if let ctx = context[m.id] {
                        for x in ctx {
                            let p = walker.next(x)
                            out.append(.message(MessageRow(message: x, group: p.group, chip: !p.repeat, thumbs: 0, done: false, latest: false, context: true)))
                        }
                        if !ctx.isEmpty { walker.cut() }
                    }
                    _ = prev
                }
            }
            if m.id == firstNew {
                walker.cut()
                out.append(.newRule(id: "n-" + m.id))
            }
            let p = walker.next(m)
            out.append(.message(MessageRow(message: m, group: p.group, chip: !p.repeat, thumbs: rx.thumbs(i), done: rx.done(m), latest: m.id == lastUser?.id)))
            if m.id == lastUser?.id, !m.pending { walker.cut() }
        }
        out += grouped.tail.map(StreamItem.streamEvent) + tevTail.map(StreamItem.taskEvent)
        return out
    }

    /// The stream's task lines before each message (by id) and after the last (StreamEvents.tsx
    /// groupTaskEvents): an event in the same instant as a message goes before an agent's message and
    /// after the person's.
    static func groupEvents(_ messages: [StreamMessage], _ events: [StreamTaskEvent]) -> (before: [String: [StreamTaskEvent]], tail: [StreamTaskEvent]) {
        var before: [String: [StreamTaskEvent]] = [:]
        var tail: [StreamTaskEvent] = []
        for ev in events {
            let t = ev.at ?? .distantPast
            if let m = messages.first(where: { let mt = $0.createdAt ?? .distantPast; return mt > t || (mt == t && $0.isAgent) }) {
                before[m.id, default: []].append(ev)
            } else {
                tail.append(ev)
            }
        }
        return (before, tail)
    }

    /// flatRows.ts flatLayout: walks a conversation in order.
    struct Walker {
        var calendar: Calendar
        private var dayKey = ""
        private var run = ""
        private var prev: (who: String, task: String, at: Date)?

        init(calendar: Calendar) { self.calendar = calendar }

        mutating func day(_ d: Date) -> Bool {
            let c = calendar.dateComponents([.year, .month, .day], from: d)
            let k = "\(c.year ?? 0)-\(c.month ?? 0)-\(c.day ?? 0)"
            if k == dayKey { return false }
            dayKey = k
            run = ""
            prev = nil
            return true
        }

        mutating func cut() { prev = nil }

        mutating func reset() {
            run = ""
            prev = nil
        }

        mutating func next(_ m: StreamMessage) -> (group: Bool, repeat: Bool) {
            let note = m.isNote
            let mt = note ? nil : m.task
            let rep = mt != nil && mt!.taskId == run
            if !note { run = mt?.taskId ?? "" }
            let who = m.isAgent ? "agent:" + m.sessionId : m.author
            let at = m.createdAt ?? .distantPast
            var group = false
            if !note, let p = prev, let mt, p.who == who, p.task == mt.taskId, at.timeIntervalSince(p.at) < StreamLayout.groupWindow, !m.pending, !m.failed {
                group = true
            }
            prev = note || mt == nil ? nil : (who, mt!.taskId, at)
            return (group, rep)
        }
    }

    /// A date divider's label: Today, Yesterday, else the weekday and date (with the year when not
    /// this one).
    static func dayLabel(_ d: Date, now: Date = .now, calendar: Calendar = .current) -> String {
        if calendar.isDate(d, inSameDayAs: now) { return "Today" }
        if let y = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(d, inSameDayAs: y) { return "Yesterday" }
        let f = DateFormatter()
        f.locale = .current
        let sameYear = calendar.component(.year, from: d) == calendar.component(.year, from: now)
        f.setLocalizedDateFormatFromTemplate(sameYear ? "EEEEMMMMd" : "EEEEMMMMdyyyy")
        return f.string(from: d)
    }

    /// The first agent message not yet read when the conversation opened (conversation.tsx useFirstNew).
    static func firstNew(_ messages: [StreamMessage]) -> String? {
        messages.first { $0.isAgent && $0.readAt == nil && !$0.pending }?.id
    }
}

/// The pills under the agent's messages (flatRows.ts reactions).
struct Reactions {
    let list: [StreamMessage]
    let statusOf: (String) -> TaskStatus?
    private var lastOfTask: [String: String] = [:]

    init(_ list: [StreamMessage], statusOf: @escaping (String) -> TaskStatus?) {
        self.list = list
        self.statusOf = statusOf
        for m in list where m.isAgent {
            if let t = m.task?.taskId { lastOfTask[t] = m.id }
        }
    }

    /// The person's "👍 Looks good" right after list[i] (before the agent writes again).
    func thumbs(_ i: Int) -> Int {
        guard i < list.count, list[i].isAgent else { return 0 }
        var n = 0
        var j = i + 1
        while j < list.count, list[j].isMine {
            if list[j].text.trimmed == "👍 Looks good" { n += 1 }
            j += 1
        }
        return n
    }

    /// The agent's last message of a task now done.
    func done(_ m: StreamMessage) -> Bool {
        guard m.isAgent, let t = m.task?.taskId else { return false }
        return lastOfTask[t] == m.id && statusOf(t) == .done
    }

    /// "Needs you" under an agent message: questions still open, or commands waiting.
    static func waits(_ m: StreamMessage) -> Bool {
        m.isAgent && !m.pending && (m.open > 0 || m.commandsWaiting)
    }
}

/// A finished-work report in an agent's Markdown: from its **Changed** line on, with **Where** or
/// **Check** after it (parts.tsx splitReport).
func splitReport(_ text: String) -> (before: String, report: String)? {
    let lines = text.components(separatedBy: "\n")
    guard let at = lines.firstIndex(where: { $0.hasPrefix("**Changed**") }) else { return nil }
    let report = lines[at...]
    guard report.contains(where: { $0.hasPrefix("**Where**") || $0.hasPrefix("**Check**") }) else { return nil }
    return (lines[..<at].joined(separator: "\n"), report.joined(separator: "\n"))
}
