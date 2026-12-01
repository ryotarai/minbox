// The answer dock on a phone and a narrow tablet (CatchupPane.tsx ActionsDock, catchup.css .cu-dock): a
// surface of its own attached to the reply box, not one more message of the stream.
//  - Its own fill (`dock`, not the stream's `bg`) and the Dock edge shadow on top.
//  - Compact: the head line, the title (two lines at most), the answers. A long body is folded to one
//    line with Details; Details shows it whole inside the dock, which then scrolls in itself.
//  - Folded, it takes at most 35% of the screen; the reply box shows under it.
// Widths: an iPhone (390), an iPhone Duo's outer screen (466x678), its inner screen upright (669x867)
// and turned (951x585).
// DOCK_SHOTS=<dir> saves a screenshot at each size (folded, and opened for the first).
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, type Minbox } from './fixtures'
import { asAgent, startAgent, type Agent } from './v3'

async function api(m: Minbox, method: string, path: string, body?: unknown): Promise<any> {
  const r = await fetch(m.url + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`)
  return text ? JSON.parse(text) : null
}

const SHOTS = process.env.DOCK_SHOTS
const TAG = process.env.DOCK_TAG ?? 'after'
async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

async function task(m: Minbox, a: Agent, title: string) {
  return (await api(m, 'POST', '/api/v3/tasks', { project_id: a.project_id, title, session_id: a.id })) as { id: string; title: string }
}

const BODY = [
  'minbox の iOS アプリを iPhone Duo のシミュレーターで確かめています。折る・開く・回転はコマンドからはできず、Xcode の Device Hub のボタンからだけ操作できます。',
  '',
  'やってほしいこと（時間のあるときで構いません）：',
  '',
  '1. `cd ios && xcodegen generate && open Minbox.xcodeproj` で開き、シミュレーターで Run',
  '2. Device Hub で開いた状態にして、左右 2 ペインになるか',
  '3. タスクを開いて入力欄に何か書き、ファイルも添付した状態で折りたたむ→開く',
  '4. 外側と、内側の横向きで、ツールバーが横のレールに出るか',
  '',
  'おかしなところがあれば、スクリーンショットを送ってください。問題がなければ Done を押してください。The **last line**.',
].join('\n')

const SIZES = [
  { name: '390x844', width: 390, height: 844 },
  { name: '466x678', width: 466, height: 678 },
  { name: '669x867', width: 669, height: 867 },
  { name: '951x585', width: 951, height: 585 },
]

for (const vp of SIZES) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true })

    test(`${vp.name}: the dock is its own surface above the reply box; the body folds to Details; at most 35% of the screen`, async ({ page, minbox }) => {
      const a = await startAgent(minbox, 'minbox')
      const b = await startAgent(minbox, 'web-ui', 'other')
      const t = await task(minbox, a, 'iOS app')
      const tb = await task(minbox, b, 'Elsewhere')
      for (let i = 0; i < 3; i++)
        await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'working', body: `了解です。まず読むだけで対象を洗い出します (${i + 1})。\n\n- main のコミットのうち、平日の日中に当たるもの\n- 書き換えの影響：タグ、マージ、作業中のブランチ` })
      await asAgent(minbox, a, 'POST', '/api/agent/messages', { task_id: t.id, task_status: 'needs_you', body: 'Please check on the simulator.', requests: [{ kind: 'action', title: 'iPhone Duo シミュレーターで、開いた状態と折りたたみの切り替えを確かめる', body: BODY }] })
      await asAgent(minbox, b, 'POST', '/api/agent/messages', { task_id: tb.id, task_status: 'needs_you', body: 'Two more.', requests: [{ kind: 'question', title: 'Which one?', choices: [{ label: 'A' }, { label: 'B' }] }, { kind: 'action', title: 'Rotate the key' }] })
      await expect.poll(async () => ((await api(minbox, 'GET', '/api/v3/requests?status=open')).requests as any[]).length).toBe(3)
      await page.goto(minbox.url + `/#v=agent&s=${a.id}`)
      const dock = page.getByTestId('action-dock')
      // 951x585 may have room for the Actions pane instead (no dock there).
      const pane = page.getByTestId('catchup-pane')
      await expect(dock.or(pane).first()).toBeVisible()
      if (!(await dock.isVisible())) {
        await shot(page, `${TAG}-${vp.name}`)
        test.skip(true, 'the Actions pane shows at this size')
        return
      }
      await expect(dock).toContainText('1 here · 2 more elsewhere')
      await shot(page, `${TAG}-${vp.name}`)

      // Its own surface: a fill unlike the stream's, and an edge (the Dock edge shadow).
      for (const theme of ['light', 'dark']) {
        await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
        const look = await dock.evaluate((e) => {
          const conv = e.parentElement!.querySelector('.v-convwrap')!
          const cs = getComputedStyle(e)
          return { bg: cs.backgroundColor, conv: getComputedStyle(conv).backgroundColor, shadow: cs.boxShadow, radius: cs.borderTopLeftRadius }
        })
        expect(look.conv).not.toBe('rgba(0, 0, 0, 0)')
        expect(look.bg).not.toBe(look.conv)
        expect(look.bg).not.toBe('rgba(0, 0, 0, 0)')
        expect(look.shadow).not.toBe('none')
        expect(look.radius).not.toBe('0px')
        if (theme === 'dark') await shot(page, `${TAG}-${vp.name}-dark`)
      }
      await page.evaluate(() => (document.documentElement.dataset.theme = 'light'))

      // Compact: the body folded to one line with Details; the answer and the reply box show.
      const body = dock.getByTestId('cu-confirm-body')
      await expect(body).toHaveCount(0)
      const peek = dock.getByTestId('cu-body-peek')
      await expect(peek).toBeVisible()
      await expect(peek).toHaveAttribute('aria-expanded', 'false')
      const vh = vp.height
      const h = (await dock.boundingBox())!.height
      console.log(`dock ${vp.name}: folded ${Math.round(h)}px = ${Math.round((h / vh) * 100)}% of ${vh}`)
      expect(h).toBeLessThanOrEqual(vh * 0.35)
      await expect(dock.getByTestId('cu-gotit')).toBeInViewport()
      const composer = page.locator('.v-composer').first()
      await expect(composer).toBeInViewport()
      // The dock sits right above the reply box.
      const cb = (await composer.boundingBox())!
      const db = (await dock.boundingBox())!
      expect(Math.abs(db.y + db.height - cb.y)).toBeLessThanOrEqual(1)

      // Details: the whole body, in the dock, which scrolls inside itself (at most 35% too).
      await peek.tap()
      await expect(body).toBeVisible()
      await expect(body.locator('li')).toHaveCount(4)
      await expect(body.locator('strong', { hasText: 'last line' })).toBeAttached()
      await expect(dock.getByTestId('cu-body-less')).toBeVisible()
      const h2 = (await dock.boundingBox())!.height
      console.log(`dock ${vp.name}: opened ${Math.round(h2)}px = ${Math.round((h2 / vh) * 100)}% of ${vh}`)
      expect(h2).toBeLessThanOrEqual(vh * 0.35 + 1)
      await expect(composer).toBeInViewport()
      await shot(page, `${TAG}-${vp.name}-details`)
      const got = dock.getByTestId('cu-gotit')
      await got.scrollIntoViewIfNeeded()
      await expect(got).toBeInViewport()
      // Less folds it again.
      await dock.getByTestId('cu-body-less').tap()
      await expect(body).toHaveCount(0)
      await got.tap()
      await expect.poll(async () => ((await api(minbox, 'GET', '/api/v3/requests?status=open')).requests as any[]).length).toBe(2)
    })
  })
}
