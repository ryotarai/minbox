# The mod protocol

How the integrations inside the coding agents (the Claude Code mod in `plugin/minbox`, the Pi
extension in `plugin/pi`, the OpenCode plugin in `plugin/opencode`) talk to the minbox server, and
why they are thin.

A running session keeps the integration it started with (each version is extracted into its own
content-hash folder, `plugin/embed.go`). When the integration carried wording and decisions (the text
of a delivered message, tool descriptions, "you did not reply with send_message" reminders), every
change to them left running sessions on the old behaviour until they were restarted: old wake text
with `thread_id`, an old tool contract. Since **protocol 1** the integrations are proxies: the server
owns every word the agent reads and every decision about it, so new server behaviour reaches running
sessions at once. Only a change to the protocol itself needs a restart, and the UI says so.

## Versions

| protocol | integrations | what they call |
| --- | --- | --- |
| 0 (absent) | sessions started before this change; `web/e2e/fake-claude.py` | the endpoints below without `?proto`, `/api/agent/messages`, `/title`, `/open`, `/tasks`, `/threads`, `/inbox`, `/projects`, `/sessions`, `/search`, `/status`, `/denied-commands`; they render text themselves |
| 1 | `plugin/minbox/hooks/register.ts`, `plugin/pi/minbox.ts`, `plugin/opencode/minbox.ts` (shared helpers: `plugin/minbox/hooks/proxy.ts`); `fake-pi.py`, `fake-opencode.py` | `GET /api/agent/tools`, `POST /api/agent/tool`, `POST /api/agent/event`, `GET /api/agent/pending?proto=1`, plus hello, heartbeat, claim, release, delivered (the Claude Code mod also `GET /api/agent/instructions`) |

The server keeps serving protocol 0 unchanged (the protocol-1 endpoints call the same handlers
in-process, `agentDo` in `internal/server/modproto.go`, so both see the same behaviour).

An integration reports its protocol in the hello and every heartbeat (`protocol`). The server
answers its own (`protocol`) and the version of the session's tool set (`tools_version`). A session
whose integration reported a protocol below `ModProtocol` is flagged `mod_outdated: true` in
`GET /api/sessions`; the mod-connection badge says "old mod — restart to update" in its title and its
details, which also show `mod_protocol` and
`server_protocol`. Bump `ModProtocol` only when an integration must change to keep working (a new
endpoint it must call, a changed field it reads); new wording, tools or decisions never need a bump.

## Endpoints (protocol 1)

All take the session's bearer token, like every `/api/agent/*` call.

### `GET /api/agent/tools`

```
{ protocol: 1, version: "<12 hex>", tools: [ { name, label?, description, input_schema, deferred } ],
  guards: [ { tools: [hostTool], patterns?: [jsRegExp], deny: text, main_only? } ] }
```

The tool set of the session's agent (`manifestFor` in `modproto.go`): the names the host registers
(Claude Code adds its own `mcp__minbox__` prefix, Pi and OpenCode take `minbox_*` as given), the
descriptions and JSON schemas (`modtext.go`, `modtools_text.go`), Pi's labels, and for Claude Code
which tools wait behind ToolSearch (`deferred`: the navigation tools). `version` is a hash of the whole
answer. `guards` refuse calls of the host's own tools: a shell command matching one of `patterns`
(JavaScript regular expressions: the integration runs them), or any call without patterns
(`main_only`: only in the session minbox started; OpenCode's `question` tool). The deny text is what
the agent reads. Every agent's shell tool has two: a command that opens a page on the host, and
one that runs `minbox pair accept` (anywhere in the command: accepting a pairing is the person's
alone, see "Browser pairing" in api-contract.md).

**Adding a parameter.** Claude Code keeps a tool's input schema as a conversation first sent it (see
"Changing tools at runtime" below), while a changed description reaches a running conversation. So:

- every tool's top-level input schema stays open (`additionalProperties: true`); the declared
  properties keep their types, and nested objects may stay strict;
- a new parameter must also be named in the tool's description (with its shape, if it is an object or
  a list of objects), so a conversation pinned to an older schema learns it and can pass it;
- the server's handler picks the keys it knows and ignores the rest (never a 400 for an unknown key),
  and the integrations forward the arguments as given (the Claude Code mod drops only the host's own
  keys).

`TestToolSchemasStayOpen` checks the first two for every tool of every agent; `TestUnknownToolArgsAreIgnored`
the third.

`plugin/testdata/manifest-<agent>.json` hold the served sets; `TestManifestFixtures` keeps them equal
(`MINBOX_UPDATE_FIXTURES=1 go test ./internal/server -run TestManifestFixtures` rewrites them) and the
node tests of the integrations run against them (the guard patterns included, `plugin/pi/proxy.test.ts`).

### `GET /api/agent/instructions`

```
{ text: "<the instructions>", version: "<12 hex>", section: true|false }
```

minbox's standing instructions for the session (`instructions` in `internal/server/sessions.go`:
AgentSystemPrompt, the orchestration prompt, the person's `prompt_extra`, a relocation note) and
`version`, a hash of the text (`promptID`). The hello and every heartbeat answer the same hash as
`instructions_version`. `section: true` (a Claude Code agent on the server's machine,
`liveInstructions`): the agent was started without the instructions on its command line, and the mod
puts them in the system prompt itself (below, "Instructions in a running conversation"). `false`
(Pi, OpenCode, Claude Code on another machine, whose host's mod may be older): the instructions are
on the command line (`--append-system-prompt`), and the mod adds nothing.

### `POST /api/agent/tool {tool, args}`

One tool call: `tool` as registered (a `mcp__minbox__` or `minbox_` prefix is dropped), `args` the
call's input without the host's own keys. Answers `200 {ok: true, text, effects?}` (text is the tool
result) or `200 {ok: false, error}` (error is the refusal the agent reads, e.g. `body is required.` or
`minbox: <the API's error>`). `effects.session_title` asks the host to mirror a new title in its own
list (OpenCode). An HTTP failure means the server could not be reached; the integration then says
`minbox: <error or HTTP status>`.

`send_message` names one task: `task_id` (a message belongs to exactly one task, docs/v3/redesign.md
§13 revision 8). `task_ids`, its older name, is still accepted with one id (a protocol-0 integration
sends it to `/api/agent/messages` as it always did); more than one id is refused with a text that
tells the agent to pick one and send another message for another task. The pending text of the
person's message names its task on one line, `Task: <id> "<title>"`.

`send_message` carries `task_status` (required; `working | needs_you | blocked | done`): the status
of the message's task once the person reads it (needs_you when it asks them something and the work
waits on the answer, done when it reports finished work, working when the work goes on, blocked when
the agent waits on something outside the person). The server sets it on the task the message goes to
(the named `task_id`, else the task the reply resolves to) in the same request, exactly as
`update_task`'s status: a status event on the task, a goal's run stopped on done, the Board updated.
The answer carries `task_status` (the task's status now) and the tool result says "Its status is now
<status>". A call without it is refused and nothing is stored or delivered; protocol 1 answers
`{ok: false, error: "minbox: send_message needs task_status: ... Nothing was sent: send the same
message again with task_status (working | needs_you | blocked | done)."}` and protocol 0
(`POST /api/agent/messages`) answers 400 with that text as `error`. The schema lists `task_status`
in `required` and the description names it, but a conversation pinned to an older schema learns it
only from the refreshed description and this refusal, so the server enforces it. `status`, the key
older schemas offered, is accepted as an alias of `task_status` (both given and different: refused).
A message that goes in no task is still stored, its `task_status` is not applied, and the `note`
says to place it (update_task / create_task `message_ids`) and set the status there. `update_task`
still changes status too, between messages.

### `POST /api/agent/event {type, ...}`

What happened in the agent; the answer says what to do.

| type | fields | answer |
| --- | --- | --- |
| `turn.start` | | status working |
| `turn.complete` | `reason`, `aborted`, `answer` (Claude Code; Pi and OpenCode send none) | status idle; `submit_when_idle: text` when the turn handled the person's message without `send_message`, or asked the person in the chat only (Claude Code). The integration submits it once the agent is idle; the person typing first drops it. `aborted: true` (the person stopped the turn) also holds off the idle nudge until the agent moves again. |
| `turn.error` | `error`: the API error's class (`model_not_found`, `authentication_failed`, `rate_limit`, ...; Claude Code's StopFailure) | `ok`; the agent shows as stuck ("error") until a turn completes normally or it posts a message. A `turn.complete` with `reason: "error"` (or an answer that is only "API Error: ...") does the same without the class. |
| `session.end` | | the conversation's state starts over (`/clear`, resume); status idle |
| `session.compact` | | the next prompt carries the open threads |
| `prompt` | `origin` (`composer`: the person typed) | `context: [text]`: the standing instructions on the first prompt of a conversation, after a hello, after a compaction (with the open threads) and every 20th prompt (`MINBOX_ORCHESTRATOR_EVERY` on the server overrides); else `[]` |
| `usage` | `rate_limits: [{kind, used_percent, resets_at}]`: the Claude subscription's usage windows (`five_hour`, `seven_day`, or a gateway's `spend_limit`) as Claude Code measured them (the mod's `session.measure` hook; the status line's `rate_limits`). The Claude Code mod sends it when a window moved and at most every 5 minutes otherwise; no credential is involved | `ok`; the latest report from any agent is kept (`<data dir>/usage.json`), served at `GET /api/v3/usage` and announced as the SSE event `usage`. An empty list changes nothing. minbox cannot tell accounts apart: agents signed in to different accounts overwrite each other's figures |
| `bash` | (anything) | accepted and ignored: integrations of before the "Run yourself" offer was retired report shell call outcomes; current ones send none (agents ask the person to run commands with `send_message` `commands`, docs/agent-commands.md) |


### `GET /api/agent/pending?owner=&wait=&proto=1`

```
{ protocol: 1, items: [ { ...the pending message, text } ], joiner: "\n\n---\n\n" }
```

`text` is what the integration injects for the message, verbatim (`wakeText` in `modtext.go`); several
messages delivered in one turn are joined with `joiner`. Claim, release and delivered are unchanged; a
delivered mark also tells the server which threads the next turn answers.

## What stays in the integrations

Transport and host plumbing only: reading the server file, timeouts and retries, the long poll and
the claim / submit / acknowledge sequence (with its guards against double delivery), when the agent
counts as idle or busy (host events, the stale-busy fallback), the heartbeat and the integration's
own event log, following a new conversation (`/clear`, Pi's `/new`, OpenCode's new session) with a
hello, OpenCode's session create / move, and the few toasts about the connection itself (shown when the
server cannot be reached, so they cannot come from it).

## Changing tools at runtime: what each host allows

When a heartbeat answers a `tools_version` other than the one registered, the integration fetches
`GET /api/agent/tools` again and registers the set again (the Claude Code mod: what is new or
changed). What the hosts allow:

- **Claude Code** (mod API, checked against the types of Claude Code 2.1.3xx,
  `claude-code.d.ts`): `$.tool.register(spec)` "declares a tool the model can call from the next prompt
  on … a name registered again is replaced. Rejects until the session binds, at `session.start`." So
  new tools and new descriptions or schemas can be registered at any time after `session.start`, and a
  new tool is listed from the next prompt on. Calls are served by one `tool.call` hook without a
  matcher, which answers the tools the server named (by the full names `register` returned) and passes
  the rest on, so a new tool needs no new hook. There is no way to remove a tool (a tool the server
  dropped stays listed and the server answers `minbox: unknown tool`).

  What a conversation already sent stays as sent ("What a thread has sent is fixed" in the
  plugin-authoring reference): `breakPromptCache` exists only on a `tool.describe` (and
  `prompt.section`) answer, not on `$.tool.register`. Read from Claude Code 2.1.328 itself, a tool in
  the prompt's list (`deferred: false`) that a conversation has sent is sent again with:
  - its **description** as recorded, unless the `tool.describe` hook *rewrote* it (its answer differs
    from the registered description) and said `breakPromptCache: true`: then the hook's text goes out
    next turn, after `$.ui.invalidate("tool.describe")`. A re-registered description alone, passed
    through by the hook, waits for a new conversation or a compaction;
  - its **input schema** as recorded, whatever the flag (no mod call changes it);

  a tool behind ToolSearch (`deferred: true`) is built from the current registration on every request,
  so its new description and schema reach the model without anything more.

  So the mod keeps each tool's first registered description in the process as the registered text
  and, on a refresh, registers only the tools that are new or changed (description, schema or
  placement). A tool whose description now differs from that first text is answered by the mod's
  `tool.describe` hook with the current text and `breakPromptCache: true`; when a refresh changed a
  description of a tool the session already had, the mod calls `$.ui.invalidate("tool.describe")`.
  Claude Code rewrites a conversation's tool block, and drops its prompt cache, only where the answer
  differs from what that conversation sent, so the cost is paid once per real change. Nothing is
  flagged at `session.start` (a start registers the whole set afresh). A change of schema alone to a
  listed tool cannot be sent to a conversation that has the tool: the model sees it after a new
  conversation or a compaction. That is why the schemas stay open and the descriptions name every
  parameter ("Adding a parameter" above): the model learns a new parameter from the refreshed
  description, and its pinned schema lets the call through.
- **Pi** (1.4, `docs/extensions.md` of `@earendil-works/pi-coding-agent`): `pi.registerTool` works after
  startup (the `dynamic-tools.ts` example registers from `session_start` and from a command); registering
  a name again replaces it; "tools cannot be unregistered", but "re-register a tool with `exposure:
  "hidden"` to withdraw it" — the extension does that for tools the server dropped.
- **OpenCode** (2.3.0, read from the plugin runtime embedded in the binary): `ctx.tool.transform(cb)`
  adds a callback to the tool state; the state is rebuilt from scratch by running every callback again
  whenever it is invalidated, which `ctx.tool.reload()` does (OpenCode's own todo and artifact tools use
  the same pattern: a callback that reads live settings, `reload()` when they change). The tool
  definitions are a snapshot of each rebuild, taken when a turn's context is prepared. The plugin's
  callback reads the current set; a changed set calls `reload()` on every location's context.
  `transform` also returns `{dispose}`, and the editor has `remove`.

### Instructions in a running conversation (Claude Code)

The instructions used to go on the command line only (`--append-system-prompt`), so a change to them
(a new minbox, the person's prompt settings) reached an agent only at its next start, and the agent
showed as stale for "prompt" (`internal/server/stale.go`). A Claude Code agent on the server's
machine now gets them from its mod as part of a system prompt section, which Claude Code lets a mod
send again, changed, to a running conversation. Read from Claude Code 2.1.328 (`claude-code.d.ts`,
the plugin-authoring reference's "What a thread has sent is fixed", and the engine itself):

- `prompt.section` "fires once per named section of the system prompt, when the engine assembles
  it"; the hook answers `{ text }` (null leaves the section out). The ids are the engine's
  (`prompt.compose` lists them); a mod cannot add a section of its own here (a `prompt.compose`
  section of its own exists, but "a `prompt.compose` answer that changes is not sent while the
  thread's recorded prompt stands", and that answer has no `breakPromptCache`).
- The answers are cached for the process. "After `$.ui.invalidate("prompt.section")` a changed answer
  waits for a new thread or a compaction, unless it carries `breakPromptCache: true`: then … a section
  [goes out next turn] over the main thread's (a subagent keeps the prompt it started with), and a
  dim line names the mod." The flag "rewrites the cache from the system prompt on and drops the
  model's earlier thinking". The engine compares each answer with the one it had and sends only one
  that changed, so a flag on an unchanged answer costs nothing; it also drops the cached answers on
  its own (a mod reloaded, a move to a worktree), and asks again.
- No size limit on a section's text (the check is only: a string or null).

So the mod hooks the environment section (`env_info_simple`; `env_info_static` for an SDK preset),
which every full and lean prompt has on the session side of the cache boundary and which a subagent's
prompt does not use, and appends the instructions to its text (`INSTRUCTIONS_SECTIONS` in
`register.ts`):

- At `session.start` it fetches `GET /api/agent/instructions` before the first prompt is composed;
  the first answer carries them with no flag.
- A hello or heartbeat answer whose `instructions_version` differs from the version held fetches them
  again. When the text changed after the section was answered, the mod calls
  `$.ui.invalidate("prompt.section")`, and the next answer carries the new text with
  `breakPromptCache: true`, only when its version differs from the one this process last answered
  (the text the conversation was sent). A change and back before the section was asked again breaks
  nothing. A section answered before the instructions could be fetched (the server was down) is
  answered without them and gets them, with the flag, once they arrive.
- Every heartbeat says `live_instructions: true` (the mod adds the section) and `instructions_version`
  (the version it last answered). While a Claude Code agent's mod says so, the server does not count a
  changed instructions text as a reason to restart it (`staleReasons`, its `live` argument); "plugin"
  and "env" still count. An old mod, Pi and OpenCode keep the "prompt" reason. After a server restart
  the reason may show until the mod's next heartbeat (15 s at most).
- The prompt context (`prompt` event above) still repeats the instructions on the first prompt of a
  conversation, after a compaction and every 20th prompt, as before.

Limits: a resumed conversation keeps what it recorded ("A resumed thread keeps its recorded
sections, and only an answer that changes there after its first turn goes out"), so a conversation
started under the command-line scheme and resumed now may carry the old text from its record until
the instructions next change or a compaction; the prompt context gives it the current text on its
first prompt. On another machine the host's mod may be older, so a Claude Code agent there keeps the
command line and the "prompt" reason.

So all three refresh at runtime; the schemas did not need to be made generic. The remaining limits are
Claude Code's: no removal, and description changes that may wait for the next conversation or
compaction.

### The diff after a minbox update (`prompt_update`)

Refreshing the text silently leaves the agent unaware that its rules changed, and Pi, OpenCode and a
Claude Code on another machine keep the instructions of their command line. So every start records
the session's prompt bundle (instructions and tool descriptions, by hash), and the first hello or
heartbeat of a running agent in a new server process gets, when the bundle changed, one message of
kind `prompt_update` with the diff per section in a `<minbox_event kind="prompt_update" from=… to=…>`
tag, delivered through the pending poll like minbox's other messages (api-contract.md, "Prompt
updates"; `internal/server/promptupdate.go`). It needs nothing of the integrations.

## Tests

- Server: `internal/server/modtext_test.go` (the wording: delivered text, tool results, nudges,
  reminders, nav and task text; formerly the integrations' unit tests), `modproto_test.go` (the tool set
  per agent, tool calls through the agent API, turn reminders, prompt context, the orchestration
  block for each agent, shell outcomes, `mod_outdated`, the fixtures).
- Integrations (proxy behaviour only): `plugin/minbox/hooks/register.test.ts` (`claude plugin test`),
  `plugin/pi/minbox.test.ts`, `plugin/pi/proxy.test.ts`, `plugin/opencode/minbox.test.ts`.
- End to end: `web/e2e/fake-claude.py` speaks protocol 0 (every suite that uses it checks that old
  integrations keep working; `mod-connection.spec.ts` checks the "old mod" flag), `fake-pi.py` and
  `fake-opencode.py` speak protocol 1 (`pi.spec.ts`, `opencode.spec.ts`).
