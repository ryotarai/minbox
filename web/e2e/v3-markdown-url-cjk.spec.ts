// A bare URL in a message ends before full-width punctuation and CJK text right after it:
// "https://x/pull/15（ブランチ）" links only the URL. ASCII stays as GFM has it (balanced "(…)" in
// the URL, a trailing "." outside).
import { test, expect } from './fixtures'
import { asAgent, startAgent } from './v3'

test('bare URLs stop before full-width punctuation and CJK; ASCII parens stay', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const task = (await asAgent(minbox, a, 'POST', '/api/agent/tasks', { title: 'URLs' })).task_id
  const body = [
    'PR: https://x/pull/15（ブランチ）',
    '',
    '読点 https://x/a、次',
    '',
    '句点 https://x/b。',
    '',
    '鉤括弧 https://x/c「名前」と日本語https://x/d日本',
    '',
    'Wiki https://en.wikipedia.org/wiki/Foo_(bar).',
  ].join('\n')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: task, task_status: 'working', body })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const msg = page.locator('[data-testid="v3-message"]', { hasText: 'ブランチ' })
  await expect(msg).toBeVisible()
  const md = msg.locator('.md').first()
  const links = md.locator('a')
  await expect(links).toHaveText(['https://x/pull/15', 'https://x/a', 'https://x/b', 'https://x/c', 'https://x/d', 'https://en.wikipedia.org/wiki/Foo_(bar)'])
  expect(await links.evaluateAll((as) => as.map((el) => el.getAttribute('href')))).toEqual([
    'https://x/pull/15',
    'https://x/a',
    'https://x/b',
    'https://x/c',
    'https://x/d',
    'https://en.wikipedia.org/wiki/Foo_(bar)',
  ])
  // The text after each URL is still there, outside the links.
  await expect(md).toContainText('https://x/pull/15（ブランチ）')
  await expect(md).toContainText('https://x/a、次')
  await expect(md).toContainText('https://x/b。')
  await expect(md).toContainText('https://x/c「名前」と日本語https://x/d日本')
  await expect(md).toContainText('Foo_(bar).')
})
