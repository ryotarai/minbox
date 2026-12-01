// New message (ComposeDialog.tsx): pick the agent first (the sidebar's agents in its order, Chief left
// out, a field that filters them as the person types; ↑ / ↓ and Enter, or a click), then write to it
// in the stream's own reply box (files, drawing, /goal…). Send posts to the agent's stream and opens it.
// Opened from the sidebar's "New message" row (above Search; the phone's home is the sidebar too), ⌘K, ⌘N (where
// the browser lets it through: Playwright and an installed app's window do; a Chrome tab does not) and
// ⌃⌥N on a Mac / Alt+Shift+N elsewhere (a key no browser takes). Esc closes; the draft stays.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { api, startAgent } from './v3'

const mac = process.platform === 'darwin'
const MOD_N = mac ? 'Meta+KeyN' : 'Control+KeyN'
const ALT_N = mac ? 'Control+Alt+KeyN' : 'Alt+Shift+KeyN'
const SHOTS = process.env.COMPOSE_SHOTS

async function three(minbox: any) {
  const a = await startAgent(minbox, 'api', 'api')
  const b = await startAgent(minbox, 'docs', 'handbook')
  const c = await startAgent(minbox, 'web', 'frontend')
  return { a, b, c }
}

const dialog = (page: Page) => page.getByTestId('compose-dialog')
const options = (page: Page) => page.getByTestId('compose-agent')

async function userMessages(minbox: any, id: string) {
  const s = await api(minbox, 'GET', `/api/v3/sessions/${id}/stream`)
  return s.messages.filter((x: any) => x.author === 'user')
}

test('the sidebar row opens it on the open agent; filter, pick, attach a file, send: the message is in that agent’s stream', async ({ page, minbox }) => {
  const { a, b, c } = await three(minbox)
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  // Directly above Search.
  const nav = page.getByTestId('sidebar-nav')
  await expect(nav.locator('button').nth(1)).toHaveAttribute('data-testid', 'nav-new-message')
  await expect(nav.locator('button').nth(2)).toHaveAttribute('data-testid', 'nav-search')
  await page.getByTestId('nav-new-message').click()
  await expect(dialog(page)).toHaveAttribute('data-step', 'pick')
  const filter = page.getByTestId('compose-filter')
  await expect(filter).toBeFocused()
  // Every agent, Chief not among them; the open agent highlighted first.
  await expect(options(page)).toHaveCount(3)
  await expect(page.locator('[data-testid="compose-agent"][aria-selected="true"]')).toHaveAttribute('data-session', a.id)
  // Case-insensitive, on the name or the project.
  await filter.fill('HAND')
  await expect(options(page)).toHaveCount(1)
  await expect(options(page).first()).toHaveAttribute('data-session', b.id)
  await expect(options(page).first()).toContainText('handbook')
  await filter.fill('fro')
  await expect(options(page)).toHaveCount(1)
  await expect(options(page).first()).toHaveAttribute('data-session', c.id)
  await filter.fill('nothing like it')
  await expect(page.getByTestId('compose-empty')).toBeVisible()
  // "d": docs (its name, and its project handbook) and web (its project frontend).
  await filter.fill('d')
  await expect(options(page)).toHaveCount(2)
  await filter.fill('DOCS')
  await expect(options(page)).toHaveCount(1)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toHaveAttribute('data-step', 'write')
  await expect(page.getByTestId('compose-to')).toHaveAttribute('data-session', b.id)
  const box = page.getByTestId('compose-composer')
  await expect(box.getByTestId('composer-text')).toBeFocused()
  await box.getByTestId('composer-text').fill('please update the handbook')
  await box.getByTestId('attach-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello notes') })
  await expect(box.locator('[data-testid="compose-file"][data-state="done"]')).toHaveCount(1)
  // The drawing is the reply box's own.
  await expect(box.locator('.v-sketch button')).toBeVisible()
  await box.getByTestId('composer-send').click()
  await expect(dialog(page)).toHaveCount(0)
  // On the agent's stream, with the message and its file.
  await expect(page).toHaveURL(new RegExp(`s=${b.id}`))
  const sent = page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'please update the handbook' })
  await expect(sent.getByTestId('attachment-card')).toHaveCount(1)
  const mine = await userMessages(minbox, b.id)
  const m = mine.find((x: any) => x.words === 'please update the handbook')
  expect(m.attachments.map((x: any) => x.name)).toEqual(['notes.txt'])
  expect(await userMessages(minbox, a.id)).toHaveLength(0)
  // Sent: the next New message starts empty.
  await page.getByTestId('nav-new-message').click()
  await expect(page.locator('[data-testid="compose-agent"][aria-selected="true"]')).toHaveAttribute('data-session', b.id)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('compose-composer').getByTestId('composer-text')).toHaveValue('')
  await expect(page.getByTestId('compose-composer').getByTestId('compose-file')).toHaveCount(0)
})

test('the keys open it (⌘N / Ctrl+N and the second key, from a text box too); Esc closes; the draft survives a change of agent', async ({ page, minbox }) => {
  const { a, c } = await three(minbox)
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()

  // The key every browser lets through.
  await page.keyboard.press(ALT_N)
  await expect(dialog(page)).toBeVisible()
  await expect(page.getByTestId('compose-filter')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)

  // ⌘N (Playwright passes it, as an installed app's window does), from the reply box of an agent's page.
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  const reply = page.getByTestId('composer').getByTestId('composer-text')
  await reply.click()
  await reply.pressSequentially('half a reply')
  await page.keyboard.press(MOD_N)
  await expect(dialog(page)).toHaveAttribute('data-step', 'pick')
  await expect(page.locator('[data-testid="compose-agent"][aria-selected="true"]')).toHaveAttribute('data-session', a.id)
  // A click picks.
  await page.locator(`[data-testid="compose-agent"][data-session="${c.id}"]`).click()
  const text = page.getByTestId('compose-composer').getByTestId('composer-text')
  await expect(text).toBeFocused()
  await text.pressSequentially('the header is off')
  // The chip goes back to the list (the agent picked is highlighted); the words stay for the next agent.
  await page.getByTestId('compose-to').click()
  await expect(dialog(page)).toHaveAttribute('data-step', 'pick')
  await expect(page.locator('[data-testid="compose-agent"][aria-selected="true"]')).toHaveAttribute('data-session', c.id)
  await page.getByTestId('compose-filter').fill('api')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('compose-to')).toHaveAttribute('data-session', a.id)
  await expect(text).toHaveValue('the header is off')
  // The key again while open: the box keeps the focus, one dialog.
  await page.getByTestId('compose-to').focus()
  await page.keyboard.press(ALT_N)
  await expect(dialog(page)).toHaveCount(1)
  await expect(text).toBeFocused()
  // Esc in the box closes it; the stream's reply box kept its own words, and nothing was sent.
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toHaveCount(0)
  await expect(reply).toHaveValue('half a reply')
  expect(await userMessages(minbox, a.id)).toHaveLength(0)
  // Closed unsent, the draft is there next time.
  await page.getByTestId('nav-new-message').click()
  await page.keyboard.press('Enter')
  await expect(text).toHaveValue('the header is off')
  await expect(text).toBeFocused()
  // ⌘↵ sends to the agent, as in the stream.
  await page.keyboard.press(mac ? 'Meta+Enter' : 'Control+Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-testid="v3-message"][data-author="user"]').filter({ hasText: 'the header is off' })).toBeVisible()
  await expect.poll(async () => (await userMessages(minbox, a.id)).map((m: any) => m.words)).toEqual(['the header is off'])
})

test('⌘K › New message and the keyboard help name both keys', async ({ page, minbox }) => {
  await three(minbox)
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await page.keyboard.press(`${mac ? 'Meta' : 'Control'}+k`)
  await page.getByTestId('palette-input').fill('>new message')
  const item = page.locator('[data-testid="palette-item"][data-id="new-message"]')
  await expect(item).toContainText(mac ? '⌘N' : 'Ctrl+N')
  await expect(item).toContainText(mac ? '⌃⌥N' : 'Alt+Shift+N')
  await item.click()
  await expect(dialog(page)).toBeVisible()
  await page.getByTestId('compose-close').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.getByTestId('nav-new-message')).toHaveAttribute('title', new RegExp(mac ? '⌘N · ⌃⌥N' : 'Ctrl\\+N · Alt\\+Shift\\+N'))
})

test.describe('phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })

  test('the home\'s New message row (above Search) opens a full-height sheet; pick, write, send', async ({ page, minbox }) => {
    const { b } = await three(minbox)
    await page.goto(minbox.url + '/')
    const sb = page.getByTestId('sidebar')
    const row = sb.getByTestId('nav-new-message')
    await expect(row).toBeVisible()
    const nm = (await row.boundingBox())!
    const se = (await sb.getByTestId('nav-search').boundingBox())!
    // On a phone the bottom block is one line of icons: before = left of it (or above, when it wraps).
    expect(nm.y < se.y || (nm.y === se.y && nm.x < se.x)).toBe(true)
    await row.click()
    const sheet = page.getByTestId('compose-dialog').locator('.v-dialog')
    await expect(sheet).toBeVisible()
    const box = await sheet.boundingBox()
    expect(box!.height).toBeGreaterThan(800)
    expect(box!.width).toBeGreaterThanOrEqual(374)
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true })
      await page.screenshot({ path: join(SHOTS, 'compose-pick-phone.png') })
    }
    await page.locator(`[data-testid="compose-agent"][data-session="${b.id}"]`).click()
    const text = page.getByTestId('compose-composer').getByTestId('composer-text')
    await text.fill('from the phone')
    if (SHOTS) await page.screenshot({ path: join(SHOTS, 'compose-write-phone.png') })
    await page.getByTestId('compose-composer').getByTestId('composer-send').click()
    await expect(page.getByTestId('compose-dialog')).toHaveCount(0)
    await expect.poll(async () => (await userMessages(minbox, b.id)).map((m: any) => m.words)).toEqual(['from the phone'])
  })
})

test('screenshots: both steps, light and dark (COMPOSE_SHOTS)', async ({ page, minbox }) => {
  test.skip(!SHOTS, 'COMPOSE_SHOTS=<dir> takes them')
  await page.setViewportSize({ width: 1440, height: 900 })
  const { a } = await three(minbox)
  await startAgent(minbox, 'release-notes', 'handbook')
  await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
  mkdirSync(SHOTS!, { recursive: true })
  for (const [i, theme] of (['light', 'dark'] as const).entries()) {
    await page.emulateMedia({ colorScheme: theme })
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.getByTestId('nav-new-message').click()
    await expect(dialog(page)).toBeVisible()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(SHOTS!, `compose-pick-${theme}.png`) })
    await page.getByTestId('compose-filter').fill('hand')
    await page.waitForTimeout(100)
    await page.screenshot({ path: join(SHOTS!, `compose-filter-${theme}.png`) })
    await page.keyboard.press('Enter')
    const text = page.getByTestId('compose-composer').getByTestId('composer-text')
    await text.fill('Can you add the new deploy steps to the handbook? The screenshot shows the dashboard.')
    await page.getByTestId('compose-composer').getByTestId('attach-input').setInputFiles({ name: 'deploy-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('steps') })
    await expect(page.locator('[data-testid="compose-dialog"] [data-testid="compose-file"][data-state="done"]')).toHaveCount(i + 1) // the draft keeps the first round's file
    await page.screenshot({ path: join(SHOTS!, `compose-write-${theme}.png`) })
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)
  }
})
