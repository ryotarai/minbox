import SwiftUI

// Chief: minbox's operator agent (web/src/v3/Chief.tsx, ChiefProposal.tsx). Its conversation is a stream
// like any agent's (StreamScreen); this file holds what is Chief's own:
// - ChiefView: Chief before it ever ran (the web's Chief dialog): what it is, and Start Chief. Once it has
//   a session, its stream takes its place.
// - ChiefNotice: over Chief's stream only when it gave up after repeated crashes: one line and Restart.
// - ChiefAuditView: every call Chief made, newest first (its stream's ⋯ menu, Settings › Chief).
// - ChiefSettingsSection: Settings › Chief: Run Chief (Stop, tucked away here; Start) and the audit log.
// - ChiefProposalBar: Chief's proposed answer on an open request's own card, Approve / Reject.
// - ChiefConfirmTag: "Chief wants to…" in a request's meta line (minbox asks to confirm an action of Chief's).

/// Chief before it was ever started: what it is, and Start Chief (AgentNav.tsx ChiefRow → ChiefDialog).
/// A screen, not a dialog: nothing is interrupted, and ☰ or the edge swipe leaves it.
struct ChiefView: View {
    @Environment(AppStore.self) private var store
    @Environment(Navigator.self) private var nav
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Label {
                    Text("Chief").font(.title3.weight(.semibold)).foregroundStyle(MB.fg)
                } icon: {
                    Image(systemName: "sparkles").foregroundStyle(MB.fg2)
                }
                .accessibilityAddTraits(.isHeader)
                Text("Chief is an agent that operates minbox for you: it reads every project’s agents, tasks and requests, writes to agents, starts and stops them, and keeps tasks in order. Talk to it in its stream like any agent.")
                    .font(MBFont.body)
                    .foregroundStyle(MB.body)
                    .fixedSize(horizontal: false, vertical: true)
                let dir = Text(store.chiefStatus?.dir.isEmpty == false ? store.chiefStatus!.dir : "…").font(MBFont.mono)
                Text("It runs one Claude Code with no shell, in its own folder (\(dir)). Starting agents, creating or deleting projects and agents, restarting the terminal host, and answering an agent’s approval, action or command wait on your confirmation. Every action is in its audit log.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.muted)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    busy = true
                    Task {
                        await store.startChief()
                        busy = false
                    }
                } label: {
                    Label("Start Chief", systemImage: "play.fill")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy)
                .padding(.top, 6)
                .accessibilityIdentifier("chief-dialog-start")
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 24)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(MB.bg)
        .navigationTitle("Chief")
        .navigationBarTitleDisplayMode(.inline)
        // Once Chief has a session (started here, or it already had one), its stream takes this place.
        .onAppear { leaveIfStarted() }
        .onChange(of: store.chiefId) { _, _ in leaveIfStarted() }
        .task { await store.reloadChief() }
    }

    private func leaveIfStarted() {
        guard let id = store.chiefId else { return }
        nav.replace(.chief, with: .agent(id))
    }
}

/// Over Chief's stream only when it gave up (it kept crashing, or failed to start, 5 times in 10
/// minutes): one compact line and Restart. Normally Chief simply runs and nothing shows here.
struct ChiefNotice: View {
    @Environment(AppStore.self) private var store
    @State private var busy = false

    var body: some View {
        if store.chiefStatus?.state == .gaveUp {
            HStack(spacing: 10) {
                Circle().fill(MB.danger).frame(width: 7, height: 7).accessibilityHidden(true)
                Text("Chief stopped after repeated crashes")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.fg2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button {
                    busy = true
                    Task {
                        await store.startChief()
                        busy = false
                    }
                } label: {
                    Label("Restart", systemImage: "play.fill")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy)
                .accessibilityIdentifier("chief-restart")
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 6)
            .background(MB.surface)
            .overlay(alignment: .bottom) { Rectangle().fill(MB.line).frame(height: 1) }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("chief-notice")
        }
    }
}

/// Chief's audit log: every tool call, newest first (Chief.tsx ChiefAuditDialog). Reloads on the
/// server's `chief_audit` events.
struct ChiefAuditView: View {
    @Environment(AppStore.self) private var store
    @State private var entries: [ChiefAuditEntry]?

    var body: some View {
        List {
            if let entries {
                if entries.isEmpty {
                    Text("Chief has not done anything yet.")
                        .font(MBFont.rowSub)
                        .foregroundStyle(MB.subtle)
                        .padding(.vertical, 12)
                        .mbRow()
                        .accessibilityIdentifier("chief-audit-empty")
                }
                ForEach(entries) { e in
                    ChiefAuditRow(entry: e).mbRow()
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(24).mbRow()
            }
        }
        .mbList()
        .accessibilityIdentifier("chief-audit")
        .navigationTitle("Chief’s audit log")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: store.chiefAuditTick) { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        entries = (try? await store.service.chiefAudit(limit: 200)) ?? (entries ?? [])
    }
}

/// One call: the tool and its outcome, when; what it did; its arguments.
struct ChiefAuditRow: View {
    let entry: ChiefAuditEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(entry.tool).font(MBFont.mono.weight(.semibold)).foregroundStyle(MB.fg).lineLimit(1)
                Text(entry.outcomeWords).font(MBFont.meta.weight(.semibold)).foregroundStyle(tone)
                Spacer(minLength: 4)
                Text(ago(entry.at)).font(MBFont.meta).foregroundStyle(MB.faint)
            }
            if !entry.detail.isEmpty {
                Text(entry.detail).font(MBFont.rowSub).foregroundStyle(MB.body).fixedSize(horizontal: false, vertical: true)
            }
            let args = entry.argsLine
            if !args.isEmpty && args != "{}" {
                Text(args)
                    .font(.caption.monospaced())
                    .foregroundStyle(MB.subtle)
                    .lineLimit(4)
                    .textSelection(.enabled)
            }
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chief-audit-row")
    }

    /// Refused, failed and rejected stand out; "asked you" is the person's (amber ink).
    private var tone: Color {
        switch entry.outcome {
        case "refused", "failed", "rejected": MB.danger
        case "confirm": MB.waitInk
        default: MB.subtle
        }
    }
}

/// Settings › Chief: whether it runs (Stop, tucked away here; Start) and its audit log.
struct ChiefSettingsSection: View {
    @Environment(AppStore.self) private var store
    @State private var busy = false
    @State private var confirmStop = false

    var body: some View {
        let on = store.chiefStatus?.enabled ?? false
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Text("Run Chief").font(MBFont.rowTitle.weight(.semibold)).foregroundStyle(MB.fg)
                Text(on ? "Chief runs all the time: minbox starts it with minbox and again when it crashes. Stop turns it off until you start it again." : "Chief is off. Start runs it, and keeps it running.")
                    .font(MBFont.rowSub)
                    .foregroundStyle(MB.muted)
                    .fixedSize(horizontal: false, vertical: true)
                if on {
                    Button("Stop Chief") { confirmStop = true }
                        .buttonStyle(SecondaryButtonStyle())
                        .disabled(busy || store.chiefStatus == nil)
                        .accessibilityIdentifier("settings-chief-stop")
                } else {
                    Button("Start Chief") { run { await store.startChief() } }
                        .buttonStyle(PrimaryButtonStyle())
                        .disabled(busy || store.chiefStatus == nil)
                        .accessibilityIdentifier("settings-chief-start")
                }
            }
            .padding(.vertical, 4)
            NavigationLink {
                ChiefAuditView().environment(store)
            } label: {
                LabeledContent("Audit log", value: "Every call, newest first")
            }
            .accessibilityIdentifier("settings-chief-audit")
        } header: {
            Text("Chief")
        }
        .confirmationDialog("Stop Chief? It stays off until you start it again.", isPresented: $confirmStop, titleVisibility: .visible) {
            Button("Stop Chief", role: .destructive) { run { await store.stopChief() } }
        }
        .task { await store.reloadChief() }
    }

    private func run(_ f: @escaping () async -> Bool) {
        busy = true
        Task {
            _ = await f()
            busy = false
        }
    }
}

/// The "Chief proposes" block of an open request with Chief's answer waiting (ChiefProposal.tsx): what
/// it would answer (a command's line when it is not the one the card shows), a warning when the answer
/// holds hidden characters, and Approve / Reject. Nothing is done until the person approves it.
struct ChiefProposalBar: View {
    let request: AgentRequest
    @Environment(AppStore.self) private var store
    @State private var busy = false

    var body: some View {
        if let p = request.chiefProposal {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("Chief proposes")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(MB.onAccent)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .background(MB.accent, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
                        .accessibilityHint("Nothing is done until you approve it")
                    Text(p.answer)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(MB.fg)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                        .accessibilityIdentifier("chief-proposal-answer")
                }
                if !p.command.isEmpty && p.command != request.command {
                    Text(p.command)
                        .font(MBFont.mono)
                        .foregroundStyle(MB.body)
                        .textSelection(.enabled)
                        .padding(8)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(MB.sunken, in: RoundedRectangle(cornerRadius: MB.radiusButton, style: .continuous))
                        .accessibilityIdentifier("chief-proposal-command")
                }
                if p.hidden {
                    Label(ChiefProposal.hiddenNote, systemImage: "exclamationmark.triangle.fill")
                        .font(MBFont.meta)
                        .foregroundStyle(MB.waitInk)
                        .accessibilityIdentifier("chief-proposal-hidden")
                }
                HStack(spacing: 10) {
                    Spacer(minLength: 0)
                    Button("Reject") { decide(p.id, approve: false) }
                        .buttonStyle(SecondaryButtonStyle())
                        .accessibilityIdentifier("chief-proposal-reject")
                    Button("Approve") { decide(p.id, approve: true) }
                        .buttonStyle(PrimaryButtonStyle())
                        .accessibilityHint("Sends Chief’s answer to the request")
                        .accessibilityIdentifier("chief-proposal-approve")
                }
                .disabled(busy)
            }
            .padding(10)
            .background(MB.accent.opacity(0.08), in: RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: MB.radiusRow, style: .continuous).strokeBorder(MB.accent.opacity(0.4)))
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Chief proposes: \(p.answer)")
            .accessibilityIdentifier("chief-proposal")
        }
    }

    private func decide(_ id: String, approve: Bool) {
        busy = true
        Task {
            await store.decideProposals([id], approve: approve)
            busy = false
        }
    }
}

/// "Chief wants to…" in a request's meta line: minbox asks the person to confirm an action of Chief's;
/// it runs only if they approve.
struct ChiefConfirmTag: View {
    var body: some View {
        Text("Chief wants to…")
            .font(MBFont.meta.weight(.semibold))
            .foregroundStyle(MB.purple)
            .lineLimit(1)
            .fixedSize()
            .accessibilityLabel("Chief wants to confirm an action; it runs only if you approve")
            .accessibilityIdentifier("request-chief-confirm")
    }
}
