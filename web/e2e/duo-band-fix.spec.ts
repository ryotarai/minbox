// The iPhone Duo landscape fix (lib/duoBandFix.ts, Settings › About): in the home-screen app in
// landscape, iOS can leave the web view 82 px shorter than the window after a resume or a turn
// (outer 951x669, inner 867x587), a blank band the page cannot paint. The fix notices
// outerHeight - innerHeight >= 60 in landscape and tries to make iOS lay the web view out again: the
// viewport meta nudged twice (always restored to the exact original), a 1 px scroll, and a reload only
// with its own switch on. Here window's sizes, the user agent and standalone are stubbed; the steps are
// read from the viewport log the server writes.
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

const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

type Stub = {
  inner: [number, number]
  outer: [number, number]
  standalone: 'navigator' | 'media' | 'none'
  /** The web view comes back to full size when the viewport meta is set to content matching this. */
  recoverOn?: string
  reload?: boolean
  fix?: boolean
}

async function stub(page: Page, s: Stub) {
  await page.addInitScript(
    ({ s, ua }) => {
      const st = { inner: s.inner, outer: s.outer, metas: [] as string[] }
      ;(window as unknown as { __duo: typeof st }).__duo = st
      const def = (o: object, k: string, get: () => unknown) => Object.defineProperty(o, k, { configurable: true, get })
      def(window, 'innerWidth', () => st.inner[0])
      def(window, 'innerHeight', () => st.inner[1])
      def(window, 'outerWidth', () => st.outer[0])
      def(window, 'outerHeight', () => st.outer[1])
      def(navigator, 'userAgent', () => ua)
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
          if (s.recoverOn && c.includes(s.recoverOn)) st.inner = [st.inner[0], st.outer[1]]
        }
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['content'] })
      try {
        sessionStorage.setItem('__loads', String(Number(sessionStorage.getItem('__loads') || 0) + 1))
        localStorage.setItem('minbox.debug.viewportLog', '1')
        if (s.reload) localStorage.setItem('minbox.fix.duoBandReload', '1')
        if (s.fix === false) localStorage.setItem('minbox.fix.duoBand', '0')
      } catch {
        // about:blank
      }
    },
    { s, ua: IOS_UA },
  )
}

const ORIGINAL = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover, interactive-widget=resizes-content'
const BAND: Pick<Stub, 'inner' | 'outer'> = { inner: [867, 587], outer: [951, 669] }

const state = (page: Page) =>
  page.evaluate(() => ({
    metas: (window as unknown as { __duo: { metas: string[] } }).__duo.metas,
    meta: document.querySelector('meta[name="viewport"]')!.getAttribute('content'),
    loads: sessionStorage.getItem('__loads'),
    htmlHeight: document.documentElement.style.height,
    scrollY: window.scrollY,
  }))

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 867, height: 587 })
})

test('The band in landscape: every stage runs, the meta is restored exactly, no reload with the switch off', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  expect(await page.evaluate(() => document.querySelector('meta[name="viewport"]')!.getAttribute('content'))).toBe(ORIGINAL)

  await expect.poll(() => events(minbox.dataDir), { timeout: 15000 }).toContain('duofix:result')
  expect(events(minbox.dataDir)).toEqual(['duofix:detect', 'duofix:try-meta-fit', 'duofix:try-meta-height', 'duofix:try-scroll', 'duofix:result'])
  const recs = duoRecords(minbox.dataDir)
  expect(recs[0].data).toMatchObject({ band: 82, outer: [951, 669], inner: [867, 587], standalone: true })
  expect(recs.at(-1)!.data).toMatchObject({ ok: false, reload: 'off', band: 82 })

  const s = await state(page)
  expect(s.metas).toEqual([
    ORIGINAL.replace(', viewport-fit=cover', ''),
    ORIGINAL,
    `${ORIGINAL}, height=device-height`,
    ORIGINAL,
  ])
  expect(s.meta).toBe(ORIGINAL)
  expect(s.loads).toBe('1')
  expect(s.htmlHeight).toBe('')
  expect(s.scrollY).toBe(0)

  // A resize with the band still there does not start another run; a resume does.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await page.waitForTimeout(1500)
  expect((await state(page)).metas).toHaveLength(4)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(async () => (await state(page)).metas.length, { timeout: 5000 }).toBe(8)
  expect((await state(page)).meta).toBe(ORIGINAL)
  expect((await state(page)).loads).toBe('1')
})

test('The run stops at the first stage that removes the band (display-mode: standalone)', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'media', recoverOn: 'height=device-height' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect.poll(() => events(minbox.dataDir), { timeout: 15000 }).toContain('duofix:result')
  expect(events(minbox.dataDir)).toEqual(['duofix:detect', 'duofix:try-meta-fit', 'duofix:try-meta-height', 'duofix:result'])
  expect(duoRecords(minbox.dataDir).at(-1)!.data).toMatchObject({ ok: true, stage: 'meta-height', band: 0 })
  const s = await state(page)
  expect(s.metas).toHaveLength(4)
  expect(s.meta).toBe(ORIGINAL)
})

test('With the reload switch on, it reloads once and not again within 30 s', async ({ page, minbox }) => {
  await stub(page, { ...BAND, standalone: 'navigator', reload: true })
  await page.goto(minbox.url)
  await expect.poll(async () => (await state(page).catch(() => null))?.loads, { timeout: 15000 }).toBe('2')
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect.poll(() => events(minbox.dataDir).filter((e) => e === 'duofix:result').length, { timeout: 15000 }).toBe(1)
  expect(events(minbox.dataDir)).toContain('duofix:try-reload')
  expect(duoRecords(minbox.dataDir).find((r) => r.event === 'duofix:result')!.data).toMatchObject({ ok: false, reload: 'recent' })
  await page.waitForTimeout(1000)
  const s = await state(page)
  expect(s.loads).toBe('2')
  expect(s.meta).toBe(ORIGINAL)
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
    await p.waitForTimeout(1500)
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
