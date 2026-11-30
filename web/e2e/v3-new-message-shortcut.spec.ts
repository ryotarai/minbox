// ⌘N / Ctrl+N opens the New message dialog from anywhere (also from a text box), and ⌃⌥N on a Mac /
// Alt+Shift+N elsewhere does too (a key no browser keeps for itself: Chrome and Firefox keep ⌘N in a
// normal tab; Playwright and an installed app's window pass it to the page). As the person types,
// minbox picks the agent from the words (the helper model over every agent's profile; @agent decides at
// once) and shows it on the To line with its reason; Send waits until the shown pick is for the current
// words, and asks once typing pauses, for the latest words. "Choose agent" picks by hand (it sticks;
// Auto goes back); words that fit no agent, or a failing helper, still get the most likely agent,
// marked "best guess", and Send is ready. Nothing is sent before Send. There is no To dropdown, no Project
// and no task select.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test } from './fixtures'
import { agentReply, api, say, startAgent, taskNamed } from './v3'

const mac = process.platform === 'darwin'
const MOD_N = mac ? 'Meta+KeyN' : 'Control+KeyN'
const ALT_N = mac ? 'Control+Alt+KeyN' : 'Alt+Shift+KeyN'
const SHOTS = process.env.NEWMSG_SHOTS || join(process.env.TMPDIR || '/tmp', 'minbox-newmsg')
const SHOT = join(SHOTS, 'new-message-auto.png')
const SHOT_PICKER = join(SHOTS, 'new-message-picker.png')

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
  await page.getByTestId('new-choose').focus()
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

test('minbox picks the agent from the words; Send waits until the shown pick is for the words; Send goes to it', async ({ page, minbox }) => {
  const { a } = await two(minbox)
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(MOD_N)
  const to = page.getByTestId('new-to')
  const send = page.getByTestId('new-send')
  // No Project select, no To dropdown, no task select: the To line only.
  await expect(page.getByTestId('new-project')).toHaveCount(0)
  await expect(page.getByTestId('new-task')).toHaveCount(0)
  await expect(page.locator('[data-testid="new-message-dialog"] select')).toHaveCount(0)
  await expect(to).toHaveAttribute('data-state', 'idle')
  await expect(to).toContainText('minbox picks the agent from what you write')
  await expect(send).toBeDisabled()

  // A slow helper: while it picks, the To line says so and Send waits (⌘↵ too).
  writeFileSync(join(minbox.dataDir, 'route.delay'), '1.5')
  await page.getByTestId('new-body').pressSequentially('the gauge reading is wrong again on the dashboard')
  await expect(page.getByTestId('new-route-picking')).toHaveText('Picking an agent…')
  await expect(to).toHaveAttribute('data-state', 'picking')
  await expect(send).toBeDisabled()
  await page.keyboard.press(`${mac ? 'Meta' : 'Control'}+Enter`)
  await expect(page.getByTestId('new-message-dialog')).toBeVisible()
  // The pick shows: the agent, its project, the helper's reason; then Send is ready.
  await expect(to).toHaveAttribute('data-state', 'auto', { timeout: 10_000 })
  await expect(to).toHaveAttribute('data-to', a.id)
  await expect(page.getByTestId('new-to-agent')).toHaveText('api · api')
  await expect(page.getByTestId('new-route-reason')).toContainText('gauge')
  await expect(send).toBeEnabled()
  // Nothing is sent by itself.
  const before = (await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages.length
  mkdirSync(dirname(SHOT), { recursive: true })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'))
  await page.getByTestId('new-message-dialog').locator('.v-dialog').screenshot({ path: SHOT })
  expect((await api(minbox, 'GET', `/api/v3/sessions/${a.id}/stream`)).messages.length).toBe(before)

  // The words change: Send waits again until the new pick is back and shown.
  await page.getByTestId('new-body').pressSequentially(' and the gauge needle')
  await expect(send).toBeDisabled()
  await expect(to).toHaveAttribute('data-state', 'picking')
  await expect(to).toHaveAttribute('data-state', 'auto', { timeout: 10_000 })
  await expect(send).toBeEnabled()
  rmSync(join(minbox.dataDir, 'route.delay'))

  // Sent to exactly the shown pick: the dialog closes, a toast opens the message.
  await send.click()
  await expect(page.getByTestId('new-message-dialog')).toHaveCount(0)
  const toast = page.getByTestId('notice').filter({ hasText: 'Sent to api' })
  await expect(toast).toBeVisible()
  await expect.poll(async () => (await lastUserMessage(minbox, a.id))?.body).toContain('wrong again on the dashboard and the gauge needle')
  await toast.getByTestId('undo').click()
  await expect(page.getByTestId('stream-view')).toHaveAttribute('data-session', a.id)
})

test('"Choose agent": a searchable list of every agent with its project; a pick by hand sticks and keeps Send ready; Auto goes back', async ({ page, minbox }) => {
  const { a, b } = await two(minbox)
  // Same-named agents in two projects tell apart by the project.
  const twin = await startAgent(minbox, 'api', 'docs')
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(MOD_N)
  const to = page.getByTestId('new-to')
  const send = page.getByTestId('new-send')
  await page.getByTestId('new-choose').click()
  const picker = page.getByTestId('new-agent-picker')
  await expect(page.getByTestId('new-agent-search')).toBeFocused()
  const opt = (id: string) => page.locator(`[data-testid="new-agent-option"][data-id="${id}"]`)
  await expect(opt(a.id)).toContainText('api')
  await expect(opt(a.id).locator('.v-ap-sub')).toContainText('api')
  await expect(opt(twin.id).locator('.v-ap-sub')).toContainText('docs')
  // Filtering by project; ↓ / Enter pick; Esc in the list closes the list only.
  await page.getByTestId('new-agent-search').fill('docs')
  await expect(opt(a.id)).toHaveCount(0)
  await expect(opt(b.id)).toBeVisible()
  await expect(opt(twin.id)).toBeVisible()
  await shotPicker(page)
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(page.getByTestId('new-message-dialog')).toBeVisible()
  await page.getByTestId('new-choose').click()
  await page.getByTestId('new-agent-search').fill('docs')
  // ↓ moves the active row (the first stays first otherwise); a click picks.
  await expect(page.locator('[data-testid="new-agent-option"][aria-selected="true"]')).toHaveCount(1)
  const first = await page.locator('[data-testid="new-agent-option"]').first().getAttribute('data-id')
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('[data-testid="new-agent-option"]').first()).toHaveAttribute('aria-selected', 'false')
  expect(first).not.toBeNull()
  await opt(b.id).click()
  await expect(picker).toHaveCount(0)
  await expect(to).toHaveAttribute('data-state', 'manual')
  await expect(to).toHaveAttribute('data-to', b.id)
  await expect(page.getByTestId('new-to-agent')).toHaveText('docs · docs')

  // Words that would pick another agent do not move it, and Send stays ready while typing.
  await page.getByTestId('new-body').pressSequentially('the gauge reading')
  await expect(send).toBeEnabled()
  await page.getByTestId('new-body').pressSequentially(' — fix the gauge reading wording')
  await expect(send).toBeEnabled()
  await page.waitForTimeout(1200)
  await expect(to).toHaveAttribute('data-to', b.id)
  await expect(page.getByTestId('new-route-picking')).toHaveCount(0)
  // Auto: minbox picks again from the words.
  await page.getByTestId('new-auto').click()
  await expect(to).toHaveAttribute('data-to', a.id)
  await expect(to).toHaveAttribute('data-state', 'auto')
  // Back to docs by hand, and sent there.
  await page.getByTestId('new-choose').click()
  await opt(b.id).click()
  await send.click()
  await expect(page.getByTestId('new-message-dialog')).toHaveCount(0)
  await expect(page.getByTestId('notice').filter({ hasText: 'Sent to docs' })).toBeVisible()
  await expect.poll(async () => (await lastUserMessage(minbox, b.id))?.body).toContain('fix the gauge reading wording')
})

test('unsure or failing: minbox still picks (a "best guess") and Send is ready; @agent and the helper model pick', async ({ page, minbox }) => {
  const { a, b } = await two(minbox)
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(ALT_N)
  const to = page.getByTestId('new-to')
  const send = page.getByTestId('new-send')
  // Words that fit no agent: the helper (a fake here) still names one, with a low confidence.
  await page.getByTestId('new-body').pressSequentially('what should we have for lunch')
  await expect(to).toHaveAttribute('data-state', 'auto')
  expect([a.id, b.id]).toContain(await to.getAttribute('data-to'))
  await expect(page.getByTestId('new-route-guess')).toHaveText('best guess')
  await expect(page.getByTestId('new-route-notice')).toHaveCount(0)
  await expect(send).toBeEnabled()
  mkdirSync(SHOTS, { recursive: true })
  await page.getByTestId('new-message-dialog').locator('.v-dialog').screenshot({ path: join(SHOTS, 'new-message-guess.png') })
  // Changed by hand: Send posts to it.
  await page.getByTestId('new-choose').click()
  await page.locator(`[data-testid="new-agent-option"][data-id="${b.id}"]`).click()
  await expect(page.getByTestId('new-route-guess')).toHaveCount(0)
  await expect(send).toBeEnabled()
  await send.click()
  await expect(page.getByTestId('new-message-dialog')).toHaveCount(0)
  await expect.poll(async () => (await lastUserMessage(minbox, b.id))?.body).toContain('what should we have for lunch')

  // @agent wins over the words, without the helper; a sure pick has no "best guess".
  await page.keyboard.press(MOD_N)
  await page.getByTestId('new-body').pressSequentially('@docs the gauge reading section needs a screenshot')
  await expect(to).toHaveAttribute('data-to', b.id)
  await expect(page.getByTestId('new-route-reason')).toHaveText('@docs in the text')
  await expect(page.getByTestId('new-route-guess')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Nothing in the words: the helper model (a fake here) picks.
  await page.keyboard.press(MOD_N)
  await page.getByTestId('new-body').pressSequentially('helper says a.p.i should look at this')
  await expect(to).toHaveAttribute('data-to', a.id)
  await expect(page.getByTestId('new-route-reason')).toHaveText("the helper model's pick")
  await expect(page.getByTestId('new-route-guess')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // The helper fails: minbox guesses from the words (api's task is about the gauge reading), marked as
  // a fallback in the reason; Send is ready.
  writeFileSync(join(minbox.dataDir, 'route.fail'), '')
  await page.keyboard.press(MOD_N)
  await page.getByTestId('new-body').pressSequentially('the gauge reading is off by one')
  await expect(to).toHaveAttribute('data-state', 'auto')
  await expect(to).toHaveAttribute('data-to', a.id)
  await expect(page.getByTestId('new-route-reason')).toContainText('helper failed')
  await expect(page.getByTestId('new-route-guess')).toBeVisible()
  await expect(send).toBeEnabled()
  rmSync(join(minbox.dataDir, 'route.fail'))
  await page.keyboard.press('Escape')
})

test('minbox picks once typing pauses, for the latest words; a request for older words is dropped', async ({ page, minbox }) => {
  const { a, b } = await two(minbox)
  const asked: string[] = []
  let dropped = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/api/v3/route')) asked.push(r.postDataJSON().text)
  })
  page.on('requestfailed', (r) => {
    if (r.url().endsWith('/api/v3/route')) dropped++
  })
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(MOD_N)
  const to = page.getByTestId('new-to')
  const body = page.getByTestId('new-body')
  // Steady typing (a key every 120 ms): no pick until the pause, then one, for all the words.
  await body.pressSequentially('the gauge reading is wrong', { delay: 120 })
  await expect(to).toHaveAttribute('data-to', a.id)
  expect(asked).toEqual(['the gauge reading is wrong'])

  // A slow helper; words that pick api are in flight when they are replaced by words for docs: the
  // old request is dropped and its answer never shows.
  writeFileSync(join(minbox.dataDir, 'route.delay'), '1.5')
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="new-to"]')!
    const seen: string[] = ((window as any).__toSeen = [])
    new MutationObserver(() => seen.push(el.getAttribute('data-to') ?? '')).observe(el, { attributes: true, attributeFilter: ['data-to'] })
  })
  await body.fill('please fix the gauge reading wording')
  await expect.poll(() => asked.length).toBe(2)
  await expect(to).toHaveAttribute('data-state', 'picking')
  await body.fill('helper says d.o.c.s should look at this')
  await expect(to).toHaveAttribute('data-to', b.id, { timeout: 10_000 })
  await expect(to).toHaveAttribute('data-state', 'auto')
  expect(asked.at(-1)).toBe('helper says d.o.c.s should look at this')
  expect(dropped).toBeGreaterThanOrEqual(1)
  await page.waitForTimeout(1500) // the old answer would be back by now
  await expect(to).toHaveAttribute('data-to', b.id)
  expect(await page.evaluate(() => (window as any).__toSeen)).not.toContain(a.id)
  rmSync(join(minbox.dataDir, 'route.delay'))
})

test('phone: the To line and the agent list fit a narrow screen', async ({ page, minbox }) => {
  const { a } = await two(minbox)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(ALT_N)
  const dlg = page.getByTestId('new-message-dialog')
  await expect(dlg).toBeVisible()
  await page.getByTestId('new-body').pressSequentially('the gauge reading is wrong again on the dashboard')
  await expect(page.getByTestId('new-to')).toHaveAttribute('data-to', a.id)
  // Nothing wider than the screen.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: join(SHOTS, 'new-message-phone.png') })
  await page.getByTestId('new-choose').click()
  await expect(page.getByTestId('new-agent-picker')).toBeVisible()
  const box = await page.locator('[data-testid="new-agent-option"]').first().boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(40)
  await page.screenshot({ path: join(SHOTS, 'new-message-phone-picker.png') })
})

async function shotPicker(page: any) {
  await page.getByTestId('new-message-dialog').locator('.v-dialog').screenshot({ path: SHOT_PICKER })
}
