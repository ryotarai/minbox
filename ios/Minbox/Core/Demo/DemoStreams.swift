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
            """, atts: [MessageAttachment(id: "att_diff", name: "backoff.go.diff", type: "code", kind: "file", size: 4210)]),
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
        ].sorted { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }

        api.sort { ($0.createdAt ?? .distantPast) < ($1.createdAt ?? .distantPast) }
        return ["ses_api": api, "ses_web": web, "ses_docs": docs]
    }
}
