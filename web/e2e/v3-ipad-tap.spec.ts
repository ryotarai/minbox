// An iPad (a large touch screen, the wide layout): one tap on an Inbox card does its thing. iOS Safari
// treats the first tap on an element whose :hover changes what is shown as a hover and only the second
// as the click, so the Inbox's hover effects sit behind @media (hover: hover) and (pointer: fine).
// Chromium does not emulate iOS's sticky hover, so besides the taps the test checks that hovering a
// card changes nothing.
import { test, expect } from './fixtures'
import { agentReply, say, startAgent, taskNamed } from './v3'

test.use({
  viewport: { width: 1024, height: 1366 },
  hasTouch: true,
  isMobile: true,
  userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
})

test('iPad: one tap unfolds an Inbox card, one tap opens its task; hover reveals nothing on touch', async ({ page, minbox }) => {
  const a = await startAgent(minbox, 'api')
  await say(minbox, a, 'please fix the gauge reading')
  const t = await taskNamed(minbox, /Fix the gauge reading/)
  await agentReply(minbox, a, /created a task/)

  await page.goto(minbox.url)
  await expect(page.getByTestId('inbox')).toBeVisible()
  // The wide layout (sidebar, no phone tabs), as an iPad gets it.
  await expect(page.getByTestId('sidebar')).toBeVisible()
  await expect(page.getByTestId('phone-tabs')).toHaveCount(0)
  expect(await page.evaluate(() => matchMedia('(hover: none), (pointer: coarse)').matches)).toBe(true)

  const card = page.locator(`[data-testid="inbox-card"][data-task="${t.id}"]`)
  await expect(card).toBeVisible()
  const look = () => card.evaluate((el) => ({ border: getComputedStyle(el).borderColor, bg: getComputedStyle(el).backgroundColor }))
  // Hovering the card (what iOS does on the first tap) changes nothing.
  const rest = await look()
  await card.locator('.t').hover()
  expect(await look()).toEqual(rest)

  // One tap selects it (its detail beside the list); one tap on Open task opens the task.
  await card.locator('.t').tap()
  await expect(page.getByTestId('inbox-detail')).toHaveAttribute('data-task', t.id)
  await page.getByTestId('inbox-detail').getByTestId('inbox-open-task').tap()
  await expect(page.getByTestId('task-title')).toHaveText('Fix the gauge reading')
  await expect(page).toHaveURL(new RegExp(`k=${t.id}`))
})
