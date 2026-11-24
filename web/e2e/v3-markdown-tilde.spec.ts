// Markdown in a message: only `~~two~~` strikes through. GFM's single `~one~` would strike "10~20分"
// or the text between two `~/` paths; code spans keep their tildes as they are.
import { test, expect } from './fixtures'
import { asAgent, startAgent } from './v3'

test('a single tilde stays plain text; ~~two~~ strikes through; code spans are untouched', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  const task = (await asAgent(minbox, a, 'POST', '/api/agent/tasks', { title: 'Tildes' })).task_id
  const body = ['10~20分 と ~/work', '', '~/work から ~/foo へ', '', '~~消す~~', '', '`~a~` と `~~b~~`'].join('\n')
  await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: task, task_status: 'working', body })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const msg = page.locator('[data-testid="v3-message"]', { hasText: '10~20分' })
  await expect(msg).toBeVisible()
  const md = msg.locator('.md').first()
  await expect(md).toContainText('10~20分 と ~/work')
  await expect(md).toContainText('~/work から ~/foo へ')
  // One strikethrough: 消す, without its tildes.
  await expect(md.locator('del, s')).toHaveCount(1)
  await expect(md.locator('del, s')).toHaveText('消す')
  // Code spans keep their tildes and hold no strikethrough.
  await expect(md.locator('code')).toHaveText(['~a~', '~~b~~'])
  await expect(md.locator('code del, code s')).toHaveCount(0)
})
