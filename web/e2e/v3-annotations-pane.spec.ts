// The file viewer's Annotations pane can be hidden from the viewer's header, so the file gets the
// full width: the choice is kept in this browser (it survives a reload), a count on the button keeps
// the hidden comments in sight, and showing the pane again shows them as they were.
import { test, expect, expectTerminal, typeInTerminal } from './fixtures'
import { startAgent } from './v3'

test('the Annotations pane hides and shows from the header; the choice survives a reload; the comments stay', async ({ page, minbox }) => {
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
  await expect(pane).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle).toHaveAttribute('title', /Hide the Annotations pane/)

  // A comment on an element of the page.
  await viewer.getByRole('button', { name: 'Annotate' }).click()
  await page.frameLocator('[data-testid="html-view"]').locator('#t').click()
  await page.getByTestId('annotation-input').fill('Make the heading bigger.')
  await page.getByTestId('annotation-save').click()
  await expect(pane.getByTestId('annotation')).toHaveCount(1)
  await expect(pane.getByTestId('annotation')).toContainText('Make the heading bigger.')

  // Hide: the pane is gone, the page is wider, the button shows the count.
  const before = (await frame.boundingBox())!.width
  await toggle.click()
  await expect(pane).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle).toHaveAttribute('title', /Show the Annotations pane/)
  await expect(viewer.getByTestId('annotations-pane-count')).toHaveText('1')
  await expect.poll(async () => (await frame.boundingBox())!.width).toBeGreaterThan(before + 250)

  // A reload keeps it hidden.
  await page.reload()
  await expect(viewer).toHaveAttribute('data-type', 'html')
  await expect(frame).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(pane).toBeHidden()
  await expect(viewer.getByTestId('annotations-pane-count')).toHaveText('1')

  // Show it again: the comment is as it was.
  await toggle.click()
  await expect(pane).toBeVisible()
  await expect(viewer.getByTestId('annotations-pane-count')).toHaveCount(0)
  await expect(pane.getByTestId('annotation')).toHaveCount(1)
  await expect(pane.getByTestId('annotation')).toContainText('Make the heading bigger.')
  await expect(pane.getByTestId('annotation')).toContainText('h1: Mock page')
})
