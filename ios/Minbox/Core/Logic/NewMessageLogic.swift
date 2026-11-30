import Foundation

// The New message dialog's rules (a port of web/src/v3/NewMessage.tsx), apart from any view so the tests
// check them: minbox asks for a pick 600 ms after the last key (never while an IME is composing), for the
// words as they are then; an answer counts only for the words it was asked about; Send goes to exactly
// the agent the To line shows and waits while minbox's pick is not for the current words. A pick by hand
// (an agent, or a new agent in a project) sticks until Auto.

enum NewMessageRules {
    /// ms after the last key before minbox picks (ROUTE_DELAY).
    static let routeDelay: Duration = .milliseconds(600)
    /// A pick less sure than this shows as a "best guess" (GUESS_BELOW).
    static let guessBelow = 0.5
    /// A hand pick of a new agent: this prefix + the project's id.
    static let newPrefix = "new:"
    /// The draft key of the dialog's words and files.
    static let draftKey = "v3:new"
}

/// What the To line shows.
enum ToLineState: Equatable, Sendable {
    /// Picked by hand (an agent or a new agent).
    case manual
    /// Nothing written yet: minbox will pick from the words.
    case idle
    /// minbox's pick is not for these words yet (Send waits).
    case picking
    /// minbox picked an agent for these words.
    case auto
    /// No agent to pick (no agent at all, or files without words).
    case unsure
}

/// The dialog's state as the web keeps it: the words, the hand pick, minbox's last answer.
struct NewMessageState: Equatable, Sendable {
    /// The words as typed.
    var body = ""
    /// The person's pick: an agent's id, or newPrefix + a project's id; nil: minbox picks.
    var manual: String?
    /// minbox's last answer, for the words it was asked about.
    var route: (text: String, result: RouteResult)?
    /// The words of the request in flight.
    var routeFor: String?
    /// An IME is composing (marked text): no pick is asked for until it ends.
    var composing = false
    /// Files attached and uploaded (they count as content without words).
    var hasFiles = false
    var uploading = false
    var busy = false

    static func == (a: Self, b: Self) -> Bool {
        a.body == b.body && a.manual == b.manual && a.route?.text == b.route?.text && a.route?.result == b.route?.result
            && a.routeFor == b.routeFor && a.composing == b.composing && a.hasFiles == b.hasFiles && a.uploading == b.uploading && a.busy == b.busy
    }

    var text: String { body.trimmingCharacters(in: .whitespacesAndNewlines) }
    var auto: Bool { manual == nil }
    /// minbox's answer, when it is for the words as they are now.
    var fresh: RouteResult? { route.flatMap { $0.text == text ? $0.result : nil } }
    /// The project of a hand-picked new agent ("" otherwise).
    var newIn: String {
        guard let m = manual, m.hasPrefix(NewMessageRules.newPrefix) else { return "" }
        return String(m.dropFirst(NewMessageRules.newPrefix.count))
    }

    /// The agent minbox picked for these words, when it is one of `agents`.
    func autoTo(_ agents: Set<String>) -> String {
        guard auto, let f = fresh, !f.sessionId.isEmpty, agents.contains(f.sessionId) else { return "" }
        return f.sessionId
    }

    /// The agent the message goes to ("" for a new agent or none).
    func to(_ agents: Set<String>) -> String {
        if auto { return autoTo(agents) }
        return newIn.isEmpty ? (manual ?? "") : ""
    }

    /// Where Send goes: the hand pick (an agent, or new:<project>), else minbox's pick.
    func dest(_ agents: Set<String>) -> String { auto ? autoTo(agents) : (manual ?? "") }

    var hasContent: Bool { !text.isEmpty || hasFiles }

    func state(_ agents: Set<String>) -> ToLineState {
        if !auto { return .manual }
        if text.isEmpty { return hasContent ? .unsure : .idle }
        guard fresh != nil else { return .picking }
        return autoTo(agents).isEmpty ? .unsure : .auto
    }

    /// minbox's pick is unsure: shown as a "best guess" (still the pick).
    func guess(_ agents: Set<String>) -> Bool {
        state(agents) == .auto && (fresh?.confidence ?? 1) < NewMessageRules.guessBelow
    }

    func canSend(_ agents: Set<String>) -> Bool {
        let d = dest(agents)
        return hasContent && !uploading && !busy && !d.isEmpty && (!newIn.isEmpty || agents.contains(to(agents)))
    }

    /// Whether minbox should be asked for these words now (after the pause).
    var wantsRoute: Bool {
        auto && !text.isEmpty && !composing && route?.text != text && routeFor != text
    }

    /// The words changed: a request for older words is to be dropped (returns true when it is).
    mutating func wordsChanged() -> Bool {
        if let f = routeFor, f != text {
            routeFor = nil
            return true
        }
        return false
    }

    /// What the To line says when there is no agent to pick.
    var unsureText: String {
        if text.isEmpty { return "Choose the agent: minbox picks from words" }
        if fresh?.reason == "no agent is running" { return "No agent is running: start one to send this" }
        if let r = fresh?.reason, !r.isEmpty { return "No agent to pick (\(r))" }
        return "No agent to pick"
    }

    /// minbox could not be reached: the server's own last resort, the most recently active agent.
    static func unreachable(recent: Session?) -> RouteResult {
        if let recent { return RouteResult(sessionId: recent.id, confidence: 0.1, reason: "the most recently active agent (minbox unreachable)", source: "fallback") }
        return RouteResult(sessionId: "", confidence: 0, reason: "minbox unreachable", source: "none")
    }
}

enum NewMessageText {
    /// The agent's display name, with what tells same-named agents apart (parts.tsx agentHint): "since
    /// Dec 1", else the end of its id.
    static func hint(_ a: Session, among all: [Session]) -> String {
        let same = all.filter { $0.name == a.name && $0.archivedAt == nil && !$0.isShell }
        guard same.count > 1 else { return "" }
        guard let d = a.createdAt else { return String(a.id.suffix(4)) }
        return "since " + d.formatted(.dateTime.month(.abbreviated).day())
    }

    /// The coding agent's name (lib/agents.ts agentKindLabel).
    static func kindLabel(_ agent: String) -> String {
        switch agent {
        case "claude", "": "Claude Code"
        case "pi": "Pi"
        case "opencode": "OpenCode"
        default: agent
        }
    }

    /// Criteria typed one per line (a leading "- ", "* ", "1." or "[ ]" is dropped; NewGoal.tsx).
    static func parseCriteria(_ text: String) -> [String] {
        text.split(separator: "\n", omittingEmptySubsequences: false).map { line in
            String(line).replacingOccurrences(of: #"^\s*(?:[-*•]\s+|\d+[.)]\s+)?(?:\[[ xX]?\]\s*)?"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
        }.filter { !$0.isEmpty }
    }

    /// The project a new message or goal is in when nothing else says (lib/projects.ts defaultNewProject):
    /// the open agent's, else the one used last, else the first.
    static func defaultProject(_ projects: [Project], open: Session?, last: String?) -> String {
        if let p = open?.projectId, !p.isEmpty, projects.contains(where: { $0.id == p }) { return p }
        if let last, projects.contains(where: { $0.id == last }) { return last }
        return projects.first?.id ?? ""
    }

    static let lastProjectKey = "minbox.newProject"
}
