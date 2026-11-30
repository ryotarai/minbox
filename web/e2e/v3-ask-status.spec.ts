// "Ask for status" beside a working task's "Working on this…" line: it sends "What's the status of this task?"
// plus the shape of a short Markdown report (Status / Done / Now / Next / Blocked on) to the agent about the task (as the task composer sends), shows "Sent" for a while (disabled), and leaves
// the composer's draft alone. Desktop and phone have it at the chat's bottom, on the working line (not in the
// task's thin bar; not shown when the task is not Working).
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { expect, test } from './fixtures'
import { agentReply, api, say, startAgent, taskNamed } from './v3'

const ASK = `What's the status of this task? Reply with a short Markdown report:
- **Status**: one line on where it stands
- **Done**: what's finished
- **Now**: what you're doing right now
- **Next**: what comes after
- **Blocked on**: anything you need from me (or "nothing")`

test(`a working task: Ask for status sends "What's the status of this task?" to its agent about the task; the draft stays`, async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}&k=${t.id}`)
  // A desktop: on the working line at the chat's bottom (not in the task's thin bar).
  const ask = page.getByTestId('working-line').getByTestId('ask-status')
  await expect(ask).toBeVisible()
  await expect(ask).toHaveText('Ask for status')
  await expect(page.getByTestId('task-bar').getByTestId('ask-status')).toHaveCount(0)

  const tbox = page.getByTestId('task-composer').getByTestId('composer-text')
  await tbox.fill('half-written thought')
  await ask.click()
  await expect(ask).toHaveText('Sent')
  await expect(ask).toBeDisabled()
  await expect(tbox).toHaveValue('half-written thought')

  // In the task's conversation, as the person's message; on the server, to the agent, about the task.
  const mine = page.getByTestId('task-column').locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: "What's the status of this task?" })
  await expect(mine).toHaveCount(1)
  // Rendered as Markdown: the five headings in bold, as a list.
  await expect(mine.locator('li strong')).toHaveText(['Status', 'Done', 'Now', 'Next', 'Blocked on'])
  let sent: any = null
  await expect
    .poll(async () => {
      const s = await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)
      sent = s.messages.find((m: any) => m.author === 'user' && m.words === ASK)
      return sent?.delivered_at ? 'delivered' : sent ? 'sent' : 'none'
    }, { timeout: 15_000 })
    .toBe('delivered')
  expect(sent.tasks.map((x: any) => x.task_id)).toEqual([t.id])
  // The fake agent took it in its turn, with the task attached, and answered about it.
  await agentReply(minbox, a, /Noted for “Fix the gauge reading”/)

  if (process.env.ASK_STATUS_SHOT) {
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}&k=${t.id}`)
    await expect(ask).toHaveText('Ask for status', { timeout: 10_000 })
    mkdirSync(dirname(process.env.ASK_STATUS_SHOT), { recursive: true })
    await page.getByTestId('task-column').screenshot({ path: process.env.ASK_STATUS_SHOT })
  }

  // Back to idle after a few seconds; gone with the working line when the task is no longer Working.
  await expect(ask).toHaveText('Ask for status', { timeout: 10_000 })
  await expect(ask).toBeEnabled()
  await api(minbox, 'PATCH', `/api/v3/tasks/${t.id}`, { status: 'needs_you' })
  await expect(page.getByTestId('task-bar').getByTestId('task-status')).toHaveValue('needs_you')
  await expect(page.getByTestId('ask-status')).toHaveCount(0)
})

test('phone: the button sits on the working line too', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}&k=${t.id}`)
  const ask = page.getByTestId('working-line').getByTestId('ask-status')
  await expect(ask).toBeVisible()
  await ask.click()
  await expect(ask).toHaveText('Sent')
  await expect.poll(async () => (await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages.some((m: any) => m.words === ASK)).toBe(true)
})
