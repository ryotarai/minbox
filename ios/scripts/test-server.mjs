#!/usr/bin/env node
// A throwaway minbox server for the iOS app's integration tests and screenshots, started the way the
// web e2e suite starts one (web/e2e/fixtures.ts): its own temporary data directory, a free loopback
// port, the fake coding agents (web/e2e/fake-*.py) and the fake helper model, never a real LLM, never
// ~/.minbox, never the person's own server or port.
//
// The harness is a paired device of its own: a P-256 key made here and written into the data
// directory's devices.json before the server starts (what accepting a pairing writes; fixtures.ts
// pairTestDevice). It signs in like the app does (challenge, P1363 signature) and uses that cookie to
// seed data and, with --accept-pairing, to accept the app's pairing request through the same API a
// paired browser's Settings › Devices uses (POST /api/devices/requests/{id}/accept). It never runs the
// `minbox pair accept` CLI.
//
//   node ios/scripts/test-server.mjs [--seed] [--accept-pairing [--accept-after <seconds>]] [--out <file.json>]
//
// --accept-after: accept a request only once it has waited that long (screenshots of the code screen).
//
// Prints (and writes to --out) {url, dataDir, harnessKey (base64 raw P-256 scalar), fingerprint, …},
// then runs until SIGINT / SIGTERM, and removes everything it made on the way out.
// Needs bin/minbox (`make build`, or `go build -o bin/minbox ./cmd/minbox` for an API-only binary),
// python3 and sqlite3. MINBOX_BIN overrides the binary.
import { spawn, execFileSync, execSync } from 'node:child_process'
import { createHash, createECDH, createPrivateKey, randomBytes, sign as signWith } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const BIN = process.env.MINBOX_BIN || join(ROOT, 'bin/minbox')
const FAKE = join(ROOT, 'web/e2e/fake-claude.py')
const FAKE_SUGGEST = join(ROOT, 'web/e2e/fake-suggest.py')
const args = process.argv.slice(2)
const flag = (f) => args.includes(f)
const opt = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined)

if (!existsSync(BIN)) {
  console.error(`test-server: no minbox binary at ${BIN} (run \`make build\` or \`go build -o bin/minbox ./cmd/minbox\`)`)
  process.exit(2)
}

// ---- the harness device ----
const ecdh = createECDH('prime256v1')
ecdh.generateKeys()
const pub = ecdh.getPublicKey()
const spki = Buffer.concat([Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex'), pub])
const priv = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url'), d: ecdh.getPrivateKey().toString('base64url') }, format: 'jwk' })
const fingerprint = 'SHA256:' + createHash('sha256').update(spki).digest('base64').replace(/=+$/, '')

async function freePort() {
  return new Promise((res, rej) => {
    const srv = createServer()
    srv.once('error', rej)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => res(port))
    })
  })
}

const dataDir = mkdtempSync(join(tmpdir().length > 40 ? '/tmp' : tmpdir(), 'mbx-ios-'))
const port = Number(opt('--port')) || (await freePort())
if (port === 4848) throw new Error('test-server: never the default minbox port')
const url = `http://127.0.0.1:${port}`
const now = new Date().toISOString()
writeFileSync(join(dataDir, 'devices.json'), JSON.stringify([{ id: 'dev_' + randomBytes(10).toString('hex'), name: 'ios test harness', public_key: spki.toString('base64'), fingerprint, created_at: now, last_seen: now }], null, 2), { mode: 0o600 })
const claudeConfig = join(dataDir, 'claude-config')
mkdirSync(claudeConfig, { recursive: true })

const env = {
  ...process.env,
  CLAUDE_CONFIG_DIR: claudeConfig,
  MINBOX_SUGGEST_COMMAND: `python3 ${FAKE_SUGGEST}`,
  // No real Slack or Linear: closed loopback ports.
  MINBOX_SLACK_API_BASE: 'http://127.0.0.1:9',
  MINBOX_SLACK_API_URL: 'http://127.0.0.1:9',
  MINBOX_LINEAR_MCP_URL: 'http://127.0.0.1:9/mcp',
  FAKE_OPENCODE_DIR: dataDir,
}
delete env.MINBOX_PLUGIN_SOURCE
const proc = spawn(BIN, ['start', '--foreground', '--addr', `127.0.0.1:${port}`, '--data-dir', dataDir, '--no-open', '--claude', `python3 ${FAKE}`, '--pi', 'minbox-ios-no-such-pi', '--opencode', 'minbox-ios-no-such-opencode'], { stdio: ['ignore', 'pipe', 'pipe'], env })
let log = ''
proc.stdout.on('data', (d) => (log += d))
proc.stderr.on('data', (d) => (log += d))

let cleaned = false
function cleanup() {
  if (cleaned) return
  cleaned = true
  try {
    proc.kill('SIGTERM')
  } catch {}
  try {
    // The terminal host and the fake agents of this data dir only.
    const lines = execSync('ps -axo pid=,command=').toString().split('\n').filter((l) => l.includes(dataDir))
    for (const l of lines) {
      try {
        process.kill(Number(l.trim().split(/\s+/)[0]), 'SIGKILL')
      } catch {}
    }
  } catch {}
  setTimeout(() => rmSync(dataDir, { recursive: true, force: true }), 300)
}
process.on('SIGINT', () => (cleanup(), setTimeout(() => process.exit(0), 400)))
process.on('SIGTERM', () => (cleanup(), setTimeout(() => process.exit(0), 400)))
process.on('exit', cleanup)
proc.on('exit', (code) => {
  if (!cleaned) {
    console.error('test-server: minbox exited (' + code + '):\n' + log.slice(-3000))
    cleanup()
    process.exit(1)
  }
})

// ---- signed-in calls ----
let cookie = ''
async function api(method, path, body) {
  const r = await fetch(url + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : null
}

async function signIn() {
  const { challenge } = await api('POST', '/api/devices/auth/challenge', { fingerprint })
  const signature = signWith('sha256', Buffer.from(challenge, 'base64'), { key: priv, dsaEncoding: 'ieee-p1363' }).toString('base64')
  const r = await fetch(url + '/api/devices/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fingerprint, challenge, signature }) })
  cookie = /minbox_device=[^;]+/.exec(r.headers.get('set-cookie') ?? '')?.[0] ?? ''
  if (!r.ok || !cookie) throw new Error('test-server: the harness could not sign in: ' + r.status)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; ; i++) {
  try {
    if ((await fetch(url + '/api/devices/me')).ok) break
  } catch {}
  if (i > 500) throw new Error('minbox did not start:\n' + log)
  await sleep(20)
}
await signIn()
await api('PUT', '/api/settings', { onboarded: true })

// ---- seed ----
async function startAgent(name, dir) {
  const cwd = join(dataDir, dir)
  mkdirSync(cwd, { recursive: true })
  const s = await api('POST', '/api/sessions', { cwd, name })
  for (let i = 0; i < 150; i++) {
    const all = await api('GET', '/api/sessions')
    if (all.find((x) => x.id === s.id)?.status === 'idle') return { id: s.id, name, project_id: s.project_id }
    await sleep(100)
  }
  throw new Error('agent did not start: ' + name)
}

function tokenOf(a) {
  return execFileSync('sqlite3', [join(dataDir, 'minbox.db')], { input: `.timeout 5000\nSELECT token FROM sessions WHERE id='${a.id}';\n` }).toString().trim()
}

async function asAgent(a, method, path, body) {
  const r = await fetch(url + path, { method, headers: { Authorization: 'Bearer ' + tokenOf(a), 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : null
}

async function task(a, title, extra = {}) {
  const t = await api('POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  if (Object.keys(extra).length) await api('PATCH', `/api/v3/tasks/${t.id}`, extra)
  return t
}

const out = { url, port, dataDir, fingerprint, harnessKey: ecdh.getPrivateKey().toString('base64'), harnessCookie: () => cookie }
if (flag('--seed')) {
  const api1 = await startAgent('api-server', 'api')
  const web1 = await startAgent('web-ui', 'web')
  const login = await task(api1, 'Fix the Safari login loop', { steps: [{ text: 'Reproduce on Safari', done: true }, { text: 'Pick a SameSite policy', done: false }, { text: 'Ship the fix', done: false }] })
  const backoff = await task(api1, 'Write the retry backoff', { steps: [{ text: 'Find the queue', done: true }, { text: 'Write it', done: false }] })
  const staging = await task(web1, 'Pick a staging window')
  const settings = await task(web1, 'Settings › Devices screen')
  const deploy = await task(web1, 'Wait for the staging deploy')
  await api('PATCH', `/api/v3/tasks/${deploy.id}`, { status: 'blocked' })
  await asAgent(api1, 'POST', '/api/agent/messages', {
    task_id: login.id,
    task_status: 'needs_you',
    body: 'Safari drops the cookie on the OAuth redirect.',
    requests: [
      {
        kind: 'question',
        title: 'Which SameSite policy for the session cookie?',
        body: 'Lax fixes the loop; Strict is safer but breaks links from other sites.',
        choices: [
          { label: 'Lax', recommended: true, pros: ['Fixes the loop'], cons: ['Sent on top-level links'] },
          { label: 'Strict', pros: ['Safest'], cons: ['Breaks links from email'] },
        ],
        auto: true,
        recommended_reason: 'It fixes the loop and keeps CSRF protection',
      },
    ],
  })
  await asAgent(api1, 'POST', '/api/agent/messages', { task_id: backoff.id, task_status: 'working', body: 'Running the tests next.', commands: [{ command: 'echo minbox-ios-test', description: 'Run the queue tests' }] })
  await asAgent(web1, 'POST', '/api/agent/messages', {
    task_id: settings.id,
    task_status: 'needs_you',
    body: 'One schema change before the rename field.',
    requests: [{ kind: 'approval', title: 'Add a name column to devices?', body: 'A migration adds `devices.name TEXT NOT NULL DEFAULT ""`. Reversible.' }],
  })
  await asAgent(web1, 'POST', '/api/agent/messages', {
    task_id: staging.id,
    task_status: 'needs_you',
    body: 'Two questions on the release.',
    requests: [
      { kind: 'question', style: 'multi', title: 'Which sections go in the release notes?', choices: [{ label: 'Breaking changes', recommended: true }, { label: 'Fixes' }, { label: 'Thanks' }] },
      { kind: 'action', title: 'Add the release token to the repo secrets' },
    ],
  })
  // Files for the viewer and the Files pane (phase 4): one attachment of each kind the viewer draws, in
  // api-server's folder, sent on a message; the Markdown file then changes on disk (the viewer's two
  // versions). Bytes are made here: a 1×1 PNG, a one-page PDF.
  const apiDir = join(dataDir, 'api')
  mkdirSync(join(apiDir, 'docs/img'), { recursive: true })
  mkdirSync(join(apiDir, 'internal/queue'), { recursive: true })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'
  const files = {
    'docs/plan.md': '# Retry plan\n\nRetries stop after **12** attempts.\n\n![chart](img/chart.png)\n\nSee [the notes](notes.md).\n',
    'docs/notes.md': '# Notes\n\nA sibling page.\n',
    'docs/img/chart.png': png,
    'docs/page.html': '<!doctype html><html><head><title>Page</title><link rel="stylesheet" href="style.css"></head><body><h1>Retries</h1><p>Hello</p></body></html>',
    'docs/style.css': 'h1{color:#333}',
    'internal/queue/backoff.go': 'package queue\n\nimport "time"\n\nfunc backoff(n int) time.Duration {\n\treturn time.Second << n\n}\n',
    'config.json': '{"base_ms":250,"max_ms":60000}',
    'flow.mmd': 'flowchart LR\n  A --> B\n',
    'spec.pdf': pdf,
    'shot.png': png,
    '.env': 'SECRET=1\n',
  }
  for (const [name, body] of Object.entries(files)) writeFileSync(join(apiDir, name), body)
  await asAgent(api1, 'POST', '/api/agent/messages', {
    task_id: backoff.id,
    task_status: 'working',
    body: 'The plan and the files for the backoff.',
    attachments: ['docs/plan.md', 'docs/page.html', 'shot.png', 'internal/queue/backoff.go', 'config.json', 'flow.mmd', 'spec.pdf'],
  })
  writeFileSync(join(apiDir, 'docs/plan.md'), files['docs/plan.md'].replace('**12**', '**10**'))
  // A task set to Needs you with nothing to answer.
  const pick = await task(web1, 'Say when staging is free')
  await asAgent(web1, 'POST', '/api/agent/messages', { task_id: pick.id, task_status: 'needs_you', reason: 'Say when staging is free', body: 'Tell me when staging is free.' })
  out.agents = { api: api1.id, web: web1.id }
  out.tasks = { login: login.id, backoff: backoff.id, staging: staging.id, settings: settings.id, deploy: deploy.id, pick: pick.id }
}

// ---- accept the app's pairing requests (as a paired browser's Settings › Devices does) ----
if (flag('--accept-pairing')) {
  const after = Number(opt('--accept-after') ?? 0) * 1000
  const seen = new Map()
  ;(async () => {
    for (;;) {
      try {
        const { requests = [] } = await api('GET', '/api/devices')
        for (const r of requests) {
          if (!(r.name ?? '').startsWith('minbox app')) continue
          if (!seen.has(r.id)) seen.set(r.id, Date.now())
          if (Date.now() - seen.get(r.id) >= after) await api('POST', `/api/devices/requests/${r.id}/accept`)
        }
      } catch (e) {
        if (String(e).includes('401')) await signIn().catch(() => {})
      }
      await sleep(500)
    }
  })()
}

const printable = { ...out, harnessCookie: undefined }
const json = JSON.stringify(printable, null, 2)
if (opt('--out')) writeFileSync(opt('--out'), json)
console.log(json)
console.log('test-server: ready (Ctrl-C stops it and removes ' + dataDir + ')')
