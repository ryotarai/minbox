import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { startAgent } from './v3'

// "Choose your sidebar" (web/src/v3/SidebarChooser.tsx): two presets (By status, compact; By agent, rich),
// each with a preview of the real sidebar drawn with dummy data, then the controls (Group by, Density,
// Sort, Show) that customize it; a change makes the choice Custom. It is a step of the introduction, and
// it asks once per release in each browser (the last release asked about: localStorage
// minbox:sidebar-chooser-seen; "*", the fixture's default, never asks). There is no other way in: the
// sidebar's own filter menu changes the same settings.
// Set MINBOX_SHOT_DIR to save pictures (1440×900 light and dark, 375 wide).

test.use({ sidebarChooser: true })

const SEEN = 'minbox:sidebar-chooser-seen'
const shotDir = process.env.MINBOX_SHOT_DIR
const shot = async (page: Page, name: string) => {
  if (shotDir) await page.screenshot({ path: `${shotDir}/${name}` })
}
const layout = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('minbox:layout') ?? '{}'))
const seen = (page: Page) => page.evaluate((k) => localStorage.getItem(k), SEEN)
/** The release the server reports (as SidebarChooser.tsx: releaseOf), or null for a build with none. */
const release = async (url: string): Promise<string | null> => {
  const v: string = (await (await fetch(url + '/api/about')).json()).version ?? ''
  const r = v.trim().replace(/-dirty$/, '').replace(/-\d+-g[0-9a-f]+$/, '')
  return /^v?\d+\.\d+/.test(r) ? r : null
}

test('the introduction has a Sidebar step: presets with previews, a preset fills the controls, Continue applies it', async ({ page, freshMinbox }) => {
  await page.goto(freshMinbox.url)
  const onb = page.getByTestId('onboarding')
  await onb.getByTestId('onboarding-next').click()
  await expect(onb.getByRole('heading', { name: 'Choose your sidebar' })).toBeVisible()
  // Two presets, each previewed with the real sidebar rows (dummy data), inert and hidden from readers.
  const pv = onb.getByTestId('sbc-preview')
  await expect(pv).toHaveCount(2)
  await expect(pv.first().getByTestId('sb-task').first()).toBeAttached()
  await expect(pv.first()).toHaveAttribute('aria-hidden', 'true')
  await expect(onb.getByTestId('sbc-card-status').getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'status')
  await expect(onb.getByTestId('sbc-card-status').getByTestId('sb-tree-wrap')).toHaveAttribute('data-density', 'compact')
  await expect(onb.getByTestId('sbc-card-agent').getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'agent')
  await expect(onb.getByTestId('sbc-card-agent').getByTestId('sb-tree-wrap')).toHaveAttribute('data-density', 'rich')
  // No real project or task names: generic dummy ones.
  await expect(pv.first()).toContainText('Add rate limiting to the public API')
  // By agent, rich (the default) is picked to start with.
  await expect(onb.getByTestId('sbc-preset-agent')).toBeChecked()
  await expect(onb.locator('[data-testid="sbc-group"] [data-value="agent"]')).toHaveAttribute('aria-checked', 'true')
  await expect(onb.getByTestId('sbc-show-unread')).toBeChecked()
  await shot(page, 'sidebar-chooser-onboarding.png')
  // By status, compact fills the controls.
  await onb.getByTestId('sbc-card-status').click()
  await expect(onb.getByTestId('sbc-preset-status')).toBeChecked()
  await expect(onb.locator('[data-testid="sbc-group"] [data-value="status"]')).toHaveAttribute('aria-checked', 'true')
  await expect(onb.locator('[data-testid="sbc-density"] [data-value="compact"]')).toHaveAttribute('aria-checked', 'true')
  for (const s of ['needs', 'working', 'waiting', 'done', 'unread']) await expect(onb.getByTestId('sbc-show-' + s)).toBeChecked()
  for (const s of ['recent', 'later']) await expect(onb.getByTestId('sbc-show-' + s)).not.toBeChecked()
  // The agent strip across the top (AgentStrip.tsx): on by default, in the By status preview, not By agent
  // (whose list rows are the agents: its control is off there).
  await expect(onb.getByTestId('sbc-show-strip')).toBeChecked()
  await expect(onb.getByTestId('sbc-show-strip')).toBeEnabled()
  await expect(onb.getByTestId('sbc-card-status').getByTestId('sb-strip-agent')).toHaveCount(4)
  await expect(onb.getByTestId('sbc-card-agent').getByTestId('sb-strip')).toHaveCount(0)
  await onb.getByTestId('sbc-show-strip').uncheck()
  await expect(onb.getByTestId('sbc-preset-custom')).toBeChecked()
  await expect(onb.getByTestId('sbc-card-custom').getByTestId('sb-strip')).toHaveCount(0)
  await onb.getByTestId('sbc-show-strip').check()
  await expect(onb.getByTestId('sbc-preset-status')).toBeChecked()
  await onb.getByTestId('onboarding-sidebar-next').click()
  await expect(onb.getByRole('heading', { name: 'Start your first agent' })).toBeVisible()
  expect(await layout(page)).toMatchObject({ v3SbGroup: 'status', v3SbDensity: 'compact', v3SbFilter: ['needs', 'working', 'waiting', 'done', 'unread'], v3SbNoRecent: true, v3SbNoStrip: false })
  // Skipping the rest: this release counts as asked (no prompt on the next load).
  await onb.getByTestId('onboarding-skip').click()
  const rel = await release(freshMinbox.url)
  if (rel) await expect.poll(() => seen(page)).toBe(rel)
  await page.reload()
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByTestId('sidebar-chooser')).toHaveCount(0)
})

test('a new release asks once; Keep current (focused) changes nothing', async ({ page, minbox }) => {
  const rel = await release(minbox.url)
  test.skip(!rel, 'this build has no release version')
  await startAgent(minbox, 'alpha')
  // A browser that never saw a release (first load since the chooser exists) is asked.
  await page.goto(minbox.url)
  const dlg = page.getByTestId('sidebar-chooser')
  await expect(dlg).toBeVisible()
  await expect(dlg.getByTestId('sbc-keep')).toBeFocused()
  // Nothing changed yet: Use this layout waits for a change.
  await expect(dlg.getByTestId('sbc-apply')).toBeDisabled()
  await expect(dlg.getByTestId('sbc-preset-agent')).toBeChecked()
  await dlg.getByTestId('sbc-card-status').click()
  await expect(dlg.getByTestId('sbc-apply')).toBeEnabled()
  await dlg.getByTestId('sbc-keep').click()
  await expect(dlg).toHaveCount(0)
  const l = await layout(page)
  expect(l.v3SbGroup).toBeUndefined()
  expect(l.v3SbDensity).toBeUndefined()
  await expect(page.getByTestId('sidebar').getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'agent')
  await expect.poll(() => seen(page)).toBe(rel)
  // Once per release.
  await page.reload()
  await expect(page.getByTestId('v3-app')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByTestId('sidebar-chooser')).toHaveCount(0)
  // The next release asks again (an older one stored stands for it); Escape keeps too.
  await page.evaluate((k) => localStorage.setItem(k, 'v0.0.1'), SEEN)
  await page.reload()
  await expect(page.getByTestId('sidebar-chooser')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('sidebar-chooser')).toHaveCount(0)
  await expect.poll(() => seen(page)).toBe(rel)
  // No other way in: the palette has no command for it.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('palette-input').fill('choose sidebar')
  await expect(page.getByTestId('palette-item').filter({ hasText: /sidebar layout|choose your sidebar/i })).toHaveCount(0)
})

test('By status, compact applies Status, Compact, the four statuses and Unread to the sidebar', async ({ page, minbox }) => {
  test.skip(!(await release(minbox.url)), 'this build has no release version')
  await startAgent(minbox, 'alpha')
  await page.goto(minbox.url)
  const dlg = page.getByTestId('sidebar-chooser')
  await dlg.getByTestId('sbc-card-status').click()
  await dlg.getByTestId('sbc-apply').click()
  await expect(dlg).toHaveCount(0)
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'status')
  await expect(sb.getByTestId('sb-tree-wrap')).toHaveAttribute('data-density', 'compact')
  await expect(sb.getByTestId('sb-filter-count')).toHaveText('5')
})

test('customizing makes it Custom, the preview follows, and Use this layout applies it', async ({ page, minbox }) => {
  test.skip(!(await release(minbox.url)), 'this build has no release version')
  await startAgent(minbox, 'alpha')
  await page.goto(minbox.url)
  const dlg = page.getByTestId('sidebar-chooser')
  await expect(dlg).toBeVisible()
  await expect(dlg.getByTestId('sbc-card-custom')).toHaveCount(0)
  await dlg.locator('[data-testid="sbc-density"] [data-value="compact"]').click()
  // Agent + Compact matches no preset: Custom, picked, its preview drawn as set.
  const custom = dlg.getByTestId('sbc-card-custom')
  await expect(custom).toBeVisible()
  await expect(dlg.getByTestId('sbc-preset-custom')).toBeChecked()
  await expect(custom.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'agent')
  await expect(custom.getByTestId('sb-tree-wrap')).toHaveAttribute('data-density', 'compact')
  await dlg.locator('[data-testid="sbc-group"] [data-value="status"]').click()
  await expect(custom.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'status')
  // Show: Blocked on, Unread off; the preview's filter count follows.
  await dlg.getByTestId('sbc-show-waiting').check()
  await dlg.getByTestId('sbc-show-unread').uncheck()
  await expect(custom.getByTestId('sb-filter-count')).toHaveText('4')
  await dlg.getByTestId('sbc-sort').selectOption('title')
  await shot(page, 'sidebar-chooser-custom.png')
  // Picking a preset again fills the controls back.
  await dlg.getByTestId('sbc-card-agent').click()
  await expect(dlg.getByTestId('sbc-card-custom')).toHaveCount(0)
  await expect(dlg.locator('[data-testid="sbc-density"] [data-value="rich"]')).toHaveAttribute('aria-checked', 'true')
  await dlg.locator('[data-testid="sbc-group"] [data-value="status"]').click()
  await dlg.getByTestId('sbc-show-later').check()
  await dlg.getByTestId('sbc-apply').click()
  await expect(dlg).toHaveCount(0)
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('sb-tree-wrap')).toHaveAttribute('data-group', 'status')
  await expect(sb.getByTestId('sb-tree-wrap')).toHaveAttribute('data-density', 'rich')
  expect(await layout(page)).toMatchObject({ v3SbGroup: 'status', v3SbDensity: 'rich', v3SbFilter: ['needs', 'working', 'unread', 'later'], v3SbNoRecent: false })
})

test('pictures: desktop light and dark, phone', async ({ page, minbox }) => {
  test.skip(!shotDir || !(await release(minbox.url)), 'pictures only (MINBOX_SHOT_DIR)')
  await startAgent(minbox, 'alpha')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto(minbox.url)
  await expect(page.getByTestId('sidebar-chooser')).toBeVisible()
  await shot(page, 'sidebar-chooser-1440-light.png')
  await page.emulateMedia({ colorScheme: 'dark' })
  await shot(page, 'sidebar-chooser-1440-dark.png')
  await page.getByTestId('sbc-show-later').check()
  await shot(page, 'sidebar-chooser-1440-dark-custom.png')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByTestId('sbc-show-later').uncheck()
  await shot(page, 'sidebar-chooser-375-dark.png')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.getByTestId('sidebar-chooser').locator('.sbc-body').evaluate((e) => e.scrollTo(0, e.scrollHeight))
  await shot(page, 'sidebar-chooser-375-dark-controls.png')
})
