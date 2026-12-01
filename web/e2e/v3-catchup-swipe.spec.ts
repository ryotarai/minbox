// A sideways swipe over the Actions pane steps its pager like ‹ / › (useSwipePager.ts): a two-finger
// trackpad swipe (a wheel whose deltaX dominates; left = next) or, on a touch screen, a finger dragged
// sideways. One gesture steps once however long its inertia runs; a vertical scroll never steps; at the
// ends nothing wraps; the horizontal wheel is taken (preventDefault) so the browser's swipe back does
// not fire.
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

test.use({ viewport: { width: 1500, height: 720 } })

async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, async (route: Route) => {
    const u = new URL(route.request().url())
    await route.fulfill({ json: { target: { kind: u.searchParams.has('task') ? 'task' : 'session', id: u.searchParams.get('task') ?? u.searchParams.get('session') }, bullets: ['**Three tasks** wait on you.'], status: 'fresh', stale: false, generating: false, updated_at: new Date().toISOString(), checked_at: null } })
  })
}

async function asks(m: Minbox, a: Agent, title: string, body = 'Some background on it.') {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'One thing first.',
    requests: [{ kind: 'question', title: `${title}: which way?`, body, choices: [{ label: 'This way' }, { label: 'That way' }] }],
  })
  await expect.poll(async () => ((await api(m, 'GET', '/api/v3/requests?status=open')).requests as any[]).some((r) => r.task_id === t.id)).toBe(true)
}

/** One real horizontal wheel (page.mouse.wheel) at the mouse, then a quiet moment so the gesture ends. */
async function wheel(page: Page, dx: number, dy = 0) {
  await page.mouse.wheel(dx, dy)
  await page.waitForTimeout(400)
}

// A trackpad swipe and its inertia: wheel events 16 ms apart, ramping up then decaying (about 330px in
// all, five times the threshold). Dispatched in the page so the timing is the trackpad's whatever the
// test machine's load.
const INERTIA = [6, 14, 28, 44, 52, 46, 38, 30, 22, 16, 11, 8, 5, 4, 3, 2, 1, 1]
async function swipe(page: Page, at: { x: number; y: number }, sign: 1 | -1, deltas = INERTIA) {
  await page.evaluate(
    async ({ x, y, d }) => {
      for (const dx of d) {
        // Whatever is under the pointer now (a step swaps the card).
        document.elementFromPoint(x, y)!.dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 0, bubbles: true, cancelable: true, clientX: x, clientY: y }))
        await new Promise((r) => setTimeout(r, 16))
      }
    },
    { ...at, d: deltas.map((v) => v * sign) },
  )
  await page.waitForTimeout(400)
}

test('a two-finger sideways swipe steps once per gesture, a vertical scroll does not, the ends do not wrap', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of a long background.`).join('\n')
  for (let i = 1; i <= 3; i++) await asks(minbox, a, `Task ${i}`, long)
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  const card = pane.getByTestId('cu-question')
  const pos = pane.getByTestId('cu-pos')
  await expect(pos).toHaveText('1 of 3')
  // Record whether horizontal wheels reaching the window were taken (no browser swipe back).
  await page.evaluate(() => {
    ;(window as any).__hwheel = [] as boolean[]
    window.addEventListener('wheel', (e) => Math.abs(e.deltaX) > Math.abs(e.deltaY) && (window as any).__hwheel.push(e.defaultPrevented))
  })
  const box = (await card.boundingBox())!
  const at = { x: box.x + box.width / 2, y: box.y + 60 }
  await page.mouse.move(at.x, at.y)

  // A vertical scroll over a long card scrolls it, never steps.
  const scroller = pane.getByTestId('cu-actions-scroll')
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 120)
  await expect.poll(() => scroller.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  await page.waitForTimeout(400)
  await expect(pos).toHaveText('1 of 3')
  // Mostly vertical with a little sideways drift: still a scroll.
  for (let i = 0; i < 10; i++) await page.mouse.wheel(20, 80)
  await page.waitForTimeout(400)
  await expect(pos).toHaveText('1 of 3')

  // A real horizontal wheel past the threshold, leftward (deltaX > 0): next.
  await wheel(page, 100)
  await expect(pos).toHaveText('2 of 3')
  await expect(card).toContainText('Task 2: which way?')
  // The new card starts at its top.
  expect(await scroller.evaluate((e) => e.scrollTop)).toBe(0)
  // Right (deltaX < 0): previous. Under the threshold: nothing.
  await wheel(page, -100)
  await expect(pos).toHaveText('1 of 3')
  await wheel(page, 40)
  await expect(pos).toHaveText('1 of 3')

  // One long gesture with its inertia (five times the threshold) steps exactly once.
  await swipe(page, at, 1)
  await expect(pos).toHaveText('2 of 3')
  await page.waitForTimeout(300)
  await expect(pos).toHaveText('2 of 3')
  // The next gesture steps again; at the last, another swipe left does not wrap.
  await swipe(page, at, 1)
  await expect(pos).toHaveText('3 of 3')
  await swipe(page, at, 1)
  await expect(pos).toHaveText('3 of 3')
  await expect(pane.getByTestId('cu-next')).toHaveAttribute('aria-disabled', 'true')
  // Back: once per gesture, down to the first and no further.
  await swipe(page, at, -1)
  await expect(pos).toHaveText('2 of 3')
  await swipe(page, at, -1)
  await expect(pos).toHaveText('1 of 3')
  await swipe(page, at, -1)
  await expect(pos).toHaveText('1 of 3')

  // Every horizontal wheel over the pane was taken (so macOS swipe back / forward does not fire).
  const taken: boolean[] = await page.evaluate(() => (window as any).__hwheel)
  expect(taken.length).toBeGreaterThan(0)
  expect(taken.every(Boolean)).toBe(true)

  // Not while typing in a field: the wheel is left to it.
  await card.getByTestId('cu-add-note').click()
  const note = card.getByTestId('cu-note')
  const nb = (await note.boundingBox())!
  await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height / 2)
  await wheel(page, 100)
  await expect(pos).toHaveText('1 of 3')
})

test('a finger swiped sideways on the card steps it; a short or vertical drag does not', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  for (let i = 1; i <= 2; i++) await asks(minbox, a, `Task ${i}`)
  await mockCatchup(page)
  await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
  const pane = page.getByTestId('catchup-pane')
  const card = pane.getByTestId('cu-question')
  const pos = pane.getByTestId('cu-pos')
  await expect(pos).toHaveText('1 of 2')
  expect(await pane.getByTestId('cu-pager').evaluate((e) => getComputedStyle(e).touchAction)).toContain('pan-y')
  // A touch drag from the card's title, as pointer events.
  const drag = (dx: number, dy: number) =>
    card.evaluate(
      async (el, [dx, dy]) => {
        const t = el.querySelector('h3')!
        const r = t.getBoundingClientRect()
        const x = r.left + r.width / 2
        const y = r.top + r.height / 2
        const ev = (type: string, i: number) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x + (dx * i) / 6, clientY: y + (dy * i) / 6 }))
        ev('pointerdown', 0)
        for (let i = 1; i <= 6; i++) {
          ev('pointermove', i)
          await new Promise((r) => setTimeout(r, 30))
        }
        ev('pointerup', 6)
      },
      [dx, dy],
    )
  await drag(-30, 0) // short
  await expect(pos).toHaveText('1 of 2')
  await drag(-20, 120) // vertical
  await expect(pos).toHaveText('1 of 2')
  await drag(-120, 6) // left: next
  await expect(pos).toHaveText('2 of 2')
  await expect(card).toContainText('Task 2: which way?')
  await drag(-120, 0) // at the last: no wrap
  await expect(pos).toHaveText('2 of 2')
  await drag(120, 0) // right: previous
  await expect(pos).toHaveText('1 of 2')
  // A mouse drag is a text selection, not a swipe.
  const b = (await card.locator('h3').boundingBox())!
  await page.mouse.move(b.x + b.width - 4, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 4, b.y + b.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(pos).toHaveText('1 of 2')
})

test.describe('the dock (phone home)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('the Actions dock shares the pane pager: a finger swiped sideways steps it, no wrap', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    for (let i = 1; i <= 2; i++) await asks(minbox, a, `Task ${i}`)
    await mockCatchup(page)
    await page.goto(minbox.url)
    const dock = page.getByTestId('action-dock')
    const card = dock.getByTestId('cu-question')
    const pos = dock.getByTestId('dock-count')
    await expect(pos).toHaveText('1 of 2')
    expect(await dock.getByTestId('cu-pager').evaluate((e) => getComputedStyle(e).touchAction)).toContain('pan-y')
    const drag = (dx: number, dy: number) =>
      card.evaluate(
        async (el, [dx, dy]) => {
          const t = el.querySelector('h3') ?? el
          const r = t.getBoundingClientRect()
          const x = r.left + r.width / 2
          const y = r.top + r.height / 2
          const ev = (type: string, i: number) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x + (dx * i) / 6, clientY: y + (dy * i) / 6 }))
          ev('pointerdown', 0)
          for (let i = 1; i <= 6; i++) {
            ev('pointermove', i)
            await new Promise((r) => setTimeout(r, 30))
          }
          ev('pointerup', 6)
        },
        [dx, dy],
      )
    await drag(-120, 6) // left: next
    await expect(pos).toHaveText('2 of 2')
    await expect(card).toContainText('Task 2: which way?')
    await drag(-120, 0) // at the last: no wrap
    await expect(pos).toHaveText('2 of 2')
    await drag(120, 0) // right: previous
    await expect(pos).toHaveText('1 of 2')
  })
})
