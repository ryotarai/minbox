# minbox v3: use cases

The person's real jobs, each as a short scenario: where it starts, what shows first, the fewest
keys/taps, and what must **not** be required. These drive the screens and the e2e specs
(`web/e2e/v3-*.spec.ts`, one per use case where practical, named after it).

Screens and the one question each answers first:

| Screen | Answers first | Way back |
| --- | --- | --- |
| **Board** (home) | What needs me, and what is moving? | — (`Esc`, `g b`, the Board tab / sidebar item) |
| **Task** | Where is this piece of work? | `Esc` → Board; browser back |
| **Agent** (stream) | What is this agent doing / saying? | `Esc` → Board; sidebar |
| **Search** | Where was that said? | `Esc` |

Vocabulary in the UI: *Board, task, agent, message, question*. Never *thread*, never *tag*: a message simply
is *about* one or more tasks (or none).

---

## UC1. Morning triage: what needs me
- **Entry**: open minbox (desktop or phone). Lands on the Board.
- **Shown first**: NEEDS YOU: the tasks and goals whose status is *needs you* (set by the agent when it asks, or by the person), each a row saying what it waits on. An open question alone never puts anything there: a task with one stays in its group with a `? n` mark, and the question is answered in the task or the agent's stream. Then GOALS, WORKING (active in the last 3 days, with agent state, PR / links, age), IDLE (collapsed: open but quiet for more than 3 days), BLOCKED (only when there is one), DONE (collapsed, last 48 h).
- **Actions**: `J/K` walk the rows, `Enter` (or a click) opens a row's task, `X` marks it done.
- **Must not be required**: opening an agent or task to see what is asked; choosing a project's thread; reading every report.
- Spec: `v3-triage.spec.ts`.

## UC2. Answer a question fast (desktop and phone)
- **Entry**: the question inside the task / agent view (a NEEDS YOU row opens its task), or a notification.
- **Shown first**: the question and its choices.
- **Actions**: one click / tap on a choice (or `1–9`); free text in "Other…" + Enter; a free-text question is answered in place on its card. Long choices wrap as a list, not giant buttons. The answer goes to the agent that asked, about the question's tasks; the task leaves NEEDS YOU when its status changes (the agent sets it back to working).
- **Must not be required**: navigating to the agent; typing a reply around the answer.
- Spec: `v3-answer.spec.ts` (desktop + phone viewport).

## UC3. Give a new request without thinking where it goes
- **Entry**: `⇧N` anywhere (or "New message" in the sidebar / Board header / Agents tab).
- **Shown first**: a composer: *To* = **Let minbox choose** with a project selected (the helper picks one of its agents whose work fits, else a new agent), else the most recently active agent (changeable to any agent or **New agent**), the text box focused.
- **Actions**: type, `⌘↵`. The view moves to that agent's stream; the agent decides: an open task (the message is about it) or new work (creates a task). Every message is about a task: chit-chat that fits no task gets a small task of its own, done at once (off the Board's open lists). The reply shows the task it is about as a plain link (`in: <task>`); a note appears under it only when the agent created a task (`→ new task <task>`) or the person moved it. A message the agent has not placed yet says "waiting for <agent> to place it in a task"; minbox does not ask the agent about it after the turn (agents place their messages on their own).
- **Must not be required**: picking or naming a task; choosing "send as task"; picking a thread.
- **Attachments**: paste an image (⌘V), drop files, or the attach button (on a phone the photo / camera picker); tiles show progress and can be removed; the sent message shows them (thumbnail → viewer). Same in the stream's and the task view's reply box.
- Spec: `v3-new-request.spec.ts` (default agent, new agent, Let minbox choose), `v3-place.spec.ts` (a reply left in no task: no request to place it comes; the agent places it later).

## UC4. Follow up on an existing piece of work
- **Entry**: Board row → `Enter` (or click), or a task chip anywhere.
- **Shown first**: the task view: title + status + agents, the messages about it from every agent in time order (header: "32 messages"), events between; the checklist / last report / facts on the side.
- **Actions**: `R` (focus reply), type, `⌘↵`. It goes to the agent most recently active on the task (shown as `to: <agent> ▾`, switchable) and is about the task (shown as `about: <task>`).
- **Must not be required**: finding which agent is on it; linking the message to the task by hand.
- Spec: `v3-follow-up.spec.ts`.

## UC5. Check progress of one task across agents
- **Entry**: a Board row: a click or `Enter` opens the full task view.
- **Shown first**: segmented progress bar `n/m`, the step now in progress, who is involved.
- **Actions**: none beyond expand / open. "Show context" between the task's messages shows the other messages around them in that agent's stream.
- **Must not be required**: reading every agent's stream.
- Spec: covered in `v3-triage.spec.ts` (expand) and `v3-follow-up.spec.ts` (context).

## UC6. See what one agent is doing / open its terminal
- **Entry**: sidebar Agents list (always visible on desktop; Agents tab on phone), `g a`, or an agent chip.
- **Shown first**: the agent's stream (one conversation, oldest → newest, scrolled to the end), with the task each message is about as a plain link (`in: <task>`); its title ("now doing"), turn state and the task it is on now in the header (one, not every task); older threads as dividers named after them; its open tasks (few, recently active first) on the side. Two agents with the same name are told apart (main / folder / host).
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
- **Entry**: `/` anywhere (Search item / tab on phone).
- **Shown first**: results as you type: TASKS (title, steps, summary) and MESSAGES (text with the match marked, agent, time, its tasks).
- **Actions**: pick a result: a task opens the task view; a message opens its agent stream scrolled to it (highlighted), or its task.
- **Must not be required**: knowing the agent or task first.
- Spec: `v3-search.spec.ts`.

## UC9. An agent hands work to another session
- **Entry**: the task view's *to* selector → another agent or **New agent**.
- **Shown first**: the composer addressed to that agent, still about the task.
- **Actions**: type, `⌘↵`. The new agent joins the task's agents; its replies about it are about the task; the task's conversation shows the hand-off as a line between messages.
- **Must not be required**: forking a thread; copying context by hand (the task id delivered with the message carries it).
- Spec: `v3-follow-up.spec.ts` (switch recipient).

## UC10. Review and close done work
- **Entry**: Board, DONE TODAY (show), or a WORKING row the agent reported done.
- **Actions**: `X` on a focused row marks done / reopens; the status menu in the task header; drag a row to another group. A message sent in a done task reopens it.
- **Must not be required**: archiving threads; marking read separately (reading a task's messages marks them read).
- Spec: `v3-triage.spec.ts` (X).

## UC11. Get notified and act from the phone
- **Entry**: a notification / the tab badge (count = NEEDS YOU: the tasks set to needs you). Phone opens on the Inbox with bottom tabs Inbox · Tasks · Agents · Chief (search is a button on the Inbox's and the Agents tab's headers).
- **Shown first**: the NEEDS YOU rows; a tap opens the task, where its question is answered with one tap.
- **Actions**: tap a choice; tap a row to open the task (status + checklist folded on top, messages, reply at the bottom); Agents tab → an agent → its stream.
- **Must not be required**: horizontal scrolling; a desktop-only gesture (drag, hover) to do any of the above.
- Spec: `v3-phone.spec.ts`.

## UC12. Read state that just works
- Messages are read when they are shown, in the stream **or** the task view; the Agents list shows unread counts, Board rows show a dot while one of the task's messages is unread.
- **Must not be required**: a "mark read" step per surface.
- Spec: `v3-read-state.spec.ts`.

## UC13. Set a goal and let an agent run toward it
- **Entry**: any message ("keep fixing until CI is green and the PR is approved"), as UC3. The agent decides it is a goal (`create_task {kind: "goal", criteria, autonomous}`).
- **Shown first**: on the Board, under GOALS: the goal with its *done when* checklist progress, its tasks, its agent, and the run state (`running · turn 3/20`) with **Pause** / **Stop** (or **Start** when not running).
- **Actions**: Start / Pause / Stop with one click (Board row or the goal view). A question from the run makes the run wait (the agent sets the task to needs you, which puts it in NEEDS YOU); answering it lets the run continue.
- **Must not be required**: typing "continue" after every turn; watching the terminal; a separate goal editor before sending.
- Spec: `v3-goal.spec.ts`.

## UC14. Ask Chief about minbox
- **Entry**: a message to Chief (its stream, the bottom bar's Ask Chief, a Slack DM to the bot), or the person's answer to one of Chief's requests. Nothing else makes Chief run: minbox sends it no events (no digest of tasks done or needing the person, no wake when the person decides one of its confirmations; the result is a note in its stream, stored delivered, and in its audit log).
- **Shown first**: Chief's answer, from the state it read just now (chief_list / chief_read): the person often already acted in the agent's stream or the task, so Chief fetches first and says so when it was already handled instead of acting again.
- **Must not be required**: telling Chief what changed since it last ran; turning off Chief's reactions to events.
- Spec: `v3-chief.spec.ts`, `v3-chief-digest.spec.ts` (old digests still show).
