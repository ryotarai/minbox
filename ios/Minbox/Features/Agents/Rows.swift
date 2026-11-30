import SwiftUI

// The shared row (DESIGN.md "Rows (shared)"), one for Now, the Agents list and the sidebar: no border,
// no fill, no divider; a status mark, the title and the time on line 1; on line 2 the state as a
// coloured word, then where it is or what it is doing. Needs-you and unread rows go to semibold;
// nothing else marks them. Selection is the rounded current-row tint (set by the list).

/// Line 1 and line 2 of a row.
struct RowContent: View {
    var symbol: String
    var tone: StateTone
    var title: String
    var strong: Bool
    var time: Date?
    var word: String
    var wordTone: StateTone
    var detail: String
    var goal = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                StatusMark(symbol: symbol, tone: tone)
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
            HStack(spacing: 6) {
                StateWord(label: word, tone: wordTone)
                if !detail.isEmpty {
                    Text(detail)
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.subtle)
                        .lineLimit(1)
                }
            }
            .padding(.leading, 26)
        }
        .padding(.vertical, 10)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }
}

/// A task's row: its state, its title, when; its status word and "agent · doing now".
struct TaskRowView: View {
    let task: BoardTask
    let column: TaskColumn
    var agentName = ""

    var body: some View {
        let unread = TaskState.isUnread(task, column: column)
        let mark = column == .work && unread ? TaskColumn.read.mark : column.mark
        let word = TaskState.word(task, column: column)
        let doing = TaskState.standing(task)
        RowContent(
            symbol: mark.symbol, tone: mark.tone, title: task.title,
            strong: column == .needs || unread,
            time: column == .needs ? (task.statusAt ?? task.lastActivity) : (task.lastActivity ?? task.updatedAt),
            word: word.label, wordTone: word.tone,
            detail: [agentName, column == .wait && !task.reason.isEmpty ? task.reason : doing].filter { !$0.isEmpty }.joined(separator: " · "),
            goal: task.isGoal
        )
        .accessibilityElement(children: .combine)
        .accessibilityValue(unread ? "Unread" : "")
    }
}

/// An agent's row in the Agents list: its live dot, its name, a fold chevron, its counts.
struct AgentRowView: View {
    let node: AgentNode
    var folded: Bool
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
                let sub = subtitle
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
