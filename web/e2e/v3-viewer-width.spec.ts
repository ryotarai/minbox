// A file opens as a pane at the right edge, beside the conversation (desktop and tablet): the
// conversation stays usable, the pane's edge drags (the width is kept), Full screen covers the window
// and Esc brings the pane back, × closes it. A Markdown file fills the pane's width (owner decision,
// 2026-12-01: no reading-measure cap by default), and the header shows just the file: no "Terminal"
// tab (the terminal stays on the agent's own terminal button and pane).
import { test, expect, expectTerminal, typeInTerminal } from './fixtures'
import { startAgent } from './v3'

const SHOTS = process.env.MINBOX_SHOTS

test('a file opens as a right pane beside the conversation; Markdown fills it; Full screen; no Terminal tab', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 2400, height: 1100 })
  const a = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('composer-text')).toBeVisible()
  await typeInTerminal(page, 'attach')
  await expectTerminal(page, /sent attach in thr_\w+/)
  await page.getByTestId('terminal-close').click()

  await page.getByRole('button', { name: /(Open|View) plan\.md/ }).first().click()
  const pane = page.getByTestId('file-pane')
  const viewer = pane.getByTestId('attachment-viewer')
  await expect(viewer).toHaveAttribute('data-type', 'markdown')
  const doc = viewer.getByTestId('doc')
  await expect(doc).toContainText('Archive plan')
  await expect(page.getByTestId('attachment-overlay')).toHaveCount(0)

  // A pane at the right edge, the conversation beside it, still usable.
  const pb = (await pane.boundingBox())!
  expect(pb.x + pb.width).toBeGreaterThan(2400 - 2)
  expect(pb.width).toBeGreaterThan(600)
  expect(pb.width).toBeLessThan(2400 - 600)
  const composer = page.getByTestId('composer-text')
  await expect(composer).toBeVisible()
  const cb = (await composer.boundingBox())!
  expect(cb.x + cb.width).toBeLessThanOrEqual(pb.x)
  await composer.fill('typed beside the file')
  await expect(composer).toHaveValue('typed beside the file')
  await expect(pane).toBeVisible()

  // The header: the file's name, no Terminal tab.
  await expect(viewer.getByTestId('viewer-file-name')).toHaveText('plan.md')
  await expect(viewer.getByTestId('tab-terminal')).toHaveCount(0)
  await expect(viewer.getByRole('tab', { name: 'Terminal' })).toHaveCount(0)

  // The rendered Markdown is as wide as the body's content box (its width minus its padding).
  const body = viewer.getByTestId('attachment-body')
  const inner = await body.evaluate((el) => {
    const cs = getComputedStyle(el)
    return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
  })
  expect(inner).toBeGreaterThan(500)
  const w = await doc.evaluate((el) => (el as HTMLElement).offsetWidth)
  expect(Math.abs(w - inner)).toBeLessThan(4)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/pane.png` })

  // The edge drags: wider, and the width is kept across a reload.
  const rz = (await page.getByTestId('file-resizer').boundingBox())!
  await page.mouse.move(rz.x + rz.width / 2, rz.y + 300)
  await page.mouse.down()
  await page.mouse.move(rz.x + rz.width / 2 - 200, rz.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await pane.boundingBox())!.width).toBeGreaterThan(pb.width + 150)
  const dragged = (await pane.boundingBox())!.width
  const wide = await doc.evaluate((el) => (el as HTMLElement).offsetWidth)
  expect(wide).toBeGreaterThan(w + 150)
  await page.reload()
  await expect(page.getByTestId('file-pane').getByTestId('doc')).toContainText('Archive plan')
  await expect.poll(async () => Math.round((await page.getByTestId('file-pane').boundingBox())!.width)).toBe(Math.round(dragged))

  // Full screen covers the window; Esc brings the pane back.
  await viewer.getByTestId('fullscreen').click()
  await expect(viewer.getByTestId('fullscreen')).toContainText('Exit full screen')
  await expect.poll(async () => (await viewer.boundingBox())!.width).toBeGreaterThan(2400 - 2)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/fullscreen.png` })
  await page.keyboard.press('Escape')
  await expect(viewer.getByTestId('fullscreen')).toContainText('Full screen')
  await expect.poll(async () => Math.round((await viewer.boundingBox())!.width)).toBeLessThan(2400 - 600)

  // × closes the pane: the conversation has the room again; the terminal is still on its own button.
  await viewer.getByTestId('close-file').click()
  await expect(pane).toHaveCount(0)
  await expect(page.getByTestId('file-resizer')).toHaveCount(0)
  await expectTerminal(page, /sent attach in thr_\w+/)
})

test('phone: a file still opens full screen (no room for a pane)', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1400, height: 900 })
  const a = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('composer-text')).toBeVisible()
  await typeInTerminal(page, 'attach')
  await expectTerminal(page, /sent attach in thr_\w+/)
  await page.getByTestId('terminal-close').click()
  await page.getByRole('button', { name: /(Open|View) plan\.md/ }).first().click()
  await expect(page.getByTestId('file-pane')).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  const overlay = page.getByTestId('attachment-overlay')
  await expect(overlay).toBeVisible()
  await expect(page.getByTestId('file-pane')).toHaveCount(0)
  const viewer = overlay.getByTestId('attachment-viewer')
  await expect(viewer.getByTestId('doc')).toContainText('Archive plan')
  await expect(viewer.getByTestId('phone-viewer-header')).toBeVisible()
  const b = (await viewer.boundingBox())!
  expect(b.x).toBeLessThanOrEqual(1)
  expect(b.width).toBeGreaterThanOrEqual(388)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phone.png` })
  await viewer.getByTestId('close-file').click()
  await expect(overlay).toHaveCount(0)
})
