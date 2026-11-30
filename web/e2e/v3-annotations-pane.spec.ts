// The file viewer's Annotations float over the file from a button in the viewer's header (desktop and
// tablet): closed when a file opens, so the file has the pane's whole width; the button carries the
// count; Esc, the button again or a press outside closes them; saving a comment opens them to show it.
import { test, expect, expectTerminal, typeInTerminal } from './fixtures'
import { startAgent } from './v3'

test('the Annotations are closed at first, float over the file from the header button, and close on Esc or a press outside', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 1600, height: 1000 })
  const a = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('composer-text')).toBeVisible()
  await typeInTerminal(page, 'kinds')
  await expectTerminal(page, /sent kinds in thr_\w+ 8/)
  await page.getByTestId('terminal-close').click()

  await page.getByRole('button', { name: /(Open|View) page\.html/ }).click()
  const viewer = page.getByTestId('attachment-viewer')
  await expect(viewer).toHaveAttribute('data-type', 'html')
  const frame = viewer.getByTestId('html-view')
  await expect(frame).toBeVisible()
  const pane = viewer.getByTestId('annotations-pane')
  const toggle = viewer.getByTestId('annotations-pane-toggle')
  // Closed at first: the page has the viewer's whole width.
  await expect(pane).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(viewer.getByTestId('annotations-pane-count')).toHaveCount(0)
  const body = (await viewer.getByTestId('attachment-body').boundingBox())!
  const v = (await viewer.boundingBox())!
  expect(body.width).toBeGreaterThan(v.width - 4)

  // The button opens them over the file (they take no width from it).
  await toggle.click()
  await expect(pane).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  expect((await viewer.getByTestId('attachment-body').boundingBox())!.width).toBeGreaterThan(v.width - 4)
  const p = (await pane.boundingBox())!
  expect(p.x + p.width).toBeLessThanOrEqual(v.x + v.width)
  await expect(pane).toContainText('Select text, a line, a part or a moment')
  // Esc closes them (the file stays open).
  await page.keyboard.press('Escape')
  await expect(pane).toBeHidden()
  await expect(viewer).toBeVisible()

  // A comment on an element of the page: saving it opens them, with the comment; the button counts it.
  await viewer.getByRole('button', { name: 'Annotate' }).click()
  await page.frameLocator('[data-testid="html-view"]').locator('#t').click()
  await page.getByTestId('annotation-input').fill('Make the heading bigger.')
  await page.getByTestId('annotation-save').click()
  await expect(pane).toBeVisible()
  await expect(pane.getByTestId('annotation')).toHaveCount(1)
  await expect(pane.getByTestId('annotation')).toContainText('Make the heading bigger.')
  await expect(pane.getByTestId('annotation')).toContainText('h1: Mock page')
  await expect(viewer.getByTestId('annotations-pane-count')).toHaveText('1')

  if (process.env.MINBOX_SHOTS) await page.screenshot({ path: `${process.env.MINBOX_SHOTS}/annotations.png` })
  // A press outside them closes them; the button brings them back as they were.
  await viewer.getByTestId('viewer-file-name').click()
  await expect(pane).toBeHidden()
  await expect(viewer.getByTestId('annotations-pane-count')).toHaveText('1')
  await toggle.click()
  await expect(pane).toBeVisible()
  await expect(pane.getByTestId('annotation')).toContainText('Make the heading bigger.')
  await toggle.click()
  await expect(pane).toBeHidden()
})
