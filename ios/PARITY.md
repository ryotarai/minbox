# Web ↔ iOS parity

The owner's rule: the native app keeps **the same feature set as the web UI**, now and as the web
evolves. This file maps every web v3 feature (web/src/v3, docs/v3/usecases.md, docs/v3/api.md,
docs/api-contract.md) to its native state. **A change to the web UI updates this file in the same
commit** (a new row, or a row moved to "needs update"); a native phase ticks rows off.

Status: **done** (in the app, verified) · **phase N** (planned; phase 2 stream/task/reply/answering in context: done;
3 lists, menus and the rest of Now, 4 new message, 5 files, 6 terminal, 7 Chief, 8 settings and the rest) · **n/a** (with the reason) ·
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

## Now (phone Home tab; PhoneNow.tsx)

| Web | Native | Status |
| --- | --- | --- |
| Header line "N need you · W working" / "Nothing waiting on you" | NowView.summary | done |
| One Needs-you unit everywhere (open requests + needs-you tasks without a request; Later counts nowhere) | Core/Logic/NeedsYou (port of needsYou.ts), tab badge, sidebar badge, agent badges | done |
| Badge breakdown only in the label ("3 need you: 2 questions, 1 task waiting on you") | NeedsYouCount.title as accessibility labels | done |
| Rows for each open request (mark, title, time; agent › task; no state word, the mark's accessible name is Needs you / Allow? / To do / Approve?) | NowView.requestRow | needs update |
| Rows for each needs-you task with nothing to answer (tap opens it) | NowView, TaskRowView | done |
| Order: auto-answer countdowns first (soonest), then newest | AppStore.nowOrder | done |
| First request unfolded; tap unfolds/folds others | NowView.unfold | done |
| More than four → "+N more" / "Show fewer" | NowView.maxRows | done |
| "Open ›" under an unfolded request (its task) | NowView → TaskDetailView | done (opens the phase 1 task page) |
| "In progress" list (Done · unread and Working) + "Agents ›" link | NowView In progress section | done (Agents is the next tab; no link) |
| "This changed — refreshed" after a 409 (4 s) | AppStore.changed, NoteBanner | done |
| "Answered: …" toast | AppStore.showToast, ToastView | done |
| New message button, Search, Quick actions (palette) in the header | — | phase 4 (new message), phase 8 (search, palette) |
| Got it / Undo on To read reports ("N older reports" fold) | — | phase 3 (Now's To read list; reading the report in its task marks it read now) |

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
| Answer dock in a stream or task (compact, or regular without room for the pane): "1 of 3 here · N more elsewhere", Next ›, then "Next · agent › task" + Skip after answering here; folds to a "N waiting" pill while typing; title clamped with More; ≤ 45% of the column | Features/Stream/AnswerViews AnswerDock, Core/Logic/Conversation DockState | done |
| Requests tray above the composer (desktop without the pane) | the dock covers it (no third surface) | n/a: the iPad shows the inspector or the dock |
| Actions pane: one card at a time with ‹ "2 of 5" › pager (oldest first, no wrap, new ones appended without moving the current), list menu to jump, auto-advance after answering, "Answered elsewhere" (743d14c) | InspectorPane ActionsSection (regular-width inspector), Core/Logic/Conversation PagerState | done ([ ] / ← → keys: phase 8 with the other shortcuts); Now keeps the phone's list of rows |
| Command run state (running, exit code, Stop) | outcome words on the stream's request line ("exit 2", "running…", "denied") | partly: Stop and the output card in phase 5 |
| Later on a request (set aside) | honoured in counts and lists (later_at / later_until) | done (reading); setting Later on a request: phase 3 (tasks: done, task menu) |
| Snooze a request (a card's foot "Snooze": 30 minutes, 1 hour, 3 hours, Tomorrow 9:00, Pick a time…; the Actions view's row menu Snooze ▸; `POST`/`DELETE /api/v3/requests/{id}/snooze`); hidden from the pager, Now, the dock and every count until its time; "Snoozed (N)" fold at the end of the Actions list / Now with when it comes back and Unsnooze; back by itself (SSE `requests`); an auto countdown paused meanwhile | — (snoozed requests already left out of the counts and lists: they carry later_at / later_until) | phase 4 |

## Agents list / sidebar (SidebarTree.tsx, AgentNav.tsx)

| Web | Native | Status |
| --- | --- | --- |
| Agent view: each agent (attention first: needs you, unread, recent), its tasks one indent step in | AgentsList.byAgent, AppStore.agentTree | done |
| Fold an agent's tasks (chevron after the name) | AgentRowView, Navigator.folded | done |
| Status view: Needs you / Done · unread / Working / Blocked / Later / Done heads | AgentsList.byStatus | done |
| Actions view (every open request: Questions, To confirm) | Now covers it on the phone | phase 3 (as a sidebar mode on iPad) |
| Four status names only (Needs you, Working, Blocked, Done); Blocked coral; unread and Later are marks | TaskState.word, Palette StateTone | done |
| Row: mark, title, time; "agent · doing now"; needs-you/unread semibold; selected = rounded rowcur; no stripes, no dividers | Rows.swift, Components.mbRow | done |
| Rows show status by mark alone (no state word; the mark's accessibility label is the status, e.g. "Working, unread"); a working task keeps its ring when unread; the Working mark (dashed ring) turns once in 3s, in unison, still under Reduce Motion (2026-12-01) | Rows.swift | needs update |
| No "N hidden" count on an agent row; an agent with no task shown has no fold chevron (Show all in the filter brings them back) (2026-12-01) | AgentRowView | needs update |
| Agent badges: needs-you count (amber), unread (blue) | AgentRowView | done |
| Chief hidden from the agent list (own tab) | AppStore.agentTree | done |
| Density (Compact/Rich) and the state filter | — | phase 3 (Rich only; every state shown) |
| Task order in the filter menu ("Sort tasks": Status (default: attention first, then recent), Recently updated, Newest first, Oldest first, Title A–Z) within each agent and each status head; agents keep the person's order; kept per browser, reset by Reset to default | — (always the Status order) | phase 3 |
| Checklist progress as a small ring (ProgressRing.tsx: 13–14 pt, 2 pt stroke, status colour, full green ring with a check) | DesignSystem/ProgressRing | done on the task page's line; sidebar/Now rows: phase 3 |
| Task-row hover card (desktop) → iOS: context-menu preview | — | phase 3 |
| Task menu: Later / Later until tomorrow 9:00 / Back from Later, Mark done / Reopen, Rename…, open agent, copy title / ID | TaskScreen TaskMenuItems (toolbar ⋯ and the title menu) | done (from the task page; sidebar rows' context menu: phase 3) |
| Manual agent order (server-persisted; coming on the web) | — | phase 3 (when the server has it) |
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
| Attachments and images as tappable cards | FileCardLabel → Quick Look of /api/attachments/{id}/raw | done (basic viewer; the full viewer and annotations: phase 5) |
| "Asked N questions → Open" / "N still open → Open" / outcome ("Lax", "exit 0", "all answered") / Details | RequestRefView (Open shows it in the dock or the inspector) | done |
| Pills under agent messages: 👍 N, Task done, Needs you | Reactions | done (sending 👍 Looks good: phase 3) |
| The person's answers: "↳ Answer to agent: “line”" (opens the question), each prompt over its answer and note | MessageRowView AnswersView | done (the short form under a nearby question: phase 3) |
| Delivery (✓ delivered / not delivered / sending) on the latest message; stand-ins "Sending…", "not sent · Retry" | MessageRowView, StandIns | done |
| Message menu: Reply, Copy text, Mark unread from here, open its task / agent | MessageRowView context menu | done (Start new task from here, Move to another task, Copy link: phase 3) |
| Task page header: status chip with a menu (Needs you / Working / Blocked / Done), progress ring + n/m, where it stands ("now: step"), chevron opening the summary, the reason and the checklist (tick; three rows around the current step, Show all N) | TaskScreen TaskHeader, StatusChip, CheckRow | done (goal criteria editing and goal runs: phase 3) |
| Rename a task in place | the title menu's Rename (navigationTitle binding) and Rename… in the task menu | done |
| A task's messages from every agent's stream, its timeline (hand-off, run, rename), "agent · N other messages · show context" | TaskModel, StreamLayout (gapSessions) | done |
| "Working on this…" with Ask for status (the fixed Markdown status request; "Sent" for 4 s) | WorkingLine, AskStatusButton | done |
| Reply box: the words a draft per stream / task (kept across size changes and relaunches), files (photo library or any file; uploaded at once with POST /api/uploads, tiles with state and remove), Send (⌘↵), a task's reply picks its agent ("To"), "Send without task" (Send's menu) | ComposerView, DraftStore | done (camera, paste, drawing, @ files, ! commands, urgent / resume for an ended agent: phases 4–5) |
| Help me reply: when the agent spoke last (no open question, no waiting command, not ended); folded by default on the phone, open on wide screens unless folded before; single / multi chips, Other…, dismiss; "Q: … → A: …" lines before the words | ReplyHelpPanel, Core/Logic/Conversation ReplyHelp | done |
| Read state: marked read 400 ms after shown, only while the conversation is on screen and the app in the foreground (never on a prefetch); "Mark unread from here" | Core/Logic/Conversation ReadMarker, ReadScheduler | done |
| Catch up card (phone): folded to one line (remembered), bullets, refresh, watched every 30 s while shown | AnswerViews CatchupCard, CatchupModel | done |
| Catch up / Actions pane beside a stream or task when the conversation keeps 480 pt (watched every 30 s while visible and active, refresh, "updated N ago", shown whole unless the pane is short → More / Less, stale / error / unavailable lines) | the split view's `.inspector` (InspectorPane), toggled from the toolbar | done |
| Fold all, artifacts grid, Linear bar, fork markers, quote-reply bubble, New task / New goal, move a message | — | phases 3, 5, 8 |
| Search | — | phase 8 |

## Elsewhere

| Web | Native | Status |
| --- | --- | --- |
| New message (⇧N): routed by `/api/v3/route` from agent profiles (always the most likely agent; low confidence / fallback shown as "best guess"; asked 600 ms after typing pauses), picker, `/api/v3/new` | — | phase 4 |
| Files pane, attachment viewer, annotations, uploads | — | phase 5 |
| Agent terminal and companion shell (WebSocket) | — | phase 6 |
| Chief tab: Chief's state and what it asks | ChiefView (status, needs-you count, its requests) | done (phase 1 placeholder) |
| Chief conversation, digest, proposals | — | phase 7 |
| Settings: devices, hosts, coding agents, notifications, Slack, Linear, passkeys | app Settings: server, connection, this device's key, Disconnect | phase 8 |
| Onboarding (first-run introduction) | Connect screen copy | phase 8 |
| Deep links (#v=task&k=…, #r=…, msg_ links) | ids in messages: RefOpener; URLs from outside (push, share): with push | partly |
| iPhone Duo band fix (PWA only) | — | n/a: a web-view bug; native layout follows size classes and safe areas |
