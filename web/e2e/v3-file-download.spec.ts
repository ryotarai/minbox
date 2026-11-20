// Download from the file viewers: the Files pane's viewer and its row menu, and the attachment
// viewer's header. Each is a same-origin <a download> to an endpoint that answers with the bytes
// as an attachment (Content-Disposition), so the browser saves the file instead of showing it.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectTerminal, test, typeInTerminal } from './fixtures'
import { startAgent } from './v3'

async function probe(page: Page, href: string) {
  return page.evaluate(async (u) => {
    const r = await fetch(u)
    return { status: r.status, disposition: r.headers.get('content-disposition') ?? '', body: await r.text() }
  }, href)
}

test('Files viewer: Download in the header and in the row menu save the file as an attachment', async ({ page, minbox }) => {
  const dir = join(minbox.dataDir, 'dlproj')
  mkdirSync(join(dir, 'docs'), { recursive: true })
  writeFileSync(join(dir, 'docs', '日本語.md'), '# こんにちは\n')
  const a = await startAgent(minbox, 'alpha', 'dlproj')
  await page.setViewportSize({ width: 1500, height: 900 })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('composer-text')).toBeVisible()
  if (!(await page.getByTestId('files-pane').isVisible())) await page.getByTestId('files-toggle').click()
  const row = (p: string) => page.getByTestId('files-tree').locator(`[data-item-path="${p}"]`)
  await row('docs/').click()
  await row('docs/日本語.md').click()
  await expect(page.getByTestId('file-viewer-code')).toContainText('こんにちは')

  const link = page.getByTestId('file-viewer-download')
  await expect(link).toBeVisible()
  await expect(link).toHaveAccessibleName('Download')
  await expect(link).toHaveAttribute('download', '日本語.md')
  const href = (await link.getAttribute('href'))!
  expect(href).toContain('download=1')
  const r = await probe(page, href)
  expect(r.status).toBe(200)
  expect(r.disposition).toMatch(/^attachment;/)
  expect(r.disposition).toContain("filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.md")
  expect(r.body).toBe('# こんにちは\n')

  // A click saves it (the browser's download, not a page).
  const [dl] = await Promise.all([page.waitForEvent('download'), link.click()])
  expect(dl.suggestedFilename()).toBe('日本語.md')

  // The row menu has Download too.
  await row('docs/日本語.md').click({ button: 'right' })
  await expect(page.getByTestId('files-row-menu')).toBeVisible()
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByTestId('files-menu-download').click()])
  expect(dl2.suggestedFilename()).toBe('日本語.md')
})

test('attachment viewer: Download in the header serves the shown version as an attachment', async ({ page, minbox }) => {
  await page.setViewportSize({ width: 2000, height: 1000 })
  const a = await startAgent(minbox, 'api')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  await expect(page.getByTestId('composer-text')).toBeVisible()
  await typeInTerminal(page, 'kinds')
  await expectTerminal(page, /sent kinds in thr_\w+ 8/)
  await page.getByTestId('terminal-close').click()
  await page.getByRole('button', { name: /(Open|View) main\.go/ }).click()
  const viewer = page.getByTestId('attachment-viewer')
  await expect(viewer).toHaveAttribute('data-type', 'code')
  const link = viewer.getByTestId('attachment-download')
  await expect(link).toBeVisible()
  await expect(link).toHaveAccessibleName('Download')
  await expect(link).toHaveAttribute('download', 'main.go')
  const href = (await link.getAttribute('href'))!
  expect(href).toMatch(/\/api\/attachments\/[^/]+\/download\?v=(current|sent)$/)
  const r = await probe(page, href)
  expect(r.status).toBe(200)
  expect(r.disposition).toContain('attachment; filename="main.go"')
  const [dl] = await Promise.all([page.waitForEvent('download'), link.click()])
  expect(dl.suggestedFilename()).toBe('main.go')
})
