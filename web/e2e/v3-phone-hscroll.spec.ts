// On a phone the message history scrolls up and down only (owner, 2026-12-01: "swiping the chat's
// history also pans it sideways"). Wide content (a long URL, a long `inline code` token, a code block
// with a long line, a wide table, a wide image, an attachment card, a diagram, a live HTML page)
// wraps or scrolls inside its own box; the history and the page never get wider than the screen.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import type { Minbox } from './fixtures'
import { agentReply, asAgent, say, startAgent, type Agent } from './v3'

// A w×h PNG (one colour).
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (b: Buffer) => {
    let c = 0xffffffff
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x88)])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const LONG_URL = 'https://example.com/' + 'a1b2c3d4e5'.repeat(28) // 300 characters, no break opportunity
const LONG_CODE = 'MINBOX_' + 'VERY_LONG_IDENTIFIER_'.repeat(8)
const LONG_LINE = 'const x = ' + '"' + 'y'.repeat(190) + '"'
const TABLE = [
  '| ' + Array.from({ length: 10 }, (_, i) => `column_heading_${i}`).join(' | ') + ' |',
  '|' + ' --- |'.repeat(10),
  '| ' + Array.from({ length: 10 }, (_, i) => `value_number_${i}`).join(' | ') + ' |',
].join('\n')
const MERMAID = '```mermaid\ngraph LR\n' + Array.from({ length: 9 }, (_, i) => `  N${i}[step number ${i}] --> N${i + 1}[step number ${i + 1}]`).join('\n') + '\n```'
const HTML = '```html\n<div style="width:900px;height:60px;background:#446">a 900px wide page</div>\n```'

/** Seeds the agent's stream with every kind of wide content (the agent sends it, as its mod would). */
async function seed(m: Minbox, a: Agent) {
  const dir = join(m.dataDir, 'proj')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'wide.png'), png(1400, 200))
  writeFileSync(join(dir, 'a-report-with-a-very-long-file-name-that-does-not-break-anywhere-at-all.md'), '# Report\n\nhello\n')
  await say(m, a, `look at ${LONG_URL} and \`${LONG_CODE}\``)
  await agentReply(m, a, /./)
  const send = (body: string, attachments?: string[]) => asAgent(m, a, 'POST', '/api/agent/messages', { body, attachments, task_status: 'working' })
  await send(`The link: ${LONG_URL}\n\nThe token: \`${LONG_CODE}\``)
  await send('The code:\n\n```js\n' + LONG_LINE + '\nshort line\n```')
  await send('The table:\n\n' + TABLE)
  await send('The picture: ![wide](wide.png)\n\nand the files:', ['wide.png', 'a-report-with-a-very-long-file-name-that-does-not-break-anywhere-at-all.md'])
  await send('The diagram:\n\n' + MERMAID)
  await send('The page:\n\n' + HTML)
}

/** Every element in the history wider than the history (or reaching past its right edge), skipping
 *  what sits inside a box that scrolls sideways on its own. */
async function overflowing(page: Page, scroller: string) {
  return page.evaluate((sel) => {
    const sc = document.querySelector(sel) as HTMLElement
    const right = sc.getBoundingClientRect().right
    const out: string[] = []
    const scrollsX = (el: Element | null): boolean => {
      for (let e = el; e && e !== sc; e = e.parentElement) {
        const ox = getComputedStyle(e).overflowX
        if ((ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') && e !== el) return true
      }
      return false
    }
    for (const el of Array.from(sc.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect()
      if (r.width === 0) continue
      if (r.right > right + 1 && !scrollsX(el)) {
        const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '')
        const tid = el.getAttribute('data-testid')
        out.push(`${name}${tid ? `[data-testid=${tid}]` : ''} w=${Math.round(r.width)} right=${Math.round(r.right)}`)
      }
    }
    return { scrollWidth: sc.scrollWidth, clientWidth: sc.clientWidth, doc: document.documentElement.scrollWidth, vw: window.innerWidth, out: out.slice(0, 30) }
  }, scroller)
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 360, height: 780 },
]) {
  test.describe(`phone ${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp, hasTouch: true, isMobile: true })

    test('the message history never scrolls sideways; wide blocks scroll inside their own box', async ({ page, minbox }) => {
      test.setTimeout(90_000)
      const a = await startAgent(minbox, 'api')
      await seed(minbox, a)
      await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
      const view = page.getByTestId('stream-view')
      await expect(view).toBeVisible()
      await expect(view.locator('table')).toHaveCount(1)
      await expect(view.locator('[data-testid="attachment-card"]').first()).toBeVisible()
      await expect(view.locator('svg').filter({ hasText: 'step number 9' })).toHaveCount(1, { timeout: 15_000 })
      await page.waitForTimeout(500)
      const sel = '[data-testid="stream-view"] .v-scroll'
      const m = await overflowing(page, sel)
      if (m.out.length) console.log(`overflow at ${vp.width}:\n` + m.out.join('\n'))
      expect(m.out).toEqual([])
      expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth)
      expect(m.doc).toBeLessThanOrEqual(m.vw)

      // The history is locked to vertical; the wide blocks keep their own sideways scroll.
      const st = await page.locator(sel).evaluate((el) => {
        const s = getComputedStyle(el)
        return { ox: s.overflowX, ta: s.touchAction, ob: s.overscrollBehaviorX }
      })
      expect(['hidden', 'clip']).toContain(st.ox)
      expect(st.ta).toBe('pan-y')
      expect(st.ob).toBe('none')
      for (const block of [view.locator('.md pre').first(), view.locator('.md table').first()]) {
        const b = await block.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth, ox: getComputedStyle(el).overflowX, ta: getComputedStyle(el).touchAction }))
        expect(b.sw).toBeGreaterThan(b.cw)
        expect(b.ox).toBe('auto')
        expect(b.ta).not.toBe('pan-y')
      }
      // The wide image fits the bubble.
      const img = await view.locator('.md img').first().evaluate((el) => ({ w: el.getBoundingClientRect().width, vw: window.innerWidth }))
      expect(img.w).toBeLessThan(img.vw)
      // A sideways swipe on the history moves nothing.
      await page.locator(sel).evaluate((el) => el.scrollBy(200, 0))
      expect(await page.locator(sel).evaluate((el) => el.scrollLeft)).toBe(0)

      if (vp.width === 375 && process.env.HSCROLL_SHOTS) {
        await page.locator(sel).evaluate((el) => (el.scrollTop = el.scrollHeight))
        await page.screenshot({ path: join(process.env.HSCROLL_SHOTS, 'phone-375x812.png') })
        await page.locator(sel).evaluate((el) => (el.scrollTop = el.scrollHeight / 3))
        await page.screenshot({ path: join(process.env.HSCROLL_SHOTS, 'phone-375x812-mid.png') })
        await view.locator('.md pre').first().evaluate((el) => el.scrollIntoView({ block: 'start' }))
        await page.screenshot({ path: join(process.env.HSCROLL_SHOTS, 'phone-375x812-code-table.png') })
      }
    })
  })
}

test('desktop: the same history keeps its layout (no sideways scroll, code blocks scroll inside)', async ({ page, minbox }) => {
  test.setTimeout(90_000)
  const a = await startAgent(minbox, 'api')
  await seed(minbox, a)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const view = page.getByTestId('stream-view')
  await expect(view.locator('table')).toHaveCount(1)
  const m = await overflowing(page, '[data-testid="stream-view"] .v-scroll')
  expect(m.out).toEqual([])
  expect(m.scrollWidth).toBeLessThanOrEqual(m.clientWidth)
  // The rows keep the width of the column; the code block scrolls inside it.
  const col = await page.locator('[data-testid="stream-view"] .v-scroll').evaluate((el) => el.clientWidth)
  const row = await view.getByTestId('v3-message').last().evaluate((el) => el.getBoundingClientRect().width)
  expect(Math.abs(row - col)).toBeLessThan(2)
  const pre = await view.locator('.md pre').first().evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(pre.sw).toBeGreaterThan(pre.cw)
})
