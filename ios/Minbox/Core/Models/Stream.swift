import Foundation

// An agent's stream and a task's conversation as the web reads them (web/src/v3/data.ts V3Message,
// Stream, TaskDetail; internal/server/v3.go V3Message): every message is about one task (none only
// while the agent has not placed it yet), carries the requests it made, and the person's answers say
// which message they answer. Decoded leniently, like every model (JSON.swift).

/// The task a message is about (V3Message.tasks: at most one).
struct TaskRef: Decodable, Hashable, Sendable {
    var taskId: String
    var title: String
    var status: TaskStatus
    /// agent | auto | person: how the link was made.
    var source: String

    init(taskId: String, title: String, status: TaskStatus = .working, source: String = "agent") {
        self.taskId = taskId; self.title = title; self.status = status; self.source = source
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        taskId = c.lenient(AnyKey("task_id"), "")
        title = c.lenient(AnyKey("title"), "")
        status = c.lenient(AnyKey("status"), .working)
        source = c.lenient(AnyKey("source"), "")
    }
}

/// A file on a message (Attachment v2: api-contract.md "Attachments v2").
struct MessageAttachment: Decodable, Hashable, Sendable, Identifiable {
    var id: String
    var name: String
    /// markdown | text | html | mermaid | graphviz | code | image | video | pdf | file.
    var type: String
    var kind: String
    var mime: String
    var size: Int
    var path: String
    var inline: Bool
    var ref: String
    var threadId: String
    var messageId: String
    /// agent | user.
    var author: String
    var width: Int
    var height: Int
    var durationMs: Int
    var createdAt: Date?

    init(id: String, name: String, type: String = "file", kind: String = "file", mime: String = "", size: Int = 0, path: String = "", inline: Bool = false, ref: String = "", threadId: String = "", messageId: String = "", author: String = "agent", width: Int = 0, height: Int = 0, durationMs: Int = 0, createdAt: Date? = nil) {
        self.id = id; self.name = name; self.type = type; self.kind = kind; self.mime = mime; self.size = size
        self.path = path; self.inline = inline; self.ref = ref
        self.threadId = threadId; self.messageId = messageId; self.author = author
        self.width = width; self.height = height; self.durationMs = durationMs; self.createdAt = createdAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        name = c.lenient(AnyKey("name"), "")
        type = c.lenient(AnyKey("type"), "")
        kind = c.lenient(AnyKey("kind"), "")
        mime = c.lenient(AnyKey("mime"), "")
        size = c.lenient(AnyKey("size"), 0)
        path = c.lenient(AnyKey("path"), "")
        inline = c.lenient(AnyKey("inline"), false)
        ref = c.lenient(AnyKey("ref"), "")
        threadId = c.lenient(AnyKey("thread_id"), "")
        messageId = c.lenient(AnyKey("message_id"), "")
        author = c.lenient(AnyKey("author"), "")
        width = c.lenient(AnyKey("width"), 0)
        height = c.lenient(AnyKey("height"), 0)
        durationMs = c.lenient(AnyKey("duration_ms"), 0)
        createdAt = c.lenientDate(AnyKey("created_at"))
    }

    /// The SF Symbol of its type.
    var symbol: String {
        switch type {
        case "image": "photo"
        case "video": "film"
        case "pdf": "doc.richtext"
        case "markdown", "text": "doc.text"
        case "code": "chevron.left.forwardslash.chevron.right"
        case "html": "globe"
        case "mermaid", "graphviz": "point.3.connected.trianglepath.dotted"
        default: kind == "review" ? "plusminus" : "doc"
        }
    }

    /// "12 KB", "3.4 MB".
    var sizeText: String { size > 0 ? ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file) : "" }
}

/// A question as a message carries it (internal/question): the answers say which one by key.
struct MessageQuestion: Decodable, Hashable, Sendable {
    var key: String
    var prompt: String

    init(key: String, prompt: String) { self.key = key; self.prompt = prompt }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        key = c.lenient(AnyKey("key"), "")
        prompt = c.lenient(AnyKey("prompt"), "")
    }
}

/// One answer in the person's message.
struct MessageAnswer: Decodable, Hashable, Sendable {
    var key: String
    var selected: [String]
    var other: String
    var text: String
    var note: String
    var skipped: Bool

    init(key: String, selected: [String] = [], other: String = "", text: String = "", note: String = "", skipped: Bool = false) {
        self.key = key; self.selected = selected; self.other = other; self.text = text; self.note = note; self.skipped = skipped
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        key = c.lenient(AnyKey("key"), "")
        selected = c.lenient(AnyKey("selected"), [])
        other = c.lenient(AnyKey("other"), "")
        text = c.lenient(AnyKey("text"), "")
        note = c.lenient(AnyKey("note"), "")
        skipped = c.lenient(AnyKey("skipped"), false)
    }

    /// The choice, Other or text ("Skipped"), without the note (data.ts answerChoice).
    var choice: String {
        if skipped { return "Skipped" }
        return (selected + [other, text]).filter { !$0.trimmed.isEmpty }.joined(separator: ", ")
    }
}

/// The agent message a person's answers are to (V3Message.answers_to).
struct AnswersTo: Decodable, Hashable, Sendable {
    var messageId: String
    var taskId: String
    var line: String
    var questions: [MessageQuestion]

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        messageId = c.lenient(AnyKey("message_id"), "")
        taskId = c.lenient(AnyKey("task_id"), "")
        line = c.lenient(AnyKey("line"), "")
        questions = c.lenient(AnyKey("questions"), [])
    }
}

struct Segment: Decodable, Hashable, Sendable {
    var id: String
    var subject: String
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        subject = c.lenient(AnyKey("subject"), "")
    }
}

/// A command an agent message asks the person to run (only its state is read here).
struct RunCommandState: Decodable, Hashable, Sendable {
    var id: String
    var state: String
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        state = c.lenient(AnyKey("state"), "")
    }
}

/// A message of a stream or a task (V3Message).
struct StreamMessage: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var threadId: String
    var sessionId: String
    /// agent | user.
    var author: String
    /// The agent's Markdown; for the person's message, what the agent reads.
    var body: String
    /// The person's own words (without composed answers).
    var words: String
    /// message | note | command | run_result | idle_nudge | continue | chief_digest | prompt_update | …
    var kind: String
    var createdAt: Date?
    var readAt: Date?
    var deliveredAt: Date?
    /// The person's message: sending | delivered | undelivered | waiting.
    var delivery: String
    var tasks: [TaskRef]
    var open: Int
    var decision: String
    var decisionTask: String
    var turnOf: [String]
    var answersFor: String
    var answers: [MessageAnswer]
    var answersTo: AnswersTo?
    var requests: [AgentRequest]
    var attachments: [MessageAttachment]
    var inlineImages: [MessageAttachment]
    var runCommands: [RunCommandState]
    var segment: Segment?
    /// Task view: other messages of the stream since the previous one about this task.
    var gap: Int
    /// chief | slack: who wrote it for the person.
    var via: String
    // Client-side only.
    /// Shown before the server has it (a stand-in).
    var pending = false
    /// The send failed: Retry.
    var failed = false

    var isAgent: Bool { author == "agent" }
    var isMine: Bool { author == "user" }
    /// The words to show (the person's own, else the body).
    var text: String { isMine && !words.isEmpty ? words : body }
    /// The task the message is in (parts.tsx msgTask): the one the agent decided on, else its first.
    var task: TaskRef? { tasks.first { $0.taskId == decisionTask } ?? tasks.first }

    /// minbox's own notes and commands (flatRows.ts isNote): they neither start nor continue a run.
    var isNote: Bool { ["command", "run_result", "idle_nudge", "chief_result", "chief_digest", "prompt_update", "continue"].contains(kind) }

    /// A message of minbox's own that is not a reply from the person (no avatar, an event row).
    var isMinboxNotice: Bool { isMine && !["", "message", "note"].contains(kind) }

    /// Whether a run_commands entry still waits on Allow / Deny.
    var commandsWaiting: Bool { runCommands.contains { $0.state == "pending" } }

    enum CodingKeys: String, CodingKey {
        case id, author, body, words, kind, delivery, tasks, open, decision, answers, requests, attachments, segment, gap, via
        case threadId = "thread_id", sessionId = "session_id", createdAt = "created_at", readAt = "read_at"
        case deliveredAt = "delivered_at", decisionTask = "decision_task", turnOf = "turn_of", answersFor = "answers_for"
        case answersTo = "answers_to", inlineImages = "inline_images", runCommands = "run_commands"
    }

    init(id: String, threadId: String = "", sessionId: String, author: String, body: String, words: String = "", kind: String = "message", createdAt: Date?, readAt: Date? = nil, deliveredAt: Date? = nil, delivery: String = "", tasks: [TaskRef] = [], open: Int = 0, decision: String = "", decisionTask: String = "", turnOf: [String] = [], answersFor: String = "", answers: [MessageAnswer] = [], requests: [AgentRequest] = [], attachments: [MessageAttachment] = [], inlineImages: [MessageAttachment] = [], gap: Int = 0, via: String = "", pending: Bool = false, failed: Bool = false) {
        self.id = id; self.threadId = threadId; self.sessionId = sessionId; self.author = author; self.body = body
        self.words = words; self.kind = kind; self.createdAt = createdAt; self.readAt = readAt; self.deliveredAt = deliveredAt
        self.delivery = delivery; self.tasks = tasks; self.open = open; self.decision = decision; self.decisionTask = decisionTask
        self.turnOf = turnOf; self.answersFor = answersFor; self.answers = answers; answersTo = nil; self.requests = requests
        self.attachments = attachments; self.inlineImages = inlineImages; runCommands = []; segment = nil; self.gap = gap
        self.via = via; self.pending = pending; self.failed = failed
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.lenient(.id, "")
        threadId = c.lenient(.threadId, "")
        sessionId = c.lenient(.sessionId, "")
        author = c.lenient(.author, "")
        body = c.lenient(.body, "")
        words = c.lenient(.words, "")
        kind = c.lenient(.kind, "")
        createdAt = c.lenientDate(.createdAt)
        readAt = c.lenientDate(.readAt)
        deliveredAt = c.lenientDate(.deliveredAt)
        delivery = c.lenient(.delivery, "")
        tasks = c.lenient(.tasks, [])
        open = c.lenient(.open, 0)
        decision = c.lenient(.decision, "")
        decisionTask = c.lenient(.decisionTask, "")
        turnOf = c.lenient(.turnOf, [])
        answersFor = c.lenient(.answersFor, "")
        answers = c.lenient(.answers, [])
        answersTo = c.lenient(.answersTo)
        requests = c.lenient(.requests, [])
        attachments = c.lenient(.attachments, [])
        inlineImages = c.lenient(.inlineImages, [])
        runCommands = c.lenient(.runCommands, [])
        segment = c.lenient(.segment)
        gap = c.lenient(.gap, 0)
        via = c.lenient(.via, "")
    }
}

/// A task line between a stream's messages (StreamEvents.tsx): created, a status change, a rename.
struct StreamTaskEvent: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var taskId: String
    var at: Date?
    /// created | status | title.
    var kind: String
    var title: String
    var taskKind: String
    var status: TaskStatus?
    var reopened: Bool
    var byYou: Bool
    var oldTitle: String

    init(id: String, taskId: String, at: Date?, kind: String, title: String, status: TaskStatus? = nil, reopened: Bool = false, byYou: Bool = false, oldTitle: String = "", taskKind: String = "") {
        self.id = id; self.taskId = taskId; self.at = at; self.kind = kind; self.title = title; self.status = status
        self.reopened = reopened; self.byYou = byYou; self.oldTitle = oldTitle; self.taskKind = taskKind
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        taskId = c.lenient(AnyKey("task_id"), "")
        at = c.lenientDate(AnyKey("at"))
        kind = c.lenient(AnyKey("kind"), "")
        title = c.lenient(AnyKey("title"), "")
        taskKind = c.lenient(AnyKey("task_kind"), "")
        status = c.lenient(AnyKey("status"))
        reopened = c.lenient(AnyKey("reopened"), false)
        byYou = c.lenient(AnyKey("by_you"), false)
        oldTitle = c.lenient(AnyKey("old_title"), "")
    }
}

/// GET /api/v3/sessions/{id}/stream.
struct StreamPage: Decodable, Hashable, Sendable {
    var messages: [StreamMessage]
    var hasMore: Bool
    var streamThreadId: String
    var taskEvents: [StreamTaskEvent]
    var requests: [AgentRequest]

    init(messages: [StreamMessage] = [], hasMore: Bool = false, streamThreadId: String = "", taskEvents: [StreamTaskEvent] = [], requests: [AgentRequest] = []) {
        self.messages = messages; self.hasMore = hasMore; self.streamThreadId = streamThreadId; self.taskEvents = taskEvents; self.requests = requests
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        messages = c.lenient(AnyKey("messages"), [])
        hasMore = c.lenient(AnyKey("has_more"), false)
        streamThreadId = c.lenient(AnyKey("stream_thread_id"), "")
        taskEvents = c.lenient(AnyKey("task_events"), [])
        requests = c.lenient(AnyKey("requests"), [])
    }
}

/// A task's timeline event (TaskView: hand-offs, runs and renames are shown).
struct TaskEvent: Decodable, Identifiable, Hashable, Sendable {
    var id: String
    var taskId: String
    var at: Date?
    var kind: String
    var text: String

    init(id: String, taskId: String, at: Date?, kind: String, text: String) {
        self.id = id; self.taskId = taskId; self.at = at; self.kind = kind; self.text = text
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        id = c.lenient(AnyKey("id"), "")
        taskId = c.lenient(AnyKey("task_id"), "")
        at = c.lenientDate(AnyKey("at"))
        kind = c.lenient(AnyKey("kind"), "")
        text = c.lenient(AnyKey("text"), "")
    }

    /// parts.tsx shownEvent: a hand-off, a run starting, pausing or ending, a rename.
    var isShown: Bool { kind == "handoff" || kind == "auto" || kind == "title" }
}

/// GET /api/v3/tasks/{id}.
struct TaskDetail: Decodable, Hashable, Sendable {
    var task: BoardTask
    var messages: [StreamMessage]
    var events: [TaskEvent]
    var requests: [AgentRequest]

    init(task: BoardTask, messages: [StreamMessage] = [], events: [TaskEvent] = [], requests: [AgentRequest] = []) {
        self.task = task; self.messages = messages; self.events = events; self.requests = requests
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        task = c.lenient(AnyKey("task"), BoardTask(id: "", title: ""))
        messages = c.lenient(AnyKey("messages"), [])
        events = c.lenient(AnyKey("events"), [])
        requests = c.lenient(AnyKey("requests"), [])
    }
}

/// GET /api/v3/catchup: a stream's or a task's Catch up bullets.
struct CatchupState: Decodable, Hashable, Sendable {
    var bullets: [String]
    /// fresh | stale | generating | unavailable | error.
    var status: String
    var error: String
    var updatedAt: Date?

    init(bullets: [String] = [], status: String = "fresh", error: String = "", updatedAt: Date? = nil) {
        self.bullets = bullets; self.status = status; self.error = error; self.updatedAt = updatedAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        bullets = c.lenient(AnyKey("bullets"), [])
        status = c.lenient(AnyKey("status"), "")
        error = c.lenient(AnyKey("error"), "")
        updatedAt = c.lenientDate(AnyKey("updated_at"))
    }
}

enum CatchupTarget: Hashable, Sendable {
    case session(String)
    case task(String)

    var id: String {
        switch self {
        case .session(let s), .task(let s): s
        }
    }

    var query: [String: String] {
        switch self {
        case .session(let s): ["session": s]
        case .task(let t): ["task": t]
        }
    }
}

/// The reply help's questions (api-contract.md "Reply suggestions").
struct ReplyQuestion: Decodable, Hashable, Sendable, Identifiable {
    struct Option: Decodable, Hashable, Sendable {
        var label: String
        var description: String
        init(label: String, description: String = "") { self.label = label; self.description = description }
        init(from decoder: Decoder) throws {
            if let s = try? decoder.singleValueContainer().decode(String.self) {
                label = s; description = ""; return
            }
            let c = try decoder.container(keyedBy: AnyKey.self)
            label = c.lenient(AnyKey("label"), "")
            description = c.lenient(AnyKey("description"), "")
        }
    }

    var question: String
    /// single | multi.
    var kind: String
    var options: [Option]
    var id: String { question }
    var multi: Bool { kind == "multi" }

    init(question: String, kind: String = "single", options: [Option] = []) {
        self.question = question; self.kind = kind; self.options = options
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        question = c.lenient(AnyKey("question"), "")
        kind = c.lenient(AnyKey("kind"), "single")
        options = c.lenient(AnyKey("options"), [])
    }
}

struct SuggestResult: Decodable, Hashable, Sendable {
    var questions: [ReplyQuestion]
    var reason: String
    init(questions: [ReplyQuestion] = [], reason: String = "") { self.questions = questions; self.reason = reason }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        questions = c.lenient(AnyKey("questions"), [])
        reason = c.lenient(AnyKey("reason"), "")
    }
}

/// POST /api/uploads: a file waiting to go with a message.
struct UploadedFile: Decodable, Hashable, Sendable {
    var uploadId: String
    var name: String
    var size: Int
    init(uploadId: String, name: String, size: Int = 0) { self.uploadId = uploadId; self.name = name; self.size = size }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        let u: UploadInner? = c.lenient(AnyKey("upload"))
        uploadId = u?.uploadId ?? c.lenient(AnyKey("upload_id"), "")
        name = u?.name ?? c.lenient(AnyKey("name"), "")
        size = u?.size ?? c.lenient(AnyKey("size"), 0)
    }
    private struct UploadInner: Decodable {
        var uploadId: String, name: String, size: Int
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: AnyKey.self)
            uploadId = c.lenient(AnyKey("upload_id"), "")
            name = c.lenient(AnyKey("name"), "")
            size = c.lenient(AnyKey("size"), 0)
        }
    }
}

/// What a send carries besides the words.
struct Outgoing: Sendable, Hashable {
    var words: String
    var taskId: String = ""
    var uploads: [String] = []
    /// The viewer's comments on files (sent with the reply; api-contract.md "Annotations in a reply").
    var annotations: [Annotation] = []
}

/// The task fields the person changes (PATCH /api/v3/tasks/{id}).
struct TaskPatch: Encodable, Sendable {
    var title: String?
    var status: TaskStatus?
    var steps: [Step]?
    var criteria: [Step]?

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: AnyKey.self)
        if let title { try c.encode(title, forKey: AnyKey("title")) }
        if let status { try c.encode(status.rawValue, forKey: AnyKey("status")) }
        if let steps { try c.encode(steps, forKey: AnyKey("steps")) }
        if let criteria { try c.encode(criteria, forKey: AnyKey("criteria")) }
    }
}

/// Where a linked id leads (GET /api/v3/messages|requests/{id}/locate).
struct Located: Decodable, Hashable, Sendable {
    var sessionId: String
    var taskId: String
    var messageId: String
    init(sessionId: String = "", taskId: String = "", messageId: String = "") { self.sessionId = sessionId; self.taskId = taskId; self.messageId = messageId }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: AnyKey.self)
        sessionId = c.lenient(AnyKey("session_id"), "")
        taskId = c.lenient(AnyKey("task_id"), "")
        messageId = c.lenient(AnyKey("message_id"), "")
    }
}
