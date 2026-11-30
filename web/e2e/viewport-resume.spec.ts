// The app fills the screen after the home-screen app comes back from another app or turns (an iOS
// standalone PWA resumed with a stale viewport showed a blank band at the top, the app squeezed under
// it). index.css pins body to the viewport so the document cannot scroll; lib/viewport.ts puts any
// leftover scroll back on visibilitychange, pageshow, resize, orientationchange and when the keyboard
// goes, but not while a text field has focus (iOS keeps the composer above the keyboard).
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

/** #root and the v3 app sit at 0,0 and fill the viewport. */
async function expectFills(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const box = (el: Element | null) => {
          const r = el!.getBoundingClientRect()
          return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(',')
        }
        const vp = [0, 0, window.innerWidth, window.innerHeight].join(',')
        const se = document.scrollingElement!
        return {
          root: box(document.getElementById('root')) === vp,
          app: box(document.querySelector('[data-testid="v3-app"]')) === vp,
          scroll: [window.scrollX, window.scrollY, se.scrollTop, document.body.scrollTop].join(','),
        }
      }),
    )
    .toEqual({ root: true, app: true, scroll: '0,0,0,0' })
}

/** Something taller and wider than the screen in the page (as the keyboard or a stale layout leaves). */
async function addOverflow(page: Page, width = 3000) {
  await page.evaluate((width) => {
    const d = document.createElement('div')
    d.id = 'tall'
    d.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:3000px;pointer-events:none`
    document.body.appendChild(d)
  }, width)
}

/** Hides then shows the page, as switching to another app and back does. */
async function resume(page: Page) {
  await page.evaluate(() => {
    let state: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    state = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
}

test('desktop: the document cannot scroll, so the app never moves down', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1400, height: 980 })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('position', 'fixed')
  await addOverflow(page)
  await page.evaluate(() => {
    window.scrollTo(170, 170)
    document.scrollingElement!.scrollTop = 170
  })
  await expectFills(page)
  // The bottom bar sits at the bottom, the app's content ends above it.
  const bar = await page.getByTestId('v3-app').evaluate(() => {
    const b = document.querySelector('.v-bbar')?.getBoundingClientRect()
    return b ? Math.round(b.bottom) : null
  })
  if (bar !== null) expect(bar).toBe(980)
})

test('desktop: a leftover scroll is undone on resume, on pageshow and after the screen turns', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1400, height: 980 })
  await page.goto(minbox.url)
  await expect(page.getByTestId('v3-app')).toBeVisible()
  // The home address with no agent: the Agents screen, its filter focused; out of it (no keyboard up).
  await expect(page.getByTestId('agents-filter')).toBeFocused()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // As if the platform ignored the pinned body (iOS resumed with a stale layout): unpin it and scroll.
  await page.addStyleTag({ content: 'body { position: static !important; overflow: visible !important } html { overflow: visible !important }' })
  await addOverflow(page)
  // The page did scroll (the test is not empty), and the scroll listener puts it back.
  expect(await page.evaluate(() => (window.scrollTo(0, 170), window.scrollY))).toBe(170)
  await expectFills(page)

  // Hidden, then shown again with the page scrolled: back at 0,0. (Past the checks that follow the
  // page load and the last resize first.)
  await page.waitForTimeout(1100)
  await page.evaluate(() => {
    // Scroll without the listener seeing it first: block scroll events for this one move.
    const stop = (e: Event) => e.stopImmediatePropagation()
    window.addEventListener('scroll', stop, { capture: true })
    window.scrollTo(0, 170)
    setTimeout(() => window.removeEventListener('scroll', stop, { capture: true }), 200)
  })
  await page.waitForTimeout(250)
  expect(await page.evaluate(() => window.scrollY)).toBe(170)
  await resume(page)
  await expectFills(page)

  // Turned to portrait and back (the viewport changes size twice), scrolled in between.
  await page.setViewportSize({ width: 980, height: 1400 })
  await page.evaluate(() => window.scrollTo(0, 300))
  await page.setViewportSize({ width: 1400, height: 980 })
  await expectFills(page)
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')))
  await expectFills(page)
  // A shorter viewport (the keyboard, a split screen) and back: still filled.
  await page.setViewportSize({ width: 1400, height: 600 })
  await expectFills(page)
  await page.setViewportSize({ width: 1400, height: 980 })
  await expectFills(page)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the page fills the screen after resume; a focused text field keeps its scroll until it blurs', async ({ page, minbox }) => {
    await page.goto(minbox.url)
    await expect(page.getByTestId('v3-app')).toBeVisible()
    await addOverflow(page, 100) // tall only: a wide page would make the mobile browser zoom out
    await page.evaluate(() => window.scrollTo(0, 120))
    await resume(page)
    await expectFills(page)

    // Unpinned (as if iOS panned the page for the keyboard): while a text field has focus, the scroll
    // stays where iOS put it; once the field blurs (the keyboard goes), it is undone.
    await page.addStyleTag({ content: 'body { position: static !important; overflow: visible !important } html { overflow: visible !important }' })
    await page.evaluate(() => {
      const t = document.createElement('textarea')
      t.id = 'kbd'
      t.style.cssText = 'position:absolute;left:0;top:900px;width:100px;height:40px'
      document.body.appendChild(t)
      t.focus()
      window.scrollTo(0, 200)
    })
    expect(await page.evaluate(() => window.scrollY)).toBe(200)
    await resume(page)
    await page.waitForTimeout(1200)
    expect(await page.evaluate(() => window.scrollY)).toBe(200)
    await page.evaluate(() => (document.getElementById('kbd') as HTMLTextAreaElement).blur())
    await expectFills(page)
  })
})
