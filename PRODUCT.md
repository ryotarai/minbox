# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

A PWA: the desktop browser and the iPhone home-screen app. There is no native app.

## Users

- **Primary user: the owner.** A developer who runs several coding agents (Claude Code, Pi, OpenCode) in parallel
  on their own machines and has to keep track of them and answer them when they need a decision. They use minbox
  at the desk, beside the terminals, and away from it on an iPhone (home-screen app, push notifications),
  answering when they have a moment.
- **Also: other developers.** minbox is public open source (releases on `ryotarai/minbox`). Someone installing the
  public release for the first time must not get lost: install, first start, pairing a browser and starting a
  first agent have to be clear without the owner's context.
- minbox is single-person: every browser pairs once with a device key, and over Tailscale only one Tailscale user
  is answered. Teams sharing one minbox are not a supported audience.
- The job: see what each agent is doing, answer its questions without opening a terminal, hand out new work
  without first deciding which agent gets it, and keep goals moving while away.

## Product Purpose

minbox puts coding agents, their terminals and the work they do on one screen. Each agent has one running
conversation (its stream). The agent keeps a task for each piece of work (title, one-line summary, status,
checklist). When it needs a decision it asks a question and keeps working; the person answers later, from the desk
or the phone, and the answer reaches the agent as a new turn.

Success (inferred, not confirmed): the person never has to watch a terminal or worry about a half-typed prompt,
sees at once what needs them, and agents keep working while they are away.

## Positioning

- Conversation and work are separate: one stream per agent (like a chat with a colleague, no thread to pick),
  plus tasks the agent maintains, which every message belongs to. The person organizes nothing before talking.
- Replies and answers travel through minbox's own plugin protocol (Claude Code mod, Pi extension, OpenCode
  plugin), never as keystrokes typed into the terminal, so they arrive once, in the right session, whatever
  state the terminal is in.
- Everything ships in one self-hosted binary.
- Acknowledged origin: inspired by Plannotator Inbox; some design and code ported from it under MIT
  (`THIRD_PARTY_NOTICES.md`). minbox does not depend on Plannotator at runtime.

## Operating Context

- Runs on the person's machine (`minbox start`, loopback `127.0.0.1:4848`), optionally served over Tailscale HTTPS
  so a phone can reach it. Agents can also run on other machines through a minbox host (Settings > Hosts).
- A separate terminal-host process holds the PTYs, so restarting or upgrading the server does not end running
  agents; agents resume after a reboot.
- Notifications: Web Push (iOS 16.4+ and the home-screen app), a Slack bot (notify, and reply by DM), browser
  notifications.
- Integrations: Linear (the server is the MCP client; agents get no Linear tools or tokens) and personal Slack
  (read-only user token; lists threads that need a reply; never posts). Content from them reaches agents marked
  as untrusted.
- Daily rhythm (`docs/v3/usecases.md`): morning triage of what needs the person; answering a question fast on
  desktop and phone; giving a new request without choosing where it goes ("Let minbox choose"); catching up on an
  agent; pursuing a goal until its criteria are met (set with `/goal` in the reply box); asking Chief about minbox.
- Home: there is no Inbox page any more. The home address opens the agent that most needs the person (with no
  agent, the Agents screen). The sidebar list is always beside the screens and is the one place for every task.
  The phone and the tablet have no screens of their own: the same screens, placed for the width. On the phone they
  stand one at a time: the home is the sidebar at full width, with every open request in the Actions dock under it.

## Capabilities and Constraints

Terminology (UI vocabulary: *task, agent, message, question*; never "thread", never "tag"):

- **Project**: a folder; a tile in the projects rail.
- **Agent**: a Claude Code, Pi or OpenCode session in a project folder; working or idle.
- **Stream**: the one conversation per agent. Each message is about one task ("in: <task>").
- **Task**: title, summary, status (working, needs you, blocked, done) and a checklist the person can also tick;
  created and updated by the agent (`create_task` / `update_task`).
- **Request / question**: what an agent asks: pick one, pick any or free text (recommended answer, pros and cons,
  Other, Skip, an auto-answer countdown with "Wait for me"); actions only the person can do; approvals; commands to
  allow or deny. Answers return to the agent under "## Answers to your questions".
- **Needs you**: tasks and requests waiting on the person; the first group of the sidebar's Status view (and first in
  its All view). Open requests are answered in the Catch up / Actions pane beside an agent or a task, or in its dock where the pane has no room (the phone's home has one for every open request).
- **Goal**: an outcome, free text (`/goal …`: done when what it says is true, as the agent judges) or with "done when" criteria; minbox can keep the agent going until it is done.
- **Catch up**: a helper's short summary of where an agent or task stands, in a pane beside the stream.
- **Chief**: minbox's operator agent, one Claude Code session the person starts and stops; it acts only when
  written to, every call is audited, and its proposals come to the person as requests.
- Also: Help me reply, Let minbox choose, Decision mode, Search (`/`), quick actions (`⌘K`), side panes
  (Terminal, companion Shell, Files with a viewer), an attachment viewer you can draw on, Markdown / HTML /
  Mermaid previews.

Constraints:

- One Go binary with the web UI and the agent plugins embedded; never add a separate plugin-install step.
  SQLite (pure Go). Self-hosted and local-first. macOS and Linux, arm64 and amd64; macOS binaries are not signed.
- Security: every browser, including one on the same machine, pairs once with a device key; agents use
  per-agent tokens; the pairing-accept command works only on an interactive terminal; host requests are signed;
  the helper model sends recent text to its provider.
- Supported agents: Claude Code (with mod support), Pi 1.x, OpenCode 2.x.

Known stale text (not fixed here): `README.md` still describes the Board as home, the manifest description is
"Your inbox for coding agents", and `WHAT.md` describes the original Inbox layout with Claude Code only.

## Brand Commitments

- Name: "minbox", lowercase everywhere (also the manifest `name` and `short_name`).
- Language: UI copy is English and stays English. Text agents write to the person (messages, requests, task
  summaries) is in the person's own language.
- Voice: plain and colleague-like (inferred from the UI strings and docs); the vocabulary rule above is binding.
- Icons: `web/public/favicon.svg`, `icon-192.png`, `icon-512.png`, maskable icons, `apple-touch-icon.png`,
  `badge.svg`, `badge-96.png`.
- License: MIT.

## Evidence on Hand

- Docs: `README.md`, `WHAT.md` (Japanese, partly stale), `docs/v3/` (redesign, use cases, API, screens),
  `docs/pwa.md`, `docs/agents.md`, `docs/linear.md`, `docs/slack-personal.md`.
- Real screenshots: `docs/img/readme/` (hero-desktop, board, terminal, phone-trio, notifications); board.png shows
  the removed Board.
- Playwright e2e per use case: `web/e2e/v3-*.spec.ts`.
- No testimonials, customers, usage numbers or pricing exist. None may be invented.

## Product Principles

1. Questions come to the person; the person never hunts for them. Answer in place with one click or tap, from any
   screen, including the phone.
2. One stream per agent; the work is tasks the agent maintains. The person organizes nothing before talking.
3. Agents keep working while the person is away. Answers never depend on terminal state and are never typed as
   keystrokes.
4. One self-hosted binary, local-first, explicit pairing. External content (Slack, Linear) is always untrusted.
5. Desktop and phone are both first-class: the phone gets one screen at a time, not a shrunken desktop. A
   first-time user of the public release must be able to find their way without help.

## Accessibility & Inclusion

- Pinch-zoom is disabled on purpose (`maximum-scale=1, user-scalable=no` in `web/index.html`), at the owner's
  request, to stop iPhone zoom; text inputs are at least 16px so iOS does not zoom on focus. Keep both.
- `prefers-reduced-motion` is respected; light, dark and system themes; adjustable text size; keyboard
  shortcuts throughout (J/K, `⌘K`, 1-9 on choices).
- Required standard (for example WCAG AA): open.
