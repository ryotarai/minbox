import Foundation

// New goal's text rules (web/src/v3/NewGoal.tsx, lib/projects.ts), apart from any view so the tests check them.

enum NewGoalText {
    /// The agent's display name, with what tells same-named agents apart (parts.tsx agentHint): "since
    /// Dec 1", else the end of its id.
    static func hint(_ a: Session, among all: [Session]) -> String {
        let same = all.filter { $0.name == a.name && $0.archivedAt == nil && !$0.isShell }
        guard same.count > 1 else { return "" }
        guard let d = a.createdAt else { return String(a.id.suffix(4)) }
        return "since " + d.formatted(.dateTime.month(.abbreviated).day())
    }

    /// Criteria typed one per line (a leading "- ", "* ", "1." or "[ ]" is dropped; NewGoal.tsx).
    static func parseCriteria(_ text: String) -> [String] {
        text.split(separator: "\n", omittingEmptySubsequences: false).map { line in
            String(line).replacingOccurrences(of: #"^\s*(?:[-*•]\s+|\d+[.)]\s+)?(?:\[[ xX]?\]\s*)?"#, with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
        }.filter { !$0.isEmpty }
    }

    /// The project a new goal is in when nothing else says (lib/projects.ts defaultNewProject):
    /// the open agent's, else the one used last, else the first.
    static func defaultProject(_ projects: [Project], open: Session?, last: String?) -> String {
        if let p = open?.projectId, !p.isEmpty, projects.contains(where: { $0.id == p }) { return p }
        if let last, projects.contains(where: { $0.id == last }) { return last }
        return projects.first?.id ?? ""
    }

    static let lastProjectKey = "minbox.newProject"
}
