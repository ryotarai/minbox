import SwiftUI

// A question answered in place (web: CatchupPane.tsx QuestionCard, its phone look under a Now row).
//
// - Pick-one: a tap on a choice is held 5 s with "Sent · Undo", then sent; leaving the card (or the app)
//   sends it at once. The recommended choice only carries a "Recommended" tag: never shown picked.
// - Pick-any: tick choices, then Send. Text: a box, then Send.
// - Add note: a note for the agent goes with the answer; a pick-one choice then waits for Send.
// - Other…: an answer of the person's own words. Skip: closes it now, the agent is told.
// - The phone shows three choices (the rest behind "+N more") and the reasons, pros and cons behind
//   "Why?"; a wide screen shows everything.
// - An auto question counts down to when minbox answers it with the recommended choice; "Wait for me"
//   stops that. Every answer names the version it saw; a 409 reloads and says "This changed — refreshed".

struct QuestionCard: View {
    let request: AgentRequest
    @Environment(AppStore.self) private var store
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var held = HeldAnswer()
    @State private var picked: [String] = []
    @State private var text = ""
    @State private var noteOpen = false
    @State private var note = ""
    @State private var otherOpen = false
    @State private var other = ""
    @State private var more = false
    @State private var why = false
    @State private var busy = false
    @FocusState private var focus: Field?

    private enum Field { case note, other, text }

    private var phone: Bool { sizeClass == .compact }
    private var style: QuestionStyle { request.style }
    private var recLabel: String? { request.recommendedLabel }
    private static let phoneMax = 3

    private var choices: [Choice] {
        let all = request.choices
        return phone && !more && all.count > Self.phoneMax + 1 ? Array(all.prefix(Self.phoneMax)) : all
    }

    private var hasWhy: Bool {
        phone && (!request.body.trimmed.isEmpty || !request.recommendedReason.isEmpty
            || request.choices.contains { !$0.pros.isEmpty || !$0.cons.isEmpty || !$0.description.isEmpty })
    }

    private var showWhy: Bool { !phone || why }
    private var holding: Bool { held.isBusy }
    /// Whether the answer goes with Send (not a one-tap answer).
    private var explicit: Bool { style != .single || noteOpen || otherOpen }

    private var canSend: Bool {
        guard !busy, !holding else { return false }
        if style == .text { return !text.trimmed.isEmpty }
        return !picked.isEmpty || !other.trimmed.isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if showWhy, !request.body.trimmed.isEmpty {
                Text(inlineMarkdown(request.body.trimmed))
                    .font(.subheadline)
                    .foregroundStyle(MB.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if style != .text {
                VStack(spacing: 8) {
                    ForEach(choices) { c in choiceButton(c) }
                }
            }
            if style == .text {
                TextField("Your answer…", text: $text, axis: .vertical)
                    .lineLimit(3...8)
                    .focused($focus, equals: .text)
                    .fieldStyle()
                    .accessibilityLabel("Your answer")
            }
            if otherOpen && style != .text {
                TextField("Other…", text: $other, axis: .vertical)
                    .lineLimit(1...4)
                    .focused($focus, equals: .other)
                    .fieldStyle()
                    .accessibilityLabel("Other answer")
                    .onChange(of: other) { _, v in if style == .single, !v.isEmpty { picked = [] } }
            }
            if held.phase != .idle, let label = held.label {
                SentUndo(label: label, held: held) { undo() }
            }
            if !holding {
                if noteOpen {
                    NoteField(note: $note, focus: $focus, field: .note)
                }
                if explicit {
                    HStack(spacing: 12) {
                        Button("Send") { send() }
                            .buttonStyle(PrimaryButtonStyle())
                            .disabled(!canSend)
                        if style == .single && picked.isEmpty && other.trimmed.isEmpty {
                            Text("Pick an option, then Send")
                                .font(MBFont.meta)
                                .foregroundStyle(MB.subtle)
                        }
                    }
                }
                footer
            }
            if let at = request.autoAnswersAt, let rec = recLabel, !holding {
                AutoCountdown(at: at, label: rec) {
                    busy = true
                    await store.waitForMe(request)
                    busy = false
                }
            }
        }
        .disabled(busy && !holding)
        .onDisappear { held.flush() }
        .accessibilityElement(children: .contain)
    }

    private var hiddenCount: Int { request.choices.count - choices.count }

    /// +N more, Why?, Add note, Other…, Skip: one line of link actions (two when they do not fit).
    private var footer: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 16) {
                revealLinks
                answerLinks
                Spacer(minLength: 0)
                skipLink
            }
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 16) { revealLinks }
                HStack(spacing: 16) {
                    answerLinks
                    Spacer(minLength: 0)
                    skipLink
                }
            }
        }
    }

    @ViewBuilder private var revealLinks: some View {
        if hiddenCount > 0 {
            Button("+\(hiddenCount) more") { more = true }.buttonStyle(LinkActionStyle())
        }
        if hasWhy {
            Button(why ? "Less" : "Why?") { withAnimation(.snappy) { why.toggle() } }
                .buttonStyle(LinkActionStyle())
                .accessibilityHint(why ? "Hides the reasons" : "Shows the reasons, pros and cons")
        }
    }

    @ViewBuilder private var answerLinks: some View {
        if !noteOpen {
            Button("Add note") {
                noteOpen = true
                focus = .note
            }
            .buttonStyle(LinkActionStyle())
        }
        if style != .text && !otherOpen {
            Button("Other…") {
                otherOpen = true
                focus = .other
            }
            .buttonStyle(LinkActionStyle())
        }
        SnoozeMenu(request: request)
    }

    private var skipLink: some View {
        Button("Skip") { skip() }
            .buttonStyle(LinkActionStyle(tone: MB.subtle))
            .accessibilityHint("Closes the question now; the agent is told it was skipped")
    }

    private func choiceButton(_ c: Choice) -> some View {
        let rec = c.label == recLabel
        let on = held.label.map { $0 == c.label } ?? picked.contains(c.label)
        return Button {
            guard !holding else { return }
            pick(c.label)
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if style == .multi {
                        Image(systemName: on ? "checkmark.square.fill" : "square")
                            .foregroundStyle(on ? MB.work : MB.faint)
                            .accessibilityHidden(true)
                    }
                    Text(c.label)
                        .font(.subheadline.weight(.semibold))
                        .multilineTextAlignment(.leading)
                    if rec {
                        Text("Recommended")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(MB.waitInk)
                    }
                    Spacer(minLength: 0)
                }
                if showWhy {
                    if !c.description.isEmpty {
                        Text(c.description).font(MBFont.rowSub).foregroundStyle(MB.muted)
                    }
                    if rec, !request.recommendedReason.isEmpty {
                        Text("Why: \(request.recommendedReason)").font(MBFont.rowSub).foregroundStyle(MB.muted)
                    }
                    ForEach(Array(c.pros.prefix(1).enumerated()), id: \.offset) { _, p in
                        ProCon(text: p, pro: true)
                    }
                    ForEach(Array(c.cons.prefix(1).enumerated()), id: \.offset) { _, p in
                        ProCon(text: p, pro: false)
                    }
                }
            }
        }
        .buttonStyle(ChoiceButtonStyle(picked: on))
        .disabled(busy || (holding && !on))
        .accessibilityIdentifier("choice-\(c.label)")
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityHint(style == .multi ? "Tick it, then Send" : (explicit ? "Pick it, then Send" : "Answers with this option; Undo for 5 seconds"))
    }

    // MARK: - Actions

    private func pick(_ label: String) {
        if style == .multi {
            if let i = picked.firstIndex(of: label) { picked.remove(at: i) } else { picked.append(label) }
            return
        }
        if explicit {
            picked = [label]
            other = ""
            return
        }
        held.hold(label) { label in
            let outcome = await store.submit([RequestAnswer(id: request.id, selected: [label], version: request.version)], toast: "Answered: \(label)")
            if outcome != .sent { held.reset() }
        }
    }

    private func undo() {
        held.undo()
    }

    private func send() {
        guard canSend else { return }
        var a = RequestAnswer(id: request.id, note: note.trimmed, version: request.version)
        if style == .text {
            a.text = text.trimmed
        } else {
            a.selected = picked
            a.other = other.trimmed
        }
        run(a, toast: "Answered: \(a.said)")
    }

    private func skip() {
        run(RequestAnswer(id: request.id, note: note.trimmed, skipped: true, version: request.version), toast: "Skipped; the agent is told")
    }

    private func run(_ a: RequestAnswer, toast: String) {
        busy = true
        Task {
            _ = await store.submit([a], toast: toast)
            busy = false
        }
    }
}

/// "Sent · Undo" under a held answer, with what is left of the 5 s drawn as a bar.
struct SentUndo: View {
    let label: String
    let held: HeldAnswer
    let onUndo: () -> Void
    @AccessibilityFocusState private var undoFocused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("Sent")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(MB.fg2)
                    .accessibilityLabel("Sent: \(label). Undo within 5 seconds")
                if held.isHolding {
                    Text("·").foregroundStyle(MB.faint).accessibilityHidden(true)
                    Button("Undo", action: onUndo)
                        .buttonStyle(LinkActionStyle())
                        .accessibilityFocused($undoFocused)
                }
            }
            if held.isHolding, let deadline = held.deadline {
                TimelineView(.animation(minimumInterval: 0.1)) { ctx in
                    let left = max(0, deadline.timeIntervalSince(ctx.date))
                    ProgressView(value: left, total: 5)
                        .tint(MB.wait)
                        .accessibilityHidden(true)
                }
            }
        }
        .onAppear { undoFocused = true }
    }
}

/// An auto question's countdown: "Goes ahead with Lax in 4:12", and "Wait for me" (stops it).
struct AutoCountdown: View {
    let at: Date
    let label: String
    let onWait: () async -> Void
    @State private var busy = false
    /// The design's full countdown (5 minutes from when it was asked).
    private static let span: Double = 300

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let left = max(0, Int(at.timeIntervalSince(ctx.date).rounded()))
            VStack(alignment: .leading, spacing: 6) {
                ProgressView(value: Double(left), total: Self.span)
                    .tint(MB.wait)
                    .accessibilityLabel("Time until the recommended option is used")
                    .accessibilityValue("\(left / 60) minutes \(left % 60) seconds")
                HStack(alignment: .center, spacing: 10) {
                    (Text("Goes ahead with ") + Text(label).bold() + Text(" in ") + Text(String(format: "%d:%02d", left / 60, left % 60)).monospacedDigit())
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.muted)
                    Spacer(minLength: 0)
                    Button("Wait for me") {
                        busy = true
                        Task {
                            await onWait()
                            busy = false
                        }
                    }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(busy)
                    .accessibilityHint("Stops the countdown. The agent waits for your answer")
                }
            }
        }
    }
}

/// An optional note for the agent ("Note for the agent").
struct NoteField<F: Hashable>: View {
    @Binding var note: String
    var focus: FocusState<F?>.Binding
    var field: F

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Note for the agent")
                .font(MBFont.meta.weight(.semibold))
                .foregroundStyle(MB.subtle)
            TextField("Optional", text: $note, axis: .vertical)
                .lineLimit(2...6)
                .focused(focus, equals: field)
                .fieldStyle()
                .accessibilityLabel("Note for the agent")
        }
    }
}

/// One pro (+, green) or con (−, coral) under a choice.
struct ProCon: View {
    let text: String
    let pro: Bool
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: pro ? "plus" : "minus")
                .font(.caption.weight(.bold))
                .foregroundStyle(pro ? MB.ok : MB.danger)
                .accessibilityHidden(true)
            Text(text)
                .font(MBFont.rowSub)
                .foregroundStyle(MB.muted)
                .accessibilityLabel((pro ? "Pro: " : "Con: ") + text)
        }
    }
}

extension View {
    /// A request's text field: the well colour, a rule border, 16 pt text (no zoom, comfortable typing).
    func fieldStyle() -> some View {
        font(.callout)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.lineStrong))
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// Inline Markdown (bold, italics, code, links) of a request's text; plain text when it does not parse.
func inlineMarkdown(_ s: String) -> AttributedString {
    (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
}
