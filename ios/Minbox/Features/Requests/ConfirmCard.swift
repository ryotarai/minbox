import SwiftUI

// A request to confirm (web: CatchupPane.tsx ConfirmCard; Requests.tsx's actions):
// - an approval: its body, then Reject / Approve. Without a note the decision is held 5 s ("Sent ·
//   Undo") as a pick-one answer is; with a note it goes at once.
// - a command: the command line (and where it runs), then Deny / Allow; decided on its message. A note
//   follows as the person's message on the request's task (a command takes no note itself).
// - an action only the person can do: Got it (answers Done) or Can't do it.
// Every answer names the version it saw; a 409 reloads and says "This changed — refreshed".

struct ConfirmCard: View {
    let request: AgentRequest
    @Environment(AppStore.self) private var store

    @State private var held = HeldAnswer()
    @State private var noteOpen = false
    @State private var note = ""
    @State private var bodyOpen = false
    @State private var busy = false
    @FocusState private var focus: Bool?

    private var kind: RequestKind { request.kind ?? .action }
    private var holding: Bool { held.isBusy }
    private var approveLabel: String { request.choices.first { $0.label.lowercased().hasPrefix("approve") }?.label ?? "Approve" }
    private var rejectLabel: String { request.choices.first { $0.label.lowercased().hasPrefix("reject") }?.label ?? "Reject" }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if kind != .command, !request.body.trimmed.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text(inlineMarkdown(request.body.trimmed))
                        .font(.subheadline)
                        .foregroundStyle(MB.muted)
                        .lineLimit(bodyOpen ? nil : 5)
                        .fixedSize(horizontal: false, vertical: true)
                    if request.body.count > 220 {
                        Button(bodyOpen ? "Less" : "More") { withAnimation(.snappy) { bodyOpen.toggle() } }
                            .buttonStyle(LinkActionStyle())
                    }
                }
            }
            if kind == .command, !request.command.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text(request.command)
                        .font(MBFont.mono)
                        .foregroundStyle(MB.body)
                        .textSelection(.enabled)
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.line2))
                        .accessibilityLabel("Command: \(request.command)")
                    if !request.cwd.isEmpty {
                        Text("in \(request.cwd)").font(MBFont.meta).foregroundStyle(MB.subtle)
                    }
                }
            }
            if noteOpen && !holding {
                NoteField(note: $note, focus: $focus, field: true)
            }
            if held.phase != .idle, let label = held.label {
                SentUndo(label: word(label), held: held) { held.undo() }
            }
            buttons
            if !noteOpen && !holding {
                Button("Add note") {
                    noteOpen = true
                    focus = true
                }
                .buttonStyle(LinkActionStyle())
            }
        }
        .onDisappear { held.flush() }
        .accessibilityElement(children: .contain)
    }

    @ViewBuilder private var buttons: some View {
        HStack(spacing: 10) {
            switch kind {
            case .command:
                Button("Deny") { decide(allow: false) }
                    .buttonStyle(SecondaryButtonStyle(tone: .danger, fullWidth: true))
                    .disabled(busy || request.commandId.isEmpty)
                Button("Allow") { decide(allow: true) }
                    .buttonStyle(PrimaryButtonStyle(fullWidth: true))
                    .disabled(busy || request.commandId.isEmpty)
            case .approval:
                Button(rejectLabel) { approve(rejectLabel) }
                    .buttonStyle(SecondaryButtonStyle(tone: .danger, fullWidth: true, on: pressed(rejectLabel)))
                    .disabled(busy || (holding && !pressed(rejectLabel)))
                    .accessibilityHint(note.trimmed.isEmpty ? "Undo for 5 seconds" : "Rejects with your note")
                Button(approveLabel) { approve(approveLabel) }
                    .buttonStyle(PrimaryButtonStyle(fullWidth: true))
                    .disabled(busy || (holding && !pressed(approveLabel)))
                    .accessibilityAddTraits(pressed(approveLabel) ? .isSelected : [])
                    .accessibilityHint(note.trimmed.isEmpty ? "Undo for 5 seconds" : "Approves with your note")
            case .action, .question:
                Button("Can't do it") { answer("Can't do it", toast: "Answered: Can't do it") }
                    .buttonStyle(SecondaryButtonStyle(fullWidth: true))
                    .disabled(busy)
                Button("Got it") { answer("Done", toast: "Answered: Done") }
                    .buttonStyle(SecondaryButtonStyle(fullWidth: true))
                    .disabled(busy)
                    .accessibilityHint("Answers Done")
            }
        }
    }

    private func pressed(_ l: String) -> Bool { held.label == l }

    private func word(_ l: String) -> String { l == approveLabel ? "Approved" : l == rejectLabel ? "Rejected" : l }

    private func approve(_ label: String) {
        guard !holding else { return }
        if !note.trimmed.isEmpty { return answer(label, toast: "Answered: \(word(label))") }
        held.hold(label) { l in
            let outcome = await store.submit([RequestAnswer(id: request.id, selected: [l], version: request.version)], toast: "Answered: \(word(l))")
            if outcome != .sent { held.reset() }
        }
    }

    private func answer(_ label: String, toast: String) {
        busy = true
        let a = RequestAnswer(id: request.id, selected: [label], note: note.trimmed, version: request.version)
        Task {
            _ = await store.submit([a], toast: toast)
            busy = false
        }
    }

    private func decide(allow: Bool) {
        busy = true
        Task {
            _ = await store.decide(command: request, allow: allow, note: note.trimmed)
            busy = false
        }
    }
}

/// A request's card by its kind.
struct RequestCard: View {
    let request: AgentRequest
    var body: some View {
        if request.kind == .question {
            QuestionCard(request: request)
        } else {
            ConfirmCard(request: request)
        }
    }
}
