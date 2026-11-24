// Tests of the subagent extension: the pure parts, git worktree handling against a temp repository,
// and whole tool calls against a fake `pi` executable that prints canned JSON lines. Nothing here
// runs the real pi or touches ~/.pi: the fake keeps its "sessions" under the test's temp folder.
// Run: node --test plugin/pi/subagent.test.ts   (Node 22.18+ strips the types itself)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { backgroundCount } from './busy.ts'
import {
  buildChildArgs,
  childPrompt,
  applyLine,
  newChildState,
  progressText,
  statusLine,
  summarizeArgs,
  createWorktree,
  deliveryText,
  discoverAgents,
  finishWorktree,
  install,
  loadAgentsFromDir,
  isInside,
  privateDir,
  readLog,
  subagentRoot,
  validateRecord,
  logFile,
  parseAgent,
  parseFrontmatter,
  parseToolList,
  realDeps,
  realGit,
  reopenWorktree,
  resolveTools,
  scrubEnv,
  timeoutOf,
  truncateOutput,
  validateParams,
  type Deps,
  type SubRecord,
} from './subagent.ts'

const here = dirname(fileURLToPath(import.meta.url))
const tmp = (p: string) => realpathSync(mkdtempSync(join(tmpdir(), p)))
const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function repo(): string {
  const dir = tmp('sub-repo-')
  sh(dir, 'init', '-q', '-b', 'main')
  sh(dir, 'config', 'user.name', 't')
  sh(dir, 'config', 'user.email', 't@t')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  mkdirSync(join(dir, 'sub'))
  writeFileSync(join(dir, 'sub', 'b.txt'), 'b\n')
  sh(dir, 'add', '-A')
  sh(dir, 'commit', '-q', '-m', 'init')
  return dir
}

// A fake pi in RPC mode (JSONL commands on stdin, events and responses on stdout): what it does is
// chosen by words in the task (its first `prompt` command). It logs "start"/"end" lines to
// $FAKE_LOG (start at the task, end when the process exits). Each run ends with agent_end and
// agent_settled and the process stays until stdin closes, like Pi. With --session-dir/--session-id it
// keeps a "session" like Pi does: a <ts>_<id>.jsonl file in that folder, found again only from the
// same cwd; each run appends its task, and the answer says how many earlier entries the session had
// (history=N). A prompt with streamingBehavior while a run streams is queued (response "queued") and
// handed to the run: LISTEN shows a tool call and streaming text, then waits for a message containing
// FINISH and answers "got: <messages>"; a prompt after the run settled starts a new run (FOLLOW).
const FAKE = `#!/usr/bin/env node
const fs = require('fs')
const path = require('path')
const args = process.argv.slice(2)
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
const log = (s) => process.env.FAKE_LOG && fs.appendFileSync(process.env.FAKE_LOG, s + '\\n')
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const emit = (text, extra = {}) => out({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text }], model: 'fake/m', stopReason: 'stop', usage: { input: 10, output: 5, cacheRead: 1, cacheWrite: 2, cost: { total: 0.01 } }, ...extra } })
let file = null
const dir = opt('--session-dir'), id = opt('--session-id')
if (dir && id) {
  file = fs.readdirSync(dir).map((n) => path.join(dir, n)).find((f) => f.endsWith('_' + id + '.jsonl') && JSON.parse(fs.readFileSync(f, 'utf8').split('\\n')[0]).cwd === process.cwd())
  if (!file) { file = path.join(dir, Date.now() + '_' + id + '.jsonl'); fs.writeFileSync(file, JSON.stringify({ type: 'session', id, cwd: process.cwd() }) + '\\n') }
}
let first = null
let current = null
const exit = (code) => { log('end ' + first); process.stdout.write('', () => process.exit(code)) }
const settle = () => { out({ type: 'agent_end', messages: [], willRetry: false }); out({ type: 'agent_settled', aborted: false }); current = null }
function run(task) {
  let history = 0
  if (file) { history = fs.readFileSync(file, 'utf8').trim().split('\\n').length - 1; fs.appendFileSync(file, JSON.stringify({ task }) + '\\n') }
  current = { got: [] }
  out({ type: 'agent_start' })
  if (task.includes('HANG')) { process.on('SIGTERM', () => { if (!task.includes('STUBBORN')) exit(143) }); emit('thinking'); return }
  if (task.includes('EXITEARLY')) { emit('half way'); return exit(0) }
  if (task.includes('SLOW')) return setTimeout(() => { emit('slow done: ' + task + (current.got.length ? ' got=' + current.got.join('|') : '')); settle() }, 150)
  if (task.includes('LISTEN')) {
    out({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'ls   -la\\nsrc' } })
    out({ type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', result: {}, isError: false })
    out({ type: 'message_start', message: { role: 'assistant', content: [] } })
    out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'working ' } })
    out({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'on it' } })
    current.onSend = (m) => { if (m.includes('FINISH')) { emit('got: ' + current.got.join(' | ')); settle() } }
    return
  }
  if (task.includes('WRITE')) fs.writeFileSync('written.txt', task + '\\n')
  if (task.includes('ENVKEYS')) emit(Object.keys(process.env).filter((k) => /^(MINBOX_|PI_SESSION_)/.test(k)).join(',') || 'none')
  else if (task.includes('ARGS')) emit(JSON.stringify(args) + ' cwd=' + process.cwd())
  else if (task.includes('BIG')) emit('x'.repeat(100000))
  else if (task.includes('FAIL')) emit('', { stopReason: 'error', errorMessage: 'model said no' })
  else emit('done: ' + task + ' history=' + history + ' cwd=' + process.cwd())
  settle()
}
function handle(c) {
  const reply = (ok, extra) => out({ type: 'response', id: c.id, command: c.type, success: ok, ...extra })
  if (c.type !== 'prompt') return reply(false, { error: 'Unknown command: ' + c.type })
  if (c.message.includes('REFUSE')) return reply(false, { error: 'no model for ' + c.message })
  if (current) {
    if (!c.streamingBehavior) return reply(false, { error: 'Agent is already processing.' })
    current.got.push(c.streamingBehavior + ':' + c.message)
    reply(true, { data: { disposition: 'queued' } })
    out({ type: 'queue_update', steering: [], followUp: [] })
    if (current.onSend) current.onSend(c.message)
    return
  }
  if (first === null) { first = c.message; log('start ' + first) }
  reply(true, { data: { disposition: 'started' } })
  run(c.message)
}
let buf = ''
process.stdin.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) handle(JSON.parse(l)) } })
process.stdin.on('end', () => exit(0))
`

type Setup = ReturnType<typeof setup>

function setup(opts: { env?: Record<string, string>; killGraceMs?: number; heartbeatMs?: number; root?: string; pid?: number; pidAlive?: (pid: number) => boolean; conversation?: string; runTimer?: Deps['runTimer'] } = {}) {
  const root = opts.root ?? tmp('sub-root-')
  const fake = join(root, 'fake-pi.js')
  writeFileSync(fake, FAKE)
  chmodSync(fake, 0o755)
  const log = join(root, 'fake.log')
  const deps: Deps = {
    ...realDeps(),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, FAKE_LOG: log, ...(opts.env ?? {}) },
    piInvocation: (args) => ({ command: process.execPath, args: [fake, ...args] }),
    root,
    worktreeRoot: join(root, 'wt'),
    stateRoot: join(root, 'state'),
    agentDirs: () => ({ builtin: join(here, 'agents'), user: join(root, 'no-user-agents'), project: null }),
    killGraceMs: opts.killGraceMs ?? 200,
    heartbeatMs: opts.heartbeatMs ?? 60_000,
    quietMs: 30,
    retryMs: 20,
    pid: opts.pid ?? process.pid,
    pidAlive: opts.pidAlive ?? (() => false),
    ...(opts.runTimer ? { runTimer: opts.runTimer } : {}),
  }
  const tools = new Map<string, any>()
  const handlers = new Map<string, Function>()
  const sent: { text: string; opts: any }[] = []
  const state = { idle: true }
  const ctx = (cwd: string) => ({ cwd, model: { provider: 'fake', id: 'm' }, isIdle: () => state.idle, sessionManager: { getSessionId: () => opts.conversation ?? 'conv-1' } })
  const pi = {
    registerTool: (t: any) => tools.set(t.name, t),
    on: (e: string, h: Function) => handlers.set(e, h),
    sendUserMessage: (text: string, o: any) => sent.push({ text, opts: o }),
  }
  const ext = install(pi, deps)
  const call = (params: any, o: { signal?: AbortSignal; cwd?: string; onUpdate?: (r: any) => void } = {}) => tools.get('minbox_subagent').execute('id', params, o.signal, o.onUpdate, ctx(o.cwd ?? root))
  /** Starts tasks and waits until all of them have ended (the background runs). */
  const run = async (params: any, o: { cwd?: string } = {}) => {
    const r = await call(params, o)
    await ext.idle()
    return { started: r, recs: (r.details.ids as string[]).map((id) => ext.records().find((x) => x.id === id)!) }
  }
  /** Waits until n messages were delivered to the main agent. */
  const delivered = async (n: number, ms = 5000) => {
    const t0 = Date.now()
    while (sent.length < n) {
      if (Date.now() - t0 > ms) throw new Error(`only ${sent.length} of ${n} deliveries after ${ms} ms`)
      await sleep(10)
    }
    return sent
  }
  return { root, log, deps, tools, handlers, ext, call, run, sent, state, delivered, ctx }
}

/** A test with a setup that is always stopped (children killed, timers cleared), also when an assert fails. */
function withSetup(name: string, fn: (t: Setup, made: Setup[]) => Promise<void>, opts: Parameters<typeof setup>[0] = {}) {
  test(name, async () => {
    const made: Setup[] = []
    const t = setup(opts)
    made.push(t)
    try {
      await fn(t, made)
    } finally {
      for (const m of made) await m.ext.stop()
    }
  })
}

// ---- pure parts ----

test('frontmatter, tool lists and agent definitions', () => {
  const md = '---\nname: x\ndescription: "Does x"\ntools: read, grep\nmodel: p/m\n---\n\nBody line\n'
  const { meta, body } = parseFrontmatter(md)
  assert.equal(meta.name, 'x')
  assert.equal(meta.description, 'Does x')
  assert.equal(body, 'Body line\n')
  assert.deepEqual(parseToolList('read, grep'), ['read', 'grep'])
  assert.deepEqual(parseToolList('[read, "ls"]'), ['read', 'ls'])
  assert.equal(parseToolList(''), undefined)
  const a = parseAgent(md, 'user', '/x.md')!
  assert.deepEqual([a.name, a.model, a.tools, a.source], ['x', 'p/m', ['read', 'grep'], 'user'])
  assert.equal(parseAgent('no frontmatter', 'user', '/y.md'), null)
  assert.equal(parseAgent('---\nname: only\n---\nbody', 'user', '/y.md'), null)
})

test('the shipped roles load; scout, planner and reviewer cannot write; user and project roles override in order', () => {
  const builtin = discoverAgents({ builtin: join(here, 'agents'), user: '/nope', project: null })
  assert.deepEqual([...builtin.keys()].sort(), ['planner', 'reviewer', 'scout', 'worker'])
  for (const n of ['scout', 'planner', 'reviewer']) assert.deepEqual(builtin.get(n)!.tools, ['read', 'grep', 'find', 'ls'])
  assert.ok(builtin.get('worker')!.tools!.includes('edit'))
  for (const a of builtin.values()) assert.ok(a.systemPrompt.trim().length > 20, a.name)

  const u = tmp('sub-u-')
  const p = tmp('sub-p-')
  writeFileSync(join(u, 'scout.md'), '---\nname: scout\ndescription: user scout\n---\nU')
  writeFileSync(join(p, 'scout.md'), '---\nname: scout\ndescription: project scout\n---\nP')
  writeFileSync(join(p, 'broken.md'), '---\nname: nodesc\n---\n')
  const m = discoverAgents({ builtin: join(here, 'agents'), user: u, project: p })
  assert.equal(m.get('scout')!.description, 'project scout')
  assert.equal(m.get('scout')!.source, 'project')
  assert.equal(m.has('nodesc'), false)
  assert.deepEqual(loadAgentsFromDir(null, 'user'), [])
})

test('tools: read-only by default, mutating tools dropped without write, all for write', () => {
  assert.deepEqual(resolveTools({ task: 't' }, undefined).tools, ['read', 'grep', 'find', 'ls'])
  assert.deepEqual(resolveTools({ task: 't', write: true }, undefined).tools, ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash'])
  const worker = { name: 'w', description: 'd', tools: ['read', 'edit', 'bash'], systemPrompt: '', source: 'builtin', filePath: '' } as const
  const ro = resolveTools({ task: 't' }, worker)
  assert.deepEqual(ro.tools, ['read'])
  assert.match(ro.notes[0], /write: true/)
  assert.deepEqual(resolveTools({ task: 't', write: true }, worker).tools, ['read', 'edit', 'bash'])
  assert.deepEqual(resolveTools({ task: 't', tools: ['bash', 'grep'] }, undefined).tools, ['grep'])
  assert.deepEqual(resolveTools({ task: 't', tools: ['bash'] }, undefined).tools, ['read', 'grep', 'find', 'ls'])
})

test('child argv: rpc mode, no session, no extensions, offline, tool list; the task is a prompt command, not an argument', () => {
  const a = buildChildArgs({ tools: ['read', 'ls'], model: 'p/m', thinking: 'high', promptFile: '/tmp/p.md' })
  assert.deepEqual(a, ['--mode', 'rpc', '--no-session', '-ne', '--offline', '-nc', '--tools', 'read,ls', '--model', 'p/m', '--thinking', 'high', '--append-system-prompt', '/tmp/p.md'])
  const b = buildChildArgs({ tools: ['read'], context: true })
  assert.equal(b.includes('-nc'), false)
  assert.equal(b.includes('--model'), false)
  // With a session: kept in its own folder under its id, and a resume says it is a follow-up.
  const c = buildChildArgs({ tools: ['read'], session: { dir: '/s', id: 'abc-1' } })
  assert.deepEqual(c, ['--mode', 'rpc', '--session-dir', '/s', '--session-id', 'abc-1', '-ne', '--offline', '-nc', '--tools', 'read'])
  assert.equal(childPrompt('-weird task', false), 'Task: -weird task')
  assert.equal(childPrompt('more', true), 'Follow-up task: more')
})

test('the child environment has no MINBOX_* and no PI_SESSION_*', () => {
  const env = scrubEnv({ PATH: '/bin', MINBOX_TOKEN: 't', MINBOX_SERVER_FILE: 'f', MINBOX_ANYTHING: 'x', PI_SESSION_ID: 's', PI_SESSION_FILE: 'f', PI_CODING_AGENT_DIR: '/d', HOME: '/h', UNSET: undefined })
  assert.deepEqual(env, { PATH: '/bin', PI_CODING_AGENT_DIR: '/d', HOME: '/h' })
})

test('truncation cuts on a character boundary and says what was omitted', () => {
  assert.deepEqual(truncateOutput('short', 100), { text: 'short', truncated: false })
  const r = truncateOutput('あ'.repeat(100), 10)
  assert.equal(r.truncated, true)
  assert.match(r.text, /^あああ\n\n\[Output truncated: 291 bytes omitted\.\]$/)
  assert.ok(Buffer.byteLength(truncateOutput('x'.repeat(100_000)).text) < 41 * 1024)
})

test('timeout from the environment; parameter validation', () => {
  // No limit by default (it was 30 minutes, which cut long subagent runs).
  assert.equal(timeoutOf({}), 0)
  assert.equal(timeoutOf({ MINBOX_SUBAGENT_TIMEOUT_MS: '1500' }), 1500)
  assert.equal(timeoutOf({ MINBOX_SUBAGENT_TIMEOUT_MS: 'junk' }), 0)
  assert.equal(timeoutOf({ MINBOX_SUBAGENT_TIMEOUT_MS: '0' }), 0)
  // Past setTimeout's range it would fire at once: clamped.
  assert.equal(timeoutOf({ MINBOX_SUBAGENT_TIMEOUT_MS: String(30 * 24 * 3600 * 1000) }), 2 ** 31 - 1)
  const roles = new Map([['scout', {} as any]])
  assert.match(validateParams({}, roles)!, /tasks is required/)
  assert.match(validateParams({ tasks: Array(9).fill({ task: 'x' }) }, roles)!, /At most 8/)
  assert.match(validateParams({ tasks: [{ task: ' ' }] }, roles)!, /tasks\[0\]\.task/)
  assert.match(validateParams({ tasks: [{ task: 'x', role: 'nope' }] }, roles)!, /Available: scout/)
  assert.match(validateParams({ tasks: [{ task: 'x', thinking: 'wild' }] }, roles)!, /thinking/)
  assert.match(validateParams({ tasks: [{ task: 'x', write: 'yes' }] }, roles)!, /boolean/)
  assert.equal(validateParams({ tasks: [{ task: 'x', role: 'scout', write: true }], max_concurrency: 2 }, roles), null)
  // actions and resume
  const done = { id: 'd-1', status: 'ok' } as SubRecord
  const running = { id: 'r-1', status: 'running' } as SubRecord
  const known = (id: string) => [done, running].find((r) => r.id === id)
  assert.match(validateParams({ action: 'fly' }, roles)!, /action must be one of/)
  assert.equal(validateParams({ action: 'status' }, roles), null)
  assert.equal(validateParams({ action: 'wait', ids: ['d-1'], timeout_s: 5 }, roles, known), null)
  assert.match(validateParams({ action: 'wait', ids: ['zz'] }, roles, known)!, /no subagent zz/)
  assert.match(validateParams({ action: 'wait', timeout_s: -1 }, roles)!, /timeout_s/)
  assert.match(validateParams({ action: 'cancel', ids: [] }, roles)!, /cancel needs ids/)
  assert.equal(validateParams({ tasks: [{ resume: 'd-1', task: 'more', model: 'p/m' }] }, roles, known), null)
  assert.match(validateParams({ tasks: [{ resume: 'r-1', task: 'more' }] }, roles, known)!, /still running/)
  assert.match(validateParams({ tasks: [{ resume: 'd-1', task: 'more', write: true }] }, roles, known)!, /write cannot be set with resume/)
  assert.match(validateParams({ tasks: [{ resume: 'd-1', task: 'a' }, { resume: 'd-1', task: 'b' }] }, roles, known)!, /twice/)
})

// ---- worktrees ----

test('worktree: created on a new branch at HEAD, committed when changed, removed when not; refused outside a repository', async () => {
  const git = realGit()
  const r = repo()
  const root = tmp('sub-wt-')
  const base = sh(r, 'rev-parse', 'HEAD').trim()

  const w1 = await createWorktree(git, { cwd: join(r, 'sub'), root, id: 'abc-1' })
  assert.equal(w1.branch, 'minbox-sub/abc-1')
  assert.equal(w1.base, base)
  assert.equal(w1.childCwd, join(w1.path, 'sub'))
  assert.ok(existsSync(join(w1.path, 'a.txt')))
  assert.equal(sh(r, 'status', '--porcelain'), '', 'the main checkout is untouched')
  writeFileSync(join(w1.childCwd, 'new.txt'), 'n\n')
  writeFileSync(join(w1.path, 'a.txt'), 'two\n')
  const i1 = await finishWorktree(git, w1, 'msg')
  assert.equal(i1.removed, false)
  assert.match(i1.diffstat!, /new\.txt/)
  assert.match(i1.diffstat!, /a\.txt/)
  assert.equal(sh(w1.path, 'status', '--porcelain'), '')
  assert.equal(sh(r, 'rev-parse', w1.branch).trim(), i1.commit)
  assert.equal(readFileSync(join(r, 'a.txt'), 'utf8'), 'one\n')
  assert.equal(sh(r, 'rev-parse', 'HEAD').trim(), base, 'HEAD of the main checkout did not move')

  const w2 = await createWorktree(git, { cwd: r, root, id: 'abc-2' })
  const i2 = await finishWorktree(git, w2, 'msg')
  assert.equal(i2.removed, true)
  assert.equal(existsSync(w2.path), false)
  assert.equal(sh(r, 'branch', '--list', 'minbox-sub/abc-2').trim(), '')
  assert.match(sh(r, 'branch', '--list', 'minbox-sub/*'), /abc-1/)

  // A child that committed on its own is also a change.
  const w3 = await createWorktree(git, { cwd: r, root, id: 'abc-3' })
  writeFileSync(join(w3.path, 'c.txt'), 'c\n')
  sh(w3.path, 'add', '-A')
  sh(w3.path, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '-m', 'own')
  const i3 = await finishWorktree(git, w3, 'msg')
  assert.equal(i3.removed, false)
  assert.match(i3.diffstat!, /c\.txt/)

  await assert.rejects(createWorktree(git, { cwd: tmp('sub-nogit-'), root, id: 'x' }), /needs a git repository/)
  const empty = tmp('sub-empty-')
  sh(empty, 'init', '-q')
  await assert.rejects(createWorktree(git, { cwd: empty, root, id: 'y' }), /at least one commit/)
})

// ---- whole tool calls ----

withSetup('a read-only task: child argv (own session dir and id), scrubbed environment, usage, role prompt', async (t) => {
  const t2 = setup({ env: { MINBOX_TOKEN: 'secret', MINBOX_SERVER_FILE: '/x', PI_SESSION_ID: 'p' } })
  try {
    const env = await t2.run({ tasks: [{ task: 'ENVKEYS' }] })
    assert.equal(env.recs[0].output, 'none')
  } finally {
    await t2.ext.stop()
  }
  const { recs } = await t.run({ tasks: [{ task: 'ARGS', role: 'scout', thinking: 'low' }] })
  const r = recs[0]
  const text = r.output
  assert.equal(r.status, 'ok')
  assert.match(text, /"--tools","read,grep,find,ls"/)
  assert.match(text, /"--mode","rpc"/)
  assert.doesNotMatch(text, /Task: ARGS/, "the task is not on the command line")
  assert.match(text, /"-ne"/)
  assert.match(text, /"-nc"/)
  assert.match(text, /"--offline"/)
  assert.match(text, /"--model","fake\/m"/)
  assert.match(text, /"--thinking","low"/)
  assert.match(text, /"--append-system-prompt","[^"]*prompt-scout\.md"/)
  assert.ok(text.includes(`"--session-dir","${join(t.root, 'state', 'sessions')}","--session-id","${r.id}"`), text)
  assert.doesNotMatch(text, /--no-session/)
  assert.deepEqual(r.usage, { input: 10, output: 5, cacheRead: 1, cacheWrite: 2, cost: 0.01, turns: 1 })
  assert.equal(r.worktree, undefined)
  // The child's session is in minbox's state folder, not in a ~/.pi session list.
  assert.ok(readdirSync(join(t.root, 'state', 'sessions')).some((n) => n.endsWith(`_${r.id}.jsonl`)))
})

withSetup('start returns at once with ids while the children run on; each result is delivered as a new turn', async (t) => {
  const t0 = Date.now()
  const res = await t.call({ tasks: [{ task: 'HANG' }, { task: 'quick one' }] })
  assert.ok(Date.now() - t0 < 1000, 'the call does not wait for the children')
  const ids: string[] = res.details.ids
  assert.equal(ids.length, 2)
  assert.match(res.content[0].text, /Started 2 subagents in the background/)
  for (const id of ids) assert.ok(res.content[0].text.includes(id))
  assert.match(res.content[0].text, /resume/)
  // The quick one is delivered by itself while the other still runs.
  await t.delivered(1)
  assert.match(t.sent[0].text, new RegExp(`^minbox_subagent: subagent ${ids[1]} finished`))
  assert.match(t.sent[0].text, /done: Task: quick one/)
  assert.match(t.sent[0].text, new RegExp(`Still running: ${ids[0]}`))
  assert.deepEqual(t.sent[0].opts, { deliverAs: 'followUp' })
  assert.equal(backgroundCount(), 1)
  // status lists both; cancel stops the hanging one and returns its result (no second delivery).
  const st = await t.call({ action: 'status' })
  assert.match(st.content[0].text, new RegExp(`${ids[0]}: running`))
  assert.match(st.content[0].text, new RegExp(`${ids[1]}: ok`))
  const c = await t.call({ action: 'cancel', ids: [ids[0]] })
  assert.match(c.content[0].text, /: cancelled/)
  assert.equal(backgroundCount(), 0)
  await sleep(150)
  assert.equal(t.sent.length, 1)
})

withSetup('results wait while Pi is in a turn and come together once it is idle', async (t) => {
  t.state.idle = false
  await t.handlers.get('agent_start')!()
  const { recs } = await t.run({ tasks: [{ task: 'one' }, { task: 'two' }] })
  await sleep(200)
  assert.equal(t.sent.length, 0, 'nothing is delivered into a running turn')
  t.state.idle = true
  await t.handlers.get('agent_settled')!()
  await t.delivered(1)
  await sleep(100)
  assert.equal(t.sent.length, 1, 'one message for both')
  assert.match(t.sent[0].text, /^minbox_subagent: 2 subagents finished/)
  for (const r of recs) assert.ok(t.sent[0].text.includes(`## ${r.id}`))
  assert.ok(t.ext.records().every((r) => r.reported))
  // The person typing holds a delivery back too.
  await t.handlers.get('input')!({ source: 'interactive' })
  await t.run({ tasks: [{ task: 'three' }] })
  await t.delivered(2)
})

withSetup('wait returns the results itself (they are not delivered again); status with ids shows a result', async (t) => {
  t.state.idle = false // the main agent is in its turn, inside the wait
  const res = await t.call({ tasks: [{ task: 'SLOW a' }, { task: 'SLOW b' }] })
  const w = await t.call({ action: 'wait', timeout_s: 10 })
  t.state.idle = true
  assert.match(w.content[0].text, /All finished/)
  assert.match(w.content[0].text, /slow done: Task: SLOW a/)
  assert.match(w.content[0].text, /slow done: Task: SLOW b/)
  await sleep(150)
  assert.equal(t.sent.length, 0)
  const s = await t.call({ action: 'status', ids: [res.details.ids[0]] })
  assert.match(s.content[0].text, /slow done: Task: SLOW a/)
  // A wait that runs out says what is still running.
  const h = await t.call({ tasks: [{ task: 'HANG' }] })
  const w2 = await t.call({ action: 'wait', ids: h.details.ids, timeout_s: 0.2 })
  assert.match(w2.content[0].text, /1 still running/)
  await assert.rejects(t.call({ action: 'wait', ids: ['nope'] }), /no subagent nope/)
})

withSetup('resume runs the same session again in the same folder with the follow-up', async (t) => {
  const sub = join(t.root, 'work')
  mkdirSync(sub)
  const first = await t.run({ tasks: [{ task: 'look around', role: 'scout', cwd: 'work' }] })
  const id = first.recs[0].id
  assert.match(first.recs[0].output, /history=0/)
  // Resuming a running one, twice, or with a fixed key is refused.
  await assert.rejects(t.call({ tasks: [{ resume: id, task: 'x', cwd: '.' }] }), /cwd cannot be set with resume/)
  await assert.rejects(t.call({ tasks: [{ resume: 'ghost', task: 'x' }] }), /no subagent ghost/)
  const again = await t.run({ tasks: [{ resume: id, task: 'and now this' }] })
  assert.equal(again.recs[0].id, id)
  const r = again.recs[0]
  assert.equal(r.status, 'ok')
  assert.equal(r.runs, 2)
  assert.equal(r.role, 'scout')
  assert.match(r.output, /done: Follow-up task: and now this history=1/)
  assert.ok(r.output.endsWith(`cwd=${sub}`), r.output)
  assert.equal(readdirSync(join(t.root, 'state', 'sessions')).filter((n) => n.endsWith(`_${id}.jsonl`)).length, 1)
  const h = await t.call({ tasks: [{ task: 'HANG' }] })
  await assert.rejects(t.call({ tasks: [{ resume: h.details.ids[0], task: 'x' }] }), /still running/)
})

withSetup('write: true works in a worktree on a new branch and keeps it with branch, path and diffstat; the checkout is untouched', async (t) => {
  const r = repo()
  const { recs } = await t.run({ tasks: [{ task: 'WRITE a file', write: true, role: 'worker' }] }, { cwd: r })
  const rec = recs[0]
  const w = rec.worktree!
  assert.equal(rec.status, 'ok')
  assert.equal(w.removed, false)
  assert.equal(w.branch, `minbox-sub/${rec.id}`)
  assert.match(w.diffstat!, /written\.txt/)
  await t.delivered(1)
  assert.match(t.sent[0].text, new RegExp(`branch: ${w.branch}`))
  assert.match(t.sent[0].text, /git merge/)
  assert.ok(w.path.startsWith(t.deps.worktreeRoot))
  assert.equal(sh(r, 'show', `${w.branch}:written.txt`), 'Task: WRITE a file\n')
  assert.equal(existsSync(join(r, 'written.txt')), false)
  assert.equal(sh(r, 'status', '--porcelain'), '')
  assert.equal(sh(r, 'branch', '--show-current').trim(), 'main')
  assert.match(rec.tools.join(','), /edit,write,bash/)
})

withSetup('a resumed write subagent works in the same worktree and branch and commits again; a removed worktree is recreated', async (t) => {
  const r = repo()
  const first = (await t.run({ tasks: [{ task: 'WRITE one', write: true, cwd: 'sub' }] }, { cwd: r })).recs[0]
  const w1 = first.worktree!
  const c1 = w1.commit!
  const again = (await t.run({ tasks: [{ resume: first.id, task: 'WRITE two' }] }, { cwd: r })).recs[0]
  const w2 = again.worktree!
  assert.equal(again.status, 'ok')
  assert.equal(w2.path, w1.path)
  assert.equal(w2.branch, w1.branch)
  assert.notEqual(w2.commit, c1)
  assert.equal(sh(r, 'rev-parse', `${w2.commit}~1`).trim(), c1, 'the second commit is on top of the first')
  assert.equal(sh(r, 'show', `${w2.branch}:sub/written.txt`), 'Follow-up task: WRITE two\n')
  assert.match(again.output, /history=1/)
  assert.ok(again.output.endsWith(`cwd=${join(w1.path, 'sub')}`))

  // The main agent merges and removes worktree and branch; a resume brings them back at the same path.
  sh(r, 'merge', '-q', w2.branch)
  sh(r, 'worktree', 'remove', '--force', w2.path)
  sh(r, 'branch', '-D', w2.branch)
  const third = (await t.run({ tasks: [{ resume: first.id, task: 'WRITE three' }] }, { cwd: r })).recs[0]
  assert.equal(third.status, 'ok', third.output)
  assert.equal(third.worktree!.path, w1.path)
  assert.equal(third.worktree!.base, w2.commit, 'the recreated branch starts from its last commit')
  assert.match(third.worktree!.diffstat!, /written\.txt/)
  assert.match(third.output, /history=2/)

  // A write subagent that changed nothing leaves no worktree; its resume recreates one.
  const empty = (await t.run({ tasks: [{ task: 'just look', write: true }] }, { cwd: r })).recs[0]
  assert.equal(empty.worktree!.removed, true)
  assert.equal(existsSync(empty.worktree!.path), false)
  const filled = (await t.run({ tasks: [{ resume: empty.id, task: 'WRITE now' }] }, { cwd: r })).recs[0]
  assert.equal(filled.status, 'ok', filled.output)
  assert.equal(filled.worktree!.removed, false)
  assert.equal(filled.worktree!.path, empty.worktree!.path)
  assert.match(filled.output, /history=1/)
})

withSetup('write: true with no change removes the worktree and branch; outside a repository it is refused', async (t) => {
  const r = repo()
  const { recs } = await t.run({ tasks: [{ task: 'just look', write: true }] }, { cwd: r })
  assert.equal(recs[0].worktree!.removed, true)
  assert.equal(existsSync(recs[0].worktree!.path), false)
  assert.equal(sh(r, 'branch', '--list', 'minbox-sub/*').trim(), '')
  await t.delivered(1)
  assert.match(t.sent[0].text, /no changes/)

  const nogit = await t.run({ tasks: [{ task: 'WRITE x', write: true }] }, { cwd: tmp('sub-nogit-') })
  assert.equal(nogit.recs[0].status, 'error')
  assert.match(nogit.recs[0].output, /needs a git repository/)
  // The read-only sibling in the same call still runs.
  const mixed = await t.run({ tasks: [{ task: 'WRITE x', write: true }, { task: 'plain' }] }, { cwd: tmp('sub-nogit-') })
  assert.deepEqual(mixed.recs.map((x) => x.status), ['error', 'ok'])
})

withSetup('without write: true even a task asking for bash gets none, so nothing is written', async (t) => {
  const { recs } = await t.run({ tasks: [{ task: 'ARGS', tools: ['bash', 'write', 'read'] }] })
  assert.match(recs[0].output, /"--tools","read"/)
  assert.match(recs[0].notes.join(), /read-only/)
})

withSetup('a failing child is an error with its message; big output is cut', async (t) => {
  const { recs } = await t.run({ tasks: [{ task: 'FAIL' }, { task: 'BIG' }] })
  assert.deepEqual(recs.map((x) => x.status), ['error', 'ok'])
  assert.match(recs[0].output, /model said no/)
  assert.equal(recs[1].truncated, true)
  assert.ok(Buffer.byteLength(recs[1].output) < 41 * 1024)
})

withSetup('parallel: 8 tasks run at most 4 at a time; max_concurrency lowers it', async (t, made) => {
  const overlap = (log: string) => {
    let cur = 0
    let max = 0
    for (const l of readFileSync(log, 'utf8').trim().split('\n')) {
      cur += l.startsWith('start') ? 1 : -1
      max = Math.max(max, cur)
    }
    return max
  }
  const { recs } = await t.run({ tasks: Array.from({ length: 8 }, (_, i) => ({ task: `SLOW ${i}` })) })
  assert.equal(recs.filter((x) => x.status === 'ok').length, 8)
  assert.equal(overlap(t.log), 4)
  const t2 = setup()
  made.push(t2)
  await t2.run({ tasks: Array.from({ length: 4 }, (_, i) => ({ task: `SLOW ${i}` })), max_concurrency: 2 })
  assert.equal(overlap(t2.log), 2)
  await assert.rejects(t.call({ tasks: Array(9).fill({ task: 'x' }) }), /At most 8/)
})

withSetup('cancel stops the children (SIGTERM, then SIGKILL) and an empty worktree goes away', async (t) => {
  const r = repo()
  const res = await t.call({ tasks: [{ task: 'HANG', write: true }, { task: 'HANG STUBBORN' }] }, { cwd: r })
  await sleep(300)
  const t0 = Date.now()
  const c = await t.call({ action: 'cancel', ids: res.details.ids })
  assert.ok(Date.now() - t0 < 5000)
  assert.deepEqual(c.details.subagents.map((x: SubRecord) => x.status), ['cancelled', 'cancelled'])
  assert.equal(c.details.subagents[0].worktree.removed, true)
  assert.equal(sh(r, 'branch', '--list', 'minbox-sub/*').trim(), '')
})

withSetup('a child over MINBOX_SUBAGENT_TIMEOUT_MS is stopped and reported as timeout', async (t) => {
  const { recs } = await t.run({ tasks: [{ task: 'HANG' }, { task: 'quick' }] })
  assert.deepEqual(recs.map((x) => x.status), ['timeout', 'ok'])
  assert.match(recs[0].output, /timed out after/)
}, { env: { MINBOX_SUBAGENT_TIMEOUT_MS: '300' }, killGraceMs: 100 })

// The clock stand-in: a run's limit fires as soon as it is armed, as if that much time had passed.
const armed: number[] = []
const instantLimit = (ms: number, fire: () => void) => {
  armed.push(ms)
  const t = setTimeout(fire, 50)
  return () => clearTimeout(t)
}

withSetup('a long run is not cut by default: no time limit is armed, and cancel still stops it', async (t) => {
  armed.length = 0
  const res = await t.call({ tasks: [{ task: 'HANG' }] })
  await sleep(300)
  assert.deepEqual(armed, [])
  assert.equal(t.ext.records().find((x) => x.id === res.details.ids[0])!.status, 'running')
  const c = await t.call({ action: 'cancel', ids: res.details.ids })
  assert.deepEqual(c.details.subagents.map((x: SubRecord) => x.status), ['cancelled'])
}, { killGraceMs: 100, runTimer: instantLimit })

withSetup('a limit set by MINBOX_SUBAGENT_TIMEOUT_MS still stops a run when it passes', async (t) => {
  armed.length = 0
  const { recs } = await t.run({ tasks: [{ task: 'HANG' }] })
  assert.deepEqual(armed, [1_800_000])
  assert.equal(recs[0].status, 'timeout')
  assert.match(recs[0].output, /timed out after 1800 s/)
}, { env: { MINBOX_SUBAGENT_TIMEOUT_MS: '1800000' }, killGraceMs: 100, runTimer: instantLimit })

withSetup('Pi shutting down stops the children; the next Pi of the conversation reports them, and one left running by a dead Pi as lost', async (t, made) => {
  const res = await t.call({ tasks: [{ task: 'HANG STUBBORN' }] })
  const id = res.details.ids[0]
  await sleep(300)
  await t.handlers.get('session_shutdown')!()
  assert.equal(t.ext.records()[0].status, 'aborted')
  assert.equal(t.sent.length, 0, 'nothing is delivered after shutdown')
  // A record still "running" from a process that is gone (killed hard).
  const file = logFile(t.deps.stateRoot, 'conv-1')
  const log = readLog(file, t.deps.worktreeRoot).records
  log.push({ ...log[0], id: 'ghost-1', status: 'running', reported: false, ownerPid: 999999 })
  writeFileSync(file, JSON.stringify({ version: 1, subagents: log }), { mode: 0o600 })

  const next = setup({ root: t.root })
  made.push(next)
  await next.handlers.get('session_start')!({}, next.ctx(t.root))
  await next.delivered(1)
  const text = next.sent[0].text
  assert.match(text, /2 subagents finished/)
  assert.ok(text.includes(`## ${id}: aborted`))
  assert.match(text, /## ghost-1: lost/)
  assert.match(text, /resume it to continue/)
  // A lost one can be resumed.
  const again = await next.run({ tasks: [{ resume: 'ghost-1', task: 'carry on' }] })
  assert.equal(again.recs[0].status, 'ok')
})

withSetup('a record running in another live Pi is left alone', async (t, made) => {
  const file = logFile(t.deps.stateRoot, 'conv-2')
  const rec = { id: 'other-1', batch: 'b', task: 't', tools: ['read'], cwd: t.root, status: 'running', runs: 1, createdAt: Date.now(), exitCode: null, output: '', truncated: false, stderr: '', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 }, notes: [], reported: false, ownerPid: 4242 }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ version: 1, subagents: [rec] }))
  const s = setup({ root: t.root, conversation: 'conv-2', pidAlive: (p) => p === 4242 })
  made.push(s)
  await s.handlers.get('session_start')!({}, s.ctx(t.root))
  await sleep(100)
  assert.equal(s.sent.length, 0)
  assert.equal(s.ext.records()[0].status, 'running')
})

withSetup('a wait keeps the busy marker and progress coming', async (t) => {
  await t.call({ tasks: [{ task: 'SLOW a' }, { task: 'SLOW b' }] })
  const updates: any[] = []
  await t.call({ action: 'wait' }, { onUpdate: (u) => updates.push(u) })
  assert.ok(updates.length >= 1)
  assert.match(updates[0].content[0].text, /waiting for \d of 2 subagents/)
}, { heartbeatMs: 20 })

withSetup('bad parameters throw a clear error; an unknown role lists the available ones', async (t) => {
  await assert.rejects(t.call({ tasks: [{ task: 'x', role: 'ghost' }] }), /Available: .*scout/)
  await assert.rejects(t.call({ action: 'cancel' }), /cancel needs ids/)
  await assert.rejects(t.call({ action: 'status', tasks: [{ task: 'x' }] }), /tasks belongs to action "start"/)
  const { recs } = await t.run({ tasks: [{ task: 'x', cwd: '/definitely/not/here' }] })
  assert.match(recs[0].output, /cwd does not exist/)
})

test('the delivery text names each result, what still runs and how to resume', () => {
  const rec = (id: string, status: any, output: string): SubRecord => ({ id, batch: 'b', task: 'do it', tools: [], cwd: '/', status, runs: 1, createdAt: 0, startedAt: 0, endedAt: 65_000, exitCode: 0, output, truncated: false, stderr: '', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 }, notes: [], reported: false, ownerPid: 1 })
  const text = deliveryText([rec('a-1', 'ok', 'answer')], [rec('a-2', 'running', '')], 70_000)
  assert.match(text, /^minbox_subagent: subagent a-1 finished\./)
  assert.match(text, /## a-1: ok after 1m05s\ntask: do it\nanswer/)
  assert.match(text, /Still running: a-2 \(do it\)/)
  assert.match(text, /resume: "<id>"/)
})

// ---- private storage and validated records ----

test('the state folder is per user (never the temp folder): MINBOX_SUBAGENT_DIR, else XDG_STATE_HOME, else ~/.local/state', () => {
  assert.equal(subagentRoot({}, '/home/u'), '/home/u/.local/state/minbox/subagents')
  assert.equal(subagentRoot({ XDG_STATE_HOME: '/x/state' }, '/home/u'), '/x/state/minbox/subagents')
  assert.equal(subagentRoot({ XDG_STATE_HOME: 'relative' }, '/home/u'), '/home/u/.local/state/minbox/subagents')
  assert.equal(subagentRoot({ MINBOX_SUBAGENT_DIR: '/p/sub' }, '/home/u'), '/p/sub')
  assert.equal(subagentRoot({ MINBOX_SUBAGENT_DIR: 'rel' }, '/home/u'), '/home/u/.local/state/minbox/subagents')
  const d = realDeps()
  assert.ok(!d.root.startsWith(tmpdir()), d.root)
  assert.ok(d.worktreeRoot.startsWith(d.root + '/') && d.stateRoot.startsWith(d.root + '/'))
  assert.ok(isInside('/a/b/c', '/a/b') && isInside('/a/b', '/a/b'))
  assert.ok(!isInside('/a/bc', '/a/b') && !isInside('/a', '/a/b') && !isInside('/a/b/../x', '/a/b'))
})

test('privateDir: creates 0700, fixes a group-writable folder of ours, refuses a symlink and another user\'s folder', () => {
  const base = tmp('sub-priv-')
  const dir = join(base, 'state', 'runs')
  privateDir(dir, base)
  assert.equal(statSync(dir).mode & 0o777, 0o700)
  assert.equal(statSync(join(base, 'state')).mode & 0o777, 0o700)

  const open = join(base, 'open')
  mkdirSync(open, { mode: 0o777 })
  chmodSync(open, 0o777)
  privateDir(open, base)
  assert.equal(statSync(open).mode & 0o777, 0o700, 'fixed to 0700')

  // A symlink planted where the folder goes (pointing at someone else's folder) is refused.
  const elsewhere = tmp('sub-evil-')
  symlinkSync(elsewhere, join(base, 'link'))
  assert.throws(() => privateDir(join(base, 'link'), base), /symbolic link/)
  assert.throws(() => privateDir(join(base, 'link', 'runs'), base), /symbolic link/)
  assert.equal(existsSync(join(elsewhere, 'runs')), false, 'nothing is created through the symlink')

  // A folder of another uid (played through the hook) is refused, and not chmodded.
  const theirs = join(base, 'theirs')
  mkdirSync(theirs, { mode: 0o777 })
  chmodSync(theirs, 0o777)
  const chmods: string[] = []
  const hooks = {
    lstat: (p: string) => {
      const st = lstatSync(p)
      return p === theirs ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: 4242 }) : st
    },
    chmod: (p: string, m: number) => {
      chmods.push(p)
      chmodSync(p, m)
    },
  }
  assert.throws(() => privateDir(theirs, base, hooks), /belongs to another user \(uid 4242\)/)
  assert.deepEqual(chmods, [])
  assert.throws(() => privateDir(join(theirs, 'runs'), base, hooks), /belongs to another user/)
  assert.throws(() => privateDir('/etc', base), /not inside/)
})

const goodRec = (o: Record<string, unknown> = {}): any => ({ id: 'b1-1', batch: 'b1', task: 't', tools: ['read', 'grep'], cwd: '/work', runCwd: '/work', status: 'ok', runs: 1, createdAt: 1, exitCode: 0, output: '', truncated: false, stderr: '', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, turns: 0 }, notes: [], reported: true, ownerPid: 1, ...o })

test('validateRecord: types, enums, tools by mode, folders and worktree under the root', () => {
  const root = '/s/worktrees'
  const wt = { path: '/s/worktrees/repo-b1-1', branch: 'minbox-sub/b1-1', base: 'abcdef1', repoRoot: '/repo', childCwd: '/s/worktrees/repo-b1-1/sub', removed: false }
  const ok = validateRecord({ ...goodRec(), extra: 'dropped' }, root)
  assert.ok('rec' in ok)
  assert.equal((ok as any).rec.extra, undefined)
  const writer = goodRec({ write: true, tools: ['read', 'bash'], worktree: wt, runCwd: wt.childCwd })
  assert.ok('rec' in validateRecord(writer, root))
  assert.ok('rec' in validateRecord(goodRec({ write: true, tools: ['read', 'bash'], runCwd: undefined }), root), 'a writer whose first run got no worktree')
  const refused = (r: any, re: RegExp) => {
    const v = validateRecord(r, root)
    assert.ok('error' in v, JSON.stringify(r))
    assert.match((v as any).error, re)
  }
  refused(goodRec({ tools: ['read', 'bash'] }), /tools must be a non-empty subset/)
  refused(goodRec({ tools: ['read', 'evil'] }), /tools/)
  refused(goodRec({ tools: [] }), /tools/)
  refused(goodRec({ write: 'yes' }), /write must be a boolean/)
  refused(goodRec({ write: true, tools: ['read'] }), /runCwd must be inside its worktree/)
  refused(goodRec({ runCwd: '/elsewhere' }), /runCwd must be its cwd/)
  refused(goodRec({ cwd: 'relative', runCwd: undefined }), /cwd must be absolute/)
  refused(goodRec({ worktree: wt }), /read-only subagent has no worktree/)
  refused({ ...writer, worktree: { ...wt, path: '/tmp/repo-b1-1', childCwd: '/tmp/repo-b1-1' }, runCwd: '/tmp/repo-b1-1' }, /worktree must be/)
  refused({ ...writer, worktree: { ...wt, branch: 'main' } }, /branch must be/)
  refused({ ...writer, worktree: { ...wt, childCwd: '/repo' } }, /childCwd must be inside/)
  refused({ ...writer, runCwd: '/repo' }, /runCwd must be inside its worktree/)
  refused({ ...writer, worktree: { ...wt, base: '--evil' } }, /base or commit/)
  refused(goodRec({ id: '../x' }), /bad id/)
  refused(goodRec({ id: '-rf' }), /bad id/)
  refused(goodRec({ status: 'weird' }), /bad status/)
  refused(goodRec({ thinking: 'wild' }), /thinking/)
  refused(goodRec({ model: '--exec' }), /bad model/)
  refused(goodRec({ notes: [1] }), /notes/)
  refused(goodRec({ usage: {} }), /usage/)
  refused(null, /not an object/)
})

/** Rewrites the run log of conversation conv-1 under t's state. */
function tamper(t: Setup, f: (recs: any[]) => any[]): void {
  const file = logFile(t.deps.stateRoot, 'conv-1')
  const j = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...j, subagents: f(j.subagents) }), { mode: 0o600 })
}

withSetup('a tampered run log: records with an extra tool, write flipped or a folder outside the root are refused, not resumed', async (t, made) => {
  const r = repo()
  const ro = (await t.run({ tasks: [{ task: 'look' }, { task: 'look two' }, { task: 'look three' }] }, { cwd: r })).recs
  const w = (await t.run({ tasks: [{ task: 'WRITE x', write: true }] }, { cwd: r })).recs[0]
  assert.equal(w.status, 'ok', w.output)
  await t.ext.stop()
  tamper(t, (recs) =>
    recs.map((x) => {
      if (x.id === ro[0].id) return { ...x, tools: [...x.tools, 'bash'] }
      if (x.id === ro[1].id) return { ...x, write: true, tools: ['read', 'grep', 'find', 'ls', 'edit', 'write', 'bash'] }
      if (x.id === w.id) return { ...x, worktree: { ...x.worktree, path: r, childCwd: r }, runCwd: r }
      return x
    }),
  )
  const next = setup({ root: t.root })
  made.push(next)
  await next.handlers.get('session_start')!({}, next.ctx(r))
  assert.deepEqual(next.ext.records().map((x) => x.id), [ro[2].id], 'only the untouched record is kept')
  for (const id of [ro[0].id, ro[1].id, w.id]) await assert.rejects(next.call({ tasks: [{ resume: id, task: 'WRITE more' }] }, { cwd: r }), new RegExp(`no subagent ${id}`))
  const st = await next.call({ action: 'status' })
  assert.match(st.content[0].text, /Ignored 3 saved subagent records/)
  assert.match(st.content[0].text, /tools must be a non-empty subset/)
  assert.match(st.content[0].text, /the worktree must be/)
  // The valid one still resumes, read-only, in its folder.
  const again = (await next.run({ tasks: [{ resume: ro[2].id, task: 'ARGS' }] }, { cwd: r })).recs[0]
  assert.equal(again.status, 'ok', again.output)
  assert.match(again.output, /"--tools","read,grep,find,ls"/)
  assert.ok(again.output.endsWith(`cwd=${r}`), again.output)
  assert.equal(existsSync(join(r, 'written.txt')), false)
})

withSetup('a symlinked run log or state folder is refused; the log is written 0600', async (t, made) => {
  await t.run({ tasks: [{ task: 'look' }] })
  const file = logFile(t.deps.stateRoot, 'conv-1')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(join(t.deps.stateRoot, 'sessions')).mode & 0o777, 0o700)
  await t.ext.stop()

  // The run log replaced by a symlink to a file elsewhere: not followed.
  const planted = join(tmp('sub-evil-'), 'log.json')
  writeFileSync(planted, readFileSync(file), { mode: 0o600 })
  rmSync(file)
  symlinkSync(planted, file)
  const a = setup({ root: t.root })
  made.push(a)
  await a.handlers.get('session_start')!({}, a.ctx(t.root))
  assert.equal(a.ext.records().length, 0)
  assert.match((await a.call({ action: 'status' })).content[0].text, /symbolic link/)

  // The whole state folder replaced by a symlink: subagents refuse to start, and nothing is written there.
  const root2 = tmp('sub-root-')
  const evil = tmp('sub-evil-')
  symlinkSync(evil, join(root2, 'state'))
  const b = setup({ root: root2 })
  made.push(b)
  await assert.rejects(b.call({ tasks: [{ task: 'look' }] }), /subagents cannot run: .*symbolic link/)
  assert.match((await b.call({ action: 'status' })).content[0].text, /unavailable: .*symbolic link/)
  assert.equal(existsSync(join(evil, 'runs', 'conv-1.json')), false)
})

withSetup('a write subagent whose first run got no worktree is never resumed in the task folder itself', async (t) => {
  const plain = tmp('sub-nogit-')
  const first = (await t.run({ tasks: [{ task: 'WRITE x', write: true }] }, { cwd: plain })).recs[0]
  assert.equal(first.status, 'error')
  assert.equal(first.worktree, undefined)
  const again = (await t.run({ tasks: [{ resume: first.id, task: 'WRITE y' }] }, { cwd: plain })).recs[0]
  assert.equal(again.status, 'error')
  assert.match(again.output, /needs a git repository/)
  assert.equal(existsSync(join(plain, 'written.txt')), false)
})

test('task tools must be Pi built-ins; unknown role tools are dropped with a note', () => {
  const roles = new Map()
  assert.match(validateParams({ tasks: [{ task: 'x', tools: ['read', 'evil'] }] }, roles)!, /built-in tools/)
  const r = resolveTools({ task: 't' }, { name: 'w', description: 'd', tools: ['read', 'mcp_thing'], systemPrompt: '', source: 'project', filePath: '' })
  assert.deepEqual(r.tools, ['read'])
  assert.match(r.notes.join(), /unknown tools dropped: mcp_thing/)
})

// ---- progress and action "send" (RPC mode) ----

/** Polls `fn` until it returns something truthy (or fails after ms). */
async function until<T>(fn: () => Promise<T> | T, ms = 5000): Promise<T> {
  const t0 = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t0 > ms) throw new Error(`condition not met after ${ms} ms`)
    await sleep(15)
  }
}

test('progress from the event stream: tool calls in a bounded ring, the text tail bounded, settled tracked', () => {
  const s = newChildState()
  const ev = (o: any) => applyLine(s, JSON.stringify(o), 1000)
  for (let i = 0; i < 9; i++) ev({ type: 'tool_execution_start', toolCallId: `c${i}`, toolName: 'read', args: { path: `/f${i}.ts` } })
  ev({ type: 'tool_execution_end', toolCallId: 'c8', toolName: 'read', isError: true })
  assert.equal(s.tools.length, 5)
  assert.deepEqual(s.tools.map((t) => t.args), ['/f4.ts', '/f5.ts', '/f6.ts', '/f7.ts', '/f8.ts'])
  assert.equal(s.tools[4].error, true)
  ev({ type: 'message_start', message: { role: 'assistant', content: [] } })
  for (let i = 0; i < 50; i++) ev({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'y'.repeat(40) } })
  assert.equal(s.liveText.length, 800)
  ev({ type: 'agent_start' })
  assert.equal(s.settled, false)
  ev({ type: 'queue_update', steering: ['a'], followUp: ['b', 'c'] })
  assert.equal(s.queued, 3)
  ev({ type: 'agent_settled', aborted: false })
  assert.equal(s.settled, true)
  assert.equal(summarizeArgs({ command: 'ls\n  -la' }), 'ls -la')
  assert.equal(summarizeArgs({ pattern: 'foo', path: 'src' }), 'foo in src')
  assert.ok(summarizeArgs({ content: 'z'.repeat(500) }).length <= 121)
  const text = progressText({ state: s, pending: 0, sent: 2 }, 3000).join('\n')
  assert.match(text, /progress: 0 turns, .*last activity 2s ago; 2 message\(s\) sent; 3 queued in Pi/)
  assert.match(text, /- read\(\/f8\.ts\) failed, 2s ago/)
  assert.ok(text.length < 1600, `bounded: ${text.length}`)
})

withSetup('status and wait show what a running subagent is doing; send steers it and its result arrives as before', async (t) => {
  const res = await t.call({ tasks: [{ task: 'LISTEN to me' }] })
  const id: string = res.details.ids[0]
  const full = await until(async () => {
    const s = await t.call({ action: 'status', ids: [id] })
    const text: string = s.content[0].text
    return text.includes('working on it') && text
  })
  assert.match(full, /: running/)
  assert.match(full, /recent tool calls \(oldest first\):\n- bash\(ls -la src\) done/)
  assert.match(full, /latest text:\nworking on it/)
  const list = (await t.call({ action: 'status' })).content[0].text
  assert.match(list, new RegExp(`${id}: running .*\\n {4}turn 0, last tool bash\\(ls -la src\\) \\d+s ago, "…working on it"`))
  const w = await t.call({ action: 'wait', ids: [id], timeout_s: 0.2 })
  assert.match(w.content[0].text, /1 still running/)
  assert.match(w.content[0].text, /working on it/)

  const sent = await t.call({ action: 'send', id, message: 'FINISH please' })
  assert.match(sent.content[0].text, new RegExp(`Sent to subagent ${id} \\(steer\\): queued: it is delivered after its current tool calls`))
  const done = await t.call({ action: 'wait', ids: [id], timeout_s: 10 })
  assert.match(done.content[0].text, /All finished/)
  assert.match(done.content[0].text, /got: steer:FINISH please/)
  assert.match(done.content[0].text, /\[1 message\(s\) were sent to it during this run\]/)
  const rec = t.ext.records().find((r) => r.id === id)!
  assert.equal(rec.status, 'ok')
  assert.equal(rec.sent, 1)
  // The run log keeps it, and it passes validation.
  const log = readLog(logFile(t.deps.stateRoot, 'conv-1'), t.deps.worktreeRoot)
  assert.equal(log.rejected.length, 0)
  assert.equal(log.records.find((r) => r.id === id)!.sent, 1)
  assert.match(validateRecord(goodRec({ sent: -1 }), '/wt').error ?? '', /bad sent/)
})

withSetup('send: held for a queued subagent, refused for a finished one (pointing to resume), and bad parameters', async (t) => {
  const v = (p: any) => t.call(p)
  const { recs } = await t.run({ tasks: [{ task: 'quick' }] })
  const doneId = recs[0].id
  await assert.rejects(v({ action: 'send', message: 'x' }), /send needs id/)
  await assert.rejects(v({ action: 'send', id: 'ghost', message: 'x' }), /no subagent ghost/)
  await assert.rejects(v({ action: 'send', id: doneId }), /send needs message/)
  await assert.rejects(v({ action: 'send', id: doneId, message: 'x', mode: 'later' }), /mode must be one of steer, followUp/)
  await assert.rejects(v({ action: 'send', id: doneId, message: 'x'.repeat(20_001) }), /too long/)
  await assert.rejects(v({ action: 'status', message: 'x' }), /message belongs to action "send"/)
  await assert.rejects(v({ action: 'send', id: doneId, message: 'more please' }), new RegExp(`${doneId} is not running \\(ok\\).*resume it: tasks: \\[\\{resume: "${doneId}"`))
  // Resume while running points to send.
  const h = await t.call({ tasks: [{ task: 'HANG' }, { task: 'SLOW queued' }], max_concurrency: 1 })
  const [hang, queued] = h.details.ids as string[]
  await assert.rejects(t.call({ tasks: [{ resume: hang, task: 'x' }] }), /message it with action "send"/)
  // The second waits for the first (max_concurrency 1): a message to it is held, then sent once it took its task.
  const held = await t.call({ action: 'send', id: queued, message: 'hello', mode: 'followUp' })
  assert.match(held.content[0].text, /has not started yet \(queued\); the message \(followUp\) is held/)
  const s = await t.call({ action: 'status', ids: [queued] })
  assert.match(s.content[0].text, /1 message\(s\) sent with action "send" wait for it to start/)
  // A running child takes a follow-up while it works (once it has taken its task).
  await until(() => t.ext.records().find((r) => r.id === hang)!.output === 'thinking')
  const q = await t.call({ action: 'send', id: hang, message: 'also this', mode: 'followUp' })
  assert.match(q.content[0].text, /\(followUp\): queued: it is delivered once the subagent would otherwise finish/)
  await t.call({ action: 'cancel', ids: [hang] })
  const w = await t.call({ action: 'wait', ids: [queued], timeout_s: 10 })
  assert.match(w.content[0].text, /slow done: Task: SLOW queued got=followUp:hello/)
})

withSetup('a task Pi refuses, and a child that exits before its run settled, are errors that say so', async (t) => {
  const { recs } = await t.run({ tasks: [{ task: 'REFUSE this' }, { task: 'EXITEARLY' }] })
  assert.deepEqual(recs.map((r) => r.status), ['error', 'error'])
  assert.match(recs[0].output, /Pi refused the task: no model for Task: REFUSE this/)
  assert.match(recs[1].output, /exited \(code 0\) before its task was done\nlast message:\nhalf way/)
})
