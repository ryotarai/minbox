import Foundation

// Chief, minbox's operator agent (internal/server/chief.go, chiefpropose.go; web/src/api.ts ChiefStatus,
// ChiefAuditEntry; web/src/v3/requestData.ts ChiefProposal). One Claude Code session the person starts
// and stops; it acts only when the person writes to it, and every call it makes is in its audit log. Its
// answer to an agent's open request waits on the person as a proposal on that request's own card.

/// GET /api/chief: {enabled, state, session_id?, session?, dir}.
struct ChiefStatus: Decodable, Hashable, Sendable {
    enum State: String, Sendable { case none, stopped, starting, running, gaveUp = "gave_up" }

    var enabled: Bool
    var stateRaw: String
    var sessionId: String
    var session: Session?
    var dir: String

    init(enabled: Bool = false, state: State = .none, sessionId: String = "", session: Session? = nil, dir: String = "") {
        self.enabled = enabled; stateRaw = state.rawValue; self.sessionId = sessionId; self.session = session; self.dir = dir
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        enabled = c.lenient(AnyKey("enabled"), false)
        stateRaw = c.lenient(AnyKey("state"), "none")
        sessionId = c.lenient(AnyKey("session_id"), "")
        session = c.lenient(AnyKey("session"))
        dir = c.lenient(AnyKey("dir"), "")
        if sessionId.isEmpty, let s = session { sessionId = s.id }
    }

    /// Its state, read as the web reads it (Chief.tsx stateOf): a session that has not ended is running
    /// (or starting), whatever the state word says.
    var state: State {
        if let s = session, s.status != "ended" { return s.status == "starting" ? .starting : .running }
        return State(rawValue: stateRaw) ?? .none
    }
}

/// One call Chief made (GET /api/chief/audit), newest first.
struct ChiefAuditEntry: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var at: Date?
    var sessionId: String
    var tool: String
    var args: JSONValue
    /// done | failed | refused | confirm | approved | rejected.
    var outcome: String
    var detail: String

    init(id: String, at: Date?, sessionId: String = "", tool: String, args: JSONValue = .object([:]), outcome: String, detail: String = "") {
        self.id = id; self.at = at; self.sessionId = sessionId; self.tool = tool; self.args = args; self.outcome = outcome; self.detail = detail
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        at = c.lenientDate(AnyKey("at"))
        sessionId = c.lenient(AnyKey("session_id"), "")
        tool = c.lenient(AnyKey("tool"), "")
        args = c.lenient(AnyKey("args"), JSONValue.object([:]))
        outcome = c.lenient(AnyKey("outcome"), "")
        detail = c.lenient(AnyKey("detail"), "")
    }

    /// The outcome in words (Chief.tsx OUTCOME_LABEL).
    var outcomeWords: String { Self.outcomeWords(outcome) }

    static func outcomeWords(_ o: String) -> String {
        switch o {
        case "done": "done"
        case "failed": "failed"
        case "refused": "refused"
        case "confirm": "asked you"
        case "approved": "you approved"
        case "rejected": "you rejected"
        default: o
        }
    }

    /// The call's arguments as one line of JSON, keys sorted (the web's JSON.stringify).
    var argsLine: String {
        let enc = JSONEncoder()
        enc.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? enc.encode(args)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }
}

/// Chief's proposed answer to an open request: what it would answer (and a command's line), waiting on
/// the person's Approve or Reject on that request's card.
struct ChiefProposal: Decodable, Hashable, Sendable {
    var id: String
    var answer: String
    /// The answer holds hidden or unusual characters (shown as ⟦U+XXXX⟧ and ␠×N).
    var hidden: Bool
    var command: String
    var createdAt: Date?

    init(id: String, answer: String, hidden: Bool = false, command: String = "", createdAt: Date? = nil) {
        self.id = id; self.answer = answer; self.hidden = hidden; self.command = command; self.createdAt = createdAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        answer = c.lenient(AnyKey("answer"), "")
        hidden = c.lenient(AnyKey("hidden"), false)
        command = c.lenient(AnyKey("command"), "")
        createdAt = c.lenientDate(AnyKey("created_at"))
    }

    /// The warning under an answer with hidden characters (ChiefProposal.tsx HIDDEN_NOTE).
    static let hiddenNote = "Hidden or unusual characters are shown as ⟦U+XXXX⟧ and ␠×N (N spaces). Read it closely."
}

/// One proposal decided (POST /api/chief/proposals): approved | rejected | expired | gone | …, and why.
struct ProposalResult: Decodable, Hashable, Sendable {
    var id: String
    var requestId: String
    var state: String
    var result: String

    init(id: String, requestId: String = "", state: String, result: String) {
        self.id = id; self.requestId = requestId; self.state = state; self.result = result
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        requestId = c.lenient(AnyKey("request_id"), "")
        state = c.lenient(AnyKey("state"), "")
        result = c.lenient(AnyKey("result"), "")
    }

    /// The toast after a decision (ChiefProposal.tsx resultText).
    static func toast(_ results: [ProposalResult], approve: Bool) -> String {
        let ok = results.filter { $0.state == (approve ? "approved" : "rejected") }.count
        if results.count == 1 {
            let r = results[0]
            return ok > 0 ? (approve ? "Chief’s answer approved: " : "Chief’s answer rejected: ") + r.result : r.result
        }
        return approve ? "\(ok) of \(results.count) of Chief’s answers approved" : "\(ok) of Chief’s answers rejected"
    }
}
