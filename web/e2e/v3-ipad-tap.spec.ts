// An iPad (a large touch screen, the wide layout): one tap on a Board row opens its task. iOS Safari
// treats the first tap on an element whose :hover changes what is shown (the row's ⋯ fading in) as a
// hover and only the second as the click, so the Board's hover effects sit behind
// @media (hover: hover) and (pointer: fine), and on touch the ⋯ is always shown. Chromium does not
// emulate iOS's sticky hover, so besides the tap the test checks that hovering a row changes nothing.
import { test, expect } from './fixtures'
import { agentReply, say, startAgent, taskNamed } from './v3'

test.use({
  viewport: { width: 1024, height: 1366 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
})

test('iPad: one tap on a Board row opens the task; hover reveals nothing on touch', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)

  await page.goto(minbox.url)
  await expect(page.getByTestId('board')).toBeVisible()
  // The wide layout (sidebar, no phone tabs), as an iPad gets it.
  await expect(page.getByTestId('sidebar')).toBeVisible()
  await expect(page.getByTestId('phone-tabs')).toHaveCount(0)
  expect(await page.evaluate(() => matchMedia('(hover: none), (pointer: coarse)').matches)).toBe(true)

  const row = page.locator(`[data-testid="task-row"][data-task="${t.id}"]`)
  const more = row.getByTestId('task-row-more')
  await expect(more).toBeVisible()
  const look = () =>
    more.evaluate((el) => {
      const line = el.closest('.v-line')!
      return { more: getComputedStyle(el).opacity, bg: getComputedStyle(line).backgroundColor }
    })
  // On touch the ⋯ is shown at rest, and hovering the row (what iOS does on the first tap) changes nothing.
  const rest = await look()
  expect(rest.more).toBe('1')
  await row.locator('.v-t').hover()
  expect(await look()).toEqual(rest)

  // One tap opens the task.
  await row.locator('.v-t').tap()
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page).toHaveURL(new RegExp(`k=${t.id}`))
})
