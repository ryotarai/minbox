import XCTest
@testable import minbox

/// The web v3 changes of 2026-12-01/02 ported to the app: the sidebar's prefs and filter (Group by,
/// Recent 24 h, Show older), the chooser, /goal, Snooze, the pager's swipe, New message, Search, the
/// compact stack with no back button.

final class SidebarPrefsTests: XCTestCase {
    private func defaults() -> UserDefaults {
        let name = "sbprefs-\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }

    func testDefaultsAndTheWebsKeys() {
        let d = defaults()
        let p = SidebarPrefs.load(d)
        XCTAssertEqual(p.group, .agent)
        XCTAssertEqual(p.density, .rich)
        XCTAssertEqual(p.filter, [.needs, .working, .unread, .recent], "Recent on by default")
        XCTAssertTrue(p.strip)
        XCTAssertFalse(p.filterOn)

        var q = p
        q.group = .all
        q.density = .compact
        q.filter = [.needs, .done]
        q.sort = .title
        q.strip = false
        q.save(d)
        XCTAssertEqual(d.string(forKey: "v3SbGroup"), "all", "None is stored as all, as the web does")
        XCTAssertEqual(d.array(forKey: "v3SbFilter") as? [String], ["needs", "done"])
        XCTAssertTrue(d.bool(forKey: "v3SbNoRecent"), "Recent off has its own key")
        XCTAssertTrue(d.bool(forKey: "v3SbNoStrip"))
        XCTAssertEqual(d.string(forKey: "v3SbSort"), "title")
        XCTAssertEqual(SidebarPrefs.load(d), q)
        XCTAssertTrue(q.filterOn)
        q.reset()
        XCTAssertEqual(q.filter, SidebarPrefs.defaultFilter)
        XCTAssertEqual(q.group, .agent)
        XCTAssertEqual(q.density, .compact, "Reset leaves the density")
    }

    func testStoredValuesReadAsTheWebReadsThem() {
        XCTAssertEqual(SbGroup.of("actions"), .all, "the gone Actions view reads as None")
        XCTAssertEqual(SbGroup.of("bogus"), .agent)
        let d = defaults()
        d.set(["needs"], forKey: "v3SbFilter")
        XCTAssertEqual(SidebarPrefs.load(d).filter, [.needs, .recent], "a filter saved before Recent starts with it on")
        d.set("newest", forKey: "minbox.taskSort")
        XCTAssertEqual(SidebarPrefs.load(d).sort, .newest, "the old Sort tasks key carries over")
    }
}

final class SidebarFilterTests: XCTestCase {
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    func ago(_ h: Double) -> Date { now.addingTimeInterval(-h * 3600) }

    func row(_ id: String, _ status: TaskStatus = .working, at h: Double, later: Bool = false, unread: Int = 0, report: Bool = false) -> TaskRow {
        var t = BoardTask(id: id, title: id, status: status, updatedAt: ago(h), doneAt: status == .done ? ago(h) : nil, unread: unread, lastActivity: ago(h),
                          laterAt: later ? ago(h) : nil, reportMessage: report ? MessageRef(id: "m") : nil)
        t.lastActivity = ago(h)
        return TaskRow(task: t, column: TaskState.column(t, now: now)!)
    }

    func testShownByStateUnreadAndRecent() {
        let f: Set<SbState> = [.needs, .working, .unread, .recent]
        XCTAssertTrue(SidebarFilter.shown(row("w", at: 100), f, now: now), "Working")
        XCTAssertTrue(SidebarFilter.shown(row("d", .done, at: 2), f, now: now), "done in the last 24 h: Recent")
        XCTAssertFalse(SidebarFilter.shown(row("d2", .done, at: 30), f, now: now), "done yesterday: no")
        XCTAssertTrue(SidebarFilter.shown(row("b", .blocked, at: 30, unread: 2), f, now: now), "unread, any status")
        XCTAssertFalse(SidebarFilter.shown(row("l", at: 30, later: true, unread: 2), f, now: now), "set aside stays aside")
        XCTAssertTrue(SidebarFilter.shown(row("d3", .done, at: 30), f, now: now, older: ["d3"]), "brought in by Show older")
    }

    func testRecentPageAndShowOlder() {
        let rows = (0..<25).map { row("d\($0)", .done, at: Double($0) * 2 + 1) }  // 1 h, 3 h, … 49 h
        let f: Set<SbState> = [.needs, .recent]
        let p0 = SidebarFilter.recentPage(rows, f, more: 0, now: now)
        XCTAssertEqual(p0.rows.count, 12, "the last 24 hours")
        XCTAssertTrue(p0.older)
        let p1 = SidebarFilter.recentPage(rows, f, more: 10, now: now)
        XCTAssertEqual(p1.rows.count, 22, "ten more a press")
        XCTAssertEqual(p1.rows.first?.task.id, "d0", "newest first")
        let p2 = SidebarFilter.recentPage(rows, f, more: 20, now: now)
        XCTAssertFalse(p2.older, "gone when none is left")
        XCTAssertEqual(SidebarFilter.recentPage(rows, f, more: 0, now: now, cap: 10).rows.count, 10, "the fold's cap")
    }

    func testAgentGroupsRecentFoldWithRecentOff() {
        let a = Session(id: "ses_a", name: "a")
        let tasks = [row("w", at: 1), row("d", .done, at: 2), row("old", .done, at: 50)]
        let node = AgentNode(agent: a, tasks: tasks, needsYou: .none, unread: 0, rank: 0, order: 0)
        var p = SidebarPrefs()
        p.filter = [.needs, .working]
        var g = SidebarFilter.agentGroups([node], prefs: p, more: [:], now: now)[0]
        XCTAssertEqual(g.visible.map(\.task.id), ["w"])
        XCTAssertEqual(g.recent.map(\.task.id), ["d"], "the fold: recent ones the filter hides")
        XCTAssertTrue(g.older)
        g = SidebarFilter.agentGroups([node], prefs: p, more: ["ses_a": 10], now: now)[0]
        XCTAssertEqual(g.recent.map(\.task.id), ["d", "old"])
        // Recent on: inline, no fold.
        p.filter.insert(.recent)
        g = SidebarFilter.agentGroups([node], prefs: p, more: [:], now: now)[0]
        XCTAssertEqual(Set(g.visible.map(\.task.id)), ["w", "d"])
        XCTAssertTrue(g.recent.isEmpty)
        // The open task stays listed though the filter hides it.
        g = SidebarFilter.agentGroups([node], prefs: p, more: [:], keep: "old", now: now)[0]
        XCTAssertTrue(g.visible.contains { $0.task.id == "old" })
    }

    func testFlatList() {
        let rows = [row("n", .needsYou, at: 40), row("w", at: 1), row("d", .done, at: 30)]
        var p = SidebarPrefs()
        let f = SidebarFilter.flat(rows, prefs: p, more: 0, now: now)
        XCTAssertEqual(f.rows.map(\.task.id), ["n", "w"], "Status order: attention first")
        XCTAssertTrue(f.older)
        p.filter.remove(.recent)
        XCTAssertFalse(SidebarFilter.flat(rows, prefs: p, more: 0, now: now).older, "Show older only with Recent on")
    }
}

final class ComposerCommandTests: XCTestCase {
    func testGoal() {
        XCTAssertEqual(GoalCommand.goalOf("/goal CI is green"), "CI is green")
        XCTAssertEqual(GoalCommand.goalOf("/GOAL  the whole\ntext"), "the whole\ntext", "free text, as written")
        XCTAssertEqual(GoalCommand.goalOf("/goal"), "")
        XCTAssertNil(GoalCommand.goalOf("/goals"))
        XCTAssertNil(GoalCommand.goalOf("a /goal"))
        XCTAssertEqual(GoalCommand.dropGoal("/goal ship it"), "ship it")
        XCTAssertEqual(GoalCommand.slashQuery("/go"), "go")
        XCTAssertNil(GoalCommand.slashQuery("/go x"))
        XCTAssertEqual(GoalCommand.suggestions("/").map(\.name), ["goal"])
        XCTAssertTrue(GoalCommand.suggestions("/goal").isEmpty, "typed whole: no suggestion")
    }

    func testSwipeStep() {
        XCTAssertEqual(SwipeStep.step(dx: -80, dy: 5, predicted: -90), 1, "left: next")
        XCTAssertEqual(SwipeStep.step(dx: 70, dy: 10, predicted: 80), -1, "right: previous")
        XCTAssertEqual(SwipeStep.step(dx: -30, dy: 2, predicted: -200), 1, "a flick")
        XCTAssertEqual(SwipeStep.step(dx: -30, dy: 2, predicted: -60), 0)
        XCTAssertEqual(SwipeStep.step(dx: -80, dy: 120, predicted: -90), 0, "vertical scrolling is not a step")
    }

    func testSnoozeWords() {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "UTC")!
        let now = Date(timeIntervalSince1970: 1_800_000_000)  // a Friday, 08:00 UTC
        let t9 = Snooze.tomorrowAt9(now, calendar: cal)
        XCTAssertEqual(cal.component(.hour, from: t9), 9)
        XCTAssertEqual(cal.dateComponents([.day], from: cal.startOfDay(for: now), to: cal.startOfDay(for: t9)).day, 1)
        XCTAssertEqual(Snooze.choices(now).map(\.label), ["30 minutes", "1 hour", "3 hours", "Tomorrow 9:00"])
        XCTAssertTrue(Snooze.wakeWords(t9, now: now, calendar: cal).hasPrefix("Tomorrow "))
    }

    func testMessageLinkAndExcerpt() {
        let u = MessageLink.url(base: URL(string: "https://box.example.ts.net:4848"), session: "ses_1", message: "msg_2")
        XCTAssertEqual(u?.absoluteString, "https://box.example.ts.net:4848/#v=agent&s=ses_1&m=msg_2")
        XCTAssertNil(MessageLink.url(base: nil, session: "s", message: "m"), "the demo has no address")
        let x = SearchHit.excerpt("It now waits between attempts", query: "WAITS")
        XCTAssertEqual(x.match, "waits")
        XCTAssertEqual(x.before, "It now ")
    }

    func testInitials() {
        XCTAssertEqual(AgentStrip.initials("api-server"), "AS")
        XCTAssertEqual(AgentStrip.initials("web"), "WE")
    }
}

@MainActor
final class ComposeAndChooserTests: XCTestCase {
    func testComposeAgentsFilterAndOrder() {
        let p = [Project(id: "p1", name: "payments"), Project(id: "p2", name: "site")]
        let all = [Session(id: "a", name: "api", projectId: "p1"), Session(id: "c", name: "chief", role: "chief"), Session(id: "w", name: "web", projectId: "p2")]
        XCTAssertEqual(ComposeModel.agents(all, projects: p, filter: "", first: nil).map(\.id), ["a", "w"], "Chief left out")
        XCTAssertEqual(ComposeModel.agents(all, projects: p, filter: "", first: "w").map(\.id), ["w", "a"], "the open agent first")
        XCTAssertEqual(ComposeModel.agents(all, projects: p, filter: "PAY", first: nil).map(\.id), ["a"], "by project, any case")
        XCTAssertEqual(ComposeModel.agents(all, projects: p, filter: "we", first: nil).map(\.id), ["w"])
    }

    func testChooserPresetsAndOncePerVersion() {
        let status = SidebarChooserLogic.presets[0].prefs
        XCTAssertEqual(status.group, .status)
        XCTAssertEqual(status.density, .compact)
        XCTAssertEqual(status.filter, [.needs, .working, .waiting, .done, .unread], "Unread too (2026-12-02)")
        XCTAssertEqual(SidebarChooserLogic.preset(of: SidebarPrefs())?.id, "agent", "the default is By agent, rich")
        var custom = SidebarPrefs()
        custom.group = .all
        XCTAssertNil(SidebarChooserLogic.preset(of: custom))
        XCTAssertEqual(SidebarChooserLogic.customDesc(custom), "Ungrouped, rich, 4 states shown.")

        let name = "chooser-\(UUID().uuidString)"
        let d = UserDefaults(suiteName: name)!
        XCTAssertTrue(SidebarChooserLogic.due(d, version: "1.0", demo: false), "first launch")
        XCTAssertFalse(SidebarChooserLogic.due(d, version: "1.0", demo: true), "never by itself in the demo")
        SidebarChooserLogic.markSeen(d, version: "1.0")
        XCTAssertFalse(SidebarChooserLogic.due(d, version: "1.0", demo: false))
        XCTAssertTrue(SidebarChooserLogic.due(d, version: "1.1", demo: false), "a new version asks once")
        d.removePersistentDomain(forName: name)
    }

    func testCompactStackHasHistoryAndNoTabs() {
        let nav = Navigator()
        nav.open(.agent("ses_1"))
        nav.open(.task("tsk_1"))
        XCTAssertEqual(nav.path, [.agent("ses_1"), .task("tsk_1")], "every pick is pushed: the edge swipe walks back")
        XCTAssertEqual(nav.openTask, "tsk_1")
        nav.drawerOpen = true
        nav.open(.agent("ses_2"))
        XCTAssertFalse(nav.drawerOpen, "a pick in the drawer closes it")
        nav.open(.agent("ses_2"))
        XCTAssertEqual(nav.path.count, 3, "the same screen twice is not pushed again")
        nav.setRegular(true)
        XCTAssertEqual(nav.selection, .route(.agent("ses_2")), "unfolding keeps the place")
        XCTAssertEqual(nav.openAgent, "ses_2")
        nav.home()
        XCTAssertEqual(nav.selection, .home)
        nav.setRegular(false)
        XCTAssertEqual(nav.path, [], "folding at home: the home")
    }

    func testSnoozeLeavesTheActionsAndComesBack() async {
        let svc = DemoMinboxService()
        let s = AppStore(service: svc, serverLabel: "demo")
        await s.refreshAll()
        let first = try! XCTUnwrap(s.actionRequests().first)
        let n = s.actionRequests().count
        await s.snooze(first, until: Date().addingTimeInterval(3600))
        XCTAssertFalse(s.actionRequests().contains { $0.id == first.id })
        XCTAssertEqual(s.actionRequests().count, n - 1)
        XCTAssertEqual(s.snoozedRequests().map(\.id), [first.id])
        XCTAssertFalse(s.needsYou().all.total == 0 && n > 1, "the rest still count")
        await s.unsnooze(first)
        XCTAssertTrue(s.actionRequests().contains { $0.id == first.id })
        XCTAssertTrue(s.snoozedRequests().isEmpty)
    }

    func testActionsAreOldestFirstAndScoped() async {
        let s = AppStore(service: DemoMinboxService(), serverLabel: "demo")
        await s.refreshAll()
        let all = s.actionRequests()
        XCTAssertEqual(all.map { $0.createdAt ?? .distantPast }, all.map { $0.createdAt ?? .distantPast }.sorted(), "oldest first")
        guard let r = all.first else { return XCTFail("the demo has requests") }
        XCTAssertTrue(ActionsScope.all.contains(r))
        XCTAssertTrue(ActionsScope.session(r.sessionId).contains(r))
        XCTAssertFalse(ActionsScope.session("ses_other").contains(r))
    }
}
