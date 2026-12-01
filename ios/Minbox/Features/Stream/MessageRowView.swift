import SwiftUI
import UIKit

// One row of a stream or a task (web/src/v3/parts.tsx MessageView, its flat look): an avatar and the
// sender's name, the time and the message's task chip on one line (no avatar or name inside a run, the
// chip only when the task changes), the Markdown, the person's answers, the files as cards, the line
// for the requests it made ("Asked 2 questions → Open"), and the pills under it (👍, Task done, Needs
// you). minbox's own notes (a command's results sent, a nudge, a goal's continue) are thin event rows.

/// What a row can ask of the screen it is on.
struct ConversationActions {
    var openTask: (String) -> Void = { _ in }
    var openAgent: (String) -> Void = { _ in }
    var openMessage: (_ session: String, _ message: String, _ task: String) -> Void = { _, _, _ in }
    var openAttachment: (MessageAttachment) -> Void = { _ in }
    var openImage: (_ message: StreamMessage, _ source: String) -> Void = { _, _ in }
    var showRequest: (String) -> Void = { _ in }
    var retry: (StreamMessage) -> Void = { _ in }
    var markUnread: ((StreamMessage) -> Void)?
    var reply: () -> Void = {}
    var toggleContext: (StreamMessage) -> Void = { _ in }
}

struct MessageRowView: View {
    let row: MessageRow
    /// The task view's own task: its messages show no chip for it.
    var inTask: String?
    /// Name the agent the person wrote to (the task view mixes agents).
    var showAgent = false
    var highlighted = false
    var unread = false
    let actions: ConversationActions
    @Environment(AppStore.self) private var store

    private var m: StreamMessage { row.message }
    private var agentName: String { store.session(m.sessionId)?.displayName ?? "Agent" }

    var body: some View {
        if m.isNote || m.isMinboxNotice {
            NoticeRow(message: m, agentName: agentName)
        } else {
            flat
        }
    }

    private var flat: some View {
        HStack(alignment: .top, spacing: 10) {
            Group {
                if row.group {
                    Color.clear.frame(width: 28, height: 1)
                } else {
                    Avatar(mine: m.isMine, name: agentName)
                }
            }
            .frame(width: 28)
            VStack(alignment: .leading, spacing: 6) {
                if !row.group || m.pending || m.failed {
                    header
                }
                content
                reactions
                if m.isMine, row.latest, !m.pending, !m.delivery.isEmpty {
                    DeliveryLine(state: m.delivery, name: agentName)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 12)
        .padding(.top, row.group ? 2 : 10)
        .padding(.bottom, 2)
        .background(highlighted ? MB.rowCurrent : .clear, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
        .opacity(m.pending && !m.failed ? 0.7 : row.context ? 0.75 : 1)
        .contentShape(Rectangle())
        .contextMenu { menu }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("message-\(m.id)")
    }

    // MARK: Header

    private var header: some View {
        // One line when it fits; the chip wraps under the name otherwise.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { nameTime; tags; Spacer(minLength: 0) }
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) { nameTime; Spacer(minLength: 0) }
                HStack(spacing: 6) { tags; Spacer(minLength: 0) }
            }
        }
    }

    @ViewBuilder private var nameTime: some View {
        if m.isMine {
            Text("You").font(MBFont.rowTitle.weight(.bold)).foregroundStyle(MB.fg)
            if m.via == "chief" {
                // Chief, minbox's operator agent, wrote this for the person (parts.tsx v-via).
                Text("via Chief")
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(MB.fg2)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1)
                    .background(MB.chip, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
                    .accessibilityLabel("via Chief: Chief wrote this for you")
                    .accessibilityIdentifier("via-chief")
            }
            if m.via == "slack" { Text("via Slack").font(MBFont.meta).foregroundStyle(MB.subtle) }
            if showAgent {
                Button("→ \(agentName)") { actions.openAgent(m.sessionId) }
                    .font(MBFont.meta.weight(.semibold))
                    .foregroundStyle(MB.subtle)
                    .buttonStyle(.plain)
            }
        } else {
            Button { actions.openAgent(m.sessionId) } label: {
                Text(agentName).font(MBFont.rowTitle.weight(.bold)).foregroundStyle(MB.fg).lineLimit(1)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens \(agentName)'s stream")
        }
        if let at = m.createdAt {
            Text(at, format: .dateTime.hour().minute())
                .font(MBFont.meta.monospacedDigit())
                .foregroundStyle(MB.faint)
        }
        if unread {
            Circle().fill(MB.work).frame(width: 7, height: 7).accessibilityLabel("Unread")
        }
        SendStateView(message: m, waitFor: m.tasks.isEmpty ? nil : agentName, onRetry: { actions.retry(m) })
    }

    @ViewBuilder private var tags: some View {
        if !m.pending {
            if m.tasks.isEmpty, !m.isNote {
                Text("waiting for \(agentName) to place it in a task")
                    .font(MBFont.meta.weight(.semibold))
                    .foregroundStyle(MB.subtle)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(MB.lineStrong, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
            } else if row.chip, let t = m.task, t.taskId != inTask {
                TaskChip(ref: t, status: store.task(t.taskId)?.status ?? t.status, goal: store.task(t.taskId)?.isGoal ?? false) { actions.openTask(t.taskId) }
            }
            if m.isAgent, m.decision == "created" || m.decision == "moved", !m.decisionTask.isEmpty {
                Text(m.decision == "created" ? "→ new task" : "→ moved here by you")
                    .font(MBFont.meta)
                    .foregroundStyle(MB.subtle)
            }
        }
    }

    // MARK: Body

    @ViewBuilder private var content: some View {
        if m.isMine, !m.answers.isEmpty {
            AnswersView(message: m, agentName: agentName) {
                if let to = m.answersTo { actions.openMessage(m.sessionId, to.messageId, to.taskId) }
            }
        }
        let text = m.text
        if !text.trimmed.isEmpty, m.kind != "requests" {
            if m.isAgent, let rep = splitReport(text) {
                if !rep.before.trimmed.isEmpty { markdown(rep.before) }
                VStack(alignment: .leading, spacing: 6) {
                    Label("Report", systemImage: "checkmark")
                        .font(MBFont.meta.weight(.semibold))
                        .foregroundStyle(MB.ok)
                    markdown(rep.report)
                }
                .padding(10)
                .background(MB.surface, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
            } else {
                markdown(text)
            }
        }
        if !m.attachments.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(m.attachments) { a in
                    Button { actions.openAttachment(a) } label: {
                        FileCardLabel(symbol: a.symbol, title: a.name, detail: [a.type.isEmpty ? "File" : a.type.capitalized, a.sizeText].filter { !$0.isEmpty }.joined(separator: " · "))
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the file")
                }
            }
        }
        if m.isAgent, !m.requests.isEmpty {
            RequestRefView(requests: m.requests, onOpen: actions.showRequest)
        }
    }

    private func markdown(_ s: String) -> some View {
        MarkdownView(s, onImage: { src in actions.openImage(m, src) })
    }

    // MARK: Reactions

    @ViewBuilder private var reactions: some View {
        let waits = Reactions.waits(m)
        if !m.pending, row.thumbs > 0 || row.done || waits {
            HStack(spacing: 6) {
                if row.thumbs > 0 {
                    Pill(text: "👍 \(row.thumbs)", tone: MB.fg2).accessibilityLabel("You said Looks good")
                }
                if row.done {
                    Pill(symbol: "checkmark", text: "Task done", tone: MB.ok)
                }
                if waits {
                    Pill(dot: MB.wait, text: "Needs you", tone: MB.waitInk)
                }
            }
        }
    }

    // MARK: Menu

    @ViewBuilder private var menu: some View {
        Button { actions.reply() } label: { Label("Reply", systemImage: "arrowshape.turn.up.left") }
        Button {
            UIPasteboard.general.string = m.text
            store.showToast("Copied")
        } label: { Label("Copy text", systemImage: "doc.on.doc") }
        if m.isAgent, let mark = actions.markUnread {
            Button { mark(m) } label: { Label("Mark unread from here", systemImage: "envelope.badge") }
        }
        // Copy link lives only here (web 2026-12-01: the toolbar's is Copy text): the web app's address of
        // the message in its agent's stream.
        if !m.pending, let link = MessageLink.url(base: store.service.pageBaseURL, session: m.sessionId, message: m.id) {
            Button {
                UIPasteboard.general.url = link
                store.showToast("Link copied")
            } label: { Label("Copy link", systemImage: "link") }
        }
        if let t = m.task, t.taskId != inTask {
            Button { actions.openTask(t.taskId) } label: { Label("Open the task", systemImage: "checklist") }
        }
        Button { actions.openAgent(m.sessionId) } label: { Label("Open \(agentName)", systemImage: "terminal") }
    }
}

/// The sender's mark: the agent's initial, or "Y" for the person.
private struct Avatar: View {
    let mine: Bool
    let name: String
    var body: some View {
        Text(mine ? "Y" : String(name.prefix(1)).uppercased())
            .font(.footnote.weight(.heavy))
            .foregroundStyle(mine ? MB.onWork : MB.fg)
            .frame(width: 28, height: 28)
            .background(mine ? MB.work : MB.chip, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
            .accessibilityHidden(true)
    }
}

/// A message's task: its status dot and title; opens it.
struct TaskChip: View {
    let ref: TaskRef
    var status: TaskStatus
    var goal = false
    let onOpen: () -> Void

    var body: some View {
        Button(action: onOpen) {
            HStack(spacing: 5) {
                if goal {
                    Image(systemName: "scope").font(.caption2.weight(.bold)).foregroundStyle(MB.purple)
                } else {
                    Circle().fill(status.tone.color).frame(width: 7, height: 7)
                }
                Text(ref.title)
                    .font(MBFont.meta.weight(.semibold))
                    .foregroundStyle(MB.fg2)
                    .lineLimit(1)
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(MB.chip, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
            .frame(minHeight: 28)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("in: \(ref.title), \(status.label)")
        .accessibilityHint("Opens the task")
        .accessibilityIdentifier("task-chip-\(ref.taskId)")
    }
}

extension TaskStatus {
    var tone: StateTone {
        switch self {
        case .needsYou: .needsYou
        case .working: .working
        case .blocked: .blocked
        case .done: .done
        }
    }
}

/// A small pill under a message.
struct Pill: View {
    var symbol: String?
    var dot: Color?
    var text: String
    var tone: Color

    var body: some View {
        HStack(spacing: 4) {
            if let dot { Circle().fill(dot).frame(width: 6, height: 6) }
            if let symbol { Image(systemName: symbol).font(.caption2.weight(.bold)) }
            Text(text).font(MBFont.meta.weight(.semibold))
        }
        .foregroundStyle(tone)
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(MB.chip, in: Capsule())
        .accessibilityElement(children: .combine)
    }
}

/// "Sending…", "not sent · Retry", "waiting for <agent>".
private struct SendStateView: View {
    let message: StreamMessage
    let waitFor: String?
    let onRetry: () -> Void

    var body: some View {
        if message.failed {
            HStack(spacing: 4) {
                Label("not sent", systemImage: "exclamationmark.triangle.fill")
                    .font(MBFont.meta.weight(.semibold))
                    .foregroundStyle(MB.danger)
                Button("Retry", action: onRetry)
                    .buttonStyle(LinkActionStyle())
                    .accessibilityIdentifier("send-retry")
            }
        } else if message.pending, message.id.hasPrefix("tmp-") {
            Text("Sending…").font(MBFont.meta).foregroundStyle(MB.subtle)
        }
    }
}

/// Under the person's latest message: delivered, or not yet.
private struct DeliveryLine: View {
    let state: String
    let name: String
    var body: some View {
        Group {
            switch state {
            case "delivered": Label("delivered", systemImage: "checkmark")
            case "undelivered": Text("not delivered")
            default: Text("sending")
            }
        }
        .font(MBFont.meta)
        .foregroundStyle(state == "undelivered" ? MB.danger : MB.faint)
        .accessibilityLabel(state == "delivered" ? "Delivered to \(name)" : state)
    }
}

/// The person's answers: each question (muted, two lines) over "↳" and the answer.
private struct AnswersView: View {
    let message: StreamMessage
    let agentName: String
    let onOpen: () -> Void

    var body: some View {
        let qs = Dictionary((message.answersTo?.questions ?? []).map { ($0.key, $0) }, uniquingKeysWith: { a, _ in a })
        VStack(alignment: .leading, spacing: 6) {
            if let to = message.answersTo {
                Button(action: onOpen) {
                    Text("↳ Answer to \(agentName)" + (to.line.isEmpty ? "" : ": “\(to.line.prefix(80))”"))
                        .font(MBFont.meta.weight(.semibold))
                        .foregroundStyle(MB.subtle)
                        .lineLimit(1)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows the question")
            }
            ForEach(message.answers, id: \.key) { a in
                VStack(alignment: .leading, spacing: 2) {
                    if let q = qs[a.key], !q.prompt.isEmpty {
                        Text(q.prompt).font(MBFont.meta).foregroundStyle(MB.subtle).lineLimit(2)
                    }
                    if !a.choice.isEmpty {
                        Text(a.choice).font(MBFont.rowSub.weight(.semibold)).foregroundStyle(MB.fg)
                    }
                    if !a.note.trimmed.isEmpty {
                        Text("Note: \(a.note.trimmed)").font(MBFont.rowSub).foregroundStyle(MB.muted)
                    }
                }
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
    }
}

/// "Asked 2 questions → Open" (Requests.tsx RequestRef): what the message asked; the open ones show in
/// the dock or the Actions pane; closed ones say how they ended.
struct RequestRefView: View {
    let requests: [AgentRequest]
    let onOpen: (String) -> Void
    @State private var more = false

    var body: some View {
        let open = requests.filter(\.isOpen)
        let closed = requests.filter { !$0.isOpen }
        let verb = requests.allSatisfy { $0.kind == .command } ? "Asked to run" : "Asked"
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Image(systemName: "questionmark.circle")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(open.isEmpty ? MB.faint : MB.wait)
                    .accessibilityHidden(true)
                Text("\(verb) \(requestCounts(requests))")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.muted)
                if let first = open.first {
                    Button((open.count < requests.count ? "\(open.count) still open → " : "→ ") + "Open") { onOpen(first.id) }
                        .buttonStyle(LinkActionStyle())
                        .accessibilityIdentifier("request-ref-open")
                } else {
                    Text(closed.count == 1 ? closed[0].outcome : "all answered")
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.subtle)
                }
                if closed.count > 1 || (closed.count == 1 && !open.isEmpty) {
                    Button(more ? "Less" : "Details") { withAnimation(.snappy) { more.toggle() } }
                        .buttonStyle(LinkActionStyle(tone: MB.subtle))
                }
            }
            .frame(minHeight: 32)
            if more {
                ForEach(closed) { r in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(r.displayTitle).font(MBFont.rowSub).foregroundStyle(MB.body).lineLimit(2)
                        Text("→ \(r.outcome)").font(MBFont.rowSub.weight(.semibold)).foregroundStyle(MB.subtle)
                    }
                    .padding(.leading, 26)
                }
            }
        }
        .accessibilityElement(children: .contain)
    }
}

/// minbox's own notes in a stream: thin event rows, an icon where the avatar goes.
private struct NoticeRow: View {
    let message: StreamMessage
    let agentName: String

    var body: some View {
        let (symbol, text) = describe()
        EventLine(symbol: symbol, tone: MB.faint) {
            Text(text).font(MBFont.rowSub).foregroundStyle(MB.subtle) + timeText(message.createdAt)
        }
    }

    private func describe() -> (String, String) {
        let pending = !message.delivery.isEmpty && message.delivery != "delivered" ? " · waiting to be delivered" : ""
        switch message.kind {
        case "run_result": return ("terminal", "Sent the command results to \(agentName)\(pending)")
        case "continue": return ("arrow.clockwise", "Goal run continued \(agentName)")
        case "idle_nudge": return ("clock", "No activity: minbox nudged \(agentName)\(pending)")
        case "prompt_update": return ("doc.badge.gearshape", "minbox updated \(agentName)'s instructions")
        case "chief_result": return ("sparkles", message.body.replacingOccurrences(of: "minbox: ", with: ""))
        case "chief_digest": return ("tray.full", "Digest for Chief")
        case "command": return ("terminal", message.text.split(separator: "\n").first.map(String.init) ?? "Command")
        default: return ("info.circle", TaskState.plainText(message.text).prefix(80) + "")
        }
    }
}

/// A thin line between messages: an icon in the avatar's place and a short sentence.
struct EventLine<Content: View>: View {
    let symbol: String
    let tone: Color
    @ViewBuilder let content: () -> Content

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol)
                .font(.caption.weight(.semibold))
                .foregroundStyle(tone)
                .frame(width: 28)
                .accessibilityHidden(true)
            content()
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
    }
}

func timeText(_ d: Date?) -> Text {
    guard let d else { return Text("") }
    return Text(" · ").foregroundStyle(MB.faint) + Text(d, format: .dateTime.hour().minute()).font(MBFont.meta.monospacedDigit()).foregroundStyle(MB.faint)
}
