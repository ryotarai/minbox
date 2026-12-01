// The phone's type ceiling (DESIGN.md › Typography › The Message Size Ceiling; owner, 2026-12-02: "最大でも
// チャットヒストリーのテキストサイズぐらいにする"): below 700px no visible text, text fields and selects
// included, is larger than a message's body (14px), on every screen: the home, the ☰ drawer, a task (its
// header, task bar, steps, Markdown headings in a message, the "show context" divider, the composer with its
// reply help, "N waiting elsewhere"), an agent's stream, New message, Search, Agents, New agent, the palette,
// every Settings section and the onboarding with its sidebar chooser.
// Text fields under 16px would make iOS zoom on focus; the viewport meta (user-scalable=no, maximum-scale=1)
// is what stops it (WebKit's focus zoom obeys the page's own limits), so the meta is held here too.
// PHONE_TYPE_SHOTS=<dir> saves each screen.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect, type Minbox } from './fixtures'
import { agentReply, api, asAgent, say, startAgent, taskNamed } from './v3'

const SHOTS = process.env.PHONE_TYPE_SHOTS
const BODY = 14

/** Every visible text (an element's own text, or a field) larger than `max` px, as rendered (#root's zoom). */
async function overBody(page: Page, scene: string, max = BODY) {
  await page.waitForTimeout(250)
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true })
    await page.screenshot({ path: join(SHOTS, `${scene}.png`) })
  }
  const big = await page.evaluate((max) => {
    const zoom = parseFloat((document.getElementById('root') as HTMLElement).style.zoom || '1')
    const out: string[] = []
    const vw = window.innerWidth
    const vh = window.innerHeight
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('#root *'))) {
      if (el.matches('svg, svg *, .mb-glyph, .mb-glyph *')) continue
      const field = el.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select')
      if (!field && !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim())) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue
      const px = parseFloat(cs.fontSize) * zoom
      if (px > max + 0.01) out.push(`${px}px ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} "${(field ? (el as HTMLInputElement).placeholder || (el as HTMLInputElement).value : el.textContent!).trim().slice(0, 30)}"`)
    }
    return out
  }, max)
  expect(big, scene).toEqual([])
}

async function seed(m: Minbox) {
  const a = await startAgent(m, 'minbox')
  const b = await startAgent(m, 'api-server', 'other')
  await say(m, a, 'please fix the gauge reading')
  const t = await taskNamed(m, /Fix the gauge reading/)
  await agentReply(m, a, /created a task/)
  await say(m, a, 'is the staging server up?')
  await agentReply(m, a, /Sure/)
  await say(m, a, 'the gauge reading is off by one')
  await agentReply(m, a, /adding this to/)
  await asAgent(m, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'working', body: '# A heading\n\n## Another\n\nThe body, **bold** too.' })
  await api(m, 'PATCH', `/api/v3/tasks/${t.id}`, { summary: '原因を特定中', steps: ['Read', 'Fix', 'Test', 'Ship', 'Done'].map((text, i) => ({ text, done: i < 1 })) })
  const other = await api(m, 'POST', '/api/v3/tasks', { project_id: b.project_id, title: 'Retry failed webhook deliveries', session_id: b.id })
  await asAgent(m, b, 'POST', '/api/agent/messages', {
    task_id: other.id,
    task_status: 'needs_you',
    body: 'Two things.',
    requests: [1, 2].map((i) => ({ kind: 'question', title: `How long should the backoff be, question ${i}?`, choices: [{ label: 'Short' }, { label: 'Long' }] })),
  })
  return { a, t }
}

for (const width of [390, 430]) {
  test.describe(`${width} wide`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true })

    test('no text on any screen is larger than a message; fields too', async ({ page, minbox }) => {
      test.setTimeout(90_000)
      const { a, t } = await seed(minbox)
      // The reply help's question above the composer ("1 question to help you reply").
      await page.route('**/suggestions', (route) => route.fulfill({ json: { questions: [{ question: 'Which one?', kind: 'single', options: [{ label: 'A' }, { label: 'B' }] }] } }))
      const s = (name: string) => `${width}-${name}`

      await page.goto(minbox.url)
      await expect(page.getByTestId('sidebar').getByTestId('sb-task').first()).toBeVisible()
      await expect(page.getByTestId('action-dock')).toBeVisible()
      await overBody(page, s('home'))

      await page.goto(minbox.url + `/#v=task&k=${t.id}`)
      const view = page.getByTestId('task-column')
      await expect(page.getByTestId('task-status')).toBeVisible()
      await expect(view.getByTestId('show-context')).toBeVisible()
      await expect(page.getByTestId('dock-elsewhere')).toBeVisible()
      await expect(page.getByTestId('reply-qa')).toBeVisible()
      // The reference: a message's body is 14px; the composer's box is no larger.
      const md = view.locator('.v-msg .v-bd .md').last()
      await expect(md.locator('h1')).toHaveText('A heading')
      expect(await md.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBe(BODY)
      expect(await page.getByTestId('composer-text').evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBe(BODY)
      await overBody(page, s('task'))
      await page.getByTestId('task-progress').tap()
      await expect(page.getByTestId('task-checklist')).toBeVisible()
      await overBody(page, s('task-steps'))
      await page.getByTestId('sidebar-toggle').first().tap()
      await expect(page.getByTestId('sidebar')).toBeVisible()
      await overBody(page, s('drawer'))

      await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
      await expect(page.getByTestId('composer-text')).toBeVisible()
      await overBody(page, s('agent'))

      await page.goto(minbox.url)
      await page.getByTestId('nav-new-message').tap()
      await expect(page.getByTestId('compose-filter')).toBeVisible()
      await overBody(page, s('new-message'))
      await page.keyboard.press('Escape')
      await page.getByTestId('nav-search').tap()
      await expect(page.getByTestId('search-input')).toBeVisible()
      await overBody(page, s('search'))
      await page.getByTestId('search-close').tap()
      await page.getByTestId('open-palette').tap()
      await expect(page.getByTestId('palette-input')).toBeVisible()
      await overBody(page, s('palette'))
      await page.keyboard.press('Escape')
      await page.getByTestId('nav-agents').tap()
      await expect(page.getByTestId('agent-row').first()).toBeVisible()
      await overBody(page, s('agents'))
      await page.getByTestId('phone-new-agent').tap()
      await expect(page.getByTestId('new-session-start')).toBeVisible()
      await overBody(page, s('new-agent'))
    })

    test('every Settings section', async ({ page, minbox }) => {
      await page.goto(minbox.url + '/#v=settings')
      const navs = page.locator('[data-testid^="settings-nav-"]')
      await expect(navs.first()).toBeVisible()
      for (const nav of await navs.all()) {
        await nav.click()
        await overBody(page, `${width}-${await nav.getAttribute('data-testid')}`)
      }
    })

    test('the onboarding and its sidebar chooser', async ({ page, freshMinbox }) => {
      await page.goto(freshMinbox.url)
      const onb = page.getByTestId('onboarding')
      await expect(onb.getByTestId('onboarding-diagram')).toBeVisible()
      await overBody(page, `${width}-onboarding`)
      await onb.getByTestId('onboarding-next').click()
      await expect(onb.getByTestId('sbc-preset-agent')).toBeAttached()
      await overBody(page, `${width}-onboarding-sidebar`)
    })
  })
}

test('iOS never zooms on a field under 16px: the viewport meta keeps the page at its own scale', async ({ page, minbox }) => {
  await page.goto(minbox.url)
  const meta = await page.locator('meta[name=viewport]').getAttribute('content')
  expect(meta).toMatch(/maximum-scale=1(\D|$)/)
  expect(meta).toMatch(/user-scalable=no/)
})
