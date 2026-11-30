// The reply box's "N picks" chip: pressing it lists the drafted answers that go with Send (the
// question over the answer), each with Remove, and Clear all; removing one unpicks it on its card.
import { test, expect, expectTerminal, typeInTerminal } from './fixtures'
import { agentReply, say, startAgent, tray } from './v3'

const SHOTS = process.env.PICKS_SHOTS

test.describe('desktop', () => {
  test.use({ requestsPlace: 'bottom' })

  test('the picks chip lists the picked answers; Remove and Clear all unpick them', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    await typeInTerminal(page, 'actions')
    await expectTerminal(page, /sent actions in thr_/)
    const items = tray(page).getByTestId('action-item')
    await expect(items).toHaveCount(2)
    await items.nth(0).getByTestId('action-done').click()
    await items.nth(1).getByTestId('action-cant').click()
    const chip = page.getByTestId('picks-chip')
    await expect(chip).toContainText('2 picks')
    await expect(chip).toHaveAttribute('aria-expanded', 'false')

    // Pressing it lists them: the question over the chosen answer; focus goes into the list.
    await chip.click()
    const list = page.getByTestId('picks-list')
    await expect(list).toBeVisible()
    await expect(chip).toHaveAttribute('aria-expanded', 'true')
    const rows = list.getByTestId('picks-item')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('Add the GitHub labels')
    await expect(rows.nth(0)).toContainText('Done')
    await expect(rows.nth(1)).toContainText('Check the staging DNS')
    await expect(rows.nth(1)).toContainText("Can't do it")
    await expect(rows.nth(0).getByTestId('picks-remove')).toBeFocused()
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/picks-desktop.png` })

    // Esc closes it; focus back on the chip.
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
    await expect(chip).toBeFocused()

    // Remove one: the count and the card's selection follow.
    await chip.click()
    await rows.nth(0).getByTestId('picks-remove').click()
    await expect(chip).toContainText('1 pick')
    await expect(rows).toHaveCount(1)
    await expect(rows.nth(0)).toContainText('Check the staging DNS')
    await expect(items.nth(0).getByTestId('action-done')).toHaveAttribute('aria-pressed', 'false')
    await expect(items.nth(1).getByTestId('action-cant')).toHaveAttribute('aria-pressed', 'true')

    // A click outside closes it.
    await page.getByTestId('composer-text').click()
    await expect(list).toHaveCount(0)

    // Clear all: the chip goes, nothing stays picked.
    await chip.click()
    await list.getByTestId('picks-clear').click()
    await expect(chip).toHaveCount(0)
    await expect(list).toHaveCount(0)
    await expect(items.nth(1).getByTestId('action-cant')).toHaveAttribute('aria-pressed', 'false')
  })

  test('the keyboard: Enter opens the list, Remove by Enter, the last one closes it', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    await typeInTerminal(page, 'actions')
    await expectTerminal(page, /sent actions in thr_/)
    const items = tray(page).getByTestId('action-item')
    await items.nth(0).getByTestId('action-done').click()
    const chip = page.getByTestId('picks-chip')
    await expect(chip).toContainText('1 pick')
    await chip.focus()
    await page.keyboard.press('Enter')
    const list = page.getByTestId('picks-list')
    await expect(list.getByTestId('picks-remove')).toBeFocused()
    await expect(list.getByTestId('picks-remove')).toHaveAccessibleName(/Remove the answer to “Add the GitHub labels”/)
    await page.keyboard.press('Enter')
    await expect(chip).toHaveCount(0)
    await expect(list).toHaveCount(0)
    await expect(page.getByTestId('composer-text')).toBeFocused()
  })
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the list on a phone: inside the screen, 44px targets, Remove unpicks', async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    await say(minbox, a, 'ASK about the deploy')
    const q = await agentReply(minbox, a, /One decision first/)
    const key = q.questions[0].key as string
    // The drafted answer, as a tap on Oregon keeps it.
    await page.addInitScript(
      ([id, k]) => localStorage.setItem('minbox:v3:answers:' + id, JSON.stringify({ [k]: { key: k, selected: ['Oregon'] } })),
      [q.id as string, key],
    )
    await page.goto(`${minbox.url}/#v=agent&s=${a.id}`)
    const chip = page.getByTestId('picks-chip')
    await expect(chip).toContainText('1 pick')
    await chip.tap()
    const list = page.getByTestId('picks-list')
    await expect(list).toBeVisible()
    const row = list.getByTestId('picks-item')
    await expect(row).toContainText('Which region should it deploy to?')
    await expect(row).toContainText('Oregon')
    const box = (await list.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
    expect(box.y).toBeGreaterThanOrEqual(0)
    const x = (await list.getByTestId('picks-remove').boundingBox())!
    expect(x.height).toBeGreaterThanOrEqual(44)
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/picks-phone.png` })
    await list.getByTestId('picks-remove').tap()
    await expect(chip).toHaveCount(0)
    await expect(list).toHaveCount(0)
    expect(await page.evaluate((id) => localStorage.getItem('minbox:v3:answers:' + id), q.id as string)).toBeNull()
  })
})
