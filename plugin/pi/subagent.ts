/**
 * The minbox subagent extension for Pi (@earendil-works/pi-coding-agent 1.x): the tool
 * minbox_subagent. Based on Pi's bundled example (examples/extensions/subagent), reduced to what
 * minbox needs and extended with git worktree isolation, background runs and resume.
 *
 * - Background: a call starts its subagents and returns at once with an id per subagent; the
 *   children keep running after the tool returns and after Pi's turn ends, so the main agent stays
 *   free for the person's messages. When a subagent finishes, its result is queued and delivered to
 *   the main agent as a new user turn (pi.sendUserMessage) once Pi is idle and quiet; results that
 *   finish close together go in one message. action "status" lists them (with the progress of the
 *   running ones: turns, usage, recent tool calls, the tail of the latest text; bounded, in memory
 *   only), "wait" blocks until some finish (their results then come back in the tool result
 *   instead), "cancel" stops them, "send" gives a running one a message (steer or followUp).
 * - Each run is a child process in Pi's RPC mode: `pi --mode rpc --session-dir <state>/sessions
 *   --session-id <id> -ne -nc --offline --tools <list> [--model] [--thinking]
 *   [--append-system-prompt <role file>]`, stdin and stdout piped. The task is its first `prompt`
 *   command ("Task: ..."); action "send" writes more `prompt` commands with streamingBehavior steer or
 *   followUp. The run is done at Pi's `agent_settled` once every message sent has been answered: then
 *   stdin is closed and Pi exits (SIGTERM after SETTLE_EXIT_MS if it does not). A child that exits
 *   before settling did not finish (error). The child loads no extension (so no minbox_* tools, and
 *   no recursion; any extension dialog is answered "cancelled") and no AGENTS.md/CLAUDE.md unless the
 *   task sets `context: true`. The parent reads the child's event lines (message_end, tool_execution_*,
 *   message_update) for the answer, the usage and the progress.
 * - Resume: the child's Pi session is kept under <state>/sessions (not the person's ~/.pi session
 *   list), so `{resume: "<id>", task: "<follow-up>"}` runs the same session again in the same folder
 *   (Pi keys sessions by folder): the subagent keeps its context. A write subagent gets its worktree
 *   and branch back (recreated at the same path if it was removed) and commits again at the end.
 * - The subagents of a Pi conversation are recorded in <state>/runs/<conversation id>.json, so a Pi
 *   that restarts reports the ones that were running as lost (resumable) and delivers results that
 *   were not delivered yet. Records older than 7 days, delivered, are pruned with their session file.
 * - Storage: <root> is $MINBOX_SUBAGENT_DIR (absolute) or ${XDG_STATE_HOME:-~/.local/state}/minbox/
 *   subagents, never the shared temp folder; <state> is <root>/state, worktrees go to
 *   <root>/worktrees. Before use every folder from <root> down is checked (privateDir: a real folder,
 *   not a symlink, owned by this user, 0700, fixed if ours and too open, refused otherwise); the run
 *   log is read without following symlinks and written 0600 via an O_EXCL temp file and a rename.
 *   Every record read back is validated (validateRecord): types and enums, tools a subset of the
 *   read-only list (or the write list with write: true), absolute folders, a worktree only for a
 *   writer and only at <root>/worktrees/<repo>-<id> on minbox-sub/<id>. A refused record is
 *   skipped and reported, never resumed.
 * - The child's environment has no MINBOX_* (the session token, the server file) and no PI_SESSION_*.
 * - A task is read-only by default (read, grep, find, ls). `write: true` gives the child edit, write
 *   and bash, but only inside a git worktree on a new branch minbox-sub/<id> (based on HEAD of the
 *   task's folder, under <root>/worktrees). When the child is done its
 *   changes are COMMITTED on that branch and the worktree is kept; the result names branch, path,
 *   commit and diffstat so the main agent can review and merge. No changes: the worktree and the
 *   branch are removed (a resume recreates them). Outside a git repository `write: true` is refused.
 *   Pi has no permission prompts: this isolation (and the tool filter) is the only guard; a child
 *   with bash can still run any command as the user.
 * - Limits: 8 tasks per call, 4 at a time per call (max_concurrency lowers it), 8 children at once in
 *   all, no time limit per run unless MINBOX_SUBAGENT_TIMEOUT_MS sets one, 40 KB of output per run. Cancel, timeout and
 *   Pi shutting down send SIGTERM, then SIGKILL after 5 s; the parent's exit kills any child left.
 * - While children run, busy.ts carries their count, which minbox.ts reports in its heartbeat
 *   (`background`): minbox counts it as activity, so an idle main agent waiting on them is not nudged.
 *
 * Everything but the default export is written against small interfaces so node --test can drive it
 * with a fake `pi` executable and a temp git repository (subagent.test.ts).
 */
import { execFile, spawn } from 'node:child_process'
import { chmodSync, closeSync, constants as fsc, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setBackground, touchBusy } from './busy.ts'

export const TOOL_NAME = 'minbox_subagent'
export const MAX_TASKS = 8
export const MAX_CONCURRENCY = 4
/** Children running at once, over all calls. */
export const MAX_RUNNING = 8
export const OUTPUT_CAP = 40 * 1024
/** No time limit per run by default (0): a long task runs until it ends, is cancelled or Pi exits. */
export const DEFAULT_TIMEOUT_MS = 0
/** The longest delay setTimeout takes; a longer one would fire at once. */
export const MAX_TIMER_MS = 2 ** 31 - 1
export const KILL_GRACE_MS = 5000
const HEARTBEAT_MS = 15_000
/** action "wait": default and longest wait. */
export const WAIT_DEFAULT_S = 120
export const WAIT_MAX_S = 900
/** Delivered records older than this are pruned (with their child session file). */
export const PRUNE_AFTER_MS = 7 * 24 * 3600 * 1000
export const READ_TOOLS = ['read', 'grep', 'find', 'ls']
export const WRITE_TOOLS = ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash']
/** Every tool a child can have (Pi's built-ins; a child loads no extension). */
const KNOWN_TOOLS = new Set(WRITE_TOOLS)
/** Tools that can change something: never given to a child without write: true. */
const MUTATING = new Set(['edit', 'write', 'bash'])
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
export const ACTIONS = ['start', 'status', 'wait', 'cancel', 'send']

// ---- types ----

export type Task = { task: string; role?: string; model?: string; thinking?: string; tools?: string[]; cwd?: string; write?: boolean; context?: boolean; resume?: string }
export type Params = { action?: string; tasks?: Task[]; max_concurrency?: number; ids?: string[]; timeout_s?: number; id?: string; message?: string; mode?: string }

export type AgentDef = { name: string; description: string; tools?: string[]; model?: string; systemPrompt: string; source: 'builtin' | 'user' | 'project'; filePath: string }

export type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; turns: number }

export type WorktreeInfo = {
  path: string
  branch: string
  base: string
  /** The repository's main folder (where `git worktree` commands run). */
  repoRoot?: string
  /** The child's folder inside the worktree. */
  childCwd?: string
  commit?: string
  diffstat?: string
  /** true if the worktree and branch were removed because the child changed nothing (a resume recreates them). */
  removed: boolean
}

export type Status = 'queued' | 'running' | 'ok' | 'error' | 'aborted' | 'timeout' | 'cancelled' | 'lost'
const ACTIVE: Status[] = ['queued', 'running']

/** One subagent: what it is, where it runs, and its latest run's result. Persisted in the run log. */
export type SubRecord = {
  id: string
  batch: string
  /** The latest task text (first 200 characters). */
  task: string
  role?: string
  model?: string
  thinking?: string
  context?: boolean
  write?: boolean
  tools: string[]
  /** The folder the task asked for. */
  cwd: string
  /** Where the child runs (the worktree's matching folder for write: true): its Pi session belongs to this folder. */
  runCwd?: string
  worktree?: WorktreeInfo
  status: Status
  /** How many runs started (1, then one more per resume). */
  runs: number
  createdAt: number
  startedAt?: number
  endedAt?: number
  exitCode: number | null
  output: string
  truncated: boolean
  stderr: string
  /** The latest run's usage. */
  usage: Usage
  stopReason?: string
  errorMessage?: string
  notes: string[]
  /** Messages the main agent sent to it (action "send") during the latest run. */
  sent?: number
  /** The main agent has the latest result (delivered, or returned by wait/status/cancel). */
  reported: boolean
  /** The Pi process that runs it (a record left running by another, dead process is lost). */
  ownerPid: number
}

export type GitResult = { code: number; stdout: string; stderr: string }
export type Git = (args: string[], cwd: string) => Promise<GitResult>

/** What the extension needs from the outside; replaced in tests. */
export type Deps = {
  env: Record<string, string | undefined>
  git: Git
  /** The command and arguments that start a child Pi with these arguments. */
  piInvocation: (args: string[]) => { command: string; args: string[] }
  now: () => number
  /**
   * The private folder (0700, the user's own) that holds worktreeRoot and stateRoot: every folder
   * from it down to them is checked before use (privateDir).
   */
  root: string
  /** Where worktrees go (inside root). */
  worktreeRoot: string
  /** Where the children's Pi sessions (sessions/) and the run logs (runs/) go (inside root). */
  stateRoot: string
  /** Replaces the owner/permission checks' file system calls (tests). */
  fsHooks?: Partial<FsHooks>
  agentDirs: (cwd: string) => { user: string; project: string | null; builtin: string }
  killGraceMs: number
  heartbeatMs: number
  randomId: () => string
  /** Pi must have been idle this long (and the person not typing) before a result is delivered. */
  quietMs: number
  /** How often a queued result checks again whether Pi is quiet. */
  retryMs: number
  /** Whether a process lives (for records left running by an earlier Pi). */
  pidAlive: (pid: number) => boolean
  pid: number
  /** Arms a run's time limit; returns its cancel (tests replace it to stand in for the clock). */
  runTimer?: (ms: number, fire: () => void) => () => void
}

const realRunTimer = (ms: number, fire: () => void) => {
  const t = setTimeout(fire, ms)
  return () => clearTimeout(t)
}

// ---- private storage ----

/** The file system calls the folder checks use; tests replace them to play another user. */
export type FsHooks = { getuid: () => number | undefined; lstat: (p: string) => Stats; chmod: (p: string, mode: number) => void }
const realFsHooks: FsHooks = { getuid: () => (typeof process.getuid === 'function' ? process.getuid() : undefined), lstat: (p) => lstatSync(p), chmod: (p, m) => chmodSync(p, m) }
const hooksOf = (h?: Partial<FsHooks>): FsHooks => ({ ...realFsHooks, ...(h ?? {}) })
/** O_NOFOLLOW where the platform has it (darwin, linux). */
const O_NOFOLLOW = fsc.O_NOFOLLOW ?? 0

/**
 * The folder for subagent state and worktrees: $MINBOX_SUBAGENT_DIR (absolute) or
 * ${XDG_STATE_HOME:-~/.local/state}/minbox/subagents. Never the shared temp folder: another local
 * user could create it (or a symlink) first and then rewrite the saved records.
 */
export function subagentRoot(env: Record<string, string | undefined>, home = homedir()): string {
  const own = env.MINBOX_SUBAGENT_DIR
  if (own && isAbsolute(own)) return resolve(own)
  const xdg = env.XDG_STATE_HOME && isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : join(home, '.local', 'state')
  return join(resolve(xdg), 'minbox', 'subagents')
}

/** True if `p` is `dir` or inside it (lexically; both absolute). */
export function isInside(p: string, dir: string): boolean {
  const rel = relative(resolve(dir), resolve(p))
  return rel === '' || (!!rel && !rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel))
}

/**
 * Creates `dir` (0700) and checks every folder from `base` down to it: a real folder (not a
 * symlink), owned by this user, and not readable or writable by group or others (fixed to 0700
 * when it is ours). Throws a clear error otherwise; nothing must then be read from or written there.
 */
export function privateDir(dir: string, base: string, hooks?: Partial<FsHooks>): void {
  const h = hooksOf(hooks)
  if (!isAbsolute(dir) || !isAbsolute(base) || !isInside(dir, base)) throw new Error(`subagent folder ${dir} is not inside ${base}.`)
  const uid = h.getuid()
  const chain: string[] = []
  for (let d = resolve(dir); ; d = dirname(d)) {
    chain.unshift(d)
    if (d === resolve(base) || dirname(d) === d) break
  }
  // The folders above base are the user's own (home); base and below are made one at a time and
  // each checked before the next is made in it, so nothing is created through a planted symlink.
  mkdirSync(dirname(chain[0]), { recursive: true, mode: 0o700 })
  for (const d of chain) {
    try {
      mkdirSync(d, { mode: 0o700 })
    } catch (err: any) {
      if (err?.code !== 'EEXIST') throw err
    }
    const st = h.lstat(d)
    const fix = 'Remove it (it may have been planted by another user), or set MINBOX_SUBAGENT_DIR to a private folder of yours.'
    if (st.isSymbolicLink()) throw new Error(`subagent folder ${d} is a symbolic link; refusing to use it. ${fix}`)
    if (!st.isDirectory()) throw new Error(`subagent folder ${d} is not a folder; refusing to use it. ${fix}`)
    if (uid !== undefined && st.uid !== uid) throw new Error(`subagent folder ${d} belongs to another user (uid ${st.uid}); refusing to use it. ${fix}`)
    if (st.mode & 0o077) {
      h.chmod(d, 0o700)
      if (h.lstat(d).mode & 0o077) throw new Error(`subagent folder ${d} is open to other users and could not be made private (0700).`)
    }
  }
}

function isSymlink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink()
  } catch {
    return false
  }
}

/** Reads a file without following a symlink; refuses one that is not a regular file of this user, or writable by others. */
function readPrivateFile(file: string, hooks?: Partial<FsHooks>): string {
  const fd = openSync(file, fsc.O_RDONLY | O_NOFOLLOW)
  try {
    const st = fstatSync(fd)
    const uid = hooksOf(hooks).getuid()
    if (!st.isFile()) throw new Error(`${file} is not a regular file`)
    if (uid !== undefined && st.uid !== uid) throw new Error(`${file} belongs to another user (uid ${st.uid})`)
    if (st.mode & 0o022) throw new Error(`${file} is writable by other users`)
    return readFileSync(fd, 'utf8')
  } finally {
    closeSync(fd)
  }
}

/** Writes a file 0600 through a new temp file (O_EXCL, no symlink followed) and a rename. */
function writePrivateFile(file: string, data: string): void {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`
  const fd = openSync(tmp, fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | O_NOFOLLOW, 0o600)
  try {
    writeSync(fd, data)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(tmp, file)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
}

// ---- agent definitions ----

/** Frontmatter of an agent markdown file: `key: value` lines between two `---` lines. */
export function parseFrontmatter(content: string): { meta: Record<string, string>; body: string } {
  const text = content.replace(/^﻿/, '').replace(/\r\n/g, '\n')
  if (!text.startsWith('---\n')) return { meta: {}, body: text }
  const end = text.indexOf('\n---', 4)
  if (end < 0) return { meta: {}, body: text }
  const meta: Record<string, string> = {}
  for (const line of text.slice(4, end).split('\n')) {
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (m) meta[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  const rest = text.slice(end + 4)
  return { meta, body: rest.replace(/^[^\n]*\n?/, '').replace(/^\n+/, '') }
}

/** `read, grep` or `[read, grep]` to a list; empty to undefined. */
export function parseToolList(value: string | undefined): string[] | undefined {
  if (!value) return undefined
  const tools = value
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((t) => t.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
  return tools.length ? tools : undefined
}

export function parseAgent(content: string, source: AgentDef['source'], filePath: string): AgentDef | null {
  const { meta, body } = parseFrontmatter(content)
  if (!meta.name || !meta.description) return null
  return { name: meta.name, description: meta.description, tools: parseToolList(meta.tools), model: meta.model || undefined, systemPrompt: body, source, filePath }
}

export function loadAgentsFromDir(dir: string | null, source: AgentDef['source']): AgentDef[] {
  if (!dir) return []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const out: AgentDef[] = []
  for (const n of names.sort()) {
    if (!n.endsWith('.md')) continue
    try {
      const a = parseAgent(readFileSync(join(dir, n), 'utf8'), source, join(dir, n))
      if (a) out.push(a)
    } catch {
      /* one bad file must not hide the others */
    }
  }
  return out
}

/** The nearest `.pi/agents` folder from cwd upwards, or null. */
export function findProjectAgentsDir(cwd: string): string | null {
  let dir = resolve(cwd)
  for (;;) {
    const c = join(dir, '.pi', 'agents')
    try {
      if (statSync(c).isDirectory()) return c
    } catch {
      /* none here */
    }
    const up = dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

/** Shipped roles, then the user's, then the project's: a later one with the same name replaces. */
export function discoverAgents(dirs: { builtin: string; user: string; project: string | null }): Map<string, AgentDef> {
  const m = new Map<string, AgentDef>()
  for (const a of [...loadAgentsFromDir(dirs.builtin, 'builtin'), ...loadAgentsFromDir(dirs.user, 'user'), ...loadAgentsFromDir(dirs.project, 'project')]) m.set(a.name, a)
  return m
}

// ---- parameters, tools, argv, env ----

/** Keys a resumed task may not set: it keeps the role, tools, folder and worktree of its first run. */
const RESUME_FIXED = ['role', 'tools', 'cwd', 'write', 'context'] as const

/**
 * Checks the parameters; returns an error text or null. `known` looks up a subagent of this
 * conversation by id (for resume, wait, cancel).
 */
export function validateParams(p: any, roles: Map<string, AgentDef>, known: (id: string) => SubRecord | undefined = () => undefined): string | null {
  if (!p || typeof p !== 'object') return 'parameters are required.'
  const action = p.action ?? 'start'
  if (!ACTIONS.includes(action)) return `action must be one of ${ACTIONS.join(', ')}.`
  if (p.ids !== undefined && (!Array.isArray(p.ids) || p.ids.some((x: unknown) => typeof x !== 'string'))) return 'ids must be a list of subagent ids.'
  if (p.timeout_s !== undefined && !(typeof p.timeout_s === 'number' && p.timeout_s > 0)) return 'timeout_s must be a positive number of seconds.'
  if (action !== 'send') {
    for (const k of ['id', 'message', 'mode']) if (p[k] !== undefined) return `${k} belongs to action "send", not "${action}".`
  } else {
    if (p.tasks !== undefined) return 'tasks belongs to action "start" (the default), not "send".'
    const id = p.id ?? (Array.isArray(p.ids) && p.ids.length === 1 ? p.ids[0] : undefined)
    if (typeof id !== 'string' || !id) return 'send needs id: the running subagent to message.'
    if (!known(id)) return `no subagent ${id} in this conversation (action "status" lists them).`
    if (typeof p.message !== 'string' || !p.message.trim()) return 'send needs message: what to tell the subagent.'
    if (p.message.length > SEND_MAX_CHARS) return `message is too long (${p.message.length} characters, at most ${SEND_MAX_CHARS}).`
    if (p.mode !== undefined && !SEND_MODES.includes(p.mode)) return `mode must be one of ${SEND_MODES.join(', ')}.`
    return null
  }
  if (action !== 'start') {
    if (p.tasks !== undefined) return `tasks belongs to action "start" (the default), not "${action}".`
    if (action === 'cancel' && (!p.ids || p.ids.length === 0)) return 'cancel needs ids: the subagents to stop.'
    for (const id of p.ids ?? []) if (!known(id)) return `no subagent ${id} in this conversation (action "status" lists them).`
    return null
  }
  if (!Array.isArray(p.tasks) || p.tasks.length === 0) return 'tasks is required: a non-empty array of {task, role?, model?, thinking?, tools?, cwd?, write?, context?} or {resume, task}.'
  if (p.tasks.length > MAX_TASKS) return `At most ${MAX_TASKS} tasks per call (got ${p.tasks.length}). Split them over several calls.`
  if (p.max_concurrency !== undefined && !(Number.isInteger(p.max_concurrency) && p.max_concurrency >= 1)) return 'max_concurrency must be a positive integer.'
  const resumed = new Set<string>()
  for (let i = 0; i < p.tasks.length; i++) {
    const t = p.tasks[i]
    const at = `tasks[${i}]`
    if (!t || typeof t !== 'object') return `${at} must be an object.`
    if (typeof t.task !== 'string' || !t.task.trim()) return `${at}.task is required: say what the child should do, in full (it sees nothing of this conversation).`
    if (t.resume !== undefined) {
      if (typeof t.resume !== 'string' || !t.resume) return `${at}.resume must be a subagent id.`
      const r = known(t.resume)
      if (!r) return `${at}.resume: no subagent ${t.resume} in this conversation (action "status" lists them).`
      if (ACTIVE.includes(r.status)) return `${at}.resume: subagent ${t.resume} is still ${r.status}; message it with action "send" instead, or wait for its result (or cancel it) first.`
      if (resumed.has(t.resume)) return `${at}.resume: subagent ${t.resume} is resumed twice in this call.`
      resumed.add(t.resume)
      for (const k of RESUME_FIXED) if (t[k] !== undefined) return `${at}.${k} cannot be set with resume: a resumed subagent keeps the ${k} of its first run.`
    }
    if (t.role !== undefined && (typeof t.role !== 'string' || !roles.has(t.role))) return `${at}.role "${t.role}" is unknown. Available: ${[...roles.keys()].join(', ') || 'none'}.`
    if (t.thinking !== undefined && !THINKING_LEVELS.includes(t.thinking)) return `${at}.thinking must be one of ${THINKING_LEVELS.join(', ')}.`
    if (t.model !== undefined && (typeof t.model !== 'string' || !t.model.trim() || t.model.startsWith('-'))) return `${at}.model must be a model pattern such as provider/id.`
    if (t.tools !== undefined && (!Array.isArray(t.tools) || t.tools.some((x: unknown) => typeof x !== 'string' || !KNOWN_TOOLS.has(x)))) return `${at}.tools must be a list of Pi's built-in tools: ${WRITE_TOOLS.join(', ')}.`
    if (t.cwd !== undefined && typeof t.cwd !== 'string') return `${at}.cwd must be a string.`
    for (const k of ['write', 'context']) if (t[k] !== undefined && typeof t[k] !== 'boolean') return `${at}.${k} must be a boolean.`
  }
  return null
}

/**
 * The child's tool list: the task's own, else the role's, else read-only (read-write for write:true).
 * Without write:true the tools that can change something are dropped, whoever asked for them.
 */
export function resolveTools(task: Task, role: AgentDef | undefined): { tools: string[]; notes: string[] } {
  const notes: string[] = []
  let tools = task.tools && task.tools.length ? task.tools : role?.tools && role.tools.length ? role.tools : task.write ? WRITE_TOOLS : READ_TOOLS
  // A child loads no extension (-ne): only Pi's built-in tools exist for it.
  const unknown = tools.filter((t) => !KNOWN_TOOLS.has(t))
  if (unknown.length) {
    notes.push(`unknown tools dropped: ${unknown.join(', ')}`)
    tools = tools.filter((t) => KNOWN_TOOLS.has(t))
    if (!tools.length) tools = task.write ? WRITE_TOOLS : READ_TOOLS
  }
  if (!task.write) {
    const kept = tools.filter((t) => !MUTATING.has(t))
    if (kept.length !== tools.length) notes.push(`read-only: ${tools.filter((t) => MUTATING.has(t)).join(', ')} not available without write: true`)
    tools = kept.length ? kept : READ_TOOLS
  }
  return { tools: [...new Set(tools)], notes }
}

/**
 * A child's command line: Pi in RPC mode (JSONL commands on stdin, events on stdout); the task goes
 * in as the first `prompt` command (childPrompt), not on the command line. With a session (dir and
 * id) the child's conversation is kept there and a later run with the same id continues it; without
 * one it is not saved (--no-session).
 */
export function buildChildArgs(o: { tools: string[]; model?: string; thinking?: string; promptFile?: string; context?: boolean; session?: { dir: string; id: string } }): string[] {
  const args = ['--mode', 'rpc']
  if (o.session) args.push('--session-dir', o.session.dir, '--session-id', o.session.id)
  else args.push('--no-session')
  args.push('-ne', '--offline')
  if (!o.context) args.push('-nc')
  args.push('--tools', o.tools.join(','))
  if (o.model) args.push('--model', o.model)
  if (o.thinking) args.push('--thinking', o.thinking)
  if (o.promptFile) args.push('--append-system-prompt', o.promptFile)
  return args
}

/** The first prompt of a run. */
export const childPrompt = (task: string, resume: boolean) => `${resume ? 'Follow-up task' : 'Task'}: ${task}`

/** action "send": how Pi delivers the message. steer: after the current tool calls, before the next model call; followUp: once the child would stop. */
export const SEND_MODES = ['steer', 'followUp'] as const
export type SendMode = (typeof SEND_MODES)[number]
export const SEND_MAX_CHARS = 20_000
/** Sends held for a child that has not started yet (or not yet accepted its task). */
export const SEND_MAX_PENDING = 16
/** How long action "send" waits for the child to accept a message. */
export const SEND_ACK_MS = 15_000
/** After its run settled the child's stdin is closed; it must be gone this long after (else SIGTERM). */
export const SETTLE_EXIT_MS = 10_000

/**
 * The line to a running child, shared by its run (runChild) and action "send". Messages sent before
 * the child accepted its task wait in `pending` and go out right after.
 */
export type Channel = {
  pending: { message: string; mode: SendMode }[]
  /** Set while the child runs and takes messages: writes one, resolves with Pi's answer. */
  send?: (message: string, mode: SendMode) => Promise<{ ok: boolean; disposition?: string; error?: string }>
  /** The run is over (settled, stopped or exited): no more messages. */
  closed: boolean
  /** The child's progress (set when it starts). */
  state?: ChildState
  /** Messages sent during this run. */
  sent: number
}

export const newChannel = (): Channel => ({ pending: [], closed: false, sent: 0 })

/** The environment of a child: the parent's without MINBOX_* and PI_SESSION_*. */
export function scrubEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || k.startsWith('MINBOX_') || k.startsWith('PI_SESSION_')) continue
    out[k] = v
  }
  return out
}

/** Cuts text to at most `cap` bytes of UTF-8 (on a character boundary) and says how much went. */
export function truncateOutput(text: string, cap = OUTPUT_CAP): { text: string; truncated: boolean } {
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes <= cap) return { text, truncated: false }
  let cut = Buffer.from(text, 'utf8').subarray(0, cap).toString('utf8')
  if (cut.endsWith('�')) cut = cut.slice(0, -1)
  const omitted = bytes - Buffer.byteLength(cut, 'utf8')
  return { text: `${cut}\n\n[Output truncated: ${omitted} bytes omitted.]`, truncated: true }
}

/** The time limit per run in ms from MINBOX_SUBAGENT_TIMEOUT_MS; 0: none. */
export function timeoutOf(env: Record<string, string | undefined>): number {
  const n = Number(env.MINBOX_SUBAGENT_TIMEOUT_MS)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.ceil(n), MAX_TIMER_MS) : DEFAULT_TIMEOUT_MS
}

export const emptyUsage = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 })

export function addUsage(a: Usage, b: Usage): Usage {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, cost: a.cost + b.cost, turns: a.turns + b.turns }
}

// ---- reading a child's JSON lines ----

type Msg = { role?: string; content?: any[]; usage?: any; model?: string; stopReason?: string; errorMessage?: string }

/** A tool call of a running child, for the progress shown by status and wait. */
export type ToolCallInfo = { name: string; args: string; at: number; done?: boolean; error?: boolean }

export type ChildState = {
  messages: Msg[]
  usage: Usage
  model?: string
  stopReason?: string
  errorMessage?: string
  /** The latest assistant text (its last TEXT_TAIL characters), also while it streams. */
  liveText: string
  /** The latest tool calls (at most RECENT_TOOLS, oldest first). */
  tools: ToolCallInfo[]
  /** When the child last reported anything. */
  lastEventAt?: number
  /** Messages Pi holds in its steering/follow-up queue (its queue_update). */
  queued: number
  /** agent_settled came: Pi will not continue by itself (the run is over unless a send restarts it). */
  settled: boolean
  aborted?: boolean
}

/** Progress kept per running child: bounded, in memory only (never persisted). */
export const TEXT_TAIL = 800
export const RECENT_TOOLS = 5
const ARGS_SUMMARY = 120

export const newChildState = (): ChildState => ({ messages: [], usage: emptyUsage(), liveText: '', tools: [], queued: 0, settled: false })

const keepTail = (s: string, n: number) => (s.length > n ? s.slice(-n) : s)

/** A tool call's arguments in one short line: the telling field (command, path, pattern…) or the JSON. */
export function summarizeArgs(args: unknown): string {
  let s = ''
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    const a = args as Record<string, unknown>
    const key = ['command', 'pattern', 'path', 'file_path', 'query', 'url'].find((k) => typeof a[k] === 'string')
    s = key ? String(a[key]) : JSON.stringify(a)
    if (key === 'pattern' && typeof a.path === 'string') s += ` in ${a.path}`
  } else if (args !== undefined) s = typeof args === 'string' ? args : (JSON.stringify(args) ?? '')
  s = s.replace(/\s+/g, ' ').trim()
  return s.length > ARGS_SUMMARY ? s.slice(0, ARGS_SUMMARY) + '…' : s
}

export function finalText(messages: Msg[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      const text = m.content.filter((p) => p?.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n')
      if (text) return text
    }
  }
  return ''
}

/** Applies one line of the child's stdout; true if it was an event that changed the answer or the usage. */
export function applyLine(state: ChildState, line: string, now = Date.now()): boolean {
  if (!line.trim()) return false
  let ev: any
  try {
    ev = JSON.parse(line)
  } catch {
    return false
  }
  return applyEvent(state, ev, now)
}

/** Applies one event of the child (the JSON event stream, shared by RPC mode); true if it changed the answer or the usage. */
export function applyEvent(state: ChildState, ev: any, now = Date.now()): boolean {
  if (!ev || typeof ev !== 'object') return false
  state.lastEventAt = now
  switch (ev.type) {
    case 'agent_start':
      state.settled = false
      return false
    case 'agent_settled':
      state.settled = true
      state.aborted = ev.aborted === true
      return false
    case 'queue_update': {
      const n = (v: unknown) => (Array.isArray(v) ? v.length : 0)
      state.queued = n(ev.steering) + n(ev.followUp)
      return false
    }
    case 'message_start':
      if (ev.message?.role === 'assistant') state.liveText = ''
      return false
    case 'message_update': {
      const u = ev.assistantMessageEvent
      if (u?.type === 'text_delta' && typeof u.delta === 'string') state.liveText = keepTail(state.liveText + u.delta, TEXT_TAIL)
      return false
    }
    case 'tool_execution_start':
      state.tools.push({ name: typeof ev.toolName === 'string' ? ev.toolName.slice(0, 60) : '?', args: summarizeArgs(ev.args), at: now })
      if (state.tools.length > RECENT_TOOLS) state.tools.splice(0, state.tools.length - RECENT_TOOLS)
      return false
    case 'tool_execution_end': {
      const t = [...state.tools].reverse().find((x) => !x.done && x.name === ev.toolName)
      if (t) Object.assign(t, { done: true, error: ev.isError === true })
      return false
    }
  }
  if (ev.type === 'message_end' && ev.message) {
    const msg = ev.message as Msg
    state.messages.push(msg)
    if (msg.role === 'assistant') {
      state.usage.turns++
      const u = msg.usage
      if (u) {
        state.usage.input += u.input || 0
        state.usage.output += u.output || 0
        state.usage.cacheRead += u.cacheRead || 0
        state.usage.cacheWrite += u.cacheWrite || 0
        state.usage.cost += u.cost?.total || 0
      }
      if (!state.model && msg.model) state.model = msg.model
      if (msg.stopReason) state.stopReason = msg.stopReason
      if (msg.errorMessage) state.errorMessage = msg.errorMessage
      const text = finalText([msg])
      if (text) state.liveText = keepTail(text, TEXT_TAIL)
    }
    return true
  }
  if (ev?.type === 'tool_result_end' && ev.message) {
    state.messages.push(ev.message as Msg)
    return true
  }
  return false
}

// ---- git worktrees ----

export function realGit(): Git {
  return (args, cwd) =>
    new Promise((res) => {
      const env: Record<string, string> = {}
      for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'].includes(k)) env[k] = v
      env.GIT_TERMINAL_PROMPT = '0'
      execFile('git', args, { cwd, env, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
        const code = err ? (typeof (err as any).code === 'number' ? (err as any).code : 1) : 0
        res({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? (err ? String(err) : '')) })
      })
    })
}

export type Worktree = { path: string; childCwd: string; branch: string; base: string; repoRoot: string }

/**
 * Creates a worktree for a writing child: a new branch minbox-sub/<id> at HEAD of `cwd`'s repository,
 * checked out under `root`. Throws a clear error outside a git repository or without a commit.
 * The user's checkout is only read (rev-parse); `worktree add` writes the new folder and the
 * repository's worktree metadata.
 */
export async function createWorktree(git: Git, o: { cwd: string; root: string; id: string }): Promise<Worktree> {
  const top = await git(['rev-parse', '--show-toplevel'], o.cwd)
  if (top.code !== 0) throw new Error(`write: true needs a git repository, and ${o.cwd} is not inside one. Run the task read-only, or give it a cwd inside a repository.`)
  const repoRoot = realpathSync(top.stdout.trim())
  const head = await git(['rev-parse', '--verify', 'HEAD'], o.cwd)
  if (head.code !== 0) throw new Error(`write: true needs a repository with at least one commit (${repoRoot} has none).`)
  const base = head.stdout.trim()
  const branch = `minbox-sub/${o.id}`
  privateDir(o.root, o.root)
  const path = join(o.root, `${basename(repoRoot).replace(/[^\w.-]+/g, '_')}-${o.id}`)
  const add = await git(['worktree', 'add', '-q', '-b', branch, path, base], repoRoot)
  if (add.code !== 0) throw new Error(`could not create the worktree: ${(add.stderr || add.stdout).trim()}`)
  const rel = relative(repoRoot, realpathSync(o.cwd))
  const childCwd = rel && !rel.startsWith('..') ? join(path, rel) : path
  return { path, childCwd, branch, base, repoRoot }
}

const COMMITTER = ['-c', 'user.name=minbox-subagent', '-c', 'user.email=minbox-subagent@localhost', '-c', 'commit.gpgsign=false']

/**
 * After the child: if it changed anything (uncommitted, or commits of its own) the changes are
 * committed on the branch and the worktree is kept; otherwise worktree and branch are removed.
 */
export async function finishWorktree(git: Git, wt: Worktree, message: string): Promise<WorktreeInfo> {
  const info: WorktreeInfo = { path: wt.path, branch: wt.branch, base: wt.base, repoRoot: wt.repoRoot, childCwd: wt.childCwd, removed: false }
  try {
    const st = await git(['status', '--porcelain'], wt.path)
    if (st.code === 0 && st.stdout.trim()) {
      await git(['add', '-A'], wt.path)
      const c = await git([...COMMITTER, 'commit', '--no-verify', '-q', '-m', message], wt.path)
      if (c.code !== 0) throw new Error(`commit failed: ${(c.stderr || c.stdout).trim()}`)
    }
    const head = await git(['rev-parse', 'HEAD'], wt.path)
    const commit = head.stdout.trim()
    if (head.code === 0 && commit && commit !== wt.base) {
      info.commit = commit
      const ds = await git(['diff', '--stat', `${wt.base}..${commit}`], wt.path)
      info.diffstat = ds.stdout.trim()
      return info
    }
  } catch (err) {
    // Could not tell what is in there: keep it rather than lose work.
    info.diffstat = `(could not inspect the worktree: ${String(err)})`
    return info
  }
  await removeWorktree(git, wt)
  info.removed = true
  return info
}

export async function removeWorktree(git: Git, wt: Worktree): Promise<void> {
  await git(['worktree', 'remove', '--force', wt.path], wt.repoRoot)
  try {
    rmSync(wt.path, { recursive: true, force: true })
  } catch {
    /* gone already */
  }
  await git(['worktree', 'prune'], wt.repoRoot)
  await git(['branch', '-D', wt.branch], wt.repoRoot)
}

/**
 * A write subagent's worktree for a resume: the same folder and branch as before, so the child's Pi
 * session (kept per folder) is found again. A worktree that is gone (removed because it had no
 * changes, or merged and removed by the main agent) is created again at the same path: on its branch
 * if the branch is still there, else on a new branch of that name at its last commit (or its base).
 */
export async function reopenWorktree(git: Git, w: WorktreeInfo): Promise<Worktree> {
  if (!w.repoRoot || !w.childCwd) throw new Error('this subagent has no complete worktree record; start a new subagent instead.')
  const wt: Worktree = { path: w.path, childCwd: w.childCwd, branch: w.branch, base: w.base, repoRoot: w.repoRoot }
  if (existsSync(w.path) || isSymlink(w.path)) {
    const st = lstatSync(w.path)
    const uid = typeof process.getuid === 'function' ? process.getuid() : undefined
    if (st.isSymbolicLink() || !st.isDirectory() || (uid !== undefined && st.uid !== uid)) throw new Error(`${w.path} is not a folder of yours (a symbolic link, a file or another user's); refusing to run there.`)
    const top = await git(['rev-parse', '--show-toplevel'], w.path)
    if (top.code !== 0) throw new Error(`${w.path} exists but is not a git worktree any more; move it away or start a new subagent.`)
  } else {
    if (!existsSync(w.repoRoot)) throw new Error(`the repository ${w.repoRoot} is gone.`)
    await git(['worktree', 'prune'], w.repoRoot)
    const has = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${w.branch}`], w.repoRoot)
    let add: GitResult
    if (has.code === 0) add = await git(['worktree', 'add', '-q', w.path, w.branch], w.repoRoot)
    else {
      const from = w.commit ?? w.base
      add = await git(['worktree', 'add', '-q', '-b', w.branch, w.path, from], w.repoRoot)
      wt.base = from
    }
    if (add.code !== 0) throw new Error(`could not recreate the worktree: ${(add.stderr || add.stdout).trim()}`)
  }
  mkdirSync(wt.childCwd, { recursive: true })
  return wt
}

// ---- running a child ----

export type Killer = () => void

type RunCtx = {
  deps: Deps
  timeoutMs: number
  roles: Map<string, AgentDef>
  /** Where the children's Pi sessions are kept. */
  sessionsDir: string
  /** Called on every sign of life from a child. */
  alive: () => void
  /** Registers a function that stops the child hard (parent exit). */
  track: (kill: Killer) => () => void
}

function tail(s: string, n: number): string {
  return s.length > n ? '…' + s.slice(-n) : s
}

/** Why a run was stopped from outside: the main agent cancelled it, or Pi is shutting down. */
export type StopWhy = 'cancel' | 'shutdown'

/**
 * One run of a subagent (its first, or a resume): prepares the folder (and worktree), runs the child
 * with the subagent's Pi session, and writes the result into the record.
 */
export async function runChild(ctx: RunCtx, rec: SubRecord, o: { prompt: string; resume: boolean; stop: { signal: AbortSignal; why: () => StopWhy | undefined }; channel?: Channel }): Promise<SubRecord> {
  const { deps } = ctx
  const started = deps.now()
  const channel = o.channel ?? newChannel()
  Object.assign(rec, { status: 'running' as const, startedAt: started, endedAt: undefined, runs: rec.runs + 1, exitCode: null, output: '', truncated: false, stderr: '', stopReason: undefined, errorMessage: undefined, usage: emptyUsage(), sent: 0 })
  const fail = (msg: string): SubRecord => Object.assign(rec, { status: 'error' as const, exitCode: 1, errorMessage: msg, output: msg, endedAt: deps.now() })
  const role = rec.role ? ctx.roles.get(rec.role) : undefined
  if (rec.role && !role) rec.notes.push(`role ${rec.role} is not defined any more; ran without its prompt`)

  // The folders this run writes to must be this user's private ones (checked again: they may have
  // been tampered with since Pi started).
  try {
    privateDir(ctx.sessionsDir, deps.root, deps.fsHooks)
    if (rec.write) privateDir(deps.worktreeRoot, deps.root, deps.fsHooks)
  } catch (err) {
    return fail(err instanceof Error ? err.message : String(err))
  }
  // Privileges come from the record only as far as they agree with write: never a mutating tool
  // without it (records from disk are validated as well; this is the last guard).
  if (!rec.write) {
    rec.tools = rec.tools.filter((t) => !MUTATING.has(t))
    if (!rec.tools.length) rec.tools = [...READ_TOOLS]
  }

  let wt: Worktree | null = null
  let runCwd: string
  // A write subagent whose first run never got its worktree starts like a first run: a writer must
  // never fall back to running in the task's own folder.
  if (!o.resume || (rec.write && !rec.worktree)) {
    let st: any
    try {
      st = statSync(rec.cwd)
    } catch {
      return fail(`cwd does not exist: ${rec.cwd}`)
    }
    if (!st.isDirectory()) return fail(`cwd is not a directory: ${rec.cwd}`)
    runCwd = rec.cwd
    if (rec.write) {
      try {
        wt = await createWorktree(deps.git, { cwd: rec.cwd, root: deps.worktreeRoot, id: rec.id })
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
      runCwd = wt.childCwd
      rec.worktree = { path: wt.path, branch: wt.branch, base: wt.base, repoRoot: wt.repoRoot, childCwd: wt.childCwd, removed: false }
    }
    rec.runCwd = runCwd
  } else {
    if (rec.write && rec.worktree) {
      try {
        wt = await reopenWorktree(deps.git, rec.worktree)
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err))
      }
      rec.worktree = { ...rec.worktree, base: wt.base, removed: false }
    }
    // A writer runs in its worktree, a reader in its own folder: derived, not taken from runCwd.
    runCwd = wt ? wt.childCwd : rec.cwd
    rec.runCwd = runCwd
    if (!existsSync(runCwd)) return fail(`the subagent's folder is gone: ${runCwd}`)
  }
  if (o.stop.signal.aborted) {
    Object.assign(rec, { status: o.stop.why() === 'cancel' ? ('cancelled' as const) : ('aborted' as const), output: 'stopped before it started' })
    if (wt) rec.worktree = await finishWorktree(deps.git, wt, `minbox subagent ${rec.id}`).catch(() => rec.worktree)
    rec.endedAt = deps.now()
    return rec
  }

  let promptDir: string | null = null
  const state = newChildState()
  channel.state = state
  let stderr = ''
  let timedOut = false
  let stopped: StopWhy | undefined
  let exitCode: number | null = null
  /** Why Pi refused the task itself (the first prompt). */
  let promptError: string | undefined
  try {
    let promptFile: string | undefined
    if (role?.systemPrompt.trim()) {
      promptDir = mkdtempSync(join(deps.stateRoot, 'prompt-'))
      promptFile = join(promptDir, `prompt-${role.name.replace(/[^\w.-]+/g, '_')}.md`)
      writeFileSync(promptFile, role.systemPrompt, { mode: 0o600 })
    }
    const args = buildChildArgs({ tools: rec.tools, model: rec.model, thinking: rec.thinking, promptFile, context: rec.context, session: { dir: ctx.sessionsDir, id: rec.id } })
    const inv = deps.piInvocation(args)

    exitCode = await new Promise<number | null>((done) => {
      // RPC mode: the task and every later message are `prompt` commands on stdin; the run is over
      // at agent_settled (with no message of ours still unanswered), then stdin is closed and Pi exits.
      const proc = spawn(inv.command, inv.args, { cwd: runCwd, env: scrubEnv(deps.env), shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
      let exited = false
      let closing = false
      let buf = ''
      let killTimer: ReturnType<typeof setTimeout> | null = null
      let exitTimer: ReturnType<typeof setTimeout> | null = null
      let seq = 0
      /** Commands written and not answered yet: id -> handler (run synchronously, in stream order). */
      const waiting = new Map<string, (r: any) => void>()
      let accepted = false
      let inFlight = 0
      const term = () => {
        if (exited) return
        proc.kill('SIGTERM')
        killTimer ??= setTimeout(() => {
          if (!exited) proc.kill('SIGKILL')
        }, deps.killGraceMs)
      }
      const stop = (why: StopWhy | 'timeout') => {
        if (exited) return
        if (why === 'timeout') timedOut = true
        else stopped ??= why
        shut()
        term()
      }
      /** No more messages to this run; answers still owed are failed. */
      const shut = () => {
        channel.closed = true
        channel.send = undefined
        for (const h of [...waiting.values()]) h({ success: false, gone: true, error: 'the subagent is no longer running' })
        waiting.clear()
      }
      /** The run is over: close stdin so Pi shuts down in order (and make sure it does). */
      const close = () => {
        shut()
        if (closing || exited) return
        closing = true
        try {
          proc.stdin!.end()
        } catch {
          /* gone */
        }
        exitTimer = setTimeout(term, SETTLE_EXIT_MS)
      }
      const maybeDone = () => {
        if (accepted && state.settled && inFlight === 0) close()
      }
      proc.stdin!.on('error', () => {
        /* the child is gone; its exit is handled by 'close' */
      })
      const command = (cmd: Record<string, unknown>, onAnswer: (r: any) => void) => {
        const id = `m${++seq}`
        if (exited || closing) return onAnswer({ success: false, gone: true, error: 'the subagent is no longer running' })
        waiting.set(id, onAnswer)
        try {
          proc.stdin!.write(JSON.stringify({ ...cmd, id }) + '\n')
        } catch (err) {
          waiting.delete(id)
          onAnswer({ success: false, error: String(err) })
        }
      }
      const send = (message: string, mode: SendMode) =>
        new Promise<{ ok: boolean; disposition?: string; error?: string }>((res) => {
          inFlight++
          command({ type: 'prompt', message, streamingBehavior: mode }, (r) => {
            inFlight--
            if (r?.success) {
              channel.sent++
              rec.sent = channel.sent
              // Sent after the run had settled: Pi started a new one, wait for its end too.
              if (r.data?.disposition === 'started') state.settled = false
              res({ ok: true, disposition: typeof r.data?.disposition === 'string' ? r.data.disposition : undefined })
            } else res({ ok: false, error: String(r?.error ?? 'refused') })
            maybeDone()
          })
        })
      command({ type: 'prompt', message: childPrompt(o.prompt, o.resume) }, (r) => {
        if (!r?.success) {
          // Not answered because the child stopped or exited: its exit and stderr tell why.
          if (r?.gone) return
          promptError = `Pi refused the task: ${String(r?.error ?? 'no reason given')}`
          close()
          return
        }
        accepted = true
        // An input handler consumed it: no run starts, so none will settle.
        if (r.data?.disposition === 'handled') state.settled = true
        channel.send = send
        for (const p of channel.pending.splice(0)) void send(p.message, p.mode)
        maybeDone()
      })
      const untrack = ctx.track(() => {
        if (!exited) proc.kill('SIGKILL')
      })
      const clearLimit = ctx.timeoutMs > 0 ? (ctx.deps.runTimer ?? realRunTimer)(ctx.timeoutMs, () => stop('timeout')) : () => {}
      const onAbort = () => stop(o.stop.why() ?? 'shutdown')
      if (o.stop.signal.aborted) onAbort()
      else o.stop.signal.addEventListener('abort', onAbort, { once: true })
      const line = (l: string) => {
        if (!l.trim()) return
        let ev: any
        try {
          ev = JSON.parse(l)
        } catch {
          return
        }
        ctx.alive()
        if (ev?.type === 'response') {
          const h = typeof ev.id === 'string' ? waiting.get(ev.id) : undefined
          if (h) {
            waiting.delete(ev.id)
            h(ev)
          }
          return
        }
        if (ev?.type === 'extension_ui_request') {
          // No one can answer a dialog here (a child loads no extension, so this should not come).
          if (['select', 'confirm', 'input', 'editor'].includes(ev.method) && typeof ev.id === 'string' && !exited && !closing) {
            try {
              proc.stdin!.write(JSON.stringify({ type: 'extension_ui_response', id: ev.id, cancelled: true }) + '\n')
            } catch {
              /* gone */
            }
          }
          return
        }
        if (applyEvent(state, ev, deps.now())) {
          rec.usage = { ...state.usage }
          rec.output = finalText(state.messages)
        }
        if (ev?.type === 'agent_settled') maybeDone()
      }
      proc.stdout!.on('data', (d) => {
        buf += d.toString()
        const lines = buf.split('\n')
        buf = lines.pop() ?? ''
        for (const l of lines) line(l.endsWith('\r') ? l.slice(0, -1) : l)
      })
      proc.stderr!.on('data', (d) => {
        stderr = tail(stderr + d.toString(), 8192)
      })
      const end = (code: number | null) => {
        if (exited) return
        if (buf.trim()) line(buf)
        exited = true
        shut()
        clearLimit()
        if (killTimer) clearTimeout(killTimer)
        if (exitTimer) clearTimeout(exitTimer)
        o.stop.signal.removeEventListener('abort', onAbort)
        untrack()
        done(code)
      }
      proc.on('close', end)
      proc.on('error', (e) => {
        stderr += `\n${String(e)}`
        end(1)
      })
    })
  } finally {
    channel.closed = true
    channel.send = undefined
    if (promptDir) rmSync(promptDir, { recursive: true, force: true })
  }

  const final = finalText(state.messages)
  // Done means Pi said so (agent_settled); a child that exits before that did not finish its task.
  const failed = !!promptError || !state.settled || state.aborted === true || state.stopReason === 'error' || state.stopReason === 'aborted'
  const status: Status = timedOut ? 'timeout' : stopped === 'cancel' ? 'cancelled' : stopped ? 'aborted' : failed ? 'error' : 'ok'
  let text = final
  if (status === 'timeout') text = `timed out after ${Math.round(ctx.timeoutMs / 1000)} s${final ? `\nlast message:\n${final}` : ''}`
  else if (status === 'cancelled') text = `cancelled${final ? `\nlast message:\n${final}` : ''}`
  else if (status === 'aborted') text = `stopped: Pi shut down${final ? `\nlast message:\n${final}` : ''}`
  else if (failed && !promptError && !state.errorMessage && !state.settled) text = `the subagent's Pi exited (code ${exitCode}) before its task was done${stderr.trim() ? `:\n${stderr.trim()}` : ''}${final ? `\nlast message:\n${final}` : ''}`
  else if (failed) text = promptError || state.errorMessage || stderr.trim() || final || '(no output)'
  else if (!text) text = '(no output)'
  const cut = truncateOutput(text)
  Object.assign(rec, {
    status,
    exitCode,
    output: cut.text,
    truncated: cut.truncated,
    stderr: failed ? stderr.trim() : '',
    usage: { ...state.usage },
    model: state.model ?? rec.model,
    stopReason: state.stopReason,
    errorMessage: state.errorMessage,
  })
  if (wt) {
    try {
      rec.worktree = await finishWorktree(deps.git, wt, `minbox subagent ${rec.id}: ${o.prompt.split('\n')[0].slice(0, 60)}`)
    } catch (err) {
      rec.notes.push(`worktree cleanup failed: ${String(err)} (${wt.path}, branch ${wt.branch})`)
    }
  }
  rec.endedAt = deps.now()
  return rec
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      await fn(items[i], i)
    }
  })
  await Promise.all(workers)
}

// ---- the texts ----

function duration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
}

const firstLine = (s: string, n: number) => {
  const l = s.split('\n')[0]
  return l.length > n ? l.slice(0, n) + '…' : l
}

/** What a running child is doing, for status and wait: bounded (TEXT_TAIL characters, RECENT_TOOLS calls). */
export type Progress = { state?: ChildState; pending: number; sent: number }
export type ProgressOf = (id: string) => Progress | undefined

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** One short line of progress (status lists): turns, the last tool call, the start of the latest text. */
export function progressBrief(p: Progress | undefined, now: number): string {
  const s = p?.state
  if (!s) return p?.pending ? `${p.pending} message(s) waiting for it to start` : ''
  const parts = [`turn ${s.usage.turns}`]
  const t = s.tools[s.tools.length - 1]
  if (t) parts.push(`last tool ${t.name}(${t.args.slice(0, 60)}) ${duration(now - t.at)} ago`)
  if (s.liveText.trim()) parts.push(`"…${oneLine(s.liveText).slice(-120)}"`)
  return parts.join(', ')
}

/** The progress block of a running subagent (action status with ids, and wait that returns early). */
export function progressText(p: Progress | undefined, now: number): string[] {
  const s = p?.state
  const out: string[] = []
  if (p?.pending) out.push(`${p.pending} message(s) sent with action "send" wait for it to start.`)
  if (!s) return out
  const u = s.usage
  out.push(
    `progress: ${u.turns} turn${u.turns === 1 ? '' : 's'}, in ${u.input}, out ${u.output}, $${u.cost.toFixed(4)}${s.lastEventAt !== undefined ? `; last activity ${duration(now - s.lastEventAt)} ago` : ''}${p!.sent ? `; ${p!.sent} message(s) sent` : ''}${s.queued ? `; ${s.queued} queued in Pi` : ''}`,
  )
  if (s.tools.length) {
    out.push('recent tool calls (oldest first):')
    for (const t of s.tools) out.push(`- ${t.name}(${t.args})${t.done ? (t.error ? ' failed' : ' done') : ' running'}, ${duration(now - t.at)} ago`)
  }
  if (s.liveText.trim()) out.push(`latest text${s.liveText.length >= TEXT_TAIL ? ` (last ${TEXT_TAIL} characters)` : ''}:`, s.liveText.length >= TEXT_TAIL ? `…${s.liveText}` : s.liveText)
  return out
}

/** One subagent's result: heading, notes, output, worktree; for a running one, its progress. */
export function recordText(r: SubRecord, now: number, progressOf?: ProgressOf): string {
  const took = r.startedAt !== undefined && r.endedAt !== undefined ? ` after ${duration(r.endedAt - r.startedAt)}` : ''
  const lines = [`## ${r.id}${r.role ? ` (${r.role})` : ''}: ${r.status}${took}${r.runs > 1 ? ` (run ${r.runs})` : ''}`, `task: ${firstLine(r.task, 120)}`]
  if (r.notes.length) lines.push(`[${r.notes.join('; ')}]`)
  if (ACTIVE.includes(r.status)) {
    lines.push(r.status === 'running' && r.startedAt !== undefined ? `(running for ${duration(now - r.startedAt)})` : '(queued)')
    lines.push(...progressText(progressOf?.(r.id), now))
  } else {
    if (r.sent) lines.push(`[${r.sent} message(s) were sent to it during this run]`)
    lines.push(r.output)
  }
  const w = r.worktree
  if (w && !ACTIVE.includes(r.status)) {
    if (w.removed) lines.push('\n[worktree: no changes; the worktree and its branch were removed (a resume recreates them)]')
    else {
      lines.push(
        '',
        `[worktree kept] branch: ${w.branch}${w.commit ? `  commit: ${w.commit.slice(0, 12)}` : ''}  base: ${w.base.slice(0, 12)}`,
        `path: ${w.path}`,
        ...(w.diffstat ? ['diffstat:', w.diffstat] : []),
        `review: git diff ${w.base.slice(0, 12)}..${w.branch}; merge: git merge ${w.branch}; afterwards: git worktree remove ${w.path} && git branch -d ${w.branch} (a later resume recreates them)`,
      )
    }
  }
  return lines.join('\n')
}

const RESUME_HINT = 'Follow up on a subagent (it keeps its context, folder and worktree) with minbox_subagent tasks: [{resume: "<id>", task: "…"}].'

/** The message that brings finished subagents' results to the main agent. */
export function deliveryText(done: SubRecord[], active: SubRecord[], now: number): string {
  const n = done.length
  const head = `minbox_subagent: ${n === 1 ? `subagent ${done[0].id} finished` : `${n} subagents finished`}. Review the result${n === 1 ? '' : 's'} and report to the person with minbox_send_message (with the task_id).`
  const parts = [head, ...done.map((r) => recordText(r, now))]
  if (active.length) parts.push(`Still running: ${active.map((r) => `${r.id} (${firstLine(r.task, 50)})`).join(', ')}. Their results arrive by themselves.`)
  parts.push(RESUME_HINT)
  return parts.join('\n\n')
}

/** Results of several subagents, as a tool result. */
export function resultText(recs: SubRecord[], now: number, progressOf?: ProgressOf): string {
  const total = recs.reduce((u, r) => addUsage(u, r.usage), emptyUsage())
  const ok = recs.filter((r) => r.status === 'ok').length
  const footer = recs.length > 1 ? `\n\n${ok}/${recs.length} ok. usage: ${total.turns} turns, in ${total.input}, out ${total.output}, cache r${total.cacheRead}/w${total.cacheWrite}, $${total.cost.toFixed(4)}` : ''
  return recs.map((r) => recordText(r, now, progressOf)).join('\n\n') + footer
}

/** One line per subagent for action "status" (with a short progress line under a running one). */
export function statusLine(r: SubRecord, now: number, progressOf?: ProgressOf): string {
  const when = ACTIVE.includes(r.status) ? (r.status === 'running' && r.startedAt !== undefined ? `running ${duration(now - r.startedAt)}` : 'queued') : `${r.status}${r.startedAt !== undefined && r.endedAt !== undefined ? ` after ${duration(r.endedAt - r.startedAt)}` : ''}${r.reported ? '' : ', result not delivered yet'}`
  const wt = r.worktree ? (r.worktree.removed ? ' [worktree: none]' : ` [worktree ${r.worktree.branch}]`) : ''
  const brief = ACTIVE.includes(r.status) ? progressBrief(progressOf?.(r.id), now) : ''
  return `- ${r.id}${r.role ? ` (${r.role})` : ''}: ${when}${r.runs > 1 ? `, run ${r.runs}` : ''}${wt}: ${firstLine(r.task, 80)}${brief ? `\n    ${brief}` : ''}`
}

// ---- the run log: the subagents of one Pi conversation, kept across restarts ----

export function logFile(stateRoot: string, conversation: string): string {
  return join(stateRoot, 'runs', `${conversation.replace(/[^\w.-]+/g, '_') || 'default'}.json`)
}

const STATUSES: Status[] = ['queued', 'running', 'ok', 'error', 'aborted', 'timeout', 'cancelled', 'lost']
/** A subagent id: used in a branch name, a session id and a folder name. */
export const ID_RE = /^[A-Za-z0-9][\w.-]{0,99}$/
const SHA_RE = /^[0-9a-f]{7,64}$/

/**
 * Checks one record read from the run log and returns a clean copy (only the known fields), or why
 * it is refused. The log is on disk, so nothing in it is trusted: the privileges a resume uses
 * (tools, write, folders, worktree) come only from a record that passes this.
 */
export function validateRecord(raw: any, worktreeRoot: string): { rec: SubRecord } | { error: string } {
  const bad = (why: string) => ({ error: `${typeof raw?.id === 'string' ? raw.id.slice(0, 60) : '?'}: ${why}` })
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('not an object')
  const str = (k: string, opt = false) => (raw[k] === undefined ? opt : typeof raw[k] === 'string')
  const bool = (k: string) => raw[k] === undefined || typeof raw[k] === 'boolean'
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  const optNum = (k: string) => raw[k] === undefined || num(raw[k])
  if (!str('id') || !ID_RE.test(raw.id)) return bad('bad id')
  for (const k of ['batch', 'task', 'cwd', 'output', 'stderr']) if (!str(k)) return bad(`${k} must be a string`)
  for (const k of ['role', 'model', 'thinking', 'runCwd', 'stopReason', 'errorMessage']) if (!str(k, true)) return bad(`${k} must be a string`)
  if (raw.model !== undefined && (!raw.model.trim() || raw.model.startsWith('-'))) return bad('bad model')
  if (raw.thinking !== undefined && !THINKING_LEVELS.includes(raw.thinking)) return bad('bad thinking level')
  for (const k of ['write', 'context']) if (!bool(k)) return bad(`${k} must be a boolean`)
  if (typeof raw.truncated !== 'boolean' || typeof raw.reported !== 'boolean') return bad('truncated and reported must be booleans')
  if (!STATUSES.includes(raw.status)) return bad('bad status')
  if (!Number.isInteger(raw.runs) || raw.runs < 0) return bad('bad runs')
  if (!Number.isInteger(raw.ownerPid) || raw.ownerPid < 0) return bad('bad ownerPid')
  if (!num(raw.createdAt) || !optNum('startedAt') || !optNum('endedAt')) return bad('bad times')
  if (raw.exitCode !== null && !Number.isInteger(raw.exitCode)) return bad('bad exitCode')
  if (raw.sent !== undefined && !(Number.isInteger(raw.sent) && raw.sent >= 0)) return bad('bad sent')
  if (!Array.isArray(raw.notes) || raw.notes.some((n: unknown) => typeof n !== 'string')) return bad('notes must be a list of strings')
  const u = raw.usage
  if (!u || typeof u !== 'object' || !['input', 'output', 'cacheRead', 'cacheWrite', 'cost', 'turns'].every((k) => num(u[k]))) return bad('bad usage')
  const write = raw.write === true
  const allowed = new Set(write ? WRITE_TOOLS : READ_TOOLS)
  if (!Array.isArray(raw.tools) || !raw.tools.length || raw.tools.some((t: unknown) => typeof t !== 'string' || !allowed.has(t))) return bad(`tools must be a non-empty subset of ${[...allowed].join(', ')}${write ? '' : ' (read-only)'}`)
  if (!isAbsolute(raw.cwd)) return bad('cwd must be absolute')
  if (raw.runCwd !== undefined && !isAbsolute(raw.runCwd)) return bad('runCwd must be absolute')
  let worktree: WorktreeInfo | undefined
  if (raw.worktree !== undefined) {
    const w = raw.worktree
    if (!write) return bad('a read-only subagent has no worktree')
    if (!w || typeof w !== 'object') return bad('bad worktree')
    if (typeof w.path !== 'string' || !isAbsolute(w.path) || dirname(resolve(w.path)) !== resolve(worktreeRoot) || !basename(w.path).endsWith(`-${raw.id}`)) return bad(`the worktree must be ${worktreeRoot}/<repo>-${raw.id}`)
    if (w.branch !== `minbox-sub/${raw.id}`) return bad(`the branch must be minbox-sub/${raw.id}`)
    if (typeof w.base !== 'string' || !SHA_RE.test(w.base) || (w.commit !== undefined && (typeof w.commit !== 'string' || !SHA_RE.test(w.commit)))) return bad('bad worktree base or commit')
    if (typeof w.repoRoot !== 'string' || !isAbsolute(w.repoRoot)) return bad('the worktree repoRoot must be absolute')
    if (typeof w.childCwd !== 'string' || !isAbsolute(w.childCwd) || !isInside(w.childCwd, w.path)) return bad('the worktree childCwd must be inside the worktree')
    if (typeof w.removed !== 'boolean' || (w.diffstat !== undefined && typeof w.diffstat !== 'string')) return bad('bad worktree')
    worktree = { path: resolve(w.path), branch: w.branch, base: w.base, repoRoot: w.repoRoot, childCwd: resolve(w.childCwd), commit: w.commit, diffstat: w.diffstat, removed: w.removed }
  }
  if (raw.runCwd !== undefined) {
    // Where the child runs: inside its worktree for a writer, the task's own folder for a reader.
    if (write ? !worktree || !isInside(raw.runCwd, worktree.path) : resolve(raw.runCwd) !== resolve(raw.cwd)) return bad(write ? 'runCwd must be inside its worktree' : 'runCwd must be its cwd')
  }
  const keys = ['id', 'batch', 'task', 'role', 'model', 'thinking', 'context', 'write', 'cwd', 'runCwd', 'status', 'runs', 'createdAt', 'startedAt', 'endedAt', 'exitCode', 'output', 'truncated', 'stderr', 'stopReason', 'errorMessage', 'sent', 'reported', 'ownerPid']
  const rec = Object.fromEntries(keys.filter((k) => raw[k] !== undefined).map((k) => [k, raw[k]])) as SubRecord
  rec.tools = [...new Set<string>(raw.tools)]
  rec.usage = { input: u.input, output: u.output, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite, cost: u.cost, turns: u.turns }
  rec.notes = [...raw.notes]
  if (worktree) rec.worktree = worktree
  return { rec }
}

/**
 * Reads a run log: the records that pass validateRecord, and what was refused (a record, or the whole
 * file when it is not this user's private regular file). A missing file is an empty log.
 */
export function readLog(file: string, worktreeRoot: string, hooks?: Partial<FsHooks>): { records: SubRecord[]; rejected: string[] } {
  let text: string
  try {
    text = readPrivateFile(file, hooks)
  } catch (err: any) {
    if (err?.code === 'ENOENT') return { records: [], rejected: [] }
    return { records: [], rejected: [`the run log ${file} was not read: ${err?.code === 'ELOOP' ? 'it is a symbolic link' : String(err?.message ?? err)}`] }
  }
  let j: any
  try {
    j = JSON.parse(text)
  } catch {
    return { records: [], rejected: [`the run log ${file} is not valid JSON`] }
  }
  if (!j || j.version !== 1 || !Array.isArray(j.subagents)) return { records: [], rejected: [`the run log ${file} has an unknown format`] }
  const records: SubRecord[] = []
  const rejected: string[] = []
  const seen = new Set<string>()
  for (const raw of j.subagents) {
    const v = validateRecord(raw, worktreeRoot)
    if ('error' in v) rejected.push(v.error)
    else if (seen.has(v.rec.id)) rejected.push(`${v.rec.id}: listed twice`)
    else {
      seen.add(v.rec.id)
      records.push(v.rec)
    }
  }
  return { records, rejected }
}

/** Writes the run log (0600, via a new temp file and a rename); its folder must have passed privateDir. */
export function saveLog(file: string, recs: SubRecord[]): void {
  writePrivateFile(file, JSON.stringify({ version: 1, subagents: recs }, null, 1))
}

/** Removes a child's Pi session file(s) (`<timestamp>_<id>.jsonl`). */
export function removeSessionFiles(sessionsDir: string, id: string): void {
  let names: string[] = []
  try {
    names = readdirSync(sessionsDir)
  } catch {
    return
  }
  for (const n of names) if (n.endsWith(`_${id}.jsonl`)) rmSync(join(sessionsDir, n), { force: true })
}

// ---- the tool ----

export const DESCRIPTION = [
  'Delegate work to subagents: separate Pi processes with their own context that run in the BACKGROUND (up to 8 tasks per call, 4 at a time).',
  'A call returns at once with an id per subagent; end your turn unless other work needs you. Each result arrives later as a new message starting "minbox_subagent:" (results that finish together come in one message). Do not poll.',
  'Each task: {task, role?, model?, thinking?, tools?, cwd?, write?, context?}. A child sees nothing of this conversation, so put everything it needs into `task`.',
  'Follow-ups: {resume: "<id>", task: "<follow-up>"} continues that subagent\'s conversation in the same folder (and worktree/branch), so it keeps its context.',
  'action "status" lists the subagents with a short progress line for running ones (ids: full results, or for a running one its progress: turns, usage, recent tool calls, the tail of its latest text); "wait" blocks until the given (or all running) subagents finish, at most timeout_s, and returns their results (and the progress of those still running); "cancel" stops the given ids.',
  'action "send" {id, message, mode?} tells a RUNNING (or queued) subagent something without stopping it: mode "steer" (default) is delivered after its current tool calls, before its next model call (to correct course); "followUp" once it would otherwise finish (to add work). A finished subagent cannot be sent to: resume it instead.',
  'role picks a prepared system prompt: scout (recon), planner, reviewer (read-only), worker; the user may add roles in ~/.pi/agent/agents and the project in .pi/agents.',
  'Children are read-only (read, grep, find, ls) by default and have no minbox_* tools.',
  'write: true lets the child change files and run commands, only inside its own git worktree on a new branch minbox-sub/<id> (needs a git repository). Its changes are committed on that branch and the result names the branch, path and diffstat for you to review and merge.',
  'Children inherit your model and thinking level unless the role or task sets them. context: true also loads AGENTS.md/CLAUDE.md for the child.',
].join(' ')

export const SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ACTIONS, description: 'start (default: run tasks in the background), status, wait, cancel, or send (a message to a running subagent).' },
    tasks: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_TASKS,
      description: `start: 1 to ${MAX_TASKS} tasks, run in parallel in the background (at most max_concurrency at a time).`,
      items: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'What the child should do, in full: goal, files, constraints, how to verify, what to report. With resume: the follow-up.' },
          resume: { type: 'string', description: 'The id of a finished subagent to continue with this task, in its own conversation, folder and worktree. role, tools, cwd, write and context then come from its first run.' },
          role: { type: 'string', description: 'A role name: scout, planner, reviewer, worker, or one from ~/.pi/agent/agents or .pi/agents.' },
          model: { type: 'string', description: 'Model pattern (provider/id); default: the role\'s, else this session\'s.' },
          thinking: { type: 'string', enum: THINKING_LEVELS, description: 'Thinking level; default: this session\'s.' },
          tools: { type: 'array', items: { type: 'string' }, description: 'Tool allowlist; default read,grep,find,ls (read-only). Edit, write and bash are dropped unless write is true.' },
          cwd: { type: 'string', description: 'Working folder (default: this session\'s). With write, the worktree is made from this folder\'s repository.' },
          write: { type: 'boolean', description: 'Let the child change files and run commands in its own git worktree on a new branch (committed there; you merge it). Default false.' },
          context: { type: 'boolean', description: 'Load AGENTS.md / CLAUDE.md for the child. Default false.' },
        },
        required: ['task'],
        additionalProperties: false,
      },
    },
    max_concurrency: { type: 'integer', minimum: 1, maximum: MAX_CONCURRENCY, description: `start: how many children of this call at once (default and maximum ${MAX_CONCURRENCY}).` },
    ids: { type: 'array', items: { type: 'string' }, description: 'status: whose full results to show; wait: whom to wait for (default: all running); cancel: whom to stop.' },
    timeout_s: { type: 'number', description: `wait: the longest wait in seconds (default ${WAIT_DEFAULT_S}, at most ${WAIT_MAX_S}).` },
    id: { type: 'string', description: 'send: the running (or queued) subagent to message.' },
    message: { type: 'string', maxLength: SEND_MAX_CHARS, description: 'send: what to tell it, in full (it sees nothing of this conversation).' },
    mode: { type: 'string', enum: [...SEND_MODES], description: 'send: steer (default: delivered after its current tool calls, before its next model call) or followUp (delivered once it would otherwise finish).' },
  },
  additionalProperties: false,
} as const

export function piInvocation(args: string[]): { command: string; args: string[] } {
  const script = process.argv[1]
  if (script && !script.startsWith('/$bunfs/root/') && existsSync(script)) return { command: process.execPath, args: [script, ...args] }
  const exec = basename(process.execPath).toLowerCase()
  if (!/^(node|bun)(\.exe)?$/.test(exec)) return { command: process.execPath, args }
  return { command: 'pi', args }
}

function hereDir(): string {
  try {
    return dirname(fileURLToPath(import.meta.url))
  } catch {
    return typeof __dirname === 'string' ? __dirname : '.'
  }
}

export function realDeps(): Deps {
  const env = process.env
  const root = subagentRoot(env)
  return {
    env,
    git: realGit(),
    piInvocation,
    now: () => Date.now(),
    root,
    worktreeRoot: join(root, 'worktrees'),
    stateRoot: join(root, 'state'),
    agentDirs: (cwd) => ({
      builtin: join(hereDir(), 'agents'),
      user: join(env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent'), 'agents'),
      project: findProjectAgentsDir(cwd),
    }),
    killGraceMs: KILL_GRACE_MS,
    heartbeatMs: HEARTBEAT_MS,
    randomId: () => Date.now().toString(36) + '-' + Array.from(globalThis.crypto.getRandomValues(new Uint8Array(2)), (x) => x.toString(16).padStart(2, '0')).join(''),
    quietMs: 1500,
    retryMs: 1000,
    pidAlive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (err: any) {
        return err?.code === 'EPERM'
      }
    },
    pid: process.pid,
  }
}

/** Process-wide state shared by every install in this Pi process (Pi loads the extension again after /new). */
type Shared = { killers: Set<Killer>; live: Set<string>; running: number; queue: (() => void)[]; active: number; exitHooked: boolean }
function shared(): Shared {
  const g = globalThis as any
  return (g[Symbol.for('minbox.pi.subagents')] ??= { killers: new Set(), live: new Set(), running: 0, queue: [], active: 0, exitHooked: false })
}

function killAllChildren(): void {
  for (const k of [...shared().killers]) {
    try {
      k()
    } catch {
      /* gone */
    }
  }
}

export default function (pi: any): void {
  install(pi, realDeps())
}

const textResult = (text: string, details?: unknown) => ({ content: [{ type: 'text', text }], details })

export type Installed = {
  /** Kills the running children hard. */
  killAll(): void
  /** Stops everything (children, timers) as Pi shutting down does; resolves when the runs have ended. */
  stop(): Promise<void>
  /** The records of the current conversation (tests). */
  records(): SubRecord[]
  /** Resolves when every run started so far has ended and been recorded (tests). */
  idle(): Promise<void>
}

/** A run started by this Pi: how to stop it, when it has ended, and its line for action "send". */
type Slot = { ac: AbortController; why?: StopWhy; done: Promise<void>; channel: Channel }

export function install(pi: any, deps: Deps): Installed {
  const G = shared()
  if (!G.exitHooked) {
    G.exitHooked = true
    process.once('exit', killAllChildren)
  }
  const sessionsDir = join(deps.stateRoot, 'sessions')

  let ctxRef: any = null
  let conversation: string | null = null
  let file: string | null = null
  let records = new Map<string, SubRecord>()
  const live = new Map<string, Slot>()
  const progressOf: ProgressOf = (id) => {
    const c = live.get(id)?.channel
    return c && { state: c.state, pending: c.pending.length, sent: c.sent }
  }
  let outbox: string[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false
  let busy = false
  let settledAt = deps.now()
  let typedAt = 0
  const waiters = new Set<() => void>()
  /** Why the private folder cannot be used (then nothing is read or written there and start refuses). */
  let storageError: string | null = null
  /** Records of the run log that were refused (not trusted, not resumable), not yet reported. */
  let rejected: string[] = []

  const save = () => {
    if (!file || storageError) return
    try {
      saveLog(file, [...records.values()])
    } catch {
      /* the log is a convenience: a failed write must not stop a run */
    }
  }
  const active = () => [...records.values()].filter((r) => ACTIVE.includes(r.status))

  /** Loads the run log of the conversation `c` belongs to (once per conversation). */
  function attach(c: any): void {
    if (c) ctxRef = c
    let id = 'default'
    try {
      id = String(c?.sessionManager?.getSessionId?.() ?? '') || conversation || 'default'
    } catch {
      id = conversation || 'default'
    }
    if (id === conversation) return
    conversation = id
    file = logFile(deps.stateRoot, id)
    rejected = []
    try {
      privateDir(dirname(file), deps.root, deps.fsHooks)
      privateDir(sessionsDir, deps.root, deps.fsHooks)
      storageError = null
    } catch (err) {
      storageError = err instanceof Error ? err.message : String(err)
    }
    if (storageError) {
      records = new Map()
      return
    }
    const log = readLog(file, deps.worktreeRoot, deps.fsHooks)
    rejected = log.rejected
    records = new Map(log.records.map((r) => [r.id, r]))
    const now = deps.now()
    for (const r of [...records.values()]) {
      if (ACTIVE.includes(r.status) && !G.live.has(r.id) && (r.ownerPid === deps.pid || !deps.pidAlive(r.ownerPid))) {
        const wt = r.worktree && !r.worktree.removed ? ` Its worktree ${r.worktree.path} (branch ${r.worktree.branch}) may hold uncommitted changes; a resume continues there and commits them at the end.` : ''
        Object.assign(r, { status: 'lost', endedAt: now, reported: false, output: `lost: the Pi process that ran this subagent stopped (exit or restart) before it finished. Its conversation is kept: resume it to continue.${wt}` })
      }
      if (!ACTIVE.includes(r.status) && r.reported && (r.endedAt ?? r.createdAt) < now - PRUNE_AFTER_MS) {
        records.delete(r.id)
        removeSessionFiles(sessionsDir, r.id)
      }
    }
    outbox = [...records.values()].filter((r) => !ACTIVE.includes(r.status) && !r.reported).map((r) => r.id)
    save()
    if (outbox.length) schedule()
  }

  // ---- delivery of results to the main agent ----

  function piIdle(): boolean {
    try {
      if (typeof ctxRef?.isIdle === 'function') return !!ctxRef.isIdle()
    } catch {
      /* a stale ctx */
    }
    return !busy
  }

  function schedule(ms = deps.quietMs): void {
    if (timer || stopped) return
    timer = setTimeout(flush, ms)
  }

  function flush(): void {
    timer = null
    if (stopped) return
    const due = outbox.map((id) => records.get(id)).filter((r): r is SubRecord => !!r && !r.reported && !ACTIVE.includes(r.status))
    if (due.length === 0) {
      outbox = []
      return
    }
    const now = deps.now()
    if (busy || !piIdle() || now - settledAt < deps.quietMs || now - typedAt < deps.quietMs) {
      schedule(deps.retryMs)
      return
    }
    try {
      // followUp: should a turn start in between, Pi queues it instead of failing.
      pi.sendUserMessage(deliveryText(due, active(), now), { deliverAs: 'followUp' })
    } catch {
      schedule(deps.retryMs)
      return
    }
    for (const r of due) r.reported = true
    outbox = []
    save()
  }

  function finished(rec: SubRecord): void {
    for (const w of [...waiters]) w()
    save()
    if (!rec.reported && !stopped) {
      outbox.push(rec.id)
      schedule()
    }
  }

  pi.on?.('agent_start', async () => {
    busy = true
  })
  pi.on?.('agent_settled', async () => {
    busy = false
    settledAt = deps.now()
    if (outbox.length) schedule()
  })
  pi.on?.('input', async (e: any) => {
    if (e?.source === 'interactive') typedAt = deps.now()
    return { action: 'continue' }
  })
  pi.on?.('session_start', async (_e: any, c: any) => attach(c))

  // ---- running ----

  function acquire(): Promise<void> {
    if (G.running < MAX_RUNNING) {
      G.running++
      return Promise.resolve()
    }
    return new Promise((r) => G.queue.push(r))
  }
  function release(): void {
    const next = G.queue.shift()
    if (next) next()
    else G.running--
  }
  const background = (delta: number) => {
    G.active = Math.max(0, G.active + delta)
    setBackground(G.active)
  }

  function launch(entries: { rec: SubRecord; prompt: string; resume: boolean }[], limit: number, roles: Map<string, AgentDef>): void {
    const run: RunCtx = {
      deps,
      timeoutMs: timeoutOf(deps.env),
      roles,
      sessionsDir,
      alive: () => touchBusy(),
      track: (k) => {
        G.killers.add(k)
        return () => G.killers.delete(k)
      },
    }
    for (const e of entries) {
      const ac = new AbortController()
      let resolveDone!: () => void
      const done = new Promise<void>((r) => (resolveDone = r))
      const slot: Slot = { ac, done, channel: newChannel() }
      live.set(e.rec.id, slot)
      G.live.add(e.rec.id)
      background(1)
      ;(e as any).slot = slot
      ;(e as any).resolveDone = resolveDone
    }
    void mapLimit(entries, limit, async (e: any) => {
      const slot = e.slot
      const rec: SubRecord = e.rec
      try {
        if (!slot.ac.signal.aborted) {
          await acquire()
          try {
            await runChild(run, rec, { prompt: e.prompt, resume: e.resume, stop: { signal: slot.ac.signal, why: () => slot.why }, channel: slot.channel })
          } finally {
            release()
          }
        } else Object.assign(rec, { status: slot.why === 'cancel' ? 'cancelled' : 'aborted', output: 'stopped before it started', endedAt: deps.now() })
      } catch (err) {
        Object.assign(rec, { status: 'error', exitCode: 1, output: `subagent failed: ${err instanceof Error ? err.message : String(err)}`, endedAt: deps.now() })
      } finally {
        live.delete(rec.id)
        G.live.delete(rec.id)
        background(-1)
        touchBusy()
        finished(rec)
        e.resolveDone()
      }
    })
  }

  async function stopRuns(ids: string[], why: StopWhy): Promise<void> {
    const slots = ids.map((id) => live.get(id)).filter((s): s is NonNullable<typeof s> => !!s)
    for (const s of slots) {
      s.why ??= why
      s.ac.abort()
    }
    await Promise.all(slots.map((s) => s.done))
  }

  /** Waits until none of `ids` is active, the time is up, or the call is aborted. */
  function waitFor(ids: string[], ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((res) => {
      let t: ReturnType<typeof setTimeout> | null = null
      const finish = () => {
        waiters.delete(check)
        if (t) clearTimeout(t)
        signal?.removeEventListener('abort', finish)
        res()
      }
      const check = () => {
        if (ids.every((id) => !ACTIVE.includes(records.get(id)?.status ?? 'ok'))) {
          // Taken here, so the same results are not delivered again as a message.
          for (const id of ids) records.get(id)!.reported = true
          finish()
        }
      }
      waiters.add(check)
      t = setTimeout(finish, ms)
      signal?.addEventListener('abort', finish, { once: true })
      check()
    })
  }

  pi.registerTool({
    name: TOOL_NAME,
    label: 'minbox: subagents',
    description: DESCRIPTION,
    parameters: SCHEMA,
    async execute(_id: string, params: Params, signal: AbortSignal | undefined, onUpdate: ((r: any) => void) | undefined, ctx: any) {
      attach(ctx ?? ctxRef)
      const baseCwd: string = ctx?.cwd || process.cwd()
      const roles = discoverAgents(deps.agentDirs(baseCwd))
      const bad = validateParams(params, roles, (id) => records.get(id))
      if (bad) throw new Error(bad)
      const action = params.action ?? 'start'
      const now = deps.now()
      if (storageError && action === 'start') throw new Error(`subagents cannot run: ${storageError}`)
      /** Refused records are reported once (and in every status). */
      const refusedNote = (keep: boolean) => {
        if (!rejected.length) return ''
        const text = `\n\nIgnored ${rejected.length} saved subagent record${rejected.length === 1 ? '' : 's'} that failed validation (not trusted, cannot be resumed):\n${rejected.map((r) => `- ${r}`).join('\n')}`
        if (!keep) rejected = []
        return text
      }

      if (action === 'status') {
        const all = [...records.values()].sort((a, b) => b.createdAt - a.createdAt)
        const shown = params.ids?.length ? params.ids.map((id) => records.get(id)!) : []
        for (const r of shown) if (!ACTIVE.includes(r.status)) r.reported = true
        if (shown.length) save()
        const list = all.length ? all.slice(0, 30).map((r) => statusLine(r, now, progressOf)).join('\n') + (all.length > 30 ? `\n… and ${all.length - 30} older` : '') : 'No subagents in this conversation yet.'
        const text = storageError ? `Subagents are unavailable: ${storageError}` : `Subagents (${active().length} running or queued, newest first):\n${list}${shown.length ? `\n\n${resultText(shown, now, progressOf)}` : ''}${refusedNote(true)}`
        return textResult(text, { subagents: all })
      }

      if (action === 'cancel') {
        const ids = params.ids!
        await stopRuns(ids, 'cancel')
        const recs = ids.map((id) => records.get(id)!)
        for (const r of recs) if (!ACTIVE.includes(r.status)) r.reported = true
        save()
        return textResult(resultText(recs, deps.now()), { subagents: recs })
      }

      if (action === 'wait') {
        const ids = params.ids?.length ? params.ids : active().map((r) => r.id)
        const ms = Math.min(WAIT_MAX_S, params.timeout_s ?? WAIT_DEFAULT_S) * 1000
        const beat = setInterval(() => {
          touchBusy()
          const left = ids.filter((id) => ACTIVE.includes(records.get(id)!.status))
          const t = deps.now()
          const briefs = left.map((id) => `- ${id}: ${progressBrief(progressOf(id), t) || records.get(id)!.status}`)
          onUpdate?.(textResult([`waiting for ${left.length} of ${ids.length} subagents`, ...briefs].join('\n')))
        }, deps.heartbeatMs)
        try {
          await waitFor(ids, ms, signal)
        } finally {
          clearInterval(beat)
        }
        const recs = ids.map((id) => records.get(id)!)
        const left = recs.filter((r) => ACTIVE.includes(r.status))
        for (const r of recs) if (!ACTIVE.includes(r.status)) r.reported = true
        save()
        const head = ids.length === 0 ? 'No subagent is running.' : left.length ? `Waited ${Math.round(ms / 1000)} s; ${left.length} still running (their results arrive as a message later).` : 'All finished.'
        return textResult(`${head}${recs.length ? `\n\n${resultText(recs, deps.now(), progressOf)}` : ''}`, { subagents: recs })
      }

      if (action === 'send') {
        const id = (params.id ?? params.ids![0]) as string
        const rec = records.get(id)!
        const mode = (params.mode ?? 'steer') as SendMode
        const message = params.message!
        const slot = live.get(id)
        if (!ACTIVE.includes(rec.status)) throw new Error(`subagent ${id} is not running (${rec.status}); a message cannot reach it. To continue it, resume it: tasks: [{resume: "${id}", task: "…"}].`)
        if (!slot) throw new Error(`subagent ${id} is ${rec.status} in another Pi process; only that one can send to it.`)
        const ch = slot.channel
        if (ch.closed) throw new Error(`subagent ${id} has just finished its task; its result arrives shortly. To continue it, resume it once the result is in: tasks: [{resume: "${id}", task: "…"}].`)
        if (!ch.send) {
          // Not started yet (queued, or preparing its folder): held and sent right after it takes its task.
          if (ch.pending.length >= SEND_MAX_PENDING) throw new Error(`subagent ${id} has not started yet and already holds ${ch.pending.length} messages; wait for it to start, or cancel it and start it again with the full task.`)
          ch.pending.push({ message, mode })
          return textResult(`Subagent ${id} has not started yet (${rec.status}); the message (${mode}) is held and sent as soon as it takes its task.`, { id, mode, held: true })
        }
        let ackTimer: ReturnType<typeof setTimeout> | undefined
        const ack = await Promise.race([ch.send(message, mode), new Promise<null>((r) => (ackTimer = setTimeout(() => r(null), SEND_ACK_MS)))]).finally(() => clearTimeout(ackTimer))
        touchBusy()
        save()
        if (!ack) return textResult(`Sent to subagent ${id}, but it has not confirmed within ${SEND_ACK_MS / 1000} s; check action "status" (ids: ["${id}"]).`, { id, mode })
        if (!ack.ok) throw new Error(`subagent ${id} did not take the message: ${ack.error}${ch.closed ? ` (it has finished; resume it to continue: tasks: [{resume: "${id}", task: "…"}])` : ''}`)
        const how =
          ack.disposition === 'started'
            ? 'it had just finished its last step, so the message started a new turn'
            : ack.disposition === 'handled'
              ? 'Pi handled it as a command'
              : mode === 'steer'
                ? 'queued: it is delivered after its current tool calls, before its next model call'
                : 'queued: it is delivered once the subagent would otherwise finish'
        return textResult(`Sent to subagent ${id} (${mode}): ${how}. Its result still arrives as a message when it is done; action "status" (ids: ["${id}"]) shows its progress.`, { id, mode, disposition: ack.disposition })
      }

      // start
      const defaults = {
        model: ctx?.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
        thinking: (typeof pi.getThinkingLevel === 'function' ? pi.getThinkingLevel() : undefined) ?? ctx?.thinkingLevel,
      }
      const batch = deps.randomId()
      const entries: { rec: SubRecord; prompt: string; resume: boolean }[] = []
      params.tasks!.forEach((t, i) => {
        if (t.resume) {
          const rec = records.get(t.resume)!
          Object.assign(rec, {
            batch,
            task: t.task.slice(0, 200),
            model: t.model ?? rec.model,
            thinking: t.thinking ?? rec.thinking,
            status: 'queued',
            reported: false,
            ownerPid: deps.pid,
            notes: [],
          })
          entries.push({ rec, prompt: t.task, resume: true })
          return
        }
        const role = t.role ? roles.get(t.role) : undefined
        const { tools, notes } = resolveTools(t, role)
        const rec: SubRecord = {
          id: `${batch}-${i + 1}`,
          batch,
          task: t.task.slice(0, 200),
          role: t.role,
          model: t.model ?? role?.model ?? defaults.model,
          thinking: t.thinking ?? (t.model || role?.model ? undefined : defaults.thinking),
          context: t.context,
          write: t.write,
          tools,
          cwd: resolve(baseCwd, t.cwd ?? '.'),
          status: 'queued',
          runs: 0,
          createdAt: now,
          exitCode: null,
          output: '',
          truncated: false,
          stderr: '',
          usage: emptyUsage(),
          notes,
          reported: false,
          ownerPid: deps.pid,
        }
        records.set(rec.id, rec)
        entries.push({ rec, prompt: t.task, resume: false })
      })
      save()
      launch(entries, Math.min(MAX_CONCURRENCY, params.max_concurrency ?? MAX_CONCURRENCY), roles)
      const lines = entries.map(({ rec, resume }) => `- ${rec.id}${rec.role ? ` (${rec.role})` : ''}${resume ? ` resumed (run ${rec.runs + 1})` : ''}${rec.write ? ', write: own worktree' : ''}: ${firstLine(rec.task, 100)}`)
      const text = [
        `Started ${entries.length} subagent${entries.length === 1 ? '' : 's'} in the background:`,
        ...lines,
        '',
        'Each result arrives as a new message ("minbox_subagent: … finished") when it is done. End your turn now unless other work needs you; do not poll or wait. action "status" lists them, "wait" blocks for results, "cancel" stops one.',
        RESUME_HINT,
      ].join('\n') + refusedNote(false)
      return textResult(text, { batch, ids: entries.map((e) => e.rec.id) })
    },
  })

  async function stop(): Promise<void> {
    if (stopped) return
    stopped = true
    if (timer) clearTimeout(timer)
    timer = null
    const ids = [...live.keys()]
    const ended = stopRuns(ids, 'shutdown')
    // Give the children their grace period to end (and a worktree its commit), but not forever.
    await Promise.race([ended, new Promise((r) => setTimeout(r, deps.killGraceMs + 1000).unref?.())])
    save()
  }

  pi.on?.('session_shutdown', async () => stop())

  return {
    killAll: killAllChildren,
    stop,
    records: () => [...records.values()],
    idle: async () => {
      while (live.size) await Promise.all([...live.values()].map((s) => s.done))
    },
  }
}
