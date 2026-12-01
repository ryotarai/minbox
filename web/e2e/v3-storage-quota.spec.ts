// localStorage holds only small conveniences: a task's attached files are kept there as references
// (names, upload ids), never a long paste's whole text, which stays in memory and comes back from
// the server (/api/uploads/{id}/text) after a reload. A full origin (QuotaExceededError on setItem)
// never breaks the page; an oversized entry left by an older version is slimmed on load.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { agentReply, say, startAgent, taskNamed } from './v3'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

async function pasteText(page: Page, text: string) {
  await page.getByTestId('task-composer').getByTestId('composer-text').evaluate((el, t) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', t)
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, text)
}

async function pasteImage(page: Page) {
  await page.getByTestId('task-composer').getByTestId('composer-text').evaluate((el, b64) => {
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const dt = new DataTransfer()
    dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, PNG)
}

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && /quota|setItem/i.test(m.text())) errors.push(m.text())
  })
  return errors
}

async function openTask(page: Page, minbox: Parameters<typeof startAgent>[0]) {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  return { a, t, url: `${minbox.url}/#s=${a.id}&v=agent&k=${t.id}` }
}

test('a full localStorage (QuotaExceededError) does not break attaching, putting back or sending in a task', async ({ page, minbox }) => {
  const { a, t, url } = await openTask(page, minbox)
  const key = `minbox:files:v3:task:${t.id}`
  // An older version's entry: a long paste's whole text (300KB) kept in the list.
  const old = JSON.stringify([{ key: 'fold', name: 'pasted-text-old.txt', size: 300_000, state: 'done', progress: 1, upload_id: 'up_gone', pasted: { at: 0, lead: '', preview: 'old', text: 'y'.repeat(300_000), time: 1 } }])
  await page.addInitScript(
    ({ key, old }) => {
      if (sessionStorage.getItem('e2e-seeded')) return
      sessionStorage.setItem('e2e-seeded', '1')
      localStorage.setItem(key, old)
      // From here on the origin is "full": every write to a minbox key throws, as a browser does.
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
        if (this === localStorage && k.startsWith('minbox:') && k !== key) throw new DOMException(`Setting the value of '${k}' exceeded the quota.`, 'QuotaExceededError')
        if (this === localStorage && k === key && v.length > 1000) throw new DOMException(`Setting the value of '${k}' exceeded the quota.`, 'QuotaExceededError')
        return set.call(this, k, v)
      }
    },
    { key, old },
  )
  const errors = watchErrors(page)
  await page.goto(url)
  const box = page.getByTestId('task-composer')
  await expect(box.getByTestId('composer-text')).toBeVisible()
  // The oversized entry is gone: slimmed on load, then evicted to make room for the failing writes.
  const slim = await page.evaluate((k) => localStorage.getItem(k), key)
  expect(slim === null || slim.length < 1000).toBe(true)

  const long = 'x'.repeat(40 * 1024)
  await pasteText(page, long)
  await pasteImage(page)
  const done = box.locator('[data-testid="compose-file"][data-state="done"]')
  await expect(done).toHaveCount(2)
  // Put back the fresh paste: its text is in memory.
  await done.filter({ hasText: 'Pasted text' }).getByTestId('put-back').click()
  await expect(box.getByTestId('composer-text')).toHaveValue(long)
  await box.getByTestId('composer-text').fill('the gauge screenshot')
  await expect(done).toHaveCount(1)
  await box.getByTestId('composer-send').click()
  await expect(box.getByTestId('compose-file')).toHaveCount(0)
  await expect(page.getByTestId('agent-task-detail').locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'the gauge screenshot' }).getByTestId('attachment-card')).toHaveCount(1)
  expect(errors).toEqual([])
  void a
})

test('a long paste is kept as a reference only; after a reload Put back fetches its text from the server', async ({ page, minbox }) => {
  const { t, url } = await openTask(page, minbox)
  const key = `minbox:files:v3:task:${t.id}`
  const errors = watchErrors(page)
  await page.goto(url)
  const box = page.getByTestId('task-composer')
  const long = 'line of a long log\n'.repeat(4000)
  await pasteText(page, long)
  const tile = box.locator('[data-testid="compose-file"][data-state="done"]')
  await expect(tile).toHaveCount(1)
  const stored = await page.evaluate((k) => localStorage.getItem(k) ?? '', key)
  expect(stored).toContain('upload_id')
  expect(stored).not.toContain('line of a long log\\nline')
  expect(stored.length).toBeLessThan(2000)

  await page.reload()
  await expect(tile).toHaveCount(1)
  await tile.getByTestId('put-back').click()
  await expect(box.getByTestId('compose-file')).toHaveCount(0)
  await expect(box.getByTestId('composer-text')).toHaveValue(long)
  expect(errors).toEqual([])
})
