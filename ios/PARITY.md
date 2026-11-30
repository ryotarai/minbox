# Web ↔ iOS parity

The owner's rule: the native app keeps **the same feature set as the web UI**, now and as the web
evolves. This file maps every web v3 feature (web/src/v3, docs/v3/usecases.md, docs/v3/api.md,
docs/api-contract.md) to its native state. **A change to the web UI updates this file in the same
commit** (a new row, or a row moved to "needs update"); a native phase ticks rows off.

Status: **done** (in the app, verified) · **phase N** (planned; phase 2 stream/task, 3 catch up,
4 new message, 5 files, 6 terminal, 7 Chief, 8 settings and the rest) · **n/a** (with the reason) ·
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
| SSE `catchup`, `suggestions`, `notifications`, `hosts`, `devices`, `settings`, `chief`, `usage`, `open`, `slack`, `linear` | ignored for now | phase of the feature that reads each |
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
| Got it / Undo on To read reports ("N older reports" fold) | — | phase 2 |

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
| Requests tray above the composer, answer dock in a stream ("Next · agent › task", folds to a pill while typing) | — | phase 2 |
| Actions pane: one card at a time with ‹ "2 of 5" › pager (oldest first, no wrap, new ones appended without moving the current), list menu to jump, auto-advance after answering, "Answered elsewhere" (743d14c) | — | phase 2 (the iPad's agent/task detail); Now keeps the phone's list of rows |
| Command run state (running, exit code, Stop) | — | phase 2 |
| Later on a request (set aside) | honoured in counts and lists (later_at / later_until) | done (reading); setting Later: phase 2 |

## Agents list / sidebar (SidebarTree.tsx, AgentNav.tsx)

| Web | Native | Status |
| --- | --- | --- |
| Agent view: each agent (attention first: needs you, unread, recent), its tasks one indent step in | AgentsList.byAgent, AppStore.agentTree | done |
| Fold an agent's tasks (chevron after the name) | AgentRowView, Navigator.folded | done |
| Status view: Needs you / Done · unread / Working / Blocked / Later / Done heads | AgentsList.byStatus | done |
| Actions view (every open request: Questions, To confirm) | Now covers it on the phone | phase 2 (as a sidebar mode on iPad) |
| Four status names only (Needs you, Working, Blocked, Done); Blocked coral; unread and Later are marks | TaskState.word, Palette StateTone | done |
| Row: mark, title, time; "agent · doing now"; needs-you/unread semibold; selected = rounded rowcur; no stripes, no dividers | Rows.swift, Components.mbRow | done |
| Rows show status by mark alone (no state word; the mark's accessibility label is the status, e.g. "Working, unread"); a working task keeps its ring when unread; the Working mark (dashed ring) turns once in 3s, in unison, still under Reduce Motion (2026-12-01) | Rows.swift | needs update |
| No "N hidden" count on an agent row; an agent with no task shown has no fold chevron (Show all in the filter brings them back) (2026-12-01) | AgentRowView | needs update |
| Agent badges: needs-you count (amber), unread (blue) | AgentRowView | done |
| Chief hidden from the agent list (own tab) | AppStore.agentTree | done |
| Density (Compact/Rich) and the state filter | — | phase 2 (Rich only; every state shown) |
| Task order in the filter menu ("Sort tasks": Status (default: attention first, then recent), Recently updated, Newest first, Oldest first, Title A–Z) within each agent and each status head; agents keep the person's order; kept per browser, reset by Reset to default | — (always the Status order) | phase 2 |
| Checklist progress as a small ring (was "2/10") | — | phase 2 (row note); task page shows done/all |
| Task-row hover card (desktop) → iOS: context-menu preview | — | phase 2 |
| Task menu: Later / Move back, rename, status | — | phase 2 |
| Manual agent order (server-persisted; coming on the web) | — | phase 2 (when the server has it) |
| Agents by project, project rail, project icons/hues | — | phase 2 |
| Stuck / stale / usage-limit agent notes | — | phase 2 |

## Agent and task pages (StreamView.tsx, TaskView.tsx, AgentTasks.tsx)

| Web | Native | Status |
| --- | --- | --- |
| Agent page metadata (status, coding agent, project, folder, host), its open requests, its tasks | AgentDetailView | done (phase 1 placeholder page) |
| Task page: title, status, reason, summary, checklist/criteria, report, agent, project, its open requests | TaskDetailView | done (phase 1 placeholder page) |
| The stream (flat rows, Markdown, task chips, day pills, "new" rule, load older, events) | "Stream view comes in phase 2" | phase 2 |
| Reply box (attachments, urgent/resume), Help me reply suggestions | — | phase 2 |
| Task timeline (events), goal criteria and autonomous runs, New task / New goal, rename, move a message | — | phase 2 |
| Read state (`/api/v3/read`, unread), "Mark unread from here" | — | phase 2 |
| Catch up card / pane (watch every 30 s, refresh) | — | phase 3 |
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
| Deep links (#v=task&k=…, #r=…, msg_ links) | Navigator.Route | phase 2 |
| iPhone Duo band fix (PWA only) | — | n/a: a web-view bug; native layout follows size classes and safe areas |
