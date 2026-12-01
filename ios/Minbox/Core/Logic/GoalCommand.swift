import Foundation

// The reply box's slash commands (a port of web/src/v3/goalCommand.ts). "/goal" (any case, at the very
// start of the text) sets a goal for the agent the message is written to: everything after it is the
// goal, free text kept as written, done when what it says is satisfied (the agent judges). The server
// reads the same text (internal/server/goalcommand.go); this copy only drives the box's hint, its button
// and the suggestion. "\/goal" sends the text instead.

enum GoalCommand {
    /// The slash commands offered when the text starts with "/".
    static let commands: [(name: String, hint: String)] = [("goal", "Set a goal: say what should be true; done when it is")]

    /// A "/goal" text: the goal's words (trimmed), as the server will read them; nil: not a goal.
    static func goalOf(_ words: String) -> String? {
        guard words.range(of: #"^/goal(\s|$)"#, options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
        return String(words.dropFirst(5)).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The text without its "/goal" prefix (a plain message).
    static func dropGoal(_ words: String) -> String {
        words.replacingOccurrences(of: #"^/goal[ \t]*\n?"#, with: "", options: [.regularExpression, .caseInsensitive])
    }

    /// The slash command being typed: the whole text is "/" and part of a command's name.
    static func slashQuery(_ words: String) -> String? {
        guard words.range(of: #"^/[a-zA-Z]*$"#, options: .regularExpression) != nil else { return nil }
        return String(words.dropFirst()).lowercased()
    }

    /// The commands that match what is typed (not one typed whole).
    static func suggestions(_ words: String) -> [(name: String, hint: String)] {
        guard let q = slashQuery(words) else { return [] }
        return commands.filter { $0.name.hasPrefix(q) && $0.name != q }
    }
}
