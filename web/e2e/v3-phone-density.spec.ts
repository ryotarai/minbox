// The phone's density (DESIGN.md › Layout › Phone type and spacing): on a narrow phone (375 and 360 wide)
// a task with a long title, a summary, nine steps, a four-bullet Catch up and an open question with a
// long title and two long choices (18 more waiting elsewhere) still fits:
//  - no text above 17px but the one screen title (Now, Agents), at any text-size setting (the text size
//    never enlarges the phone past its own scale);
//  - the top bar is back, the agent (its name has the room), ⋯ and Tasks; the task's header is one row
//    (status, title, status chip) with a 2px progress line, its summary and steps behind a tap;
//  - the Catch up folds to one line by default;
//  - with the dock open, the composer and the tab bar show, and the first choice is fully on screen;
//  - the tab bar is about 50px plus the safe area, nothing under it beyond the inset.
// PHONE_DENSITY_SHOTS=<dir> saves the task with its dock, Now and Agents (name prefix PHONE_DENSITY_TAG).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const SHOTS = process.env.PHONE_DENSITY_SHOTS
const TAG = process.env.PHONE_DENSITY_TAG ?? ''
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(SHOTS, `${TAG}${name}.png`) })
}

const INSET = 34

/** The home indicator's inset (env(safe-area-inset-bottom)), as an iPhone in a home-screen app has it. */
async function safeArea(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as any, { insets: { top: 0, left: 0, right: 0, bottom: INSET } } as any)
}

const BULLETS = [
  'デスクトップ画面の critique（24/40）の 4 項目を**実装中**。数の統一・状態の名前と色・推奨の取り消し・コントラスト',
  'Actions の回答に**自由記述のメモ**を付ける作業も進行中（「Add note」から入力、⌘↵で送信）',
  '承認の Reject：会話内のトレイにだけあり、Catch up・サイドバー・スマホは「Got it」のみで本文も出ない（**確認済み**）',
  '**あなた待ち**：承認の依頼に Reject と本文を戻すか決めてください',
]

async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: BULLETS, status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

/** The screenshot's scene: the task needing the person, its question, and 18 more elsewhere. */
async function seed(m: Minbox) {
  const a = await startAgent(m, 'minbox-design')
  const b = await startAgent(m, 'api-server', 'other')
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'minbox の画面を impeccable critique で評価', session_id: a.id })
  await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, {
    summary: '選ばれた 4 項目（数の統一・状態の名前と色・推奨の取り消し・コントラスト）を実装中',
    steps: ['Critique を読む', '項目を選ぶ', '数の統一', '状態の名前と色', '推奨の取り消し', 'コントラスト', 'メモ', 'テスト', '出荷'].map((text, i) => ({ text, done: i < 3 })),
  })
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: '承認の依頼について確認させてください。',
    requests: [
      {
        kind: 'question',
        title: '承認の依頼に「Reject」と本文を戻しますか（Catch up / Actions ペイン・サイドバー・スマホ）',
        choices: [
          { label: '戻す（Reject・Approve＋本文、サイドバーからはカードを開く）', recommended: true, pros: ['どこでも同じ答え方'] },
          { label: '戻さない（会話内のトレイでだけ Reject できる今のまま、他は Got it のみ）', cons: ['承認を断る手段が限られる'] },
        ],
      },
    ],
  })
  const other = await api(m, 'POST', '/api/v3/tasks', { project_id: b.project_id, title: 'Retry failed webhook deliveries', session_id: b.id })
  await asAgent(m, b, 'POST', '/api/agent/messages', {
    task_id: other.id,
    task_status: 'needs_you',
    body: 'A few things.',
    requests: Array.from({ length: 18 }, (_, i) => ({ kind: 'question', title: `Backoff question ${i + 1}?`, choices: [{ label: 'Yes' }, { label: 'No' }] })),
  })
  let q: any
  await expect
    .poll(async () => {
      const open = ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[])
      q = open.find((r) => r.task_id === t.id)
      return open.length
    })
    .toBe(19)
  return { a, b, t, q }
}

/** Every visible piece of text in the app over 17px (its rendered size: the text size zooms #root). */
async function bigText(page: Page, allow: string[] = []) {
  return page.evaluate((allow) => {
    const zoom = parseFloat((document.getElementById('root') as HTMLElement).style.zoom || '1')
    const out: string[] = []
    const vw = window.innerWidth
    const vh = window.innerHeight
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('.v-app *'))) {
      if (el.matches('input, textarea, select, option, svg, svg *')) continue
      const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim())
      if (!own) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue
      const px = parseFloat(cs.fontSize) * zoom
      if (px > 17.01 && !allow.some((s) => el.closest(s))) out.push(`${px.toFixed(1)}px ${el.tagName.toLowerCase()}.${el.className} "${el.textContent!.trim().slice(0, 30)}"`)
    }
    return out
  }, allow)
}

async function box(page: Page, id: string) {
  const b = await page.getByTestId(id).boundingBox()
  expect(b, id).not.toBeNull()
  return b!
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 360, height: 780 },
]) {
  test.describe(`${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp, hasTouch: true, isMobile: true, colorScheme: process.env.PHONE_DENSITY_DARK ? 'dark' : 'light' })

    test('the task with its dock: one-row header, folded Catch up, the first choice, the composer and the tabs all on screen', async ({ page, minbox }) => {
      const { a, t, q } = await seed(minbox)
      await mockCatchup(page)
      await safeArea(page)
      await page.goto(minbox.url + `/#r=${q.id}`)
      await expect(page.getByTestId('task-column')).toHaveAttribute('data-task', t.id)
      const dock = page.getByTestId('action-dock')
      await expect(dock).toHaveAttribute('data-request', q.id)
      await expect(dock.getByTestId('dock-count')).toHaveText('1 here · 18 more elsewhere')
      await expect(page.getByTestId('phone-catchup')).toBeVisible()
      if (vp.width === 375) await shot(page, 'task-dock')

      // Type: nothing above 17px.
      expect(await bigText(page)).toEqual([])

      // The top bar: back, the agent (its name whole), ⋯, Tasks; the terminal and shell are in the sheet.
      const name = page.getByTestId('stream-view').getByTestId('agent-name')
      await expect(name).toHaveText('minbox-design')
      expect(await name.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true)
      await expect(page.getByTestId('agent-sheet-open')).toBeVisible()
      await expect(page.getByTestId('stream-view').getByTestId('terminal-toggle')).toBeHidden()
      await expect(page.getByTestId('stream-view').getByTestId('shell-toggle')).toBeHidden()

      // The task's header: one row (status, title, the status chip), the summary and steps behind a tap.
      const card = page.getByTestId('task-card')
      const cb = (await card.boundingBox())!
      expect(cb.height).toBeLessThanOrEqual(52)
      await expect(card.getByTestId('task-status')).toHaveValue('needs_you')
      await expect(card.getByTestId('column-subtitle')).toBeHidden()
      await expect(card.getByTestId('task-checklist')).toBeHidden()
      await expect(card.getByTestId('task-progress-line')).toBeVisible()
      await card.getByTestId('task-card-more').tap()
      await expect(card.getByTestId('column-subtitle')).toBeVisible()
      await expect(card.getByTestId('task-checklist')).toBeVisible()
      if (vp.width === 375) await shot(page, 'task-card-open')
      await card.getByTestId('task-card-more').tap()
      await expect(card.getByTestId('task-checklist')).toBeHidden()

      // The Catch up: one line until tapped.
      const cu = page.getByTestId('phone-catchup')
      await expect(cu.getByTestId('cu-bullet')).toHaveCount(0)
      await expect(cu.getByTestId('phone-catchup-line')).toBeVisible()
      expect((await cu.boundingBox())!.height).toBeLessThanOrEqual(48)
      await cu.getByTestId('phone-catchup-toggle').tap()
      await expect(cu.getByTestId('cu-bullet')).toHaveCount(4)
      if (vp.width === 375) await shot(page, 'catchup-open')
      await cu.getByTestId('phone-catchup-toggle').tap()
      await expect(cu.getByTestId('cu-bullet')).toHaveCount(0)

      // The dock: its title at 15px at most, the first choice whole and above the composer, which shows,
      // as do the tabs; the dock no taller than 45% of the screen.
      const d = await box(page, 'action-dock')
      expect(d.height).toBeLessThanOrEqual(vp.height * 0.45 + 1)
      const first = dock.getByTestId('cu-choice').first()
      const fb = (await first.boundingBox())!
      expect(fb.height).toBeGreaterThanOrEqual(44)
      expect(fb.y).toBeGreaterThanOrEqual(d.y - 0.5)
      expect(fb.y + fb.height).toBeLessThanOrEqual(d.y + d.height + 0.5)
      const comp = await box(page, 'task-composer')
      const tabs = await box(page, 'phone-tabs')
      expect(fb.y + fb.height).toBeLessThanOrEqual(comp.y + 0.5)
      expect(comp.y + comp.height).toBeLessThanOrEqual(tabs.y + 0.5)
      expect(comp.height).toBeGreaterThan(30)

      // The tab bar: ~50px and the inset, nothing more under it.
      expect(tabs.y + tabs.height).toBeCloseTo(vp.height, 0)
      expect(tabs.height).toBeLessThanOrEqual(50 + INSET + 1)
      const label = (await page.getByTestId('tab-home').boundingBox())!
      expect(tabs.y + tabs.height - (label.y + label.height)).toBeLessThanOrEqual(INSET + 1)

      // The agent's terminal and shell are in its sheet.
      await page.getByTestId('agent-sheet-open').tap()
      void a
    })

    test('Now and Agents: no text above 17px but the screen title; rows still a thumb tall', async ({ page, minbox }) => {
      await seed(minbox)
      await safeArea(page)
      await page.goto(minbox.url)
      const now = page.getByTestId('phone-home')
      await expect(now.getByTestId('now-cards')).toBeVisible()
      if (vp.width === 375) await shot(page, 'now')
      expect(await bigText(page, ['.pd-now .v-head h1'])).toEqual([])
      const row = now.getByTestId('now-row').first()
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await page.getByTestId('tab-agents').tap()
      await expect(page.getByTestId('agent-row').first()).toBeVisible()
      if (vp.width === 375) await shot(page, 'agents')
      expect(await bigText(page, ['.v-agents .v-head h1'])).toEqual([])
      expect((await page.getByTestId('agent-row').first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
      const tabs = await box(page, 'phone-tabs')
      expect(tabs.height).toBeLessThanOrEqual(50 + INSET + 1)
    })
  })
}

test.describe('a larger text size', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
  test('the text size never enlarges the phone past its own scale (a smaller one still shrinks it)', async ({ page, minbox }) => {
    const { q } = await seed(minbox)
    await mockCatchup(page)
    await api(minbox, 'PUT', '/api/settings', { text_size: 15 })
    await page.goto(minbox.url + `/#r=${q.id}`)
    await expect(page.getByTestId('action-dock')).toHaveAttribute('data-request', q.id)
    expect(await page.evaluate(() => (document.getElementById('root') as HTMLElement).style.zoom)).toBe('')
    expect(await bigText(page)).toEqual([])
    await api(minbox, 'PUT', '/api/settings', { text_size: 12 })
    await page.reload()
    await expect(page.getByTestId('action-dock')).toBeVisible()
    expect(parseFloat(await page.evaluate(() => (document.getElementById('root') as HTMLElement).style.zoom))).toBeCloseTo(12 / 13, 3)
  })
})

/** Wider than a phone, the text size zooms as before. */
test.describe('a tablet', () => {
  test.use({ viewport: { width: 900, height: 800 } })
  test('the text size still zooms the page', async ({ page, minbox }) => {
    await api(minbox, 'PUT', '/api/settings', { text_size: 15 })
    await page.goto(minbox.url)
    await expect.poll(async () => Math.round(parseFloat(await page.evaluate(() => (document.getElementById('root') as HTMLElement).style.zoom)) * 1000)).toBe(Math.round((15 / 13) * 1000))
  })
})
