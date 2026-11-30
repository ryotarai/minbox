import XCTest
@testable import minbox

/// Phase 2's rules: Markdown blocks and ids, the stream's layout, sticking to the bottom, the read
/// rule, the Actions pager, the answer dock, the reply help, checklist ticks.
final class MarkdownTests: XCTestCase {
    func testBlocks() {
        let md = """
        ## Plan

        The delay **doubles**.

        ```go
        func f() {
            return
        }
        ```

        | A | B |
        | ---: | :---: |
        | 1 | 2 |
        | 3 |

        - one
          - nested
        - [x] done item
        1. first
        2. second

        > quoted *text*

        ---
        ![shot](img/a.png)
        """
        let b = Markdown.parse(md)
        XCTAssertEqual(b[0], .heading(level: 2, text: "Plan"))
        XCTAssertEqual(b[1], .paragraph("The delay **doubles**."))
        XCTAssertEqual(b[2], .code(language: "go", text: "func f() {\n    return\n}"))
        XCTAssertEqual(b[3], .table(header: ["A", "B"], alignments: [.trailing, .center], rows: [["1", "2"], ["3", ""]]))
        guard case .list(false, _, let items) = b[4] else { return XCTFail("\(b[4])") }
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].text, "one")
        XCTAssertEqual(items[0].children, [.list(ordered: false, start: 1, items: [MDListItem(text: "nested", checked: nil)])])
        XCTAssertEqual(items[1].checked, true)
        XCTAssertEqual(items[1].text, "done item")
        XCTAssertEqual(b[5], .list(ordered: true, start: 1, items: [MDListItem(text: "first", checked: nil), MDListItem(text: "second", checked: nil)]))
        XCTAssertEqual(b[6], .quote([.paragraph("quoted *text*")]))
        XCTAssertEqual(b[7], .rule)
        XCTAssertEqual(b[8], .image(alt: "shot", source: "img/a.png"))
    }

    func testQuestionBlocksAreLeftOut() {
        let b = Markdown.parse("Before\n\n:::question\nWhich one?\n- [ ] A\n:::\n\nAfter")
        XCTAssertEqual(b, [.paragraph("Before"), .paragraph("After")])
    }

    func testUnclosedFenceKeepsTheRest() {
        XCTAssertEqual(Markdown.parse("```\nx\ny"), [.code(language: "", text: "x\ny")])
    }

    func testRuleIsNotAList() {
        XCTAssertEqual(Markdown.parse("* * *"), [.rule])
    }

    func testIdsBecomeLinks() {
        let tsk = "tsk_0123456789abcdef0123"
        let msg = "msg_aaaaaaaaaaaaaaaaaaaa"
        let s = InlineMarkdown.linkify("See \(tsk) and `\(msg)` but not `x \(msg)` nor tsk_short.", label: { id, _ in id == tsk ? "Fix [login]" : nil })
        XCTAssertTrue(s.contains("[Fix \\[login\\]](minbox-ref://tsk/\(tsk))"), s)
        XCTAssertTrue(s.contains("[メッセージ](minbox-ref://msg/\(msg))"), s)
        XCTAssertTrue(s.contains("`x \(msg)`"), "an id inside longer code stays as it is: \(s)")
        XCTAssertTrue(s.contains("tsk_short"))
        XCTAssertEqual(InlineMarkdown.ref(URL(string: "minbox-ref://tsk/\(tsk)")!)?.id, tsk)
        XCTAssertNil(InlineMarkdown.ref(URL(string: "minbox-ref://tsk/msg_aaaaaaaaaaaaaaaaaaaa")!))
        XCTAssertNil(InlineMarkdown.ref(URL(string: "https://example.com")!))
    }

    func testIdsInsideLinksStay() {
        let s = InlineMarkdown.linkify("[x](https://a.dev/tsk_0123456789abcdef0123)", label: { _, _ in nil })
        XCTAssertEqual(s, "[x](https://a.dev/tsk_0123456789abcdef0123)")
    }

    func testBareURLs() {
        XCTAssertEqual(InlineMarkdown.linkify("go to https://example.com/a.", label: { _, _ in nil }), "go to <https://example.com/a>.")
    }

    func testLabelIsCleanedAndCut() {
        XCTAssertEqual(InlineMarkdown.label("a\u{200B}b   c"), "ab c")
        XCTAssertEqual(InlineMarkdown.label(String(repeating: "x", count: 50)).count, 40)
    }

    func testReport() {
        let r = splitReport("Intro\n**Changed**: a\n**Where**: b")
        XCTAssertEqual(r?.before, "Intro")
        XCTAssertEqual(r?.report, "**Changed**: a\n**Where**: b")
        XCTAssertNil(splitReport("**Changed**: a only"))
    }
}

final class StreamLayoutTests: XCTestCase {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    func msg(_ id: String, _ author: String, _ min: Double, task: String? = "tsk_a", kind: String = "message", words: String = "hi") -> StreamMessage {
        StreamMessage(id: id, sessionId: "ses_1", author: author, body: words, words: author == "user" ? words : "", kind: kind, createdAt: t0.addingTimeInterval(min * 60), readAt: t0, tasks: task.map { [TaskRef(taskId: $0, title: $0)] } ?? [])
    }

    func rows(_ items: [StreamItem]) -> [MessageRow] {
        items.compactMap { if case .message(let r) = $0 { return r } else { return nil } }
    }

    func testRunsChipsAndDays() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let list = [
            msg("1", "agent", 0), msg("2", "agent", 3), msg("3", "agent", 20),
            msg("4", "agent", 21, task: "tsk_b"), msg("5", "user", 22, task: "tsk_b"),
            msg("6", "agent", 60 * 24, task: "tsk_b"),
        ]
        let items = StreamLayout.build(messages: list, calendar: cal)
        let r = rows(items)
        XCTAssertEqual(r.map(\.group), [false, true, false, false, false, false], "a run: same sender, same task, within 10 minutes")
        XCTAssertEqual(r.map(\.chip), [true, false, false, true, false, true], "the chip shows when the task changes and after a new day")
        XCTAssertEqual(items.filter { if case .day = $0 { return true } else { return false } }.count, 2)
        XCTAssertTrue(r[4].latest)
    }

    func testNotesDoNotBreakTheTask() {
        let list = [msg("1", "agent", 0), msg("2", "user", 1, task: nil, kind: "run_result"), msg("3", "agent", 2)]
        let r = rows(StreamLayout.build(messages: list))
        XCTAssertFalse(r[2].chip, "a note does not change the task chip")
        XCTAssertFalse(r[2].group, "but it ends the run")
    }

    func testEventsAndNewRule() {
        let list = [msg("1", "agent", 0), msg("2", "agent", 10)]
        let ev = StreamTaskEvent(id: "e", taskId: "tsk_a", at: t0.addingTimeInterval(5 * 60), kind: "status", title: "A", status: .done)
        let items = StreamLayout.build(messages: list, streamEvents: [ev], firstNew: "2")
        let ids = items.map(\.id)
        XCTAssertEqual(Array(ids.drop { $0.hasPrefix("d-") }), ["1", "se-e", "n-2", "2"])
        // Same instant: before an agent's message, after the person's.
        let same = StreamLayout.groupEvents([msg("u", "user", 5), msg("a", "agent", 5)], [ev])
        XCTAssertEqual(same.before["a"]?.first?.id, "e")
    }

    func testReactions() {
        var list = [msg("1", "agent", 0), msg("2", "user", 1, words: "👍 Looks good"), msg("3", "agent", 2, task: "tsk_b")]
        let rx = Reactions(list, statusOf: { $0 == "tsk_a" ? .done : .working })
        XCTAssertEqual(rx.thumbs(0), 1)
        XCTAssertTrue(rx.done(list[0]))
        XCTAssertFalse(rx.done(list[2]))
        list[2].open = 1
        XCTAssertTrue(Reactions.waits(list[2]))
    }

    func testFirstNew() {
        var list = [msg("1", "agent", 0), msg("2", "agent", 1), msg("3", "agent", 2)]
        list[1].readAt = nil
        list[2].readAt = nil
        XCTAssertEqual(StreamLayout.firstNew(list), "2")
    }
}

final class FollowAndReadTests: XCTestCase {
    let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    func m(_ id: String, _ author: String, _ s: Double, read: Bool = false) -> StreamMessage {
        StreamMessage(id: id, sessionId: "s", author: author, body: "x", createdAt: t0.addingTimeInterval(s), readAt: read ? t0 : nil)
    }

    func testFirstLoadLandsAtTheBottom() {
        var f = FollowState()
        XCTAssertTrue(f.arrived([m("1", "agent", 0)]))
    }

    func testFollowsWhileAtTheBottom() {
        var f = FollowState()
        _ = f.arrived([m("1", "agent", 0)])
        f.scrolled(distanceFromBottom: 20)
        XCTAssertTrue(f.arrived([m("1", "agent", 0), m("2", "agent", 1)]))
        XCTAssertEqual(f.unseen, 0)
    }

    func testScrolledUpCountsInsteadOfMoving() {
        var f = FollowState()
        _ = f.arrived([m("1", "agent", 0)])
        f.scrolled(distanceFromBottom: 400)
        XCTAssertFalse(f.arrived([m("1", "agent", 0), m("2", "agent", 1), m("3", "agent", 2)]))
        XCTAssertEqual(f.unseen, 2)
        XCTAssertEqual(f.pillLabel, "2 new messages")
        // The person's own message follows anyway (they just sent it).
        XCTAssertTrue(f.arrived([m("1", "agent", 0), m("2", "agent", 1), m("3", "agent", 2), m("4", "user", 3)]))
        // Back at the bottom: the pill goes.
        f.scrolled(distanceFromBottom: 0)
        XCTAssertEqual(f.unseen, 0)
    }

    func testOlderPagesAreNotNew() {
        var f = FollowState()
        _ = f.arrived([m("5", "agent", 50)])
        f.scrolled(distanceFromBottom: 900)
        XCTAssertFalse(f.arrived([m("1", "agent", 0), m("5", "agent", 50)]), "older messages put above are not new")
        XCTAssertEqual(f.unseen, 0)
    }

    func testDismissKeepsPosition() {
        var f = FollowState()
        _ = f.arrived([m("1", "agent", 0)])
        f.scrolled(distanceFromBottom: 300)
        _ = f.arrived([m("1", "agent", 0), m("2", "agent", 1)])
        f.dismiss()
        XCTAssertEqual(f.unseen, 0)
        XCTAssertFalse(f.atBottom)
    }

    func testReadOnlyWhenVisibleAndActive() {
        var r = ReadMarker()
        var pending = m("p", "agent", 3)
        pending.pending = true
        let list = [m("1", "agent", 0), m("2", "agent", 1, read: true), m("3", "user", 2), pending]
        let all: Set<String> = ["1", "2", "3", "p"]
        XCTAssertEqual(r.due(list, visible: false, active: true, onScreen: all, drawn: all), [], "a prefetched or hidden view marks nothing")
        XCTAssertEqual(r.due(list, visible: true, active: false, onScreen: all, drawn: all), [], "the app in the background marks nothing")
        XCTAssertEqual(r.due(list, visible: true, active: true, onScreen: nil), [], "nothing before the list says what is on screen")
        XCTAssertEqual(r.due(list, visible: true, active: true, onScreen: all, drawn: all), ["1"])
        r.commit(["1"])
        XCTAssertEqual(r.due(list, visible: true, active: true, onScreen: all, drawn: all), [], "once each")
        r.rollback(["1"])
        XCTAssertEqual(r.due(list, visible: true, active: true, onScreen: all, drawn: all), ["1"], "a failed mark is tried again")
    }

    func testReadsOnlyTheRowsOnScreen() {
        let r = ReadMarker()
        let list = [m("1", "agent", 0), m("2", "agent", 1), m("3", "agent", 2)]
        let drawn: Set<String> = ["1", "2", "3"]
        // Landing at "New" (2) reads what shows there; 3 below stays unread until scrolled to.
        XCTAssertEqual(r.due(list, visible: true, active: true, onScreen: ["2"], drawn: drawn), ["2"])
        XCTAssertEqual(r.due(list, visible: true, active: true, onScreen: [], drawn: drawn), [])
        // A message the view draws no row for goes with the view.
        XCTAssertEqual(r.due(list, visible: true, active: true, onScreen: ["2"], drawn: ["2", "3"]), ["1", "2"])
    }
}

final class PagerAndDockTests: XCTestCase {
    func req(_ id: String, session: String = "ses_1", task: String = "tsk_1") -> AgentRequest {
        AgentRequest(id: id, kind: .question, taskId: task, sessionId: session, title: id)
    }

    func testPagerOpensOnTheOldestAndDoesNotWrap() {
        var p = PagerState()
        let list = [req("a"), req("b"), req("c")]
        p.sync(list, answeredHere: [])
        XCTAssertEqual(p.shown(in: list)?.id, "a")
        XCTAssertEqual(p.position(in: list), "1 of 3")
        XCTAssertTrue(p.atFirst(in: list))
        p.go(-1, in: list)
        XCTAssertEqual(p.shown(in: list)?.id, "a", "no wrap")
        p.go(5, in: list)
        XCTAssertEqual(p.shown(in: list)?.id, "c")
        XCTAssertTrue(p.atLast(in: list))
    }

    func testNewRequestsJoinTheEndWithoutMoving() {
        var p = PagerState()
        var list = [req("a"), req("b")]
        p.sync(list, answeredHere: [])
        p.go(1, in: list)
        list.append(req("c"))
        p.sync(list, answeredHere: [])
        XCTAssertEqual(p.shown(in: list)?.id, "b")
        XCTAssertEqual(p.position(in: list), "2 of 3")
    }

    func testAnsweredHereAdvancesQuietly() {
        var p = PagerState()
        var list = [req("a"), req("b"), req("c")]
        p.sync(list, answeredHere: [])
        p.go(1, in: list)
        list.remove(at: 1)
        XCTAssertFalse(p.sync(list, answeredHere: ["b"]))
        XCTAssertEqual(p.shown(in: list)?.id, "c", "the one after it")
        XCTAssertFalse(p.gone)
    }

    func testClosedElsewhereSaysSo() {
        var p = PagerState()
        var list = [req("a"), req("b")]
        p.sync(list, answeredHere: [])
        p.go(1, in: list)
        list.removeLast()
        XCTAssertTrue(p.sync(list, answeredHere: []))
        XCTAssertTrue(p.gone)
        XCTAssertEqual(p.shown(in: list)?.id, "a", "the one before it when it was the last")
        list.removeAll()
        p.sync(list, answeredHere: [])
        XCTAssertNil(p.shown(in: list))
    }

    func testDock() {
        var d = DockState()
        let list = [req("x", session: "ses_2", task: "tsk_2"), req("a"), req("b"), req("y", session: "ses_3", task: "tsk_3")]
        let mine: (AgentRequest) -> Bool = { $0.sessionId == "ses_1" }
        var v = d.view(list, mine: mine)
        XCTAssertEqual(v?.request.id, "a")
        XCTAssertEqual(v?.count, "1 of 2 here · 2 more elsewhere")
        d.nextHere(list, mine: mine)
        XCTAssertEqual(d.view(list, mine: mine)?.request.id, "b")
        d.nextHere(list, mine: mine)
        XCTAssertEqual(d.view(list, mine: mine)?.request.id, "a", "Next wraps among the ones here")
        // Everything here answered: nothing until one was answered here, then Next from elsewhere.
        let rest = [list[0], list[3]]
        XCTAssertNil(d.view(rest, mine: mine))
        d.answered()
        v = d.view(rest, mine: mine)
        XCTAssertEqual(v?.request.id, "x")
        XCTAssertEqual(v?.isNext, true)
        XCTAssertEqual(v?.elsewhere, 1)
        d.skip("x")
        XCTAssertEqual(d.view(rest, mine: mine)?.request.id, "y")
        d.skip("y")
        XCTAssertNil(d.view(rest, mine: mine))
    }
}

final class ReplyHelpAndChecklistTests: XCTestCase {
    func testCompose() {
        let qs = [
            ReplyQuestion(question: "Flag?", options: [.init(label: "Yes"), .init(label: "No")]),
            ReplyQuestion(question: "Queues?", kind: "multi", options: [.init(label: "A"), .init(label: "B"), .init(label: "C")]),
            ReplyQuestion(question: "Name?"),
            ReplyQuestion(question: "Skipped?", options: [.init(label: "Z")]),
        ]
        let answers: [String: ReplyHelpAnswer] = [
            "Flag?": ReplyHelpAnswer(picked: ["Yes"]),
            "Queues?": ReplyHelpAnswer(picked: ["C", "A"], other: true, text: "D\nmore"),
            "Name?": ReplyHelpAnswer(text: "minbox"),
        ]
        let help = ReplyHelp.compose(qs, answers)
        XCTAssertEqual(help, "Q: Flag? → A: Yes\nQ: Queues? → A: A, C, D more\nQ: Name? → A: minbox")
        XCTAssertEqual(ReplyHelp.with(help, words: " ok "), help + "\n\nok")
        XCTAssertEqual(ReplyHelp.with("", words: " ok "), "ok")
        XCTAssertEqual(ReplyHelp.with(help, words: ""), help)
    }

    func testWanted() {
        let a = StreamMessage(id: "1", sessionId: "s", author: "agent", body: "x", createdAt: .now)
        var q = a
        q.open = 1
        let u = StreamMessage(id: "2", sessionId: "s", author: "user", body: "y", createdAt: .now)
        let nudge = StreamMessage(id: "3", sessionId: "s", author: "user", body: "z", kind: "idle_nudge", createdAt: .now)
        XCTAssertEqual(ReplyHelp.wanted([a], ended: false)?.id, "1")
        XCTAssertEqual(ReplyHelp.wanted([a, nudge], ended: false)?.id, "1", "minbox's own messages do not count")
        XCTAssertNil(ReplyHelp.wanted([a, u], ended: false), "the person spoke last")
        XCTAssertNil(ReplyHelp.wanted([q], ended: false), "a question is open")
        XCTAssertNil(ReplyHelp.wanted([a], ended: true))
    }

    func testToggled() {
        let steps = [Step(text: "a"), Step(text: "b", steps: [Step(text: "b1", done: true), Step(text: "b2")])]
        let t1 = steps.toggled([0])
        XCTAssertTrue(t1[0].done)
        let t2 = steps.toggled([1, 1])
        XCTAssertTrue(t2[1].steps[1].done)
        XCTAssertTrue(t2[1].done, "a parent is done when its sub-steps are")
        XCTAssertFalse(t2.toggled([1, 0])[1].done)
    }

    func testProgress() {
        let t = BoardTask(id: "t", title: "t", steps: [Step(text: "a", done: true), Step(text: "b", steps: [Step(text: "b1"), Step(text: "b2", done: true)])])
        XCTAssertEqual(TaskState.progressOf(t)?.done, 2)
        XCTAssertEqual(TaskState.progressOf(t)?.all, 3)
        XCTAssertEqual(TaskState.progressText(done: 1, all: 1, goal: true), "1 of 1 criterion")
        XCTAssertEqual(TaskState.progressText(done: 2, all: 3, goal: false), "2 of 3 steps")
        XCTAssertNil(TaskState.progressOf(BoardTask(id: "x", title: "x")))
    }

    func testOutcomeAndCounts() {
        var r = AgentRequest(id: "r", kind: .command, title: "run", status: .answered)
        r.run = RequestRun(state: "done", exitCode: 2)
        XCTAssertEqual(r.outcome, "exit 2")
        r.run = RequestRun(state: "denied")
        XCTAssertEqual(r.outcome, "denied")
        var q = AgentRequest(id: "q", kind: .question, title: "q", status: .answered)
        q.answer = MessageAnswer(key: "k", selected: ["Lax"])
        XCTAssertEqual(q.outcome, "Lax")
        XCTAssertEqual(requestCounts([q, q, r]), "2 questions, 1 command")
    }

    func testStreamDecoding() throws {
        let json = """
        {"messages":[{"id":"msg_1","thread_id":"thr","session_id":"ses","author":"agent","body":"hi","kind":"","created_at":"2026-12-01T10:00:00.123456789+09:00","read_at":null,
          "tasks":[{"task_id":"tsk_1","title":"T","status":"needs_you","source":"agent"}],"open":1,
          "requests":[{"id":"req_1","kind":"question","title":"Q","status":"answered","answer":{"key":"k","selected":["A"]}}],
          "attachments":[{"id":"att_1","name":"a.png","type":"image","size":2048}]}],
         "has_more":true,"stream_thread_id":"thr","task_events":[{"id":"e","task_id":"tsk_1","at":"2026-12-01T10:00:00Z","kind":"status","title":"T","status":"done"}]}
        """
        let p = try JSONDecoder().decode(StreamPage.self, from: Data(json.utf8))
        XCTAssertTrue(p.hasMore)
        XCTAssertEqual(p.messages[0].task?.status, .needsYou)
        XCTAssertEqual(p.messages[0].requests[0].outcome, "A")
        XCTAssertEqual(p.messages[0].attachments[0].symbol, "photo")
        XCTAssertNotNil(p.messages[0].createdAt)
        XCTAssertEqual(p.taskEvents[0].status, .done)
        let up = try JSONDecoder().decode(UploadedFile.self, from: Data(#"{"upload":{"upload_id":"u1","name":"a.png","size":3}}"#.utf8))
        XCTAssertEqual(up.uploadId, "u1")
    }
}

@MainActor
final class ConversationModelTests: XCTestCase {
    func testSendShowsAStandInAndRetriesOnFailure() async {
        let svc = MockService()
        svc.postError = APIError.transport("offline")
        let store = AppStore(service: svc, serverLabel: "t")
        let model = StreamModel(sessionId: "ses_1", store: store)
        await model.load()
        let ok = await model.send(Outgoing(words: "hello"))
        XCTAssertFalse(ok)
        XCTAssertEqual(model.shown.last?.failed, true)
        XCTAssertEqual(model.shown.last?.text, "hello")
        store.errorMessage = nil
        svc.postError = nil
        svc.page = StreamPage(messages: [StreamMessage(id: "msg_posted", sessionId: "ses_1", author: "user", body: "hello", words: "hello", createdAt: .now)])
        model.retry(model.shown.last!)
        try? await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(model.shown.filter { $0.text == "hello" }.count, 1, "the stand-in goes once the stream has it")
        XCTAssertEqual(svc.posts.count, 2)
    }

    func testMarksReadOnlyWhileVisible() async {
        let svc = MockService()
        svc.page = StreamPage(messages: [StreamMessage(id: "msg_a", sessionId: "ses_1", author: "agent", body: "x", createdAt: .now)])
        let store = AppStore(service: svc, serverLabel: "t")
        let model = StreamModel(sessionId: "ses_1", store: store)
        await model.load()
        try? await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(svc.read.isEmpty, "loaded but not on screen: nothing is read")
        model.setVisible(true)
        model.setActive(false)
        try? await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(svc.read.isEmpty, "in the background: nothing is read")
        model.setActive(true)
        try? await Task.sleep(for: .milliseconds(600))
        XCTAssertTrue(svc.read.isEmpty, "its row is not on screen yet")
        model.setOnScreen(["msg_a"], drawn: ["msg_a"])
        try? await Task.sleep(for: .milliseconds(700))
        XCTAssertEqual(svc.read, [["msg_a"]])
    }

    func testDraftsSurviveAViewRebuild() {
        let d = DraftStore(defaults: nil)
        d.update("v3:agent:x") { $0.words = "half a thought" }
        XCTAssertEqual(d.draft("v3:agent:x").words, "half a thought")
        d.clear("v3:agent:x")
        XCTAssertEqual(d.draft("v3:agent:x").words, "")
    }
}
