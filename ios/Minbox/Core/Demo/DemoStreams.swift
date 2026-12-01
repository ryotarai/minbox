import Foundation

// The demo agents' streams: a day of conversation for api-server (older pages to load, every kind of
// Markdown block, a file, a report, the requests' back-references), and shorter ones for web-ui and docs.

enum DemoStreams {
    static func make(now: Date, tasks: [BoardTask]) -> [String: [StreamMessage]] {
        func ago(_ m: Double) -> Date { now.addingTimeInterval(-m * 60) }
        func ref(_ id: String, _ source: String = "agent") -> [TaskRef] {
            guard let t = tasks.first(where: { $0.id == id }) else { return [] }
            return [TaskRef(taskId: t.id, title: t.title, status: t.status, source: source)]
        }
        func agent(_ id: String, _ s: String, _ at: Double, _ task: String, _ body: String, read: Bool = true, atts: [MessageAttachment] = []) -> StreamMessage {
            StreamMessage(id: id, sessionId: s, author: "agent", body: body, createdAt: ago(at), readAt: read ? ago(at - 0.5) : nil, tasks: ref(task), attachments: atts)
        }
        func me(_ id: String, _ s: String, _ at: Double, _ task: String, _ words: String, delivery: String = "delivered") -> StreamMessage {
            StreamMessage(id: id, sessionId: s, author: "user", body: words, words: words, createdAt: ago(at), delivery: delivery, tasks: ref(task, "person"))
        }

        var api: [StreamMessage] = []
        // Yesterday: an older page (the stream shows "show earlier messages" above the newest 40).
        for i in 0..<24 {
            let at = 26 * 60 - Double(i) * 6
            api.append(me(String(format: "msg_old%03da", i), "ses_api", at, "tsk_backoff", i == 0 ? "Can you look at the webhook queue's retries? They hammer the endpoint when it is down." : "Next one: step \(i)."))
            api.append(agent(String(format: "msg_old%03db", i), "ses_api", at - 2, "tsk_backoff", i == 0 ? "Looking. The queue retries at once, forever. I'll add a **backoff**." : "Done with step \(i); the queue's tests still pass."))
        }
        api += [
            me("msg_a1", "ses_api", 95, "tsk_backoff", "Let's do exponential with jitter, capped at a minute."),
            agent("msg_a2", "ses_api", 92, "tsk_backoff", """
            ## Backoff plan

            The delay doubles from **250 ms** and is capped at `60s`, with full jitter:

            ```go
            func backoff(attempt int) time.Duration {
                d := base << attempt // 250ms, 500ms, 1s, …
                if d > maxDelay || d <= 0 {
                    d = maxDelay
                }
                return time.Duration(rand.Int63n(int64(d)))
            }
            ```

            | Attempt | Delay (max) | Total wait (max) |
            | ---: | ---: | ---: |
            | 1 | 250 ms | 250 ms |
            | 4 | 2 s | 3.75 s |
            | 8 | 32 s | 63.75 s |
            | 9+ | 60 s | +60 s each |

            - Retries stop after **12** attempts; the message goes to the dead-letter table.
            - A `Retry-After` header wins over the computed delay.
              - capped at the same minute
            """),
            me("msg_a3", "ses_api", 60, "tsk_backoff", "Looks right. Ship it with the tests."),
            agent("msg_3", "ses_api", 3, "tsk_backoff", """
            The backoff is in `internal/queue/backoff.go`. Running the queue's tests next.

            > The flaky `TestDrain` is unrelated: it fails on main too.
            """, atts: DemoFiles.attachments(at: ago(3))),
            me("msg_a4", "ses_api", 30, "tsk_login", "Users on Safari get stuck in a login loop after the OAuth redirect. Can you look?"),
            agent("msg_a5", "ses_api", 12, "tsk_login", """
            **Changed**: nothing yet; reproduced it.
            **Where**: Safari 18.2, macOS and iOS.
            **Check**: sign in with Google on Safari: the callback sets the cookie, the next page has none.
            """),
            agent("msg_1", "ses_api", 4, "tsk_login", """
            Safari drops the session cookie on the cross-site OAuth redirect because it is `SameSite=Strict`, so the app sends you back to sign in.

            1. **Lax** fixes the loop: top-level navigations carry the cookie.
            2. **Strict** stays the safest but breaks the redirect (and links from email).

            See [the WebKit note](https://webkit.org/blog/) for the details.
            """, read: false),
        ]

        let web: [StreamMessage] = [
            me("msg_w1", "ses_web", 70, "tsk_settings", "The devices screen needs rename and revoke."),
            agent("msg_w2", "ses_web", 50, "tsk_settings", "List and revoke are done.\n\n- [x] List devices\n- [x] Revoke\n- [ ] Rename"),
            agent("msg_2", "ses_web", 8, "tsk_settings", "Rename needs a `name` column first. I asked you to approve the migration."),
            agent("msg_logs", "ses_web", 50.5, "tsk_logs", "Rotated the client log at **5 MB**; the old file is kept as `.1`."),
        ].sorted { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }

        let docs: [StreamMessage] = [
            me("msg_d1", "ses_docs", 40, "tsk_notes", "Draft the 1.4 release notes from the merged PRs."),
            agent("msg_4", "ses_docs", 10, "tsk_notes", "I have the merged PRs. Which sections should go in?"),
            agent("msg_5", "ses_docs", 14, "tsk_notes", "I need the release token to publish the draft."),
            agent("msg_d2", "ses_docs", 20, "tsk_staging", "When is staging free this week?"),
            // Chief wrote this one for the person ("via Chief").
            StreamMessage(id: "msg_d3", sessionId: "ses_docs", author: "user", body: "CI run #8812 is still running; hold the release notes until it is green.",
                          words: "CI run #8812 is still running; hold the release notes until it is green.", createdAt: ago(24), delivery: "delivered",
                          tasks: ref("tsk_deploy", "person"), via: "chief"),
        ].sorted { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }

        // Chief's stream: the person asks, Chief reads first and answers; an old digest and minbox's notes.
        let chiefTasks = [
            TaskRef(taskId: "tsk_chief_triage", title: "Clear what waits on me", status: .working, source: "agent"),
            TaskRef(taskId: "tsk_chief_watch", title: "Watch the staging deploy", status: .working, source: "agent"),
        ]
        func chief(_ id: String, _ at: Double, _ t: Int, _ body: String, read: Bool = true) -> StreamMessage {
            StreamMessage(id: id, sessionId: "ses_chief", author: "agent", body: body, createdAt: ago(at), readAt: read ? ago(at - 0.5) : nil, tasks: [chiefTasks[t]])
        }
        func person(_ id: String, _ at: Double, _ t: Int, _ words: String) -> StreamMessage {
            StreamMessage(id: id, sessionId: "ses_chief", author: "user", body: words, words: words, createdAt: ago(at), delivery: "delivered", tasks: [chiefTasks[t]])
        }
        let chiefStream: [StreamMessage] = [
            StreamMessage(id: "msg_c0", sessionId: "ses_chief", author: "user", body: "minbox digest: 3 events\n- tsk_logs done (web-ui)\n- tsk_login needs you (api-server)\n- tsk_settings needs you (web-ui)", kind: "chief_digest", createdAt: ago(300), delivery: "delivered"),
            person("msg_c1", 30, 1, "Watch the staging deploy and tell docs to hold the release notes until it is green."),
            chief("msg_c2", 24, 1, "Read just now: **CI run #8812** is still running. I told docs to hold the release notes until it is green, and I'll check again when you ask."),
            person("msg_c3", 7, 0, "What waits on me? Handle the easy ones."),
            chief("msg_c4", 5, 0, """
            Five requests wait on you. I proposed answers for two; nothing happens until you approve them on their cards:

            - **Which sections go in the release notes?** (docs): Breaking changes, New features, Fixes
            - **Run the queue's tests?** (api-server): Allow

            The SameSite question and the schema change are yours to decide, and only you can add the release token.
            """, read: false),
            StreamMessage(id: "msg_c5", sessionId: "ses_chief", author: "user", body: "minbox: your proposal on “Run the queue's tests?” waits on the person", kind: "chief_result", createdAt: ago(1), delivery: "delivered"),
        ]

        api.sort { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }
        return ["ses_api": api, "ses_web": web, "ses_docs": docs, "ses_chief": chiefStream]
    }
}
