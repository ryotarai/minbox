import Foundation

// New goal (web/src/v3/NewGoal.tsx): POST /api/v3/tasks creates a goal.

/// POST /api/v3/tasks: a goal (kind "goal") with its criteria, its agent, and its run started at once.
struct NewTaskRequest: Encodable, Sendable, Hashable {
    var projectId: String
    var title: String
    var kind: String = "goal"
    var criteria: [Step] = []
    var sessionId: String?
    var autonomous: Bool?
    var maxTurns: Int?

    enum CodingKeys: String, CodingKey {
        case title, kind, criteria, autonomous
        case projectId = "project_id", sessionId = "session_id", maxTurns = "max_turns"
    }
}
