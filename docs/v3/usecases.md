# minbox v3: use cases

The person's real jobs, each as a short scenario: where it starts, what shows first, the fewest
keys/taps, and what must **not** be required. These drive the screens and the e2e specs
(`web/e2e/v3-*.spec.ts`, one per use case where practical, named after it).

Screens and the one question each answers first:

| Screen | Answers first | Way out (no ‹ back button: the sidebar, or its ☰ drawer, moves between places; the browser's back walks the history) |
| --- | --- | --- |
| **Sidebar list** (beside the screens on a desktop and a landscape tablet; the ☰ drawer on a portrait tablet's agent page and on every phone screen but the home; the phone's home at full width) | What needs me, and what is moving? Agents with their tasks (Agent), tasks by status (Status), every task in one list (None), from the filter menu's Group by; grouped by Status or None, the agents side by side across the top (a tap opens one) | — (always there; phone: it is the first screen) |
| **Actions** (the Catch up / Actions pane beside an agent or a task; where it has no room, the dock above the reply box; on the phone's home, the dock under the sidebar with every open request) | What waits on me, right now? One request at a time (‹ › and the list), one tap answers | 0 on the phone's home |
| **Agents** | Which agent do I want? (a switcher: type, `Enter`) | the sidebar; browser back |
| **Agent** (stream; the home address opens the one that most needs me) | What is this agent doing / saying? | the sidebar; on a task, the header's agent name (or `Esc`) → its stream; browser back |
| **Search** (a floating dialog over any screen, not a page) | Where was that said? Tasks done before this week | `Esc` (or a press outside; phone: Cancel) |

There is no Inbox page (removed in the UI overhaul) and no separate Tasks screen: the sidebar's list is
the one place for every task; a task opens in its agent's page. Vocabulary in the UI: *task, agent, message, question*. Never *thread*, never *tag*: a message simply
is *about* one or more tasks (or none).

---

## UC1. Morning triage: what needs me
- **Entry**: open minbox. Desktop: lands on the agent that most needs the person (the sidebar's Agent view order), the sidebar beside it; with no agent, Agents. Phone: the home, the sidebar at full width (the same list), with every open request in the Actions dock under it (answered in place).
- *The rest of this use case describes the removed Inbox; the sidebar grouped by Status (the filter menu's Group by) now groups the tasks the same way.*
- **Shown first**: NEEDS YOU (tasks set to *needs you*, and each open blocking request as a row), TO READ (finished work whose report is unread), WORKING (its quiet tasks, read and still for 24 h, folded inside it as "Quiet for 24h+ · n"), WAITING ON OTHERS, LATER, DONE (Today or This week). Each group folds.
- **Actions**: `J/K` walk the rows (folded ones skipped), a click selects one (its task beside the list), `O`/`Enter` its reply box, `⇧L` Later; a row's right-click / long press: rename, done, its agent's page.
- **Must not be required**: opening an agent or task to see what is asked; choosing a project's thread; reading every report.
- Spec: `v3-triage.spec.ts`.

## UC2. Answer a question fast (desktop and phone)
- **Entry**: a request in the Catch up / Actions pane or its dock (the phone's home has one for every open request), the task in its agent's page, the agent's stream, or a notification.
- **Shown first**: the question and its choices.
- **Actions**: one click / tap on a choice (or `1–9`); free text in "Other…" + Enter; a free-text question is answered in place on its card. Long choices wrap as a list, not giant buttons. The answer goes to the agent that asked, about the question's tasks; the task leaves NEEDS YOU when its status changes (the agent sets it back to working).
- **Desktop pane**: beside an agent's stream or a task, the Catch up / Actions pane shows the open requests one at a time, the oldest first: `‹` / `›` (or `[` / `]`, `←` / `→` with the pane focused, or a sideways two-finger trackpad swipe or finger swipe over it: one step per gesture, no wrap) step through them, "2 of 5" says where, the list button lists them all to jump to one. An answer moves on to the next; one answered elsewhere moves to its neighbour ("Answered elsewhere"); a new one does not move the one shown.
- **Must not be required**: navigating to the agent; typing a reply around the answer.
- Spec: `v3-answer.spec.ts` (desktop + phone viewport), `v3-catchup-pager.spec.ts`, `v3-catchup-swipe.spec.ts`.

## UC3. Give a new request
- **Entry**: an agent's stream (its reply box), Chief, or **New message** from anywhere: the sidebar's row above Search (on a phone too: its home is the sidebar), ⌘K › New message, ⌘N (where the browser lets it through: the installed app's window; a browser tab keeps ⌘N / Ctrl+N for a new window) and ⌃⌥N on a Mac / Alt+Shift+N elsewhere (every browser passes it; both in Settings › Keyboard). The dialog asks for the agent first: the sidebar's agents in its order (Chief not among them), each with its status dot, name and project, filtered as the person types (case-insensitive, on the name or the project); ↑ / ↓ and Enter or a click pick; opened on an agent's page that agent is highlighted first. Then the stream's own reply box addressed to it (files, paste, drop, drawing, @ files, `/goal`, `!command`), its To chip going back to the list; Send (⌘↵) posts to the agent's stream and opens it. Esc closes; the draft (words and files, one for the dialog) stays until sent, also across a change of agent. minbox never picks the agent itself (the earlier dialog that routed by the words was removed on 2026-12-01). On a phone the dialog is a full-height sheet. Spec: `v3-compose.spec.ts`.
- **Shown first**: the agent's stream with its reply box focused.
- **Actions**: type, `⌘↵`. The agent decides: an open task (the message is about it) or new work (creates a task). Every message is about a task: chit-chat that fits no task gets a small task of its own, done at once (straight to DONE). The reply shows the task it is about as a plain link (`in: <task>`); a note appears under it only when the agent created a task (`→ new task <task>`) or the person moved it. A message the agent has not placed yet says "waiting for <agent> to place it in a task"; minbox does not ask the agent about it after the turn (agents place their messages on their own).
- **Must not be required**: picking or naming a task; choosing "send as task"; picking a thread.
- **Attachments**: paste an image (⌘V), drop files, or the attach button (on a phone the photo / camera picker); tiles show progress and can be removed; the sent message shows them (thumbnail → viewer). Same in the stream's and the task view's reply box.
- Spec: `v3-new-request.spec.ts` (new work, a follow-up, chit-chat), `v3-place.spec.ts` (a reply left in no task: no request to place it comes; the agent places it later).

## UC4. Follow up on an existing piece of work
- **Entry**: a task row in the sidebar (it opens in its agent's page), or a task chip anywhere.
- **Shown first**: the task view: title + status + agents, the messages about it from every agent in time order (header: "32 messages"), events between; the checklist / last report / facts on the side.
- **Actions**: `R` (focus reply), type, `⌘↵`. It goes to the agent most recently active on the task (shown as `to: <agent> ▾`, switchable) and is about the task (shown as `about: <task>`).
- **Must not be required**: finding which agent is on it; linking the message to the task by hand.
- Spec: `v3-follow-up.spec.ts`.

## UC5. Check progress of one task across agents
- **Entry**: a task row in the sidebar (grouped by Agent, Status or None: the filter menu's Group by): the task in its agent's page.
- **Shown first**: segmented progress bar `n/m`, the step now in progress, who is involved.
- **Actions**: none beyond expand / open. "Show context" between the task's messages shows the other messages around them in that agent's stream.
- **Must not be required**: reading every agent's stream.
- Spec: covered in `v3-triage.spec.ts` (expand) and `v3-follow-up.spec.ts` (context).

## UC6. See what one agent is doing / open its terminal
- **Entry**: **Agents** (the sidebar row or ⌃⌥A: type part of its name, `Enter`; the Agents tab on a phone), ⌘K @, or an agent's row in the sidebar.
- **Shown first**: the agent's stream (one conversation, oldest → newest, scrolled to the end), with the task each message is about as a plain link (`in: <task>`); its title ("now doing"), turn state and the task it is on now in the header (one, not every task); older threads as dividers named after them; its open tasks under it in the sidebar (a phone: the sheet behind `Tasks N ›`). Two agents with the same name are told apart (main / folder / host).
- **Actions**: `T` / the Terminal button opens the terminal beside the stream; ``Ctrl+` `` the shell; Files button the files pane.
- **Must not be required**: picking a thread; a separate terminal page.
- Spec: `v3-agent-stream.spec.ts`.

## UC7. Move a message to the right task
- **Entry**: a message's `⋯` menu: **Move to another task…** (**Put in a task…** on one the agent has not placed yet). Every message belongs to exactly one task: there is no "Not about a task" and no "Also about another task"; a message's task can only be replaced, not removed or added to.
- **Shown first**: the task picker: open tasks filtered as you type, "+ New task “…”" last.
- **Actions**: type, `Enter`. On an agent reply, the person's message it answered moves with it; a task created by mistake that is left with no messages is removed.
- **Must not be required**: moving two messages one by one; going to the task to delete it; knowing any word for the link ("tag").
- Spec: `v3-move.spec.ts`.

## UC8. Find something said last week
- **Entry**: Search, a floating dialog over whatever is open (there is no Search page; an old `#v=search` link opens the dialog over the home address): the sidebar item, its key from anywhere, the reply box included (⌃⌥F on a Mac, Ctrl+Shift+F elsewhere; Settings › Keyboard; not inside a terminal), ⌘K › Search, and on a phone the button in the headers (there a full-height sheet with Cancel). Tasks done before this week are found here (the sidebar lists done tasks of this week only).
- **Shown first**: the input has the focus; results as you type: TASKS (title, steps, summary) and MESSAGES (text with the match marked, agent, time, its tasks); the project chips (two projects or more) narrow them to one project.
- **Actions**: pick a result (a click, or ↑/↓ then Enter): a task opens in its agent's page; a message opens its agent stream scrolled to it (highlighted), or its task; either closes the dialog. A result's right-click menu is the list's (a task's menu; Open, Open in new tab, Copy text, Copy link for a message). Esc or a press outside closes it and the focus goes back where it was.
- **Must not be required**: knowing the agent or task first.
- Spec: `v3-search.spec.ts`.

## UC9. An agent hands work to another session
- **Entry**: the task view's *to* selector → another agent or **New agent**.
- **Shown first**: the composer addressed to that agent, still about the task.
- **Actions**: type, `⌘↵`. The new agent joins the task's agents; its replies about it are about the task; the task's conversation shows the hand-off as a line between messages.
- **Must not be required**: forking a thread; copying context by hand (the task id delivered with the message carries it).
- Spec: `v3-follow-up.spec.ts` (switch recipient).

## UC10. Review and close done work
- **Entry**: the sidebar: To read (unread reports), Done (grouped by Status).
- **Actions**: a row's menu: Mark done / Reopen; the status menu in the task header. A message sent in a done task reopens it.
- **Must not be required**: archiving threads; marking read separately (reading a task's messages marks them read).
- Spec: `v3-triage.spec.ts` (X).

## UC11. Get notified and act from the phone
- **Entry**: a notification / the tab badge (count = NEEDS YOU: the tasks set to needs you). Phone opens on its home: the desktop's sidebar at full width (grouped by Agent / Status / None from its filter menu, then Agents, Search, Chief, Settings), the Actions dock with every open request at its bottom; no bottom tabs, no screen of the phone's own. A notification opens the task with its open request in the dock above the reply box (that task's requests only; "N waiting elsewhere ›" leads back home).
- **Shown first**: the sidebar's rows (Needs you first when grouped by Status) and the first open request in the dock; one tap answers it.
- **Actions**: tap a choice; tap a row to open the task full screen (the desktop's header line and task bar on top, messages, reply at the bottom; ☰ opens the sidebar as a drawer, the browser's / OS's back goes home); long press for its menu; Agents → an agent → its stream.
- **Must not be required**: horizontal scrolling; a desktop-only gesture (drag, hover) to do any of the above.
- Spec: `v3-phone.spec.ts`.

## UC12. Read state that just works
- Messages are read when they are shown, in the stream **or** the task view; the Agents screen shows unread counts, sidebar task rows are bold while one of the task's messages is unread.
- **The read rule** (`useMarkRead`, web/src/v3/data.ts): an agent message becomes read only once the person has seen it, that is when all of these hold for 0.4 s:
  - it is in the view that shows (the agent's stream, or the task open in its agent's page; the stream reads nothing while a task shows in its place);
  - its row is on screen in that view's scroller (at least half of it, or, a tall one, half the scroller). Opening an agent lands at its first unread message ("New") and reads what is on screen there; the messages below stay unread until scrolled to;
  - the page is visible **and focused**: a background tab, a minimized window, or a window left open on another screen while the person works elsewhere reads nothing; what came meanwhile is read once they are back on it;
  - in Chief's floating panel (it comes back open after a reload and sits beside whatever the person does), the pointer is over the panel or the focus in it.
- **Nothing else reads**: hovering a row or its hover card, Catch up, the Actions pane and its pager, the Actions dock, the sidebar, notifications, a fetch of any endpoint (no GET marks anything read; only `POST /api/v3/read`, and Chief's `got_it` when the person asks for it). Answering a request answers it (the task leaves Needs you); it does not read the message that asked it or the rest of the task: the person may answer from a one-line card without the task's messages ever on screen.
- **What the person looks at stays listed**: the sidebar's filter (Working + Needs you + Unread by default) hides a task once it is read and nothing else keeps it (a done one), but not under the person's eyes: the open task stays listed (and selected) while it is open, and while an agent's stream is open each of its tasks the list showed meanwhile stays, under the heading and in the place it had. They go once the person opens something else (another task, another agent, another screen); one they set aside (Later) or set done by hand themselves goes at once. (The phone sheet's task list keeps its own rule, `useStickyDone`.) The phone shows one screen at a time, so its home (the sidebar) is never beside an open task.
- **Must not be required**: a "mark read" step per surface.
- Spec: `v3-read-state.spec.ts`, `v3-read-rule.spec.ts`.

## UC12b. Choose how the sidebar lists tasks
- **Entry**: the introduction's step 2 (a fresh server), and the first load of a new minbox release in each browser (the server's version from `GET /api/about`, without a build's `-N-gSHA` / `-dirty`; the release last asked about is kept in localStorage `minbox:sidebar-chooser-seen`; a build with no release, `dev`, never asks).
- **Shown first**: two presets with a preview each (the real sidebar drawn with dummy data): **By status, compact** (Status, Compact; Needs you, Working, Blocked, Done) and **By agent, rich** (Agent, Rich; the default filter), then Group by, Density, Sort and Show to adjust; a change makes it Custom, previewed as set.
- **Actions**: pick a preset, adjust, `Use this layout` (introduction: Continue); on an upgrade `Keep current` (focused; Escape too) changes nothing. It is asked once per release; afterwards the sidebar's own switch and filter menu change the same settings (no palette entry: owner decision, 2026-12-01).
- **Must not be required**: choosing before using the app on an upgrade (Keep current is one key); knowing the filter menu exists.
- Spec: `sidebar-chooser.spec.ts`, `onboarding.spec.ts`.

## UC13. Set a goal and let an agent run toward it
- **Entry**: any message ("keep fixing until CI is green and the PR is approved"), as UC3. The agent decides it is a goal (`create_task {kind: "goal", criteria, autonomous}`).
- **Shown first**: in the sidebar, in its agent's tasks (or its status group) with a goal mark and its *done when* progress; selected: its criteria, its agent, and the run state (`running · turn 3/20`) with **Pause** / **Stop** (or **Start** when not running).
- **Actions**: Start / Pause / Stop with one click (the goal view, or the row's menu). A question from the run makes the run wait (the agent sets the task to needs you, which puts it in NEEDS YOU); answering it lets the run continue.
- **Must not be required**: typing "continue" after every turn; watching the terminal; a separate goal editor before sending.
- Spec: `v3-goal.spec.ts`.

## UC14. Ask Chief about minbox
- **Entry**: a message to Chief (its stream, the bottom bar's Ask Chief, a Slack DM to the bot), or the person's answer to one of Chief's requests. Nothing else makes Chief run: minbox sends it no events (no digest of tasks done or needing the person, no wake when the person decides one of its confirmations; the result is a note in its stream, stored delivered, and in its audit log).
- **Shown first**: Chief's answer, from the state it read just now (chief_list / chief_read): the person often already acted in the agent's stream or the task, so Chief fetches first and says so when it was already handled instead of acting again.
- **Must not be required**: telling Chief what changed since it last ran; turning off Chief's reactions to events.
- Spec: `v3-chief.spec.ts`, `v3-chief-digest.spec.ts` (old digests still show).
