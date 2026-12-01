// Helpers of the v3 specs (docs/v3/usecases.md): agents are started through the API (with the fake
// claude, which answers stream messages by itself: see fake-claude.py's decide()), and the person's
// messages are sent through the API when a test only needs data.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'
import type { Minbox } from './fixtures'

export type Agent = { id: string; name: string; project_id: string }

/** The sidebar filter's "Recent, any status" (on by default) off from the first load, for a test about
 *  what the other states hide (Recent would list every task of the week). */
export const sidebarRecentOff = (page: Page) =>
  page.addInitScript(() => localStorage.getItem('minbox:layout') === null && localStorage.setItem('minbox:layout', JSON.stringify({ v3SbNoRecent: true })))

/** Picks the sidebar's Group by in its filter menu ('agent', 'status', or 'all': None, the flat list),
 *  then closes the menu. root: the sidebar (default) or what holds its filter button (the phone's tree). */
export async function groupBy(page: Page, value: 'agent' | 'status' | 'all', root: Locator = page.getByTestId('sidebar')) {
  await root.getByTestId('sb-filter').click()
  await page.getByTestId('sb-group-' + value).check()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('sb-filter-menu')).toBeHidden()
  await expect(root.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', value)
}

async function api(m: Minbox, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(m.url + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : null
}

/** Starts an agent (a fake claude session) in dir (default: a "proj" folder of the data dir) and waits until it is idle. */
export async function startAgent(m: Minbox, name: string, dir = 'proj', extra: Record<string, unknown> = {}): Promise<Agent> {
  const cwd = join(m.dataDir, dir)
  mkdirSync(cwd, { recursive: true })
  const s = await api(m, 'POST', '/api/sessions', { cwd, name, ...extra })
  await expect.poll(async () => (await api(m, 'GET', '/api/sessions')).find((x: any) => x.id === s.id)?.status, { timeout: 15_000 }).toBe('idle')
  return { id: s.id, name, project_id: s.project_id }
}

/**
 * Writes an older-style thread of the agent (as every thread was before v3: since then no path makes
 * one, so it is put in the database directly) with one delivered message of the person, a minute old.
 */
export function seedOldThread(m: Minbox, a: Agent, subject: string, body: string): string {
  const id = 'thr_old' + Math.random().toString(36).slice(2, 10)
  const py = `
import sqlite3, sys, time
c = sqlite3.connect(sys.argv[1], timeout=10)
at = int(time.time() * 1000) - 60000
def put(table, vals):
    cols = []
    for _, n, t, notnull, dflt, _pk in c.execute('PRAGMA table_info(%s)' % table).fetchall():
        if n in vals: cols.append(n)
        elif notnull and dflt is None: vals[n] = 0 if 'INT' in t.upper() else ''; cols.append(n)
    c.execute('INSERT INTO %s (%s) VALUES (%s)' % (table, ','.join(cols), ','.join('?' * len(cols))), [vals[n] for n in cols])
put('threads', {'id': sys.argv[2], 'session_id': sys.argv[3], 'subject': sys.argv[4], 'created_at': at, 'updated_at': at, 'status': 'working'})
put('messages', {'id': 'msg_' + sys.argv[2][4:], 'thread_id': sys.argv[2], 'author': 'user', 'body': sys.argv[5], 'words': sys.argv[5], 'created_at': at, 'delivered_at': at, 'kind': 'message'})
c.commit()
`
  execFileSync('python3', ['-I', '-c', py, join(m.dataDir, 'minbox.db'), id, a.id, subject, body])
  return id
}

/** The person writes to an agent (as the composer does). */
export async function say(m: Minbox, a: Agent, words: string, taskIds?: string[]): Promise<any> {
  return api(m, 'POST', `/api/v3/sessions/${a.id}/messages`, { words, task_id: taskIds?.[0] })
}

export async function board(m: Minbox, project = ''): Promise<any> {
  return api(m, 'GET', '/api/v3/board' + (project ? '?project=' + project : ''))
}

/** Waits until the agent's stream has an agent message whose body matches re; returns it. */
export async function agentReply(m: Minbox, a: Agent, re: RegExp): Promise<any> {
  let found: any = null
  await expect
    .poll(
      async () => {
        const s = await api(m, 'GET', `/api/v3/sessions/${a.id}/stream`)
        found = [...s.messages].reverse().find((x: any) => x.author === 'agent' && re.test(x.body))
        return !!found
      },
      { timeout: 20_000 },
    )
    .toBe(true)
    .catch(async (e) => {
      const s = await api(m, 'GET', `/api/v3/sessions/${a.id}/stream`)
      console.log('stream of ' + a.name + ':\n' + s.messages.map((x: any) => `${x.author} [${x.kind}] ${x.delivery ?? ''} ${x.body.slice(0, 80)}`).join('\n'))
      throw e
    })
  return found
}

/** Waits for a task with this title; returns it (as the Board lists it). */
export async function taskNamed(m: Minbox, title: string | RegExp): Promise<any> {
  let t: any = null
  await expect
    .poll(
      async () => {
        const b = await board(m)
        t = b.tasks.find((x: any) => (typeof title === 'string' ? x.title === title : title.test(x.title)))
        return !!t
      },
      { timeout: 20_000 },
    )
    .toBe(true)
  return t
}

/** The open questions in the agent's stream (what is still unanswered). */
export async function openAsks(m: Minbox, a: Agent): Promise<number> {
  const s = await api(m, 'GET', `/api/v3/sessions/${a.id}/stream`)
  return s.messages.reduce((n: number, x: any) => n + (x.open ?? 0), 0)
}

export { api }

/** The request tray above the agent's (or the task's) composer: its open requests. */
export function tray(page: Page): Locator {
  return page.getByTestId('request-tray')
}

/** One open request in the tray, by its text. */
export function trayRequest(page: Page, text: string | RegExp): Locator {
  return tray(page).locator('[data-testid="request"]', { hasText: text })
}

/** The agent API as the agent's mod calls it (with its session's token). */
export async function asAgent(m: Minbox, a: Agent, method: string, path: string, body?: unknown): Promise<any> {
  const db = readdirSync(m.dataDir).find((f) => f.endsWith('.db'))!
  const token = execFileSync('sqlite3', [join(m.dataDir, db)], { input: `.timeout 5000\nSELECT token FROM sessions WHERE id='${a.id}';\n` }).toString().trim()
  const r = await fetch(m.url + path, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : null
}

/** The task badge at the top of a message's box, as its task link. */
export function taskOn(msg: Locator): Locator {
  return msg.getByTestId('task-badge').getByTestId('task-link')
}

/** Saves a screenshot of the use-case flow into docs/v3/screens (UX review), light or dark. */
export async function shot(page: Page, name: string, theme?: 'light' | 'dark') {
  if (!process.env.V3_SHOTS) return // V3_SHOTS=1 npx playwright test e2e/v3- refreshes them
  const dir = join(__dirname_v3(), '../../docs/v3/screens')
  mkdirSync(dir, { recursive: true })
  if (theme) await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
  await page.screenshot({ path: join(dir, `${name}${theme ? '-' + theme : ''}.png`) })
}

function __dirname_v3() {
  return new URL('.', import.meta.url).pathname
}

/** A key as Settings › Keyboard keeps it (always with ⌥, ⌃ or ⌘: there are no single keys). */
export type Combo = { code: string; alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean }

/** Keys for shortcuts that have none by default, as if picked in Settings › Keyboard (kept in this
 *  browser); from the next page load on. */
export async function bindKeys(page: Page, keys: Record<string, Combo>) {
  await page.addInitScript((k) => {
    try {
      localStorage.setItem('minbox:shortcuts', JSON.stringify(k))
    } catch {
      /* none */
    }
  }, keys)
}

/** Runs a ⌘K action (query: what to type, id: the action's data-id), as the person would for an
 *  action with no key. */
export async function runAction(page: Page, query: string, id: string) {
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`)
  await page.getByTestId('palette-input').fill('>' + query)
  await page.locator(`[data-testid="palette-item"][data-id="${id}"]`).click()
  await expect(page.getByTestId('palette')).toHaveCount(0)
}

/** Desktop and tablet: opens an agent's page by its name from ⌘K (@ agents): the sidebar has no agent
 *  list (an agent also opens from its tasks in Tasks, Search, or a ref link). */
export async function openAgent(page: Page, name: string) {
  // Right after a load the app may not listen for the key yet: press it until the palette shows.
  await expect(async () => {
    if (!(await page.getByTestId('palette-input').isVisible())) await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+k`)
    await expect(page.getByTestId('palette-input')).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 15_000 })
  await page.getByTestId('palette-input').fill('@' + name)
  const exact = new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')
  await page.locator('[data-testid="palette-item"][data-kind="agent"]').filter({ has: page.locator('span.truncate', { hasText: exact }) }).first().click()
  await expect(page.getByTestId('palette')).toHaveCount(0)
}

/** Opens the keyboard help through ⌘K › Show keyboard shortcuts (it has no key by default). */
export async function openHelp(page: Page) {
  await runAction(page, 'keyboard shortcuts', 'shortcuts')
  await expect(page.getByTestId('help-dialog')).toBeVisible()
}
