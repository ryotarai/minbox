// The agent's files float over the content from the right by default (the layout stays as it is), as
// the terminal and the shell do (v3-terminal-float.spec, v3-shell-float.spec), and hide again when the
// person presses or focuses outside them; hidden, the tree stays as it was. The pin in the Files header
// docks them as a pane, kept in this browser (minbox:files-pane-mode). One float shows at a time.
import type { Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Minbox } from './fixtures'
import { startAgent } from './v3'

test.use({ filesPaneMode: 'float' })

const box = async (page: Page, id: string) => (await page.getByTestId(id).boundingBox())!
const focusIn = (page: Page, id: string) => page.evaluate((id) => !!document.activeElement?.closest(`[data-testid="${id}"]`), id)
/** A press on the messages, left of the float (it covers the stream's right part). */
const clickOutside = (page: Page) => page.getByTestId('stream-view').locator('.v-scroll').click({ position: { x: 40, y: 120 } })
const row = (page: Page, p: string) => page.getByTestId('files-float').getByTestId('files-tree').locator(`[data-item-path="${p}"]`)

async function openAgent(page: Page, m: Minbox) {
  const dir = join(m.dataDir, 'fproj')
  mkdirSync(join(dir, 'src'), { recursive: true })
  writeFileSync(join(dir, 'readme.md'), '# hello\n')
  writeFileSync(join(dir, 'src', 'main.go'), 'package main\n\nfunc main() {}\n')
  const a = await startAgent(m, 'alpha', 'fproj')
  await page.goto(`${m.url}/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('composer-text')).toBeVisible()
  return a
}

test('the files float over the content, hide on a press or focus outside, and keep their tree', async ({ page, minbox }) => {
  await openAgent(page, minbox)
  const toggle = page.getByTestId('files-toggle')
  const float = page.getByTestId('files-float')
  const before = await box(page, 'stream-view')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')

  // The header button: floating, over the content (no pane docked, the stream keeps its width).
  await toggle.click()
  await expect(float).toBeVisible()
  await expect(float).toHaveAttribute('data-open', 'true')
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('side-files')).toHaveCount(0)
  expect(await page.getByTestId('v3-app').getAttribute('data-panes')).not.toContain('files')
  expect(Math.abs((await box(page, 'stream-view')).width - before.width)).toBeLessThan(2)
  await expect(float.getByTestId('files-mode')).toHaveAttribute('data-mode', 'float')
  // At the right edge, under the header (whose buttons stay in reach).
  const vp = page.viewportSize()!
  await expect.poll(async () => Math.abs((await box(page, 'files-float')).x + (await box(page, 'files-float')).width - vp.width)).toBeLessThan(2)
  expect((await box(page, 'files-float')).y).toBeGreaterThanOrEqual((await toggle.boundingBox())!.y + 10)
  await expect.poll(() => focusIn(page, 'files-float')).toBe(true)

  // Presses inside (a folder, a file, the viewer) keep it; the file opens in it.
  await row(page, 'src/').click()
  await row(page, 'src/main.go').click()
  await expect(float.getByTestId('file-viewer')).toHaveAttribute('data-path', 'src/main.go')
  await float.getByTestId('file-viewer-code').click()
  await page.waitForTimeout(300)
  await expect(float).toBeVisible()
  // Its full screen covers the whole window (the sidebar and the header too), and Esc brings it back.
  await float.getByTestId('file-viewer-fullscreen').click()
  await expect(float.getByTestId('file-viewer')).toHaveAttribute('data-full', 'true')
  await expect
    .poll(() => page.evaluate(() => [document.elementFromPoint(5, 5), document.elementFromPoint(innerWidth / 2, innerHeight - 5)].every((el) => !!el?.closest('[data-testid="file-viewer"]'))))
    .toBe(true)
  await page.keyboard.press('Escape')
  await expect(float.getByTestId('file-viewer')).not.toHaveAttribute('data-full', 'true')
  await expect(float).toBeVisible()

  // A press outside hides it; shown again, the same tree and file.
  await clickOutside(page)
  await expect(float).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(float).toBeVisible()
  await expect(float.getByTestId('file-viewer')).toHaveAttribute('data-path', 'src/main.go')
  // The header button toggles it.
  await toggle.click()
  await expect(float).toBeHidden()

  // Focus moving outside (the reply box) hides it too.
  await toggle.click()
  await expect(float).toBeVisible()
  await page.getByTestId('composer-text').focus()
  await expect(float).toBeHidden()

  // The palette's command shows it.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('palette-input').fill('show files')
  await page.getByTestId('palette-item').filter({ hasText: 'Show files' }).first().click()
  await expect(float).toBeVisible()

  // Its @ puts the path into the reply box and focuses it: the float goes, the mention is there.
  await float.getByTestId('file-viewer-mention').click()
  await expect(page.getByTestId('composer-text')).toHaveValue(/@src\/main\.go $/)
  await expect(page.getByTestId('composer-text')).toBeFocused()
  await expect(float).toBeHidden()

  // Its × hides it.
  await toggle.click()
  await expect(float).toBeVisible()
  await float.getByTestId('files-close').click()
  await expect(float).toBeHidden()
})

test('the pin docks the files as a pane (kept across a reload) and floats them again', async ({ page, minbox }) => {
  await openAgent(page, minbox)
  const toggle = page.getByTestId('files-toggle')
  await toggle.click()
  await expect(page.getByTestId('files-float')).toBeVisible()
  await page.getByTestId('files-mode').click()

  // Docked: a pane beside the stream, as before, and a press outside leaves it.
  await expect(page.getByTestId('side-files')).toBeVisible()
  await expect(page.getByTestId('files-float')).toHaveCount(0)
  await expect(page.getByTestId('v3-app')).toHaveAttribute('data-panes', /files/)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('files-mode')).toHaveAttribute('data-mode', 'pane')
  expect(await page.evaluate(() => localStorage.getItem('minbox:files-pane-mode'))).toBe('pane')
  await clickOutside(page)
  await expect(page.getByTestId('side-files')).toBeVisible()

  // Kept across a reload: still a pane, still open; its button hides and shows it as a pane.
  await page.reload()
  await expect(page.getByTestId('side-files')).toBeVisible()
  await toggle.click()
  await expect(page.getByTestId('side-files')).toHaveCount(0)
  await toggle.click()
  await expect(page.getByTestId('side-files')).toBeVisible()
  await expect(page.getByTestId('files-float')).toHaveCount(0)

  // The same button floats it again: open, over the content; kept across a reload too.
  await page.getByTestId('files-mode').click()
  await expect(page.getByTestId('side-files')).toHaveCount(0)
  await expect(page.getByTestId('files-float')).toBeVisible()
  await expect(page.getByTestId('files-mode')).toHaveAttribute('data-mode', 'float')
  expect(await page.evaluate(() => localStorage.getItem('minbox:files-pane-mode'))).toBe('float')
  await page.reload()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await expect(page.getByTestId('side-files')).toHaveCount(0)
  await toggle.click()
  await expect(page.getByTestId('files-float')).toBeVisible()
})

test.describe('with the agent terminal floating too', () => {
  test.use({ agentTerminalMode: 'float' })

  test('one float at a time: the files and the terminal take turns, both kept', async ({ page, minbox }) => {
    await openAgent(page, minbox)
    const termFloat = page.getByTestId('terminal-float')
    const filesFloat = page.getByTestId('files-float')
    await page.getByTestId('terminal-toggle').click()
    await expect(termFloat).toBeVisible()

    // The files' button: the files slide in, the terminal goes (still there, hidden).
    await page.getByTestId('files-toggle').click()
    await expect(filesFloat).toBeVisible()
    await expect(termFloat).toBeHidden()
    await expect(termFloat).toHaveCount(1)
    await expect(page.getByTestId('terminal-toggle')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('files-toggle')).toHaveAttribute('aria-pressed', 'true')

    // The terminal's button: the other way.
    await page.getByTestId('terminal-toggle').click()
    await expect(termFloat).toBeVisible()
    await expect(filesFloat).toBeHidden()
    await expect(filesFloat).toHaveCount(1)
    await expect(page.getByTestId('files-toggle')).toHaveAttribute('aria-pressed', 'false')

    // The shell's too.
    await page.getByTestId('files-toggle').click()
    await expect(filesFloat).toBeVisible()
    await page.getByTestId('shell-toggle').click()
    await expect(page.getByTestId('shell-float')).toBeVisible()
    await expect(filesFloat).toBeHidden()
  })
})
