// The left column is the desktop's sidebar at every size but the phone (SidebarTree with its filter menu,
// then Agents, New message, Search…): an agent's page never shows the retired Tasks pane ("TASKS" /
// "OPEN TASKS" beside the stream). A tablet (700–1099px, a coarse pointer: an iPad) keeps the sidebar
// beside the stream when 700px are left beside it (landscape), else it folds away on an agent's page and
// ☰ brings the same sidebar back as a drawer. A phone's home is the sidebar at full width; its agent's
// tasks are the sheet's ("Tasks N ›"). No horizontal scroll at any size.
// TABLET_SIDEBAR_SHOTS=<dir>: screenshots (light and dark) of each size.
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { expect, test } from './fixtures'
import { agentReply, api, say, startAgent, taskNamed } from './v3'

const SHOTS = process.env.TABLET_SIDEBAR_SHOTS
async function snap(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    await page.waitForTimeout(250) // the drawer's slide-in (160ms) is over
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` })
  }
  await page.evaluate(() => delete document.documentElement.dataset.theme)
}
const noHScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

type Size = { w: number; h: number; layout: 'phone' | 'tablet' | 'desktop'; touch: boolean }
const SIZES: Size[] = [
  { w: 375, h: 812, layout: 'phone', touch: true },
  { w: 768, h: 1024, layout: 'tablet', touch: true },
  { w: 820, h: 1180, layout: 'tablet', touch: true },
  { w: 1024, h: 768, layout: 'tablet', touch: true },
  { w: 1180, h: 820, layout: 'desktop', touch: true },
  { w: 1366, h: 1024, layout: 'desktop', touch: true },
  { w: 1440, h: 900, layout: 'desktop', touch: false },
]

for (const sz of SIZES) {
  test.describe(`${sz.w}×${sz.h}`, () => {
    test.use({ viewport: { width: sz.w, height: sz.h }, hasTouch: sz.touch, isMobile: sz.touch })
    // The sidebar beside the stream: a desktop, or a tablet with 700px left beside its 236px.
    const pinned = sz.layout === 'desktop' || (sz.layout === 'tablet' && sz.w - 236 >= 700)
    test(`the left column is the desktop sidebar${sz.layout === 'phone' ? ' (the home)' : pinned ? ' beside the stream' : ' in the ☰ drawer'}; no Tasks pane`, async ({ page, minbox }) => {
      const a = await startAgent(minbox, 'api')
      await say(minbox, a, 'please fix the gauge reading')
      const t = await taskNamed(minbox, /Fix the gauge reading/)
      await agentReply(minbox, a, /created a task/)
      const other = await api(minbox, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Pick a color', session_id: a.id })
      await api(minbox, 'PATCH', `/api/v3/tasks/${other.id}`, { status: 'needs_you' })

      await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
      const app = page.getByTestId('v3-app')
      await expect(app).toHaveAttribute('data-layout', sz.layout)
      await expect(page.getByTestId('stream-view')).toBeVisible()
      // Never the retired pane: no tasks list beside the stream, no OPEN TASKS heading on the page.
      await expect(page.getByTestId('tasks-pane')).toHaveCount(0)
      await expect(page.getByTestId('agent-tasks')).toHaveCount(0)
      await expect(page.getByText('OPEN TASKS', { exact: false })).toHaveCount(0)
      await noHScroll(page)

      const sidebar = page.getByTestId('sidebar')
      const isDesktopSidebar = async () => {
        await expect(sidebar.getByTestId('sb-tree')).toBeVisible()
        await expect(sidebar.getByTestId('sb-filter')).toBeVisible()
        await expect(sidebar.locator(`[data-testid="sb-task"][data-task="${t.id}"]`)).toBeVisible()
        await expect(sidebar.getByTestId('nav-agents')).toBeVisible()
        await expect(sidebar.getByTestId('nav-new-message')).toBeVisible()
        await expect(sidebar.getByTestId('nav-search')).toBeVisible()
      }

      if (sz.layout === 'phone') {
        // One column: the agent's page alone; its tasks behind "Tasks N ›" (the sheet), the home is the sidebar.
        await expect(sidebar).toHaveCount(0)
        await expect(page.getByTestId('agent-sheet-open')).toBeVisible()
        await snap(page, `${sz.w}x${sz.h}-agent`)
        await page.goto(minbox.url + '/#')
        await isDesktopSidebar()
        await noHScroll(page)
        await snap(page, `${sz.w}x${sz.h}-home`)
        return
      }

      if (pinned) {
        await expect(sidebar).toBeVisible()
        await expect(sidebar).not.toHaveAttribute('data-drawer', 'true')
        await expect(page.getByTestId('sidebar-toggle')).toHaveCount(0)
        await isDesktopSidebar()
        // It is the left column: nothing between the window's edge and it.
        expect((await sidebar.boundingBox())!.x).toBeLessThanOrEqual(1)
        expect((await page.getByTestId('stream-view').boundingBox())!.x).toBeGreaterThanOrEqual((await sidebar.boundingBox())!.width - 1)
        await snap(page, `${sz.w}x${sz.h}-agent`)
        // A task row opens the task in the agent's page; the sidebar stays.
        if (sz.touch) await sidebar.locator(`[data-testid="sb-task"][data-task="${t.id}"]`).tap()
        else await sidebar.locator(`[data-testid="sb-task"][data-task="${t.id}"]`).click()
        await expect(page.getByTestId('agent-task-detail').getByTestId('task-title')).toHaveText(/Fix the gauge reading/)
        await expect(sidebar).toBeVisible()
        await expect(page.getByTestId('agent-tasks')).toHaveCount(0)
        await noHScroll(page)
        await snap(page, `${sz.w}x${sz.h}-task`)
        return
      }

      // A portrait tablet: the stream takes the width; ☰ brings the same sidebar as a drawer.
      await expect(sidebar).toHaveCount(0)
      await snap(page, `${sz.w}x${sz.h}-agent`)
      await page.getByTestId('sidebar-toggle').tap()
      await expect(sidebar).toHaveAttribute('data-drawer', 'true')
      await isDesktopSidebar()
      await noHScroll(page)
      await snap(page, `${sz.w}x${sz.h}-drawer`)
      // A task row opens the task and folds the drawer.
      await sidebar.locator(`[data-testid="sb-task"][data-task="${t.id}"]`).tap()
      await expect(page.getByTestId('agent-task-detail').getByTestId('task-title')).toHaveText(/Fix the gauge reading/)
      await expect(sidebar).toHaveCount(0)
      await expect(page.getByTestId('agent-tasks')).toHaveCount(0)
      await noHScroll(page)
    })
  })
}
