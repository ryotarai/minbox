# Coding agents: Claude Code, Pi and OpenCode

minbox runs a coding agent in each session's terminal and talks to it through a small integration
loaded into the agent (a mod for Claude Code, an extension for Pi, a plugin for OpenCode). Three agents are
supported; **any one alone is enough**: minbox starts, shows its UI and runs sessions on a machine that has only Pi
or only OpenCode (no `claude` binary), or only Claude Code. OpenCode specifics: [opencode.md](opencode.md).

| | Claude Code | Pi | OpenCode |
| --- | --- | --- | --- |
| Package | `claude` (Claude Code with mod support) | `pi`: `@earendil-works/pi-coding-agent` 1.x (Node 22.19+). Not the deprecated `@mariozechner/pi-coding-agent` 0.x | `opencode` 2.x ("V2"); 1.x is listed as unsupported |
| Integration | `plugin/minbox` (hooks module), `--plugin-dir` | `plugin/pi/minbox.ts`, `-e` | `plugin/opencode` (V2 server plugin), `OPENCODE_CONFIG_CONTENT` `plugins` |
| Command (flag / env / default) | `--claude` / `MINBOX_CLAUDE` / `claude` | `--pi` / `MINBOX_PI` / `pi` | `--opencode` / `MINBOX_OPENCODE` / `opencode` |
| Tool names the agent sees | `mcp__minbox__send_message`, … | `minbox_send_message`, … | `minbox_send_message`, … |
| Subagents / orchestrator prompt | yes | yes (minbox's `minbox_subagent` tool: background runs, resume; Pi's own orchestration variant plus a tool section) | yes (OpenCode's `subagent` tool; plus an OpenCode section) |
| Conversation id | chosen by minbox, `--session-id`, later `--resume` | chosen by minbox, `--session-id` (create-or-continue) | chosen by minbox (`ses_…`), created by minbox before the start, `--session` |
| Instructions | on the server's machine the mod's system prompt section, sent again when it changes (docs/mod-protocol.md); elsewhere `--append-system-prompt`; the mod re-injects either way | `--append-system-prompt` | the plugin's `context` hook, every request |
| Folder change | fresh conversation + note | fresh conversation + note | the session moves with the project |
| Remote hosts | yes | yes: Pi and Node 22.19+ on that machine | yes: OpenCode 2 on that machine |
| Permission prompts | none in minbox's setup | none: Pi has no permission system. It runs with your user's permissions. Use a container if you want a boundary | `--auto`: approved unless your OpenCode configuration denies it |

## How agents are modelled

* `internal/agent` holds the `Agent` interface and the adapters (`claude.go`, `pi.go`, `opencode.go`). The server asks
  the adapter for everything that depends on the agent: the command line and extra environment, a fresh
  conversation id, the tool-name prefix for the instructions text, the "this thread moved folder" note,
  capabilities, and the headless (one-shot) run.
  Termhost, threads, questions, the pending queue, attachments, Slack and the whole `/api/agent/*`
  API do not know the agent kind.
* A session has an agent: `sessions.agent` (`claude` | `pi` | `opencode`; `kind` still says `claude` | `shell`, and a Pi
  or OpenCode session has `kind: "claude"`, i.e. "a session with the inbox"). Existing rows get `claude` by migration.
  The columns `claude_session_id` / `prev_claude_session_id` / `prev_chain` and the API keys with those
  names keep their names; they hold the agent's conversation id whatever the agent is.
* A project has an optional default: `projects.default_agent` (`""` follows the setting).
* The agent of a new session is, in order: the request's `agent`, the project's `default_agent`, the
  `default_agent` setting, then `Commands.Choose`: Claude Code if it is usable, else Pi, else OpenCode
  (so on a Pi-only machine the default is Pi). "Installed" means the first word of the configured
  command is found on `PATH`; minbox never runs Claude Code or Pi to find out. OpenCode is also asked its
  version (`opencode --version`, cached per executable): only 2.x is "supported"; "usable" = installed and supported.
* `GET /api/agents` lists all three with `installed`, `command`, `path`, capabilities, `version`/`supported`/`reason`
  and the effective `default`; with `?host_id=` the list is that remote host's (see "Remote hosts"). The UI shows an
  agent picker in New session only when more than one is usable on the chosen host, a "Coding agents" block in
  Settings → Capabilities (with a line per remote host), each remote host's agents in Settings → Hosts, and a small
  "Pi" / "OpenCode" tag on their sessions.
* **One instruction text.** `buildInstructions` in `internal/server/sessions.go` is written once with
  Claude Code's tool names (`mcp__minbox__send_message`); `buildInstructionsFor(agent, …)` swaps the prefix
  for the agent's (`minbox_`), leaves out the orchestrator block when the agent has no subagents (all three have them; Pi
  gets its own variant of the block), and adds Pi's or OpenCode's subagent section. The command line (`--append-system-prompt`) and the hello answer carry the
  same text (OpenCode gets it only from the hello). For Claude Code the result is byte-identical to before.

## Claude Code's folder trust

Claude Code asks "Is this a project you created or one you trust?" the first time it runs in a folder, and an interactive
session has no flag to skip it, so a session minbox starts would wait there. With the setting `claude_trust_folders`
(Settings → Capabilities, "Trust folders Claude starts in", on by default) minbox records the folder as trusted first
(`internal/claudetrust`), for every start of a Claude Code session: new, resume, restart, a fork and the start in a new folder
after the project moved (all go through `sessionManager.spawn`). Pi, OpenCode and shells are left alone.

* **Where** (read from Claude Code 2.1.x): the global config `$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`
  (`.claude-custom-oauth.json` with `CLAUDE_CODE_CUSTOM_OAUTH_URL`; a non-empty legacy `<config dir>/.config.json` wins),
  key `projects["<abs path>"].hasTrustDialogAccepted: true`. Claude Code accepts a record on the folder or one above it (up
  to the git root). minbox writes the cleaned absolute path and the symlink-resolved one when it differs (`/tmp` vs
  `/private/tmp`). Never the home folder or `/` (Claude Code never records home: it would trust everything below it).
* **Which machine**: this machine's sessions are done by the server, with the session's environment (its `HOME` and
  `CLAUDE_CONFIG_DIR`). A remote host's spawn request carries `trust_claude_folder: true`; the host does it on its machine,
  with the environment the process gets. A host older than that field ignores it (no protocol bump): Claude Code there asks
  as before.
* **How it writes**: nothing when the record is there. Otherwise under Claude Code's own lock (the directory
  `<file>.lock`; waits up to 3 s, never breaks a lock), the file is re-read, only the one key is added (a missing entry is
  created as `{"hasTrustDialogAccepted": true}`, as Claude Code's own runner seeds them), every other value is kept as
  written (raw JSON: numbers keep their precision, key order kept), and it is written to a temp file next to it with the same
  mode, synced and renamed over it, only if the file did not change since it was read (else again, a few times). A symlinked
  config stays a link. A missing file is not created (Claude Code has not run with that config yet); one that is not a JSON
  object is not touched. Nothing fails the spawn: problems are logged as `trust: …` lines (never the file's contents).
* Tests: `internal/claudetrust/trust_test.go`, `internal/server/trust_test.go` (this machine and an in-process remote host),
  `internal/termhost/trust_test.go`, `web/e2e/trust.spec.ts`. The Go tests and the e2e suite run with a temporary
  `HOME`/`CLAUDE_CONFIG_DIR` (`TestMain`, `playwright.config.ts`); `claudetrust` also refuses to write under the real home
  folder from a test binary.

## Nothing needs `claude`

* Startup, `GET /api/agents`, `/api/about`, the UI and creating a Pi session never run or require `claude`.
* **Helper runs** (reply questions, picking the project of a Slack DM) used to call `claude -p`. They now go
  through `helperPlan` in `internal/server/suggest.go`: `MINBOX_SUGGEST_COMMAND` (a Claude-format helper,
  used by the tests) wins; otherwise the default agent runs the helper; if it is not installed another one does;
  OpenCode only when neither Claude Code nor Pi is installed (opencode.md, "Helper runs"); if none is, the error is
  `agent.ErrNoneInstalled`: the suggestions endpoint answers
  `{"questions": [], "reason": "no_agent"}` and a Slack DM falls back to the fallback project. Never a crash.
* Claude's helper is unchanged (`claude -p … --json-schema`, Haiku). Pi's is
  `pi --print --offline --no-session --no-tools --no-extensions --no-skills --no-prompt-templates --no-context-files --no-themes --system-prompt <system + schema> [--model M] "<answer in JSON>"`
  with the prompt on stdin, run in an empty temp directory. **Pi cannot enforce a JSON Schema**, so the
  schema is repeated in the system prompt and the answer is read leniently (`agent.jsonObjectIn`: the whole
  output, a fenced block, or the first parsable `{…}`). The existing validation stays: the Slack pick
  only accepts an id of an existing project, reply questions and options are trimmed, deduplicated and capped.
  The model of Pi's helper is Pi's own default unless `MINBOX_PI_HELPER_MODEL` is set (for example
  `anthropic/claude-haiku-5-5`); the Claude-only `MINBOX_PICK_MODEL` does not apply to it.

## Pi specifics

* **Launch**: `pi [your flags] -e <data dir>/pi-extension/<hash>/pi/minbox.ts --session-id <uuid>
  --append-system-prompt <instructions>` in the session's folder, in the PTY, as an interactive TUI (not RPC).
  Put model/provider options in the command: `--pi "pi --model anthropic/sonnet:high"`; otherwise Pi's own
  configuration decides. minbox also does not touch `~/.pi`.
* **Project notes**: Pi reads `AGENTS.md` and `CLAUDE.md` from the folder upwards (minbox does not pass
  `-nc`). They are the project's own notes; the Claude-specific parts of a `CLAUDE.md` (mod names, subagent rules)
  can confuse Pi, so keep such parts in a form Pi can ignore. The helper runs use `--no-context-files`.
* **Resume**: `--session-id <uuid>` opens the conversation of that id in the folder's session directory
  and creates it if missing (`Warning: No project session found with id …; creating a new session with that id`).
  So a new and a resumed session have the same command line. minbox logs whether the session file exists.
  The extension reports the id and file in its hello at every session start; `/new` or `/resume` inside Pi restart the
  extension, so minbox follows to the new id.
* **Folder change**: like Claude Code, Pi keeps conversations per folder
  (`<agent dir>/sessions/--<path with / \ : as ->--/<timestamp>_<id>.jsonl`). When a project's folder changes and
  the old conversation has a file, the session starts a fresh conversation in the new folder and the instructions say
  where the old session file is (`agent.pi.RelocationNote`). Resuming the old file across folders with
  `--session <path>` might work in Pi but is **not verified**; it would be better than a new conversation.
* **Extension** (`plugin/pi/minbox.ts`, loaded by Pi's jiti, no build): a thin proxy of mod protocol 1
  (docs/mod-protocol.md). Its tools (`minbox_send_message`, `minbox_read_stream`, `minbox_set_session_title`,
  `minbox_open_url`, the task tools and the read-only navigation tools) are the server's (`GET /api/agent/tools`,
  calls through `POST /api/agent/tool`); `tool_call` applies the server's guards (Bash commands that open a page on the host);
  `agent_start` / `agent_settled` go to the server as turn events (working / idle); a long poll on `/api/agent/pending?proto=1`
  claims the person's messages once Pi has been idle for 2 s and the person is not typing, delivers them with
  `pi.sendUserMessage` and marks them delivered (a failed delivery releases the claim); an urgent message
  (every message of the person; minbox's own place / continue requests wait) is delivered into a running turn with `deliverAs: "steer"`.
  Not in the Pi extension yet (planned Phase 2): the reminder when a turn asks the person only in the chat,
  the open-threads reminder after a compaction, mod-silent parity, completions. Remote hosts: see below.
* **Instructions** reach Pi once, on the command line, because Pi keeps its system prompt through
  compactions. The Claude mod's periodic re-injection is not used.
* **Subagents**: see "Pi subagents" below (`plugin/pi/subagent.ts`, second `-e`).
* **Tests**: `node --test plugin/pi/*.test.ts` (mock ExtensionAPI and a scripted server; `make test-pi`),
  `internal/agent` and `internal/server/agents_test.go` (argv, env, resume, relocation, helpers, no-`claude` PATH),
  `web/e2e/pi.spec.ts` with `web/e2e/fake-pi.py`.

## Pi subagents (`minbox_subagent`)

Pi has no Task tool, so minbox ships one as a second extension, `plugin/pi/subagent.ts`, loaded next to `minbox.ts`
(`pi -e …/pi/minbox.ts -e …/pi/subagent.ts`; `agent.ArgvReq.ExtraExtensions`). It is based on Pi's bundled example
(`examples/extensions/subagent`), with background runs, resume and git worktrees added.

**Instructions.** Pi's `Caps.Subagents` is true, so while the `orchestrator_prompt` setting is on (the default) Pi gets the
orchestration section like Claude Code and OpenCode, in its own variant (`server.PiOrchestratorPrompt`, chosen by
`orchestratorText`): one subagent per task, however small, investigation included; the main agent only orchestrates, starts the
subagents and ends its turn so the person's messages are not held up; integration is a `write: true` subagent's job;
follow-ups resume the same subagent; the main agent keeps the tasks' steps itself (subagents have no minbox tools). With the
setting off the section is left out. Either way Pi's instructions end with `server.PiSubagentPrompt`, the tool reference
(`# minbox: subagents (minbox_subagent)`). `Caps.Subagents` gates only these two texts (the instructions and the hello's
`orchestrator` field); nothing Claude-specific depends on it.

**How it works.** `minbox_subagent({action?, tasks?, max_concurrency?, ids?, timeout_s?, id?, message?, mode?})`:

* `action: "start"` (the default) with `tasks: [{task, role?, model?, thinking?, tools?, cwd?, write?, context?}]` or
  `[{resume: "<id>", task, model?, thinking?}]` starts one child per task **in the background** and returns at once with an id per
  subagent (`<batch>-<n>`; `details: {batch, ids}`). The children keep running after the tool returns and after Pi's turn ends.
* `action: "status"` lists the conversation's subagents (newest first; a running one gets a short progress line: turn count,
  last tool call, the end of its latest text; `ids` adds their full results, or for a running one its progress block: turns,
  usage, last activity, the last 5 tool calls with a one-line argument summary, the last 800 characters of its latest assistant
  text); `action: "wait"` blocks until the given subagents (default: all running) finish or `timeout_s` (default 120 s, at most
  900 s) runs out, and returns their results (and the progress block of those still running); `action: "cancel"` with `ids`
  stops them (SIGTERM, then SIGKILL) and returns what they had. Progress is pull only (nothing is pushed), bounded, and kept in
  memory only (not in the run log).
* `action: "send"` with `id`, `message` (at most 20 000 characters) and `mode` (`steer`, the default, or `followUp`) gives a
  running subagent a message without stopping it: Pi delivers a steer after the current tool calls, before the next model call,
  and a follow-up once the child would otherwise stop. The tool waits (at most 15 s) for Pi's answer and says whether the
  message was queued or, if the run had just settled, started a new turn. A subagent that has not taken its task yet (queued,
  or preparing its worktree) holds up to 16 messages and sends them right after its task is accepted. A finished subagent is
  refused with a pointer to `resume`; one running in another Pi process is refused too. `sent` (messages taken during the
  latest run) is kept in the run log and validated like the other fields.
* A run is `pi --mode rpc --session-dir <state>/sessions --session-id <id> -ne -nc --offline --tools <list> [--model]
  [--thinking] [--append-system-prompt <role file>]` with stdin, stdout and stderr piped (same Pi binary as the parent:
  `process.execPath` + `process.argv[1]`). The task is the first RPC `prompt` command (`Task: …` / `Follow-up task: …`); `send`
  writes further `prompt` commands with `streamingBehavior`. The run is over at Pi's `agent_settled` once every message sent has
  been answered (a send answered `started` reopens it): then stdin is closed, Pi shuts down in order, and gets SIGTERM if it is
  still there 10 s later. A child that exits before `agent_settled`, or whose task Pi refuses (`success: false`), is an error
  that says so. Extension dialogs (`extension_ui_request` select/confirm/input/editor; a child loads no extension, so none
  should come) are answered `cancelled`. The parent reads the child's event lines (`message_end`, `tool_execution_*`,
  `message_update`, `queue_update`) for the answer, the usage and the progress. Children inherit the parent's model and
  thinking level unless the role or task sets them.

**Results come back as turns.** When a subagent finishes, its result is queued and delivered to the main agent with
`pi.sendUserMessage(text, {deliverAs: "followUp"})`, a message starting `minbox_subagent: subagent <id> finished` (or `N subagents
finished`) with each result (status, output, worktree, diffstat), what still runs, and how to resume. Per subagent, as each one
finishes, rather than one message per batch: the main agent can act on the first result while the others still work, and a batch
mixing a quick scout with a long worker does not hold the scout's answer back. Results that are due together are joined into one
message. A result is delivered only when Pi is idle (`ctx.isIdle()`), has been idle for a moment (1.5 s) and the person has not typed
in its terminal for as long, so it never lands in the middle of a turn: while the main agent works, results wait in the queue (and
are delivered at its next `agent_settled`); `deliverAs: "followUp"` makes Pi queue rather than fail should a turn start in between.
A result the main agent already got from `wait`, `cancel` or `status` with its id is not delivered again.

*Why not minbox's pending queue* (how goal continuations and idle nudges reach Pi): those are messages of the person's side,
stored in the agent's stream and shown to the person. A subagent's result is the agent's own working material (up to 40 KB per
subagent), meant for the agent only; the person sees what matters through the agent's `send_message`. Delivering it inside
the Pi process needs no server round trip and keeps working while the server restarts. The turn it starts still reaches minbox the
usual way (`agent_start` → `turn.start`), and `minbox.ts` and `subagent.ts` use the same idle rule, so a person's message and a
result do not collide (the second one sees a running turn and waits, or is queued by Pi as a follow-up).

**Working / idle and the idle nudge.** After `start` the main agent's turn ends, so the session is idle (it takes the person's
messages) while the subagents work. `busy.ts` carries the number of background children, `minbox.ts` sends it in every heartbeat
(`background`), and the server counts a non-zero count as the agent's activity (`idleActive`), so the 30-minute idle nudge
(`internal/server/idlenudge.go`) does not fire while subagents still run; once they are done their results start turns, which are
activity too. The "silent" banner only concerns an agent in a turn, which a background run is not. During a `wait` the tool bumps
`busy.ts`'s counter on every child event and every 15 s, so `minbox.ts` does not take the long turn for a missed `agent_settled`.

**Resume.** A child's Pi session is kept under `<state>/sessions` (`--session-dir`), named by the subagent's id, not in the person's
`~/.pi/agent/sessions`, so it never shows up in their `pi --resume` list. `{resume: "<id>", task}` runs the same session again in
the same folder (Pi finds a session by id only for the folder it was created in) with `Follow-up task: …`, so the subagent keeps
its context. The role, tools, folder, `write` and `context` stay those of the first run (setting them with `resume` is an
error); `model` and `thinking` may change. A running subagent cannot be resumed until it ends (`send` reaches it meanwhile). A `write: true` subagent gets
its worktree and branch back: the same path if it is still there; if it is gone (removed because it had no changes, or merged and
removed by the main agent) it is created again at the same path, on its branch if the branch still exists, else on a new branch of
that name at its last commit (or its base). The child commits again at the end; the result's diffstat is from the base.

**The run log and restarts.** The subagents of a Pi conversation are recorded in `<state>/runs/<conversation id>.json` (0600;
status, folder, worktree, latest result, whether the main agent has it, the owning process). When Pi shuts down
(`session_shutdown`: exit, `/new`, `/resume`) the running children get SIGTERM, then SIGKILL after 5 s (Pi waits for that at
most 6 s; a worktree with changes is committed), and the parent's `exit` kills any child left. The next Pi of the same
conversation (minbox restarts Pi with the same `--session-id`) reads the log: a subagent that was stopped, or that was still
`running` in a process that is gone (killed hard), is reported to the main agent in one message (`aborted` / `lost`, "resume it
to continue"; a lost write subagent's worktree may hold uncommitted changes, which a resume continues and commits), and results
that finished but were not delivered are delivered. A record running in another live Pi process is left alone. Records older than
7 days that the main agent has are pruned with their session file. `<state>` is `<root>/state`, `<root>` being
`$MINBOX_SUBAGENT_DIR` (absolute; minbox never sets it, and `MINBOX_*` cannot come from the agent's env settings, so it is for
running Pi by hand) or `${XDG_STATE_HOME:-~/.local/state}/minbox/subagents`.

**Storage is private to the user.** The folder is never the shared temp folder: another local user could create
`/tmp/minbox-subagents` (or a symlink) first and rewrite the saved records, which a resume would honour (tools, `write`,
folders). Before use, every folder from `<root>` down to `state/runs`, `state/sessions` and `worktrees` is created one level at
a time with 0700 and checked with `lstat`: a real folder, not a symlink, owned by the user (`process.getuid()`), not open to
group/others (a folder of the user's that is too open is fixed to 0700). Anything else (a symlink, a file, another user's
folder) is refused with a clear error: `start` fails (`subagents cannot run: …`), `status` says so, and nothing is read or
written there. The run log is opened with `O_NOFOLLOW` and read only if it is the user's regular file not writable by others;
it is written 0600 through a new temp file (`O_EXCL|O_NOFOLLOW`) and a rename. Every record read back is validated, and a record
that fails is skipped (not trusted, not resumable) and reported once in the next `start` result and in every `status`:
types and enums of every field (status, thinking level, numbers, strings, booleans); an id of `[A-Za-z0-9][\w.-]*`; `tools` a
non-empty subset of `read,grep,find,ls`, or of `read,grep,find,ls,edit,write,bash` with `write: true`; absolute `cwd`; a
reader's `runCwd` equal to its `cwd` and no worktree; a writer's worktree exactly `<root>/worktrees/<repo>-<id>` on branch
`minbox-sub/<id>` with hex base/commit, its `childCwd` and `runCwd` inside it. A resume re-derives where and how the child runs
from the validated record (a reader in its `cwd` without mutating tools, a writer in its worktree; a writer whose first run got
no worktree gets a new one, never its plain folder), and refuses a worktree path that is a symlink or not the user's folder.
Earlier versions kept everything in `<tmp>/minbox-subagents` (with `.state`): that location is not read any more (its contents
cannot be trusted), so those subagents cannot be resumed; delete it, after merging or removing any `minbox-sub/*` worktree left
there (`git worktree list`, `git worktree prune`).

* **Roles** are markdown files with `name`, `description`, `tools`, `model` frontmatter: `scout`, `planner`,
  `reviewer` (read-only) and `worker` ship in `plugin/pi/agents/`; `~/.pi/agent/agents/*.md` and the nearest
  `.pi/agents/*.md` of the folder add or replace roles (project over user over shipped). A project role is a prompt from the
  repository: it changes what the child is told, never what it is allowed to do (the tool filter below applies to it too).
* **Isolation of the child**: `-ne` (no extension, so no `minbox_*` tools and no recursion), `-nc` (no `AGENTS.md` /
  `CLAUDE.md`; `context: true` loads them), `--offline` (startup network operations only; the helper runs already use it
  with inference working), and an environment without `MINBOX_*` (token, server file, …) and `PI_SESSION_*`.
* **Limits**: 8 tasks per call, 4 at a time per call (`max_concurrency` lowers it), 8 children at once over all calls (more
  wait, `queued`), no time limit per run unless `MINBOX_SUBAGENT_TIMEOUT_MS` sets one (a timed-out subagent can be resumed; cancel stops one at any time), 40 KB of output per run (cut on
  a character boundary, with a note).

**Writing children and worktrees.** Without `write: true` a child gets `read,grep,find,ls`; `edit`, `write` and `bash` are
dropped from any list (the task's or the role's) and the result says so. With `write: true` it gets `read,grep,find,ls,edit,write,bash`
(or the role's/task's list) **only inside a git worktree**:

1. `git rev-parse --show-toplevel` in the task's folder; outside a repository (or in one with no commit) the task fails with a
   clear error and nothing runs. The user's checkout is only read, never written, and the child never runs in it.
2. `git worktree add -b minbox-sub/<id> <root>/worktrees/<repo>-<id> <HEAD of the task folder>` (`<root>` as above: `$MINBOX_SUBAGENT_DIR`, else
   `${XDG_STATE_HOME:-~/.local/state}/minbox/subagents`). Uncommitted changes of the main checkout are therefore NOT in the child's copy. The child's cwd is the
   same sub-folder inside the worktree.
3. When the child ends (done, failed, timeout, cancel, shutdown): if it changed anything, **the changes are committed on the branch**
   (`git add -A`; `git commit --no-verify`, author `minbox-subagent`; commits the child made itself count too) and the worktree is
   kept. The result gives branch, path, commit, base and diffstat. If nothing changed, the worktree and the branch are removed (a
   resume recreates them at the same path, so the subagent's session still matches its folder).
4. The main agent (or an integration subagent) reviews and merges: `git diff <base>..minbox-sub/<id>`, `git merge minbox-sub/<id>`
   (or cherry-pick), then `git worktree remove <path> && git branch -d minbox-sub/<id>` once no follow-up is expected (a later
   resume recreates them). Kept worktrees are never removed by minbox; list leftovers with `git worktree list` /
   `git branch --list 'minbox-sub/*'`, and `git worktree prune` after deleting a folder by hand.

**Safety, honestly.** Pi has no permission prompts. A child with `write: true` has `bash` and runs as the user: the worktree keeps its
file edits away from your checkout, but nothing stops a command that deliberately goes elsewhere (`cd /`, `git -C <main> …`, network,
`~`). Read-only children cannot change anything through tools, but can read any file the user can. Treat `write: true` like giving a
colleague a shell; there is no sandbox. Risks to know: cost (8 children at once, each with its own context, billed separately; the
result shows summed tokens and cost), merge conflicts between parallel writers (the main agent resolves them when merging), and
prompt injection through what a child reads, which the main agent passes on.

## Verified against a real Pi 1.4.0 (offline, no model)

* `pi --help` has `-e`, `--session-id` ("creating it if missing"), `--append-system-prompt`, `--print`, `--offline`,
  `--no-tools`, `--no-extensions`, `--no-skills`, `--no-prompt-templates`, `--no-context-files`, `--no-themes`, `--system-prompt`.
* The extension loads in the interactive TUI (listed under `[Extensions]`), its plain-JSON-Schema tool definitions are
  accepted, `session_start` fires with `ctx.sessionManager.getSessionId()` equal to the `--session-id` we passed and a
  session file path of the documented layout, and the extension's HTTP calls (hello, status, claim, delivered) reach the server.
* `pi.sendUserMessage` from the polling loop into the idle TUI starts a turn: with no API key Pi answered
  `error: No API key found for the selected model`, after the extension had marked the message delivered.
* The session directory name rule and `findById` behaviour were read from Pi's code.

## NOT verified (needs a real Pi with a model and credentials)

1. A full turn after a delivered inbox message, and that Pi then calls `minbox_send_message` with the reply
   (depends on the model following the instructions).
2. The tools' behaviour when the model calls them (schema coercion with the real validator, error display when `execute` throws).
   The schemas are plain JSON Schema (Pi's validator accepts non-TypeBox schemas) but a model call was never made.
3. `deliverAs: "steer"` into a running turn, `agent_settled` timing after retries and compaction, and that
   `ctx.isIdle()` is accurate during `before_agent_start`.
4. `pi -p` with the prompt on stdin plus a positional message for the helper runs, `--offline` not disabling inference,
   and the quality of Pi's JSON answers (a model that wraps JSON in prose is handled; one that answers without JSON makes the
   helper fail, which turns the feature off for that call).
5. `--session <path>` across folders (see above), and Pi 1.5+ (tested with 1.4.0; the proposal's notes were for 1.5.1).
6. Pi on a real second machine (see "Remote hosts": tested with a second `minbox host --listen` on the same machine).

## Subagents: verified and not

Verified with Pi 1.4.0, offline, without a model: both extensions load together (`[Extensions]` lists `minbox.ts` and
`subagent.ts`, no load error); `minbox_subagent` is in `pi.getAllTools()` and active, with the JSON schema accepted;
`import.meta.url` (shipped roles folder) and `process.argv[1]` (`piInvocation`) resolve inside Pi's jiti; the child command line is accepted
by the real `pi` (it starts, prints the "No API key" error on stderr and exits 1, which the tool reports as an error); `node --test
plugin/pi/subagent.test.ts` drives the real tool code against a fake `pi` and a temp repository (argv, scrubbed env, truncation, worktree
create/commit/remove, refusal outside a repository, 8 tasks at 4 at a time, cancel and timeout with SIGTERM then SIGKILL, background
return, delivery as a follow-up turn (held while Pi is in a turn, joined, not repeated after `wait`), status / wait / cancel, resume with
the same session id and folder, a write resume in the same (or recreated) worktree and branch, shutdown and lost subagents reported by
the next Pi of the conversation). The resume command line (`--session-dir <dir> --session-id <id> -p --mode json -ne -nc --offline`) is
accepted by the real Pi 1.4.0 (run with a temporary `HOME` and `PI_CODING_AGENT_DIR`: "No project session found with id …; creating a new
session with that id", then the "No API key" error); Pi's code shows that with `--session-dir` a session is looked up by id in that
folder, filtered by the session's cwd, and `-p` continues an existing one.

**Not verified** (needs a real Pi with credentials): a real model run of a child and of the parent calling the tool (does the model
write good briefs and follow the instructions section, and does Pi's schema coercion/rendering of `details` look fine); parallel
and abort behaviour with real children (the fake only simulates SIGTERM handling; whether Pi's own `bash` grandchildren die with a
killed child); the whole worktree merge flow with a real worker; a real resumed child continuing its conversation (the session
file is written only once the child has a model answer); `pi.sendUserMessage` with `deliverAs: "followUp"` starting a turn from a
timer in an idle TUI (the same call without `deliverAs` from minbox.ts's loop was verified); `--offline` for a child that needs a model
catalog refresh.

## Remote hosts

Pi and OpenCode sessions run on remote hosts (`minbox host --listen` / `--tailscale`, Settings → Hosts) like Claude Code
ones. The design reuses what Claude Code's mod already had:

* **The integration files come from the host's own binary.** At start `minbox host` extracts the mod, the Pi extensions
  (`pi/minbox.ts`, `pi/subagent.ts`, `pi/agents/*.md`, with the shared `minbox/hooks/proxy.ts`) and the OpenCode plugin
  into its data dir, each in a content-hash folder (`plugin/<hash>`, `pi-extension/<hash>`, `opencode-plugin/<hash>`;
  idempotent, an update gets a new folder). The server's spawn request carries placeholders (`{{MINBOX_PI_EXTENSION}}`,
  `{{MINBOX_PI_SUBAGENT}}`, `{{MINBOX_OPENCODE_PLUGIN}}`, next to the mod's `{{MINBOX_PLUGIN_DIR}}`) that the host fills in. So
  the integration is the host's minbox version, as for the Claude mod: update minbox on both machines together.
* **Reaching the server**: unchanged. `MINBOX_SERVER_FILE` is the host's relay file (`{{MINBOX_SERVER_FILE}}`), `MINBOX_TOKEN`
  the session's token; the relay carries `/api/agent/*` (hello, heartbeat, pending/claim/delivered, messages, …), so the
  heartbeat and the connection diagnostics work as on this machine.
* **Environment**: the host's own (`InheritEnv`): its `PATH`, `HOME`, Pi's and OpenCode's configuration and logins there.
  minbox's `OPENCODE_CONFIG_CONTENT` entry is merged by the host into one the host's environment already sets.
* **What is installed there** (`sessionManager.hostAgents`, `agent.ProbeHost`): the host looks up each configured command's
  first word on its `PATH` (`POST /lookpath`). Pi is usable when `node --version` there is 22.19+ (Pi itself is not run);
  OpenCode when `opencode --version` there is 2.x (through `POST /exec`). Probed when the host connects and at most once a
  minute on demand (`GET /api/agents?host_id=…&fresh=1` forces it). The commands are the server's `--pi` / `--opencode`
  (a path or flags apply on every machine). Claude Code is not checked against this list (its start fails there as before).
* **Choosing**: New session asks `GET /api/agents?host_id=` for the picked host (or the project's), so it offers only what
  that host can run; a session's default on a host is the `default_agent` setting if the host can run it, else the first it
  can. `POST /api/sessions` (and the fork / Slack / Linear starts) refuse with the host's name and reason.
* **OpenCode CLI calls** (`openCodeRunner` = `runnerOn(hostID)`): `opencode api --standalone session.get|session.create` run on
  the host through `POST /exec`, in the session's folder there, with the host's environment. Pre-creation before the TUI,
  `conversationExists` and the startup move work as on this machine; the session and its database are the host's.
* **Pi session files** are on the host: resume logging, `conversationExists` and the relocation check use
  `GET /fs/piconversation` (the host's `$PI_CODING_AGENT_SESSION_DIR` / `$PI_CODING_AGENT_DIR` / `~/.pi`). The relocation
  note's `~/.pi/agent/sessions/…` path is the host's home.
* **Pi subagents** run inside the Pi process on the host: children (`process.execPath`, `process.argv[1]`), roles
  (`~/.pi/agent/agents`, `.pi/agents` of the folder) and `minbox-sub/<id>` worktrees and state (`$MINBOX_SUBAGENT_DIR`, else the host user's
  `${XDG_STATE_HOME:-~/.local/state}/minbox/subagents`) are all on that machine.
* **Helper runs** (reply suggestions, Slack/Linear project pick, drafts) stay on the server's machine, as before.
* **Old hosts**: a host before protocol 5 (`termhost.AgentsProtocol`) has no exec, lookpath or Pi/OpenCode files; Pi and
  OpenCode are listed as unavailable there ("the minbox on this host is too old …"), creation is refused and a restart of such
  a session fails with "update minbox on that machine" instead of starting the agent without minbox's part.

Tests: `internal/server/hostagents_test.go` (an in-process `minbox host --listen`: detection, the host's files in the command
line, the OpenCode session created through the host's exec, the merged config, Pi's session file found on the host, refusals,
old host), `internal/termhost/exec_test.go`, `internal/agent/remote_test.go`, and `web/e2e/hosts.spec.ts` (a second
`minbox host` process with the fake pi and fake opencode: Node too old → not offered and refused; then a Pi and an OpenCode
session there, inbox through the relay, heartbeat). Not verified: a real second machine, real Pi or OpenCode on it.

## How to add an agent

1. Implement `agent.Agent` in `internal/agent/<name>.go`: `Kind`, `Label`, `Tools` (the prefix), `Caps`, `Argv`, `Env`,
   `NewConversationID`, `RelocationNote`, `Headless`; register the kind in `For` and `Kinds` (the order is the preference order).
2. Write the integration (the thing loaded into the agent) as a thin proxy of mod protocol 1 (docs/mod-protocol.md):
   hello (`agent`, `agent_session_id`, `protocol`), `GET /api/agent/tools` and `POST /api/agent/tool` for the tools,
   `POST /api/agent/event` for turns and shell outcomes, pending (`?proto=1`) → claim → delivered/release. Reuse
   `plugin/minbox/hooks/proxy.ts`; the wording is the server's (`internal/server/modtext.go`, give the new agent its
   tool set in `manifestFor`). Embed the files in `plugin/embed.go` like `ExtractPi`.
3. Add its command to `Config`, `agent.Commands`, `cmd/minbox/main.go` (flag + env) and `sessionManager.argv`.
4. If its conversations are stored per folder, teach `conversationExists` where they are (never read an agent's
   database directly: OpenCode's check goes through `opencode api --standalone`).
5. Add the kind to `web/src/api.ts` (`AgentKind`) and `AgentTag`; the pickers read `GET /api/agents`.
6. Tests: an adapter table test, a server test with a fake executable on `PATH`, a fake agent for Playwright.
