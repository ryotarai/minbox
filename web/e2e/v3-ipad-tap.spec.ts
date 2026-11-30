// An iPad (a large touch screen, the wide layout): one tap on a task row of the sidebar opens its task.
// iOS Safari treats the first tap on an element whose :hover changes what is shown as a hover and only
// the second as the click, so the sidebar's hover effects sit behind @media (hover: hover) and (pointer:
// fine). Chromium does not emulate iOS's sticky hover, so besides the tap the test checks that hovering a
// row changes nothing.
import { test, expect } from './fixtures'
import { agentReply, say, startAgent, taskNamed } from './v3'

test.use({
  viewport: { width: 1024, height: 1366 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
})

test('iPad: one tap on a sidebar task row opens its task; hover reveals nothing on touch', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)

  // The Agents screen keeps the sidebar beside it (the wide layout, no phone tabs), as an iPad gets it.
  await page.goto(minbox.url + '/#v=agents')
  await expect(page.getByTestId('agents-view')).toBeVisible()
  await expect(page.getByTestId('sidebar')).toBeVisible()
  await expect(page.getByTestId('phone-tabs')).toHaveCount(0)
  expect(await page.evaluate(() => matchMedia('(hover: none), (pointer: coarse)').matches)).toBe(true)

  const row = page.getByTestId('sidebar').locator(`[data-testid="sb-task"][data-task="${t.id}"]`)
  await expect(row).toBeVisible()
  const look = () => row.evaluate((el) => ({ border: getComputedStyle(el).borderColor, bg: getComputedStyle(el).backgroundColor }))
  // Hovering the row (what iOS does on the first tap) changes nothing.
  const rest = await look()
  await row.hover()
  expect(await look()).toEqual(rest)

  // One tap opens the task (in its agent's page).
  await row.tap()
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page).toHaveURL(new RegExp(`k=${t.id}`))
})
