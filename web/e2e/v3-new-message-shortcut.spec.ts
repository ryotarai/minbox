// ⌘N / Ctrl+N opens the New message dialog from anywhere (also from a text box), and ⌃⌥N on a Mac /
// Alt+Shift+N elsewhere does too (a key no browser keeps for itself: Chrome and Firefox keep ⌘N in a
// normal tab; Playwright and an installed app's window pass it to the page). As the person types,
// minbox picks the agent (and its task) from the words, marked "auto"; a pick by hand sticks; words
// that fit no agent show a notice and Send waits for a choice. Nothing is sent before Send.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { expect, test } from './fixtures'
import { agentReply, api, say, startAgent, taskNamed } from './v3'

const mac = process.platform === 'darwin'
const MOD_N = mac ? 'Meta+KeyN' : 'Control+KeyN'
const ALT_N = mac ? 'Control+Alt+KeyN' : 'Alt+Shift+KeyN'
const SHOT = '/private/tmp/claude-501/-Users-ryotarai-work-minbox/afc22bed-3c9b-41ed-870d-89183dd4cfab/scratchpad/new-message-auto.png'

async function two(minbox: any) {
  const a = await startAgent(minbox, 'api', 'api')
  const b = await startAgent(minbox, 'docs', 'docs')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, 'Fix the gauge reading')
  await agentReply(minbox, a, /created a task/)
  return { a, b, t }
}

async function lastUserMessage(minbox: any, id: string) {
  const s = await api(minbox, 'GET', `/api/v3/sessions/${id}/stream`)
  return [...s.messages].reverse().find((x: any) => x.author === 'user')
}

test('⌘N / Ctrl+N and the second key open the dialog, from a text box too; open already, they focus it', async ({ page, minbox }) => {
  const { a } = await two(minbox)
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  const dlg = page.getByTestId('new-message-dialog')

  await page.keyboard.press(MOD_N)
  await expect(dlg).toBeVisible()
  await expect(page.getByTestId('new-body')).toBeFocused()
  // Open already: the key brings the focus back to its text box (one dialog).
  await page.getByTestId('new-to').focus()
  await page.keyboard.press(MOD_N)
  await expect(dlg).toHaveCount(1)
  await expect(page.getByTestId('new-body')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)

  // The second key.
  await page.keyboard.press(ALT_N)
  await expect(dlg).toBeVisible()
  await expect(page.getByTestId('new-body')).toBeFocused()
  await page.keyboard.press('Escape')

  // From the reply box of an agent's page, typing: both keys, and the reply box keeps its words.
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const composer = page.getByTestId('composer-text')
  await composer.click()
  await composer.pressSequentially('half a reply')
  await page.keyboard.press(MOD_N)
  await expect(dlg).toBeVisible()
  await expect(page.getByTestId('new-body')).toBeFocused()
  await expect(page.getByTestId('new-body')).toHaveValue('')
  await page.keyboard.press('Escape')
  await composer.click()
  await page.keyboard.press(ALT_N)
  await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(composer).toHaveValue('half a reply')

  // Both keys are in the palette and the help.
  await page.keyboard.press(`${mac ? 'Meta' : 'Control'}+k`)
  await page.getByTestId('palette-input').fill('>new message')
  await expect(page.locator('[data-testid="palette-item"][data-id="new-message"]')).toContainText(mac ? '⌘N' : 'Ctrl+N')
  await expect(page.locator('[data-testid="palette-item"][data-id="new-message"]')).toContainText(mac ? '⌃⌥N' : 'Alt+Shift+N')
  await page.keyboard.press('Escape')
})

test('the words pick the agent and its task ("auto"); a pick by hand sticks; Send posts to it', async ({ page, minbox }) => {
  const { a, b, t } = await two(minbox)
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(MOD_N)
  const to = page.getByTestId('new-to')
  await expect(to).toHaveValue('')
  await page.getByTestId('new-body').pressSequentially('the gauge reading is wrong again on the dashboard')
  await expect(to).toHaveValue(a.id)
  await expect(to).toHaveAttribute('data-auto', 'true')
  await expect(page.getByTestId('new-route-auto')).toHaveText('auto')
  await expect(page.getByTestId('new-route-auto')).toHaveAttribute('title', /Fix the gauge reading/)
  await expect(page.getByTestId('new-route-reason')).toContainText('Fix the gauge reading')
  await expect(page.getByTestId('new-task')).toHaveValue(t.id)
  await expect(page.getByTestId('new-task-auto')).toBeVisible()
  await expect(page.getByTestId('new-send')).toBeEnabled()
  // Nothing is sent by itself.
  const before = (await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages.length

  mkdirSync(dirname(SHOT), { recursive: true })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await page.screenshot({ path: SHOT })
  expect((await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages.length).toBe(before)

  // Sent to the auto pick, about its task: the dialog closes, a toast opens the message.
  await page.getByTestId('new-send').click()
  await expect(page.getByTestId('new-message-dialog')).toHaveCount(0)
  const toast = page.getByTestId('notice').filter({ hasText: 'Sent to api' })
  await expect(toast).toContainText('Fix the gauge reading')
  await expect.poll(async () => (await lastUserMessage(minbox, a.id))?.body).toContain('wrong again on the dashboard')
  const sent = await lastUserMessage(minbox, a.id)
  expect(sent.tasks.map((x: any) => x.task_id)).toContain(t.id)
  await toast.getByTestId('undo').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)

  // A pick by hand sticks: more words about api's task do not move it back.
  await page.keyboard.press(MOD_N)
  await page.getByTestId('new-body').pressSequentially('the gauge reading numbers')
  await expect(to).toHaveValue(a.id)
  await to.selectOption(b.id)
  await expect(page.getByTestId('new-route-auto')).toHaveCount(0)
  await expect(to).not.toHaveAttribute('data-auto', 'true')
  await page.getByTestId('new-body').pressSequentially(' — fix the gauge reading wording')
  await page.waitForTimeout(1200)
  await expect(to).toHaveValue(b.id)
  await expect(page.getByTestId('new-task')).toHaveValue('')
  await page.getByTestId('new-send').click()
  await expect(page.getByTestId('new-message-dialog')).toHaveCount(0)
  await expect(page.getByTestId('notice').filter({ hasText: 'Sent to docs' })).toBeVisible()
  await expect.poll(async () => (await lastUserMessage(minbox, b.id))?.body).toContain('fix the gauge reading wording')
})

test('words that fit no agent: a notice, Send waits for a choice; @agent and the helper model pick too', async ({ page, minbox }) => {
  const { a, b } = await two(minbox)
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(ALT_N)
  const to = page.getByTestId('new-to')
  await page.getByTestId('new-body').pressSequentially('what should we have for lunch')
  await expect(page.getByTestId('new-route-notice')).toContainText("Couldn't pick an agent — choose one")
  await expect(to).toHaveValue('')
  await expect(page.getByTestId('new-send')).toBeDisabled()
  await page.keyboard.press(`${mac ? 'Meta' : 'Control'}+Enter`)
  await expect(page.getByTestId('new-message-dialog')).toBeVisible()
  // Chosen by hand: Send posts to it.
  await to.selectOption(b.id)
  await expect(page.getByTestId('new-route-notice')).toHaveCount(0)
  await expect(page.getByTestId('new-send')).toBeEnabled()
  await page.getByTestId('new-send').click()
  await expect(page.getByTestId('new-message-dialog')).toHaveCount(0)
  await expect.poll(async () => (await lastUserMessage(minbox, b.id))?.body).toContain('what should we have for lunch')

  // @agent wins over the words.
  await page.keyboard.press(MOD_N)
  await page.getByTestId('new-body').pressSequentially('@docs the gauge reading section needs a screenshot')
  await expect(to).toHaveValue(b.id)
  await expect(page.getByTestId('new-route-auto')).toHaveAttribute('title', '@docs in the text')
  await page.keyboard.press('Escape')

  // Nothing in the words: the helper model (a fake here) picks.
  await page.keyboard.press(MOD_N)
  await page.getByTestId('new-body').pressSequentially('helper says a.p.i should look at this')
  await expect(to).toHaveValue(a.id)
  await expect(page.getByTestId('new-route-auto')).toHaveAttribute('title', "the helper model's pick")
  await page.keyboard.press('Escape')
})
