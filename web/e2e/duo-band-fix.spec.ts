// The iPhone Duo landscape fix (lib/duoBandFix.ts, Settings › About): in the home-screen app in
// landscape, iOS can leave the web view 82 px shorter than the window after a resume or a turn
// (outer 951x669, inner 867x587), a blank band the page cannot paint. The fix notices
// outerHeight - innerHeight >= 60 in landscape once the numbers have settled and tries to make iOS lay
// the web view out again: viewport meta nudges (always restored to the exact original), a 1 px scroll,
// and a reload only with its own switch on; failed rounds are retried with a backoff. Here window's
// sizes, screen.orientation, the user agent and standalone are stubbed; the steps are read from the
// viewport log the server writes.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

type Rec = { kind: string; event: string; data: Record<string, unknown> }

function duoRecords(dataDir: string): Rec[] {
  const p = join(dataDir, 'logs', 'client-log.jsonl')
  if (!existsSync(p)) return []
  return readFileSync(p, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Rec)
    .filter((r) => r.event.startsWith('duofix:'))
}
const events = (dataDir: string) => duoRecords(dataDir).map((r) => r.event)
/** The events of the first round: up to and with its duofix:result. */
const firstRound = (dataDir: string) => {
  const e = events(dataDir)
  const i = e.indexOf('duofix:result')
  return i < 0 ? e : e.slice(0, i + 1)
}

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

type Stub = {
  inner: [number, number]
  outer: [number, number]
  standalone: 'navigator' | 'media' | 'none'
  /** The web view comes back to full size when the viewport meta is set to content matching this... */
  recoverOn?: string
  /** ... the nth time it is (default the first) ... */
  recoverNth?: number
  /** ... and shrinks back this many ms later. */
  bounceAfter?: number
  /** screen.orientation.type (default: from the inner size). */
  orient?: string
  /** minbox.fix.duoBandStage before the load. */
  stage?: string
  reload?: boolean
  fix?: boolean
}

async function stub(page: Page, s: Stub) {
  await page.addInitScript(
    ({ s, ua }) => {
      const st = {
        inner: s.inner,
        outer: s.outer,
        metas: [] as string[],
        matches: 0,
        orient: s.orient ?? (s.inner[0] > s.inner[1] ? 'landscape-primary' : 'portrait-primary'),
      }
      ;(window as unknown as { __duo: typeof st }).__duo = st
      const def = (o: object, k: string, get: () => unknown) => Object.defineProperty(o, k, { configurable: true, get })
      def(window, 'innerWidth', () => st.inner[0])
      def(window, 'innerHeight', () => st.inner[1])
      def(window, 'outerWidth', () => st.outer[0])
      def(window, 'outerHeight', () => st.outer[1])
      def(navigator, 'userAgent', () => ua)
      if (screen.orientation) def(screen.orientation, 'type', () => st.orient)
      if (s.standalone === 'navigator') def(navigator, 'standalone', () => true)
      if (s.standalone === 'media') {
        const mm = window.matchMedia.bind(window)
        window.matchMedia = (q: string) =>
          q.includes('display-mode: standalone')
            ? ({ matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as MediaQueryList)
            : mm(q)
      }
      new MutationObserver((recs) => {
        for (const r of recs) {
          const el = r.target as Element
          if (el.localName !== 'meta' || el.getAttribute('name') !== 'viewport') continue
          const c = el.getAttribute('content') ?? ''
          st.metas.push(c)
          if (!s.recoverOn || !c.includes(s.recoverOn) || ++st.matches < (s.recoverNth ?? 1)) continue
          const shrunk = st.inner
          st.inner = [st.inner[0], st.outer[1]]
          if (s.bounceAfter) setTimeout(() => (st.inner = shrunk), s.bounceAfter)
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['content'] })
      try {
        sessionStorage.setItem('__loads', String(Number(sessionStorage.getItem('__loads') || 0) + 1))
        localStorage.setItem('minbox.debug.viewportLog', '1')
        if (s.reload) localStorage.setItem('minbox.fix.duoBandReload', '1')
        if (s.fix === false) localStorage.setItem('minbox.fix.duoBand', '0')
        if (s.stage && sessionStorage.getItem('__loads') === '1') localStorage.setItem('minbox.fix.duoBandStage', s.stage)
      } catch {
        // about:blank
      }
    },
    { s, ua: IOS_UA },
  )
}

const ORIGINAL = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content'
const NO_FIT = ORIGINAL.replace(', viewport-fit=cover', '')
const BAND: Pick<Stub, 'inner' | 'outer'> = { inner: [867, 587], outer: [951, 669] }
const ALL_TRIES = ['duofix:try-meta-fit', 'duofix:try-meta-scale', 'duofix:try-meta-widget', 'duofix:try-meta-fit-twice', 'duofix:try-meta-height', 'duofix:try-scroll']

const state = (page: Page) =>
  page.evaluate(() => ({
    metas: (window as unknown as { __duo: { metas: string[] } }).__duo.metas,
    meta: document.querySelector('meta[name="viewport"]')!.getAttribute('content'),
    loads: sessionStorage.getItem('__loads'),
    htmlHeight: document.documentElement.style.height,
    scrollY: window.scrollY,
    stage: localStorage.getItem('minbox.fix.duoBandStage'),
  }))

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 867, height: 587 })
})

test('The band in landscape: every stage runs, the meta is restored exactly, no reload with the switch off; a backoff retries it', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  expect(await page.evaluate(() => document.querySelector('meta[name="viewport"]')!.getAttribute('content'))).toBe(ORIGINAL)

  await expect.poll(() => events(minbox.dataDir), { timeout: 15000 }).toContain('duofix:result')
  expect(firstRound(minbox.dataDir)).toEqual(['duofix:detect', ...ALL_TRIES, 'duofix:result'])
  const recs = duoRecords(minbox.dataDir)
  expect(recs[0].data).toMatchObject({ band: 82, outer: [951, 669], inner: [867, 587], standalone: true, round: 1, orientType: 'landscape-primary', orientMismatch: false })
  expect(['load', 'pageshow', 'focus']).toContain(recs[0].data.trigger) // pageshow follows the load at once
  expect(typeof recs[0].data.vvH).toBe('number')
  expect(typeof recs[0].data.sinceTrigger).toBe('number')
  expect(recs.find((r) => r.event === 'duofix:result')!.data).toMatchObject({ ok: false, reload: 'off', band: 82, round: 1, stage: 'scroll', bounced: false, next: 1000 })
  expect(typeof recs.find((r) => r.event === 'duofix:result')!.data.elapsed).toBe('number')

  const s = await state(page)
  expect(s.metas.slice(0, 12)).toEqual([
    NO_FIT,
    ORIGINAL,
    ORIGINAL.replace('initial-scale=1', 'initial-scale=0.99'),
    ORIGINAL,
    ORIGINAL.replace(', interactive-widget=resizes-content', ''),
    ORIGINAL,
    NO_FIT,
    ORIGINAL,
    NO_FIT,
    ORIGINAL,
    `${ORIGINAL}, height=device-height`,
    ORIGINAL,
  ])
  expect(s.loads).toBe('1')
  expect(s.htmlHeight).toBe('')
  expect(s.scrollY).toBe(0)
  expect(s.stage).toBeNull()

  // Without any event, the next round comes after the backoff, and the meta is put back again.
  await expect.poll(() => duoRecords(minbox.dataDir).filter((r) => r.event === 'duofix:detect').map((r) => r.data.round), { timeout: 15000 }).toEqual([1, 2])
  expect(duoRecords(minbox.dataDir).filter((r) => r.event === 'duofix:detect')[1].data).toMatchObject({ trigger: 'backoff', round: 2 })
  await expect.poll(async () => (await state(page)).metas.length, { timeout: 10000 }).toBeGreaterThanOrEqual(24)
  await expect.poll(async () => (await state(page)).meta).toBe(ORIGINAL)
  expect((await state(page)).loads).toBe('1')
})

test('The run stops at the first stage that removes the band and remembers it (display-mode: standalone)', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'media', recoverOn: 'height=device-height' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect.poll(() => events(minbox.dataDir), { timeout: 15000 }).toContain('duofix:result')
  expect(events(minbox.dataDir)).toEqual(['duofix:detect', ...ALL_TRIES.slice(0, 5), 'duofix:result'])
  expect(duoRecords(minbox.dataDir).at(-1)!.data).toMatchObject({ ok: true, stage: 'meta-height', band: 0, round: 1, bounced: false })
  const s = await state(page)
  expect(s.metas).toHaveLength(12)
  expect(s.meta).toBe(ORIGINAL)
  expect(s.stage).toBe('meta-height')
})

test('A failed round is retried by itself, without any event, and the next round can win', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator', recoverOn: 'height=device-height', recoverNth: 2 })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect.poll(() => duoRecords(minbox.dataDir).filter((r) => r.event === 'duofix:result' && r.data.ok === true).length, { timeout: 20000 }).toBe(1)
  const results = duoRecords(minbox.dataDir).filter((r) => r.event === 'duofix:result')
  expect(results.map((r) => r.data.ok)).toEqual([false, true])
  expect(results[1].data).toMatchObject({ stage: 'meta-height', round: 2 })
  expect(duoRecords(minbox.dataDir).filter((r) => r.event === 'duofix:detect').map((r) => r.data.trigger)[1]).toBe('backoff')
  expect(results[0].data).toMatchObject({ round: 1, next: 1000 })
  expect((await state(page)).stage).toBe('meta-height')
  expect((await state(page)).meta).toBe(ORIGINAL)
})

test('The stage that last worked is tried first', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator', stage: 'scroll' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect.poll(() => events(minbox.dataDir), { timeout: 15000 }).toContain('duofix:result')
  expect(firstRound(minbox.dataDir)).toEqual(['duofix:detect', 'duofix:try-scroll', ...ALL_TRIES.slice(0, 5), 'duofix:result'])
  // A failed round does not forget it.
  expect((await state(page)).stage).toBe('scroll')
})

test('A band that comes back right after a stage counts as a miss and the round goes on', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator', recoverOn: 'height=device-height', bounceAfter: 600 })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect.poll(() => events(minbox.dataDir), { timeout: 15000 }).toContain('duofix:result')
  expect(firstRound(minbox.dataDir)).toEqual(['duofix:detect', ...ALL_TRIES.slice(0, 5), 'duofix:bounce', 'duofix:try-scroll', 'duofix:result'])
  const recs = duoRecords(minbox.dataDir)
  expect(recs.find((r) => r.event === 'duofix:bounce')!.data).toMatchObject({ stage: 'meta-height', bounced: true })
  expect(recs.find((r) => r.event === 'duofix:result')!.data).toMatchObject({ ok: false, bounced: true, stage: 'scroll' })
  expect((await state(page)).stage).toBeNull()
})

test('Mid-turn (orientation still portrait, the window already landscape) nothing starts until they agree', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator', orient: 'portrait-secondary' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await page.waitForTimeout(2500)
  expect((await state(page)).metas).toEqual([])
  expect(events(minbox.dataDir)).toEqual([])

  await page.evaluate(() => {
    ;(window as unknown as { __duo: { orient: string } }).__duo.orient = 'landscape-primary'
    window.dispatchEvent(new Event('orientationchange'))
  })
  await expect.poll(() => events(minbox.dataDir), { timeout: 10000 }).toContain('duofix:detect')
  expect(duoRecords(minbox.dataDir)[0].data).toMatchObject({ trigger: 'orientationchange', orientType: 'landscape-primary', orientMismatch: false, round: 1 })
  expect(duoRecords(minbox.dataDir)[0].data.sinceMotion as number).toBeGreaterThanOrEqual(700)
})

test('With the reload switch on, it reloads once and not again within 30 s', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator', reload: true })
  await page.goto(minbox.url)
  await expect.poll(async () => (await state(page).catch(() => null))?.loads, { timeout: 15000 }).toBe('2')
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect.poll(() => events(minbox.dataDir).filter((e) => e === 'duofix:result').length, { timeout: 15000 }).toBeGreaterThanOrEqual(1)
  expect(events(minbox.dataDir)).toContain('duofix:try-reload')
  expect(duoRecords(minbox.dataDir).find((r) => r.event === 'duofix:result')!.data).toMatchObject({ ok: false, reload: 'recent' })
  await page.waitForTimeout(1000)
  const s = await state(page)
  expect(s.loads).toBe('2')
  await expect.poll(async () => (await state(page)).meta).toBe(ORIGINAL)
})

test('Nothing happens in portrait, in a browser (not standalone), or with the fix switched off', async ({ page, minbox }) => {
  // Portrait: outer - inner is 82 there too, which is normal.
  await stub(page, { inner: [669, 869], outer: [669, 951], standalone: 'navigator' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
  await page.waitForTimeout(1500)
  expect((await state(page)).metas).toEqual([])

  for (const s of [
    { ...BAND, standalone: 'none' as const, reload: true },
    { ...BAND, standalone: 'navigator' as const, fix: false, reload: true },
  ]) {
    const p = await page.context().newPage()
    await p.setViewportSize({ width: 867, height: 587 })
    await stub(p, s)
    await p.goto(minbox.url)
    await expect(p.getByTestId('v3-app')).toBeVisible()
    await p.evaluate(() => {
      window.dispatchEvent(new Event('resize'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await p.waitForTimeout(2500)
    const st = await state(p)
    expect(st.metas).toEqual([])
    expect(st.loads).toBe('1')
    await p.close()
  }
  await page.waitForTimeout(2500) // the log's 2 s flush
  expect(events(minbox.dataDir)).toEqual([])
})

test('Settings › About: the fix is on and its reload off by default; the switches persist', async ({ page, minbox }) => {
  await page.goto(`${minbox.url}/#v=settings&ss=about`)
  const fix = page.getByRole('switch', { name: 'iPhone Duo landscape fix (experimental)', exact: true })
  const reload = page.getByRole('switch', { name: 'iPhone Duo landscape fix: allow reload', exact: true })
  await expect(fix).toHaveAttribute('aria-checked', 'true')
  await expect(reload).toHaveAttribute('aria-checked', 'false')
  await fix.click()
  await reload.click()
  const keys = () => page.evaluate(() => [localStorage.getItem('minbox.fix.duoBand'), localStorage.getItem('minbox.fix.duoBandReload')])
  expect(await keys()).toEqual(['0', '1'])
  await page.reload()
  await expect(fix).toHaveAttribute('aria-checked', 'false')
  await expect(reload).toHaveAttribute('aria-checked', 'true')
  await fix.click()
  await reload.click()
  expect(await keys()).toEqual([null, null])
})
