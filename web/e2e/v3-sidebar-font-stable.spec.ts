// The desktop sidebar keeps the person's text size on every screen. My issues and Slack are not
// V3App's screens (web/src/App.tsx): they draw the sidebar themselves (StandaloneSidebar), which once
// sat outside .v-app and so fell back to the browser's 16px instead of the app's 13px.
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { FAKE_USER_TOKEN } from './fake-slack-user'
import { api } from './v3'

type Metrics = { item: string; label: string; lineHeight: string; width: number }

async function sidebarMetrics(page: Page): Promise<Metrics> {
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('nav-inbox')).toBeVisible()
  return sb.evaluate((nav) => {
    const item = nav.querySelector<HTMLElement>('[data-testid="nav-inbox"]')!
    const label = nav.querySelector<HTMLElement>('[data-testid="my-issues"]')!
    return {
      item: getComputedStyle(item).fontSize,
      label: getComputedStyle(label).fontSize,
      lineHeight: getComputedStyle(item).lineHeight,
      width: Math.round(nav.getBoundingClientRect().width),
    }
  })
}

test('desktop: text size 13; the sidebar nav has one font size on Inbox, Tasks, My issues and Slack', async ({ page, minbox }) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1400, height: 860 })
  await api(minbox, 'PUT', '/api/settings', { text_size: 13 })
  // Linear and Slack connected (the fakes on loopback), so the sidebar shows My issues and Slack.
  await page.goto(`${minbox.url}/#v=settings&ss=integrations`)
  await page.getByTestId('linear-connect').click()
  await expect(page.getByTestId('linear-status')).toHaveText('Connected', { timeout: 15_000 })
  await page.getByTestId('slack-token').fill(FAKE_USER_TOKEN)
  await page.getByTestId('slack-connect').click()
  await expect(page.getByTestId('slack-status')).toHaveText('Connected')

  await page.goto(minbox.url)
  const sb = page.getByTestId('sidebar')
  await expect(sb.getByTestId('my-issues')).toBeVisible()
  await expect(sb.getByTestId('slack-entry')).toBeVisible()
  const inbox = await sidebarMetrics(page)
  expect(inbox.item).toBe('13px')

  await sb.getByTestId('nav-tasks').click()
  await expect(page).toHaveURL(/#v=alltasks/)
  expect(await sidebarMetrics(page)).toEqual(inbox)

  await sb.getByTestId('my-issues').click()
  await expect(page.getByTestId('issues-screen')).toBeVisible()
  expect(await sidebarMetrics(page)).toEqual(inbox)

  await page.getByTestId('sidebar').getByTestId('slack-entry').click()
  await expect(page.getByTestId('slack-screen')).toBeVisible()
  expect(await sidebarMetrics(page)).toEqual(inbox)

  await page.getByTestId('sidebar').getByTestId('nav-inbox').click()
  await expect(page.getByTestId('v3-app')).toBeVisible()
  expect(await sidebarMetrics(page)).toEqual(inbox)
})
