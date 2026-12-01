import SwiftUI

// The shared row (DESIGN.md "Rows (shared)", "The Status Mark Rule"), one for Now, the Agents list and
// the sidebar: no border, no fill, no divider; a status mark, the title and the time on line 1; on line 2
// where it is or what it is doing, and the checklist's progress as a small ring at the right edge. The
// mark alone says the status (no status word): VoiceOver hears it first in the row ("Working, unread").
// Needs-you and unread rows go to semibold; nothing else marks them. Selection is the rounded
// current-row tint (set by the list).

/// A row's leading mark: an SF Symbol in the state's colour, or the Working mark (the turning ring).
enum RowMark: Equatable {
    case symbol(String, StateTone)
    case working
}

/// Line 1 and line 2 of a row.
struct RowContent: View {
    var mark: RowMark
    /// The mark's name (the status, for VoiceOver).
    var markLabel: String
    var title: String
    var strong: Bool
    var time: Date?
    var detail: String
    var goal = false
    /// The checklist's progress (a goal: its criteria), drawn as a ring at the end of line 2.
    var progress: (done: Int, all: Int, tone: StateTone)?
    /// Compact density (the sidebar's): one line, the progress ring on it, no time, no line 2.
    var compact = false
    /// Compact: the agent's name after the title, faint (the flat list, where no head names it).
    var tag = ""

    var body: some View {
        if compact { compactLine } else { rich }
    }

    private var markView: some View {
        Group {
            switch mark {
            case .symbol(let s, let tone): StatusMark(symbol: s, tone: tone)
            case .working: WorkRing().frame(width: 18)
            }
        }
        .accessibilityElement()
        .accessibilityLabel(markLabel)
        .accessibilityIdentifier("row-mark")
    }

    private var compactLine: some View {
        HStack(alignment: .center, spacing: 8) {
            markView
            if goal {
                Image(systemName: "scope")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(MB.purple)
                    .accessibilityLabel("Goal")
            }
            Text(inlineMarkdown(title))
                .font(MBFont.rowTitle.weight(strong ? .semibold : .regular))
                .foregroundStyle(MB.fg)
                .lineLimit(1)
                .layoutPriority(1)
            if !tag.isEmpty {
                // A short tag: the title keeps the room (it has the layout priority).
                Text(tag)
                    .font(MBFont.meta)
                    .foregroundStyle(MB.faint)
                    .lineLimit(1)
                    .frame(maxWidth: 120, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("row-agent-tag")
            }
            Spacer(minLength: 4)
            if let p = progress {
                ProgressRing(done: p.done, all: p.all, tone: p.tone, size: 13, goal: goal)
            }
        }
        .padding(.vertical, 6)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private var rich: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                markView
                if goal {
                    Image(systemName: "scope")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(MB.purple)
                        .accessibilityLabel("Goal")
                }
                Text(inlineMarkdown(title))
                    .font(MBFont.rowTitle.weight(strong ? .semibold : .regular))
                    .foregroundStyle(MB.fg)
                    .lineLimit(2)
                Spacer(minLength: 6)
                if let time {
                    Text(ago(time))
                        .font(MBFont.meta.monospacedDigit())
                        .foregroundStyle(MB.faint)
                        .accessibilityLabel(agoSpoken(time))
                }
            }
            if !detail.isEmpty || progress != nil {
                HStack(spacing: 6) {
                    Text(detail)
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.subtle)
                        .lineLimit(1)
                    Spacer(minLength: 0)
                    if let p = progress {
                        ProgressRing(done: p.done, all: p.all, tone: p.tone, size: 13, goal: goal)
                    }
                }
                .padding(.leading, 26)
            }
        }
        .padding(.vertical, 10)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

/// The Working mark (WorkRing.tsx): a dashed ring in Working Blue, eight even dashes, that turns once in
/// 3 s, linear; every ring turns in unison (the angle comes from the clock, not from when the row
/// appeared). Still under Reduce Motion, and where `spin` is off.
struct WorkRing: View {
    var spin = true
    @ScaledMetric(relativeTo: .footnote) private var size: CGFloat = 13
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let period: Double = 3

    /// The ring's angle at a moment, the same for every ring (degrees).
    static func angle(at date: Date) -> Double {
        date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period) / period * 360
    }

    var body: some View {
        if spin && !reduceMotion {
            TimelineView(.animation(minimumInterval: 1.0 / 30)) { ctx in
                ring.rotationEffect(.degrees(Self.angle(at: ctx.date)))
            }
            .frame(width: size, height: size)
        } else {
            ring
        }
    }

    private var ring: some View {
        // The web's geometry on a 10-unit box: r 3.5, stroke 1.2, dashes of 1.7 and gaps of 1.3 out of 24.
        let r = size * 0.35
        let c = 2 * Double.pi * r
        return Circle()
            .inset(by: size / 2 - r)
            .stroke(MB.work, style: StrokeStyle(lineWidth: size * 0.12, dash: [c * 1.7 / 24, c * 1.3 / 24]))
            .frame(width: size, height: size)
    }
}

/// A task's row: its mark (the status, by itself), its title, when; "agent · doing now" and its progress.
struct TaskRowView: View {
    let task: BoardTask
    let column: TaskColumn
    var agentName = ""
    var compact = false
    /// Compact: name the agent after the title (the flat list).
    var tagAgent = false

    var body: some View {
        let unread = TaskState.isUnread(task, column: column)
        // A working task keeps its ring when unread (semibold says unread): a dot there would hide that
        // it is working.
        let m = column.mark
        let doing = TaskState.standing(task)
        let p = TaskState.progressOf(task)
        RowContent(
            mark: column == .work ? .working : .symbol(m.symbol, m.tone),
            markLabel: TaskState.markLabel(task, column: column),
            title: task.title,
            strong: column == .needs || unread,
            time: column == .needs ? (task.statusAt ?? task.lastActivity) : (task.lastActivity ?? task.updatedAt),
            detail: [agentName, column == .wait && !task.reason.isEmpty ? task.reason : doing].filter { !$0.isEmpty }.joined(separator: " · "),
            goal: task.isGoal,
            progress: p.map { ($0.done, $0.all, TaskState.word(task, column: column).tone) },
            compact: compact,
            tag: tagAgent ? agentName : ""
        )
        .accessibilityElement(children: .combine)
    }
}

/// An agent's row in the Agents list: its live dot, its name, a fold chevron (only when it has tasks
/// shown: no hidden count), its counts.
struct AgentRowView: View {
    let node: AgentNode
    var folded: Bool
    /// Compact density: the name alone, no second line.
    var compact = false
    var onFold: (() -> Void)?

    var body: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(dotColor)
                .frame(width: 8, height: 8)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    Text(node.agent.displayName)
                        .font(.body.weight(node.needsYou.total > 0 ? .semibold : .medium))
                        .foregroundStyle(MB.fg)
                        .lineLimit(1)
                    if let onFold, !node.tasks.isEmpty {
                        Button(action: onFold) {
                            Image(systemName: "chevron.down")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(MB.faint)
                                .rotationEffect(.degrees(folded ? -90 : 0))
                                .frame(width: 28, height: 28)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(folded ? "Show tasks" : "Hide tasks")
                    }
                }
                let sub = compact ? "" : subtitle
                if !sub.isEmpty {
                    Text(sub)
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.subtle)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 6)
            if node.needsYou.total > 0 {
                CountBadge(count: node.needsYou.total, style: .needsYou)
                    .accessibilityLabel(node.needsYou.title)
            }
            if node.unread > 0 {
                CountBadge(count: node.unread, style: .unread)
                    .accessibilityLabel("\(node.unread) unread")
            }
        }
        .padding(.vertical, 8)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private var dotColor: Color {
        if node.needsYou.total > 0 { return MB.wait }
        switch node.agent.status {
        case "working", "starting": return MB.work
        case "ended": return MB.faint.opacity(0.5)
        default: return MB.faint
        }
    }

    private var subtitle: String {
        var parts: [String] = []
        if !node.agent.title.isEmpty { parts.append(node.agent.title) }
        if node.agent.status == "ended" { parts.append("Ended") }
        return parts.joined(separator: " · ")
    }
}
