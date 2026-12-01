// An agent's action request (a thing only the person can do) is answered Done or Can't do it, with an
// optional note, wherever it shows: the Actions pane (CatchupPane.tsx ConfirmCard: Can't do it and Done,
// held 5 s with Sent · Undo without a note, at once with one) and the conversation's tray
// (Requests.tsx ActionPage). The agent reads which one, and the note, under "## Actions".
import type { Page, Route } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { api, asAgent, startAgent, type Agent } from './v3'

const ROTATE = 'Rotate the staging API key'
const RENEW = 'Renew the TLS certificate'

async function askActions(m: Minbox, a: Agent) {
  const t = await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title: 'Ship the backoff', session_id: a.id })
  await asAgent(m, a, 'POST', '/api/agent/messages', {
    task_id: t.id,
    task_status: 'needs_you',
    body: 'Two things only you can do.',
    requests: [
      { kind: 'action', title: ROTATE, body: 'The old key leaked into a log.' },
      { kind: 'action', title: RENEW },
    ],
  })
  let reqs: any[] = []
  await expect.poll(async () => (reqs = (await api(m, 'GET', '/api/v3/requests?status=open')).requests).length).toBe(2)
  return { t, rotate: reqs.find((r) => r.title === ROTATE), renew: reqs.find((r) => r.title === RENEW) }
}

/** What the agent was sent: the person's messages in its stream that carry action answers ("## Actions"). */
async function answersSent(m: Minbox, a: Agent): Promise<string> {
  const s = await api(m, 'GET', `/api/v3/sessions/${a.id}/stream`)
  return (s.messages as any[])
    .filter((x) => x.author === 'user' && /^## Actions$/m.test(x.body))
    .map((x) => x.body)
    .join('\n')
}

async function mockCatchup(page: Page) {
  await page.route(/\/api\/v3\/catchup/, (route: Route) => route.fulfill({ json: { target: null, bullets: [], stale: false, generating: false, status: 'fresh', updated_at: new Date().toISOString(), checked_at: null } }))
}

test.describe('the Actions pane', () => {
  test("an action shows Can't do it and Done (no Got it); Done is held with Undo; Can't do it carries a note", async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    const r = await askActions(minbox, a)
    await mockCatchup(page)
    const sent: any[] = []
    page.on('request', (rq) => {
      if (rq.url().endsWith('/api/v3/requests/answer')) sent.push(rq.postDataJSON())
    })
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    const acts = page.getByTestId('catchup-pane').getByTestId('cu-actions')
    const card = (id: string) => acts.locator(`.cu-card[data-request="${id}"]`)
    const show = async (id: string) => {
      await expect(acts.locator('.cu-card')).toHaveCount(1)
      if (await card(id).count()) return
      await acts.getByTestId('cu-list').click()
      await acts.locator(`[data-testid="cu-list-item"][data-request="${id}"]`).click()
      await expect(card(id)).toBeVisible()
    }

    // Two plain answers, Done the primary one; no "Got it".
    await show(r.rotate.id)
    const rot = card(r.rotate.id)
    await expect(rot.getByTestId('cu-cant')).toHaveText("Can't do it")
    await expect(rot.getByTestId('cu-done')).toHaveText('Done')
    await expect(rot.getByTestId('cu-done')).toHaveClass(/\bpri\b/)
    await expect(rot.getByTestId('cu-cant')).not.toHaveClass(/\bpri\b/)
    await expect(rot.getByText('Got it')).toHaveCount(0)
    if (process.env.ACTION_SHOTS) {
      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((th) => (document.documentElement.dataset.theme = th), theme)
        await page.waitForTimeout(150)
        await page.getByTestId('catchup-pane').screenshot({ path: `${process.env.ACTION_SHOTS}/action-pane-${theme}.png` })
      }
      await page.evaluate(() => delete document.documentElement.dataset.theme)
    }
    // Done: held 5 s (Sent · Undo), then sent with its version.
    await rot.getByTestId('cu-done').click()
    await expect(rot.getByTestId('cu-sent')).toBeVisible()
    await expect(rot.getByTestId('cu-done')).toHaveAttribute('aria-pressed', 'true')
    await expect(rot.getByTestId('cu-cant')).toBeDisabled()
    expect(sent).toHaveLength(0)
    await expect.poll(() => sent.length, { timeout: 10_000 }).toBe(1)
    expect(sent[0].answers[0]).toMatchObject({ id: r.rotate.id, selected: ['Done'], version: r.rotate.version })
    await expect(card(r.rotate.id)).toHaveCount(0)

    // Can't do it without a note is held too, and Undo takes it back.
    await show(r.renew.id)
    const ren = card(r.renew.id)
    await ren.getByTestId('cu-cant').click()
    await expect(ren.getByTestId('cu-sent')).toBeVisible()
    await ren.getByTestId('cu-undo').click()
    await expect(ren.getByTestId('cu-sent')).toHaveCount(0)
    await expect(ren.getByTestId('cu-cant')).toBeEnabled()
    // With a note it goes at once, the note with it.
    await ren.getByTestId('cu-add-note').click()
    await ren.getByTestId('cu-note').fill('No access to the CA account')
    await expect(ren.getByTestId('cu-cant')).toHaveAttribute('title', "Can't do it, with your note")
    await ren.getByTestId('cu-cant').click()
    await expect.poll(() => sent.length).toBe(2)
    expect(sent[1].answers[0]).toMatchObject({ id: r.renew.id, selected: ["Can't do it"], note: 'No access to the CA account', version: r.renew.version })
    await expect(card(r.renew.id)).toHaveCount(0)

    // Stored, and what the agent reads says which one, with the note.
    const all = (await api(minbox, 'GET', '/api/v3/requests?status=all')).requests as any[]
    expect(all.find((x) => x.id === r.rotate.id)).toMatchObject({ status: 'answered', answer: { selected: ['Done'] } })
    expect(all.find((x) => x.id === r.renew.id)).toMatchObject({ status: 'answered', answer: { selected: ["Can't do it"], note: 'No access to the CA account' } })
    await expect.poll(() => answersSent(minbox, a), { timeout: 15_000 }).toContain(`- Can't do it: ${RENEW} — No access to the CA account`)
    expect(await answersSent(minbox, a)).toContain(`- Done: ${ROTATE}`)
  })
})

test.describe('the conversation', () => {
  // The tray above the reply box (a desktop window with no room for the pane), as v3-requests does.
  test.use({ requestsPlace: 'bottom', answerBar: true, viewport: { width: 1100, height: 900 } })

  test("an action is marked Done or Can't do it in the tray, with a note; the agent reads both", async ({ page, minbox }) => {
    const a = await startAgent(minbox, 'api')
    const r = await askActions(minbox, a)
    await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
    const tray = page.getByTestId('request-tray')
    await expect(tray).toBeVisible()
    const item = (title: string) => tray.getByTestId('action-item').filter({ hasText: title })
    await expect(item(ROTATE)).toBeVisible()
    await expect(tray.getByText('Got it')).toHaveCount(0)
    await item(ROTATE).getByTestId('action-done').click()
    await expect(item(ROTATE)).toHaveAttribute('data-state', 'Done')
    await tray.getByRole('button', { name: 'Add note' }).click()
    await tray.getByLabel('Note').fill('No access to the CA account')
    await item(RENEW).getByTestId('action-cant').click()
    await expect(item(RENEW)).toHaveAttribute('data-state', "Can't do it")
    await tray.getByTestId('requests-send').click()
    await expect(page.getByTestId('request-tray')).toHaveCount(0, { timeout: 15_000 })
    const all = (await api(minbox, 'GET', '/api/v3/requests?status=all')).requests as any[]
    expect(all.find((x) => x.id === r.rotate.id)).toMatchObject({ status: 'answered', answer: { selected: ['Done'] } })
    expect(all.find((x) => x.id === r.renew.id)).toMatchObject({ status: 'answered', answer: { selected: ["Can't do it"], note: 'No access to the CA account' } })
    await expect.poll(() => answersSent(minbox, a), { timeout: 15_000 }).toContain(`- Can't do it: ${RENEW} — No access to the CA account`)
    expect(await answersSent(minbox, a)).toContain(`- Done: ${ROTATE}`)
  })
})
