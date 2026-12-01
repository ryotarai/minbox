# Web ↔ iOS parity

The owner's rule: the native app keeps **the same feature set as the web UI**, now and as the web
evolves. This file maps every web v3 feature (web/src/v3, docs/v3/usecases.md, docs/v3/api.md,
docs/api-contract.md) to its native state. **A change to the web UI updates this file in the same
commit** (a new row, or a row moved to "needs update"); a native phase ticks rows off.

Status: **done** (in the app, verified) · **phase N** (planned; phase 2 stream/task/reply/answering in context: done; phase 3 so far: icon-only rows, agent order, Sort tasks, row previews and menus, the read rule, and New goal (was 4; New message was removed on 2026-12-01): done; phase 4: the attachment viewer, annotations and the Files pane (were 5): done;
3 lists, menus and the rest of Now (Now since removed on the web, see Phone home), 4 new message, 5 files, 6 terminal, 7 Chief, 8 settings and the rest) · **n/a** (with the reason) ·
**needs update** (the web changed after the native row was done).

Subtle behaviour is mirrored exactly; the "Native" column says where it lives.

## Pairing, connection, live updates

| Web | Native | Status |
| --- | --- | --- |
| Device key pairing: 6-digit code + fingerprint, accepted in Settings › Devices or `minbox pair accept` | Features/Connect/PairingView, Core/Auth/DeviceAuth (Secure Enclave key; software key in Keychain on the simulator) | done |
| Cookie sign-in: challenge, ECDSA P-256 SHA-256 P1363 signature | Core/Auth/DeviceAuth.performSignIn | done |
| Silent re-sign-in on 401 `unpaired` (12 h cookie, server restart) for REST, SSE | Core/Networking/APIClient.send, EventStream | done (WebSocket: phase 6) |
| Revoked device → pairing screen | AppStore.onUnpaired → AppModel.startPairing | done |
| Passkeys sign-in | — | n/a: passkeys are bound to the server's own https origin; a native app would need associated domains on the person's *.ts.net host |
| SSE `/api/events` invalidations → refetch (tasks, thread, threads, requests, sessions, projects) | AppStore.handle/route (120 ms debounce) | done |
| Refetch everything on reconnect (no replay) and every return to the foreground | AppStore.handle(.connected), AppModel.scene | done |
| Open requests also polled every 30 s while visible | AppStore.start | done |
| Connection banner while reconnecting | NowView "Reconnecting to …" | done |
| SSE `thread` / `threads` / `tasks` / `requests` / `sessions` → open streams and tasks reload; `catchup` (session_id, or thread_id `task:<id>`) → that Catch up reloads | AppStore conversationTick / catchupTicks | done |
| SSE `suggestions`, `notifications`, `hosts`, `devices`, `settings`, `chief`, `usage`, `open`, `slack`, `linear` | ignored for now | phase of the feature that reads each |
| Web Push notifications | — | n/a in phase 1 (owner decision: no APNs; live only while foregrounded) |
| Light / Dark / Match system theme | follows the system appearance | done (no in-app override yet: phase 8) |
| Text size setting (12–15 px) | Dynamic Type | done (native equivalent) |
| Pull to refresh | `.refreshable` on Now, Agents, sidebar | done |

## Phone home and layout (web 2026-12-01: no phone- or tablet-only screens)

The web removed its phone-only UI (PhoneNow.tsx, the bottom tabs Now · Agents · Chief): the phone shows
the desktop's screens one at a time. **The native app should follow the same structure**: its home the
sidebar's list (filter with Group by Agent / Status / None, sort) at full width, then Agents, Search, Chief, Settings
as rows; every open request in an Actions dock at its bottom (the pane's pager, list and cards); no Now
screen and no bottom tabs. The rows below that describe Now are kept for reference and marked **needs
update**; no iOS work was done in this change.

| Web | Native | Status |
| --- | --- | --- |
| Phone home = the sidebar at full width (filter with Group by Agent / Status / None, incl. "Recent, any status", sort, density), then Agents, New message, Search, Chief (row with its needs-you badge), Quick actions, Settings (Reload in the installed app); no bottom tabs (V3App.tsx phoneHome, AgentNav.tsx SidebarNav chief) | NowView + tab bar | needs update |
| Phone home's Actions dock: every open request, one at a time, oldest first ("1 of N", ‹ ›, the list menu with Snoozed (N)), the pane's compact cards; the agent's name in the meta line opens the request where it is (CatchupPane.tsx ActionsDock scope all) | NowView rows | needs update |
| No ‹ back button anywhere (web 2026-12-02): every screen but the home starts its header with ☰, the same sidebar as a drawer (min(340, 86vw), the home's finger-sized rows; scrim, tap outside / Esc / a pick closes it); Agents, Settings, My issues, Slack are opened from it; the system back (edge swipe) walks the history; Search is a sheet (the sidebar's Search row); the Agents screen is the desktop's (filter, projects as headings) | Agents tab, NavigationStack back | needs update |
| A task on the phone: the desktop's one header line ("☰ agent › task", the agent's name a link to its stream, ⋯, Tasks N ›) and task bar (status, progress → steps, now, Fold all, ⋯); no one-row task card with a chevron and a 2px progress line (TaskView.tsx) | TaskDetailView card | needs update |
| Tablet (web 2026-12-02): the desktop's sidebar is the only left column (the per-agent Tasks pane is retired); beside every screen while 700 pt are left beside it (landscape), else it folds away on an agent, a task or Settings and ☰ brings it back as a drawer (scrim; tap outside, Esc or a pick closes it); no ‹ back | iPad split view | needs update |
| Header line "N need you · W working" / "Nothing waiting on you" | NowView.summary | needs update (web: Now removed; was: done) |
| One Needs-you unit everywhere (open requests + needs-you tasks without a request; Later counts nowhere) | Core/Logic/NeedsYou (port of needsYou.ts), tab badge, sidebar badge, agent badges | done |
| Badge breakdown only in the label ("3 need you: 2 questions, 1 task waiting on you") | NeedsYouCount.title as accessibility labels | done |
| Rows for each open request (mark, title, time; agent › task; no state word, the mark's accessible name is Needs you / Allow? / To do / Approve?) | NowView.requestRow (RowContent mark + markLabel) | needs update (web: Now removed; was: done) |
| Rows for each needs-you task with nothing to answer (tap opens it) | NowView, TaskRowView | needs update (web: Now removed; was: done) |
| Order: auto-answer countdowns first (soonest), then newest | AppStore.nowOrder | needs update (web: Now removed; was: done) |
| First request unfolded; tap unfolds/folds others | NowView.unfold | needs update (web: Now removed; was: done) |
| More than four → "+N more" / "Show fewer" | NowView.maxRows | needs update (web: Now removed; was: done) |
| "Open ›" under an unfolded request (its task) | NowView → TaskDetailView | needs update (web: Now removed; was: done (opens the phase 1 task page)) |
| "In progress" list (Done · unread and Working) + "Agents ›" link | NowView In progress section | needs update (web: Now removed; was: done (Agents is the next tab; no link)) |
| "This changed — refreshed" after a 409 (4 s) | AppStore.changed, NoteBanner | done |
| "Answered: …" toast | AppStore.showToast, ToastView | needs update (web: Now removed; was: done) |
| Search, Quick actions (palette) in the header (the web's routing New message was removed on 2026-12-01; New message with the agent picked by hand came back the same day: see the New message row) | NewGoalButton (the target `Label` in Now's and Agents' toolbars and the sidebar's) stands in for the web's ⌘K › New goal until the palette | needs update (web: Now removed; was: phase 8 (search, palette)) |
| Got it / Undo on To read reports ("N older reports" fold) | — | needs update (web: Now removed; was: phase 3 (Now's To read list; reading the report in its task marks it read now)) |

## Answering requests (CatchupPane.tsx cards, Requests.tsx tray)

| Web | Native | Status |
| --- | --- | --- |
| Pick-one: one tap, held 5 s with "Sent · Undo" and a draining bar; sent at once when the card goes or the page hides | Features/Requests/QuestionCard, Core/Logic/HeldAnswer (+ registry flushed when the app leaves the foreground) | done |
| Recommended choice only tagged ("Recommended"), never pre-selected | QuestionCard.choiceButton | done |
| Pick-any: tick, then Send | QuestionCard | done |
| Text answer + Send | QuestionCard | done |
| Add note (any card); a pick-one choice then waits for Send | QuestionCard, ConfirmCard, NoteField | done |
| Other… (own words, sent as `other`, needs Send) | QuestionCard | done (web's Actions pane adds it in 743d14c) |
| Skip (closes it now; the agent is told; the note goes along) | QuestionCard.skip | done (native sends the version too) |
| Phone: three choices then "+N more"; reasons, pros, cons behind "Why?" | QuestionCard (compact width only) | done |
| Pros (+) and cons (−), "Why: <recommended_reason>" | ProCon | done (first of each, as the web) |
| Auto question countdown "Goes ahead with X in m:ss" + Wait for me (`POST …/wait` with version) | AutoCountdown, AppStore.waitForMe | done |
| Version-checked answers; 409 → reload + "This changed — refreshed" | AppStore.submit/failure | done |
| Approval: body (clamped, More/Less), Reject / Approve, held 5 s without a note | ConfirmCard | done |
| Command: the command line (+ cwd), Deny / Allow on its message; the note follows as a message on its task | ConfirmCard, AppStore.decide | done |
| Action: Got it (Done) / Can't do it | ConfirmCard | done |
| Chief's proposed answer bar on a request (approve / reject Chief's proposal) | — | phase 7 |
| Answer dock in a stream or task (compact, or regular without room for the pane): "1 of 3 here · N more elsewhere", the pane's pager (‹ ›, the list menu) (only that agent's requests in a stream, only that task's in a task: never another agent's card); with none left here no card, only one line "N waiting elsewhere ›" (a tap opens the phone's home, else the next one where it is), no dock when nothing waits anywhere, and nothing moves on by itself after answering (web 2026-12-01: "Next · agent › task" + Skip removed, it showed another agent's request in a stream); folds to a "N waiting" pill while typing; title clamped with More; ≤ 45% of the column. Web 2026-12-01: its own surface (`dock` fill, 14px top corners, Dock edge shadow; the reply box's band in the same fill), a "Needs you" head, an action's / approval's body folded to one line with Details (whole on a tap, Less), ≤ 35% of the screen | Features/Stream/AnswerViews AnswerDock, Core/Logic/Conversation DockState | needs update (web 2026-12-01: the dock is the pane's ActionsPager in a second host; was: needs update (DockState still advances to another task's / agent's request with "Next · agent › task" + Skip: scope it to the stream's agent or the task and show the "N waiting elsewhere ›" line instead)) |
| Requests tray above the composer (desktop without the pane) | the dock covers it (no third surface) | n/a: the iPad shows the inspector or the dock |
| Actions pane: one card at a time with ‹ "2 of 5" › pager (oldest first, no wrap, new ones appended without moving the current), list menu to jump, auto-advance after answering, "Answered elsewhere" (743d14c) | InspectorPane ActionsSection (regular-width inspector), Core/Logic/Conversation PagerState | done ([ ] / ← → keys: phase 8 with the other shortcuts); Now keeps the phone's list of rows |
| Actions pane: a sideways swipe steps the pager like ‹ › (web 2026-12-01, useSwipePager.ts): two-finger trackpad swipe (wheel deltaX past 64px, once per gesture until the wheel is quiet 200 ms; left = next) or a finger dragged sideways (past 56px or a flick; the card follows it); no wrap (a rubber-band nudge at an end); vertical scrolling of a long card unaffected; the card slides in from the swipe's side (≤180ms, reduced motion: fade) | — | needs update (InspectorPane ActionsSection: a horizontal DragGesture on the card (minimumDistance ~10, horizontal-dominant so the ScrollView keeps vertical) stepping PagerState; iPad trackpad two-finger swipe arrives as the same pan; respect Reduce Motion) |
| The task's name in a request card's meta line ("Question · <task> · 6h": Actions pane, its list menu, the answer dock, an unfolded Now row's foot) is a link to the task (web 2026-12-01, CatchupPane.tsx TaskLink): opens the task (the phone's task screen), distinct from picking or folding the card; plain text on that task's own page or with no task | — | needs update (cards show the task as text: make it a Button / NavigationLink to TaskDetailView, 44 pt hit area) |
| Command run state (running, exit code, Stop) | outcome words on the stream's request line ("exit 2", "running…", "denied") | partly: Stop and the output card in phase 5 |
| Later on a request (set aside) | honoured in counts and lists (later_at / later_until) | done (reading); setting Later on a request: phase 3 (tasks: done, task menu) |
| Snooze a request (a card's foot "Snooze": 30 minutes, 1 hour, 3 hours, Tomorrow 9:00, Pick a time…; `POST`/`DELETE /api/v3/requests/{id}/snooze`); hidden from the pager, Now, the dock and every count until its time; "Snoozed (N)" fold at the end of the pane's list menu / Now with when it comes back and Unsnooze; back by itself (SSE `requests`); an auto countdown paused meanwhile | — (snoozed requests already left out of the counts and lists: they carry later_at / later_until) | phase 4 |

## Agents list / sidebar (SidebarTree.tsx, AgentNav.tsx)

| Web | Native | Status |
| --- | --- | --- |
| Agent view: each agent (attention first: needs you, unread, recent), its tasks one indent step in | AgentsList.byAgent, AppStore.agentTree | done |
| Fold an agent's tasks (chevron after the name) | AgentRowView, Navigator.folded | done |
| Status view: Needs you / Done · unread / Working / Blocked / Later / Done heads | AgentsList.byStatus | done |
| ~~Actions view~~ removed on the web (2026-12-01): open requests are answered in the Catch up / Actions pane or its dock (the phone's home has one for every request) | Now on the phone (needs update: the home's dock); the inspector's ActionsSection on iPad | n/a (do not add it as a sidebar mode on iPad) |
| Group by in the filter menu (2026-12-01, replaces the segmented Agent \| Status \| All switch above the list, whose row is now the list's): Agent / Status / None radios above Sort tasks, Agent by default; Reset to default groups by Agent again; the filter button is lit when the grouping or the states are not the default; same layout key `v3SbGroup` (None stored as `all`) | — (iOS: the AgentsList mode picker moves into the filter menu as Group by, above Sort tasks; Reset sets byAgent) | needs update |
| Group by None (was the All view, 2026-12-01): every shown task in one flat list, no agent / status / project heads, the filter and Sort tasks applied (Status first by default); each row names its agent (Rich: line 2 `agent · doing`; Compact: a faint tag after the title, at most a third of the row); Chief's tasks not listed; a stored `actions` view reads as None | — (iOS: a third AgentsList mode beside byAgent / byStatus, rows with the agent name as in byStatus) | phase 3 |
| Agent strip (AgentStrip.tsx, 2026-12-02): grouped by Status or None (never by Agent), every agent side by side under the row above the list, in the person's agent order: a round neutral mark with the agent's initials (a 10px dot: blue working, amber needs you; nothing idle) and the name under it (ellipsis); a tap opens its stream, the open agent's item (its stream or one of its tasks) the only filled one (`rowcur`); scrolls sideways with no scrollbar, the edge with more past it fades; ← → Home End, one Tab stop; on by default, off with the filter menu's "Agents across the top" or the chooser's Agents › Across the top (layout `v3SbNoStrip`); phone 40px marks, 64px items | — (iOS: a horizontal ScrollView of agent marks at the top of AgentsList in byStatus / the None mode, and the toggle in the filter menu and the chooser) | needs update |
| Four status names only (Needs you, Working, Blocked, Done); Blocked coral; unread and Later are marks | TaskState.word, Palette StateTone | done |
| Row: mark, title, time; "agent · doing now"; needs-you/unread semibold; selected = rounded rowcur; no stripes, no dividers | Rows.swift, Components.mbRow | done |
| Rows show status by mark alone (no state word; the mark's accessibility label is the status, e.g. "Working, unread"); a working task keeps its ring when unread; the Working mark (dashed ring) turns once in 3s, in unison, still under Reduce Motion (2026-12-01) | Rows.swift RowContent / WorkRing (angle from the clock, so every ring is in phase; TimelineView), TaskState.markLabel | done |
| No "N hidden" count on an agent row; an agent with no task shown has no fold chevron (Show all in the filter brings them back) (2026-12-01) | AgentRowView (chevron only with tasks shown; no count) | done |
| Agent badges: needs-you count (amber), unread (blue) | AgentRowView | done |
| "Recent" fold (no count) at the end of each agent's tasks (Agent view, Rich and Compact; 11px `faint` everywhere): every task of the agent the filter hides, any status (Done read or unread, Working, Blocked, Needs you, Later with its mark), with something in the last 24 hours (done: done_at; Later: the later of last_activity and when set aside; else last_activity), newest first, at most 10, then "Show older" while older ones are left (10 more a press, gone when none left; not kept across a reload); folded by default, kept per agent per browser (layout `v3SbRecent`); none shown → no row; never a second copy of a listed row (filter's Done, the open task); right under an agent with no task shown; a row opened from it stays in it while open (2026-12-01) | — | phase 5 |
| Chief hidden from the agent list (own tab); Chief's tasks not in the Status view | AppStore.orderedAgents, AgentsList.byStatus | done |
| Filter's "Recent, any status" (on by default, own layout key `v3SbNoRecent` so a saved filter starts with it on; counted in the badge; Reset turns it on): every task with something in the last 24 hours (the Recent fold's rule), any status, inline with no cap; the Recent fold then has nothing and is not drawn; "Show older" (no count) at the end of each agent's tasks (Agent view) or of the list (Status, All) brings in the next 10 older ones a press, gone when none is left, not kept across a reload (2026-12-01) | — | phase 5 |
| Density (Compact/Rich) and the state filter | — | phase 3 (Rich only; every state shown, as the filter's Show all: so the open task always stays listed) |
| Task order in the filter menu ("Sort tasks": Status (default: attention first, then recent), Recently updated, Newest first, Oldest first, Title A–Z) within each agent and each status head; agents keep the person's order; kept per browser, reset by Reset to default | AgentsFilterMenu, TaskSort (Core/Logic/AgentOrder), Navigator.taskSort (UserDefaults, per device) | done |
| Checklist progress as a small ring (ProgressRing.tsx: 13–14 pt, 2 pt stroke, status colour, full green ring with a check) | DesignSystem/ProgressRing (task page line; RowContent line 2, 13 pt) | done |
| Task-row hover card (desktop) → iOS: context-menu preview (title, status, agent · project · updated, reason / summary, open requests + the first one's title, checklist next 4 steps, cached Catch up via GET /api/v3/catchup?task= (never watch / refresh; dropped on its `catchup` event), last message) | TaskPreviewCard (`.contextMenu(menuItems:preview:)` on TaskRowButton), AppStore.previewCatchups | done |
| Task menu: Later / Later until tomorrow 9:00 / Back from Later, Mark done / Reopen, Rename…, open agent, copy title / ID | TaskScreen TaskMenuItems (toolbar ⋯ and the title menu); RowTaskMenu on list rows | done (list rows: all but Rename… and Mark unread, which need the page) |
| Manual agent order (server-persisted, PUT /api/v3/agents/order, Session.sidebar_pos: unplaced first by activity, then by position; new agents on top; Chief excluded); drag, Move to top / up / down, an announcement | AgentsList: "Reorder agents" in the filter menu (List edit mode, drag handles, `.onMove`, Done), the agent row's context menu (Move to top / up / down) and VoiceOver actions, AppStore.moveAgent / localAgentOrder, AgentOrder | done (the web's hold-and-drag on the row itself: on iOS a hold opens the row's menu and preview, so dragging uses the system reorder mode) |
| "Choose your sidebar" (SidebarChooser.tsx, 2026-12-01): two presets, By status, compact (Status, Compact, Needs you + Working + Blocked + Done) and By agent, rich (Agent, Rich, the default filter), each previewed by the real sidebar with dummy data; the controls under them (Group by, Density, Sort, Show) customize it, a change makes it Custom with its own live preview; applied to the sidebar's layout keys. Shown as the introduction's step 2 and once per release in each browser ("Keep current" focused); no palette entry (the filter menu changes the same settings) | — | phase 3 (with Density and the filter: a sheet with the two presets on the first launch and after an app update, previews drawn by AgentsList with sample data) |
| Agents by project, project rail, project icons/hues | — | phase 3 |
| Stuck / stale / usage-limit agent notes | — | phase 3 |

## Agent and task pages (StreamView.tsx, TaskView.tsx, AgentTasks.tsx)

| Web | Native | Status |
| --- | --- | --- |
| Agent page metadata (status, coding agent, project, folder, host), its open requests, its tasks | AgentDetailView in the stream's "Tasks" sheet | done |
| The stream: GET /api/v3/sessions/{id}/stream, flat rows (avatar, name and time on the first of a run of one sender in one task within 10 min), the task chip only when the task changes (status dot + title, opens it; "waiting for X to place it in a task" when unplaced), "→ new task" decision, day pills, segments, the "New" rule at the first unread (fixed while open; the stream lands there), task lines (New task / → status / Renamed / by you), minbox's notes as event rows | Features/Stream/StreamScreen, ConversationList, MessageRowView; Core/Logic/StreamLayout (flatRows.ts, StreamEvents.tsx) | done |
| Load older (before=) keeping the reading position; a linked message loads earlier pages until it is there, scrolls to it and flashes | StreamModel.loadOlder / reach | done (auto-load only once the person scrolls) |
| Stick to the bottom while there; scrolled up nothing moves and "↓ N new messages" (× to dismiss) shows; the person's own message always follows | Core/Logic/Conversation FollowState, ConversationList | done |
| The history never scrolls sideways; code and tables scroll inside themselves | MarkdownView CodeBlock / TableBlock | done |
| Markdown: headings, paragraphs, lists (nested, task items), quotes, fenced code (language, Copy), tables (alignment), rules, images; `:::question` / `:::actions` blocks left out (answered as requests); the Report card (**Changed** + **Where**/**Check**) | Core/Logic/Markdown (block parser, Foundation inline), Features/Stream/MarkdownView | done (html / mermaid embeds and images drawn in place: phase 5) |
| minbox ids in text (msg_/ses_/tsk_/req_) as links with titles (メッセージ / エージェント / タスク / 依頼 until known); msg_ and req_ resolved with /locate | InlineMarkdown.linkify, RefOpener | done |
| Attachments and images as tappable cards | FileCardLabel → the attachment viewer (AttachmentOpener; see "Files and the attachment viewer") | done |
| "Asked N questions → Open" / "N still open → Open" / outcome ("Lax", "exit 0", "all answered") / Details | RequestRefView (Open shows it in the dock or the inspector) | done |
| Pills under agent messages: 👍 N, Task done, Needs you | Reactions | done (sending 👍 Looks good: phase 3) |
| The person's answers: "↳ Answer to agent: “line”" (opens the question), each prompt over its answer and note | MessageRowView AnswersView | done (the short form under a nearby question: phase 3) |
| Delivery (✓ delivered / not delivered / sending) on the latest message; stand-ins "Sending…", "not sent · Retry" | MessageRowView, StandIns | done |
| Message menu: Reply, Copy text, Mark unread from here, open its task / agent; the hover toolbar (👍, Reply, Start new task from here, Mark unread, Copy text with a check for 1.2 s, ⋮; Copy link only in the right-click menu, 2026-12-01). Copy text copies the words as written (Markdown source, question blocks left out; files alone: their names) | MessageRowView context menu (no hover toolbar on iOS: the context menu's Copy Text is the same action; it copies the same source text) | done (Start new task from here, Move to another task, Copy link: phase 3) |
| Task page header: status chip with a menu (Needs you / Working / Blocked / Done), progress ring + n/m, where it stands ("now: step"), chevron opening the summary, the reason and the checklist (tick; three rows around the current step, Show all N) | TaskScreen TaskHeader, StatusChip, CheckRow | done (goal criteria editing and goal runs: phase 3) |
| Rename a task in place | the title menu's Rename (navigationTitle binding) and Rename… in the task menu | done |
| A task's messages from every agent's stream, its timeline (hand-off, run, rename), "agent · N other messages · show context" | TaskModel, StreamLayout (gapSessions) | done |
| "Working on this…" with Ask for status (the fixed Markdown status request; "Sent" for 4 s) | WorkingLine, AskStatusButton | done |
| Reply box: the words a draft per stream / task (kept across size changes and relaunches), files (photo library or any file; uploaded at once with POST /api/uploads, tiles with state and remove), Send (⌘↵), a task's reply picks its agent ("To"), "Send without task" (Send's menu) | ComposerView, DraftStore | done (camera, paste, drawing, @ files, ! commands, urgent / resume for an ended agent: phases 4–5) |
| Reply box: the "N picks" chip (drafted answers to the conversation's questions that go with Send; "· N done" for actions) opens a list above it: each question over its answer with Remove (unpicks it as on its card), Clear all; Esc / outside closes, focus in the list; 44 px targets on the phone | — | phase 3 |
| Help me reply: when the agent spoke last (no open question, no waiting command, not ended); folded by default on the phone, open on wide screens unless folded before; single / multi chips, Other…, dismiss; "Q: … → A: …" lines before the words | ReplyHelpPanel, Core/Logic/Conversation ReplyHelp | done |
| Read state (main 0aa08e0, usecases.md UC12): an agent message is read only when its row is on screen (at least half, or a tall one filling the view) for 400 ms, its conversation shown and the app active; landing at New reads only what shows there; nothing else reads (Now, the dock, the Actions pane, answering a request, Catch up, previews); "Mark unread from here". The open task stays listed while open; Chief's floating panel reads only while engaged | Core/Logic/Conversation ReadMarker (onScreen / drawn), ReadScheduler, ConversationList.reportSeen | done (the list shows every state, so an open task never leaves it; Chief's panel: n/a until phase 7, Chief is its own tab) |
| Catch up line (the dock host: a phone, a tablet without room for the pane; CatchupPane.tsx CatchupLine): folded to one line (remembered), bullets, refresh, watched every 30 s while shown | AnswerViews CatchupCard, CatchupModel | done |
| Catch up / Actions pane beside a stream or task when the conversation keeps 480 pt (watched every 30 s while visible and active, refresh, "updated N ago", shown whole unless the pane is short → More / Less, stale / error / unavailable lines) | the split view's `.inspector` (InspectorPane), toggled from the toolbar | done |
| `/goal` in the reply box (stream and task): the server already makes the goal from the words (free text: the whole text is the goal, done when it is true as the agent judges; no criteria; from a task, the task serves it), so sending works today; missing natively: the slash suggestion on `/`, the "Creates a goal" hint above the words (`Say what should be true · done when it is, as <agent> judges`), a criteria-less goal showing its whole text under Done when, Send reading "Set goal", and Esc / a clear button dropping the prefix | — | to do (web: Composer.tsx, goalCommand.ts) |
| Fold all, artifacts grid, Linear bar, fork markers, quote-reply bubble, New task, move a message | — | phases 3, 5, 8 |
| Search (web 2026-12-01: a floating dialog over the current view, no page of its own; a full-height sheet on a phone with Cancel; tasks then messages with the match marked, project chips, ↑/↓ Enter, Esc; a result opens and closes it; its key ⌃⌥F / Ctrl+Shift+F; an old #v=search link opens it over home) | — | needs update (phase 8: build it as a sheet over the current screen, `.searchable` in a sheet, not a pushed page) |

## Elsewhere

| Web | Native | Status |
| --- | --- | --- |
| New message (web: ComposeDialog.tsx; ⌘N / ⌃⌥N, the sidebar's row above Search (also on the phone home, the sidebar), ⌘K): pick the agent first (the sidebar's agents in its order, Chief left out, status dot, name, project; a field filters them, case-insensitive on name or project; the open agent highlighted first), then the stream's reply box addressed to it (files, drawing, @ files, /goal); its To chip goes back to the list; the draft stays across a change of agent and a close; Send posts to the agent's stream (`POST /api/v3/sessions/{id}/messages`) and opens it. A full-height sheet on the phone. No routing | — (the native NewMessage sheet, which routed by the words, was removed on 2026-12-01) | to do: a compose button in Now's and Agents' toolbars and ⌘N on iPad opening an agent picker sheet, then the stream's ReplyBox for that agent |
| New goal (⌘K › New goal on the web): title, criteria one per line, agent or No agent yet (the open agent preselected), autonomous run up to N turns, `POST /api/v3/tasks`, the goal opens. New message (⌘N, `/api/v3/route`) was removed on 2026-12-01, on the web and here | Features/Goals (NewGoalSheet, NewGoalModel in Navigator.newGoal), Core/Logic/NewGoalLogic | done, but to move: the web dropped its New goal dialog on 2026-12-01 (goals are set with `/goal` in a reply box and ⌘K › Set a goal (/goal)); the native NewGoalSheet and the New goal toolbar button should give way to `/goal` in the reply box (see the `/goal` row below) |
| Files pane, attachment viewer, annotations, uploads | see "Files and the attachment viewer" | done (uploads: phase 2) |
| Agent terminal and companion shell (WebSocket) | — | phase 6 |
| Recent switcher (⌃Q, as Arc's Ctrl+Tab; Switcher.tsx): tasks and agents' streams most recent first (20 kept per browser); a tap flips to the previous view, held: the list (status mark, agent, time since), Q / ⇧Q / ↑↓ step, releasing ⌃ opens, Esc stays, a click opens; not in a terminal | — | phase 8 (iPad hardware keyboard: a `UIKeyCommand` for ⌃Q plus a held-modifier overlay; n/a on the iPhone, no keyboard) |
| Chief: on the phone a row in the home's sidebar (needs-you badge; opens Chief's stream, or the Chief dialog when never started); the web has no Chief tab any more | ChiefView (status, needs-you count, its requests) | needs update (was: done, phase 1 placeholder, as a tab) |
| Chief conversation, digest, proposals | — | phase 7 |
| Settings: devices, hosts, coding agents, notifications, Slack, Linear, passkeys | app Settings: server, connection, this device's key, Disconnect | phase 8 |
| Onboarding (first-run introduction) | Connect screen copy | phase 8 |
| Deep links (#v=task&k=…, #r=…, msg_ links) | ids in messages: RefOpener; URLs from outside (push, share): with push | partly |
| iPhone Duo band fix (PWA only) | — | n/a: a web-view bug; native layout follows size classes and safe areas |

## Files and the attachment viewer (AttachmentViewer.tsx, FilesPane.tsx, lib/attachments.ts)

| Web | Native | Status |
| --- | --- | --- |
| A file opens beside the conversation (desktop / tablet: the right pane, half the room, the conversation keeps 380 beside its 360; Catch up / Actions step aside while it is open); phone: full screen over the view | Features/Viewer/AttachmentViewerScreen in the split view's inspector column (Navigator.viewerInPane: regular width with 740 pt; the sidebar folds away to make room), else a full-screen cover (compact, no room, or Full screen); state in Navigator.viewer (ViewerModel) so a fold keeps it | done |
| Header: name, "from <agent>", n/N files of the conversation (menu, ← →), Open in (VS Code / Cursor / Download / Copy path), Annotations with count, Full screen, Download, Close | toolbar Labels: Close, n/N (a menu; compact: Previous / n of N / Next in the bottom bar), Annotations (badge), Open In… (share sheet: Save to Files, AirDrop, other apps; GET …/download), More (version, Full Screen, Copy Path, Copy File); name and "from api-server · kind, size" as title and subtitle (in the pane: a head row) | done (VS Code / Cursor links: n/a on iOS) |
| Versions: "Changed since … sent it", "The version … sent", unavailable (missing / changed type) banners, open the other version; comments remember their version | VersionLine banner + More › Version (As sent 1 of 2 / As it is now 2 of 2); AttachmentDetail.openingVersion; Annotation.version | done |
| Markdown / text: rendered, front matter stripped, images relative to the file (…/markdown-image), sibling .md/.html links open read-only ("Back to …", comments off) | DocRenderer with the stream's MarkdownView (images drawn in place via mdImageLoader), linked pages via GET …/linked | done |
| Select / Comment tools: select words → Comment; Comment: click a paragraph, item, row → comment on it; saved quotes marked | Select / Comment segmented; Comment: tap a block → the comment sheet, which shows the block selectable to narrow the quote to words; commented blocks marked (amber wash + bubble) | done (a list comments as one block) |
| Code / data: line numbers, highlight (shiki), wrap over 1000-char lines, Copy file; click / drag line numbers or select code → comment on lines A–B | CodeRenderer + CodeLinesView: numbers, sideways scroll or Wrap, tap a line then another → "Lines A–B · Clear · Comment"; commented lines tinted; Copy File in More; JSON "Pretty" (native extra: line comments off while pretty) | done (syntax colours: not yet) |
| HTML: sandboxed iframe (allow-scripts allow-modals), Interact / Annotate; annotate: click an element → comment "tag: text" | HTMLPageView (WKWebView, non-persistent data, no cookie, CSP connect-src 'none', links out → Safari); Interact / Annotate; the annotate script runs in its own content world | done |
| Mermaid / Graphviz: drawn (mermaid, viz.js), click a node → comment | the source with line numbers and line comments, "the web app draws it" | partly: minbox does not serve its diagram renderers to the app (see "Server changes") |
| Image: Fit / Actual size, zoom, Comment, Mark up (pen / arrow / circle, undo, note, ✓ → POST /api/markups → a Mark-up comment with the drawn image) | ImageRenderer: ZoomableImage (pinch, double tap), Fit / Actual Size, Comment, Mark Up (MarkupCanvas, same tools and widths, drawn at the image's size) | done |
| Video: player, "Comment at this moment" (time + frame to /api/markups) | VideoRenderer (AVKit with the device cookie), Comment at This Moment (AVAssetImageGenerator frame) | done (not in the demo) |
| PDF and other files: a download card | PDF drawn with PDFKit (native extra); other files: the card with Quick Look and Open In | done |
| Annotations panel: Comment · you · time · lines · sent version, the quote, the words, Edit / Remove, Draft (not saved); hidden by default, opens after a save | AnnotationsPanel in a popover (compact: a sheet with detents); opens after a save | done |
| Comment box: the quote, location, words, attach an image (→ /api/markups), Save (⌘↵), Cancel asks before discarding | CommentSheet (sheet; PhotosPicker → /api/markups; ⌘↵; discard confirmation; swipe-down guarded while there are words) | done |
| Comments kept in the reply draft of the file's thread (localStorage), sent with the next reply that shows that thread (`annotations` in POST /api/v3/sessions/{id}/messages), "N annotations ×" chip; comments alone can be sent | DraftStore.annotations (persisted per key in UserDefaults), ComposerView annotationKeys (the conversation's thread ids), chip with ×, Outgoing.annotations; restored if the send fails | done |
| Files pane (agent header Files; phone: the agent sheet's Files tab): the folder as a tree (GET …/tree), git status colours (…/tree/status), type to filter, refresh (15 s while shown, and when the agent writes), truncated note, empty / error | FilesPaneView (FilesModel in Navigator.files): side pane (inspector column) or sheet; folder chains as one row; status letters/dots; .searchable; Refresh; 15 s loop while active; conversationTick | done |
| A file of the tree: text with numbers, wrap (remembered), copy, image, binary / too large / .env notes, Download, Full screen, Insert @mention; row menu: Open, Download, Insert @mention, Copy path | TreeFileView (wrap kept in @AppStorage), the row's context menu (Open, Download via the share sheet, Insert @mention into the agent's reply box, Copy Path) | done (Full screen of a tree file: the sheet / pane only; Float / Dock: n/a) |
