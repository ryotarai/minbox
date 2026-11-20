import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createECDH, randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'

// PWA and Web Push: the manifest and the service worker are served to anyone (a browser fetches the
// manifest without credentials), and Settings › Notifications turns push on for this browser.
//
// The browser's PushManager is stubbed: its subscription points at a fake push service on 127.0.0.1
// here, so no real push service (FCM, Apple, Mozilla) is ever contacted. The server encrypts and
// signs each message for real (internal/webpush; the Go tests decrypt it).

type Hit = { path: string; headers: IncomingHttpHeaders; bytes: number }

async function fakePushService(): Promise<{ url: string; hits: Hit[]; status: { code: number }; close: () => Promise<void> }> {
  const hits: Hit[] = []
  const status = { code: 201 }
  const srv: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (d: Buffer) => chunks.push(d))
    req.on('end', () => {
      hits.push({ path: req.url ?? '', headers: req.headers, bytes: Buffer.concat(chunks).length })
      res.statusCode = status.code
      res.end()
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as AddressInfo).port
  return { url: `http://127.0.0.1:${port}`, hits, status, close: () => new Promise((r) => srv.close(() => r())) }
}

const b64url = (b: Buffer) => b.toString('base64url')

/** Replaces PushManager's subscribe / getSubscription with a subscription to the fake service. */
async function stubPushManager(page: Page, endpoint: string) {
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const keys = { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) }
  await page.addInitScript(
    ({ endpoint, keys }) => {
      // Headless Chromium answers "denied" whatever the context grants: ask, and it is granted.
      let permission: NotificationPermission = 'default'
      Object.defineProperty(Notification, 'permission', { get: () => permission })
      Notification.requestPermission = async () => (permission = 'granted')
      let current: unknown = null
      const make = (key: ArrayBuffer | null) => {
        const sub = {
          endpoint,
          expirationTime: null,
          options: { userVisibleOnly: true, applicationServerKey: key },
          toJSON: () => ({ endpoint, expirationTime: null, keys }),
          getKey: () => null,
          unsubscribe: async () => {
            current = null
            ;(window as unknown as { __pushUnsubscribed: number }).__pushUnsubscribed = ((window as unknown as { __pushUnsubscribed?: number }).__pushUnsubscribed ?? 0) + 1
            return true
          },
        }
        return sub
      }
      PushManager.prototype.subscribe = async function (opts?: PushSubscriptionOptionsInit) {
        const k = opts?.applicationServerKey
        const buf = k instanceof ArrayBuffer ? k : k && ArrayBuffer.isView(k) ? (k.buffer.slice(k.byteOffset, k.byteOffset + k.byteLength) as ArrayBuffer) : null
        current = make(buf)
        return current as PushSubscription
      }
      PushManager.prototype.getSubscription = async function () {
        return current as PushSubscription | null
      }
    },
    { endpoint, keys },
  )
}

test('the manifest and the service worker are served without a paired browser', async ({ minbox }) => {
  // A Cookie header of our own: the fixtures' fetch adds the paired browser's cookie otherwise.
  const anon = { headers: { cookie: 'none=1' } }
  const m = await fetch(minbox.url + '/manifest.webmanifest', anon)
  expect(m.status).toBe(200)
  expect(m.headers.get('content-type')).toContain('application/manifest+json')
  expect(m.headers.get('cache-control')).toBe('no-cache')
  const manifest = await m.json()
  expect(manifest).toMatchObject({ name: 'minbox', start_url: '/', scope: '/', display: 'standalone' })
  expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true)
  for (const icon of manifest.icons as { src: string }[]) expect((await fetch(minbox.url + icon.src, anon)).status).toBe(200)

  const sw = await fetch(minbox.url + '/sw.js', anon)
  expect(sw.status).toBe(200)
  expect(sw.headers.get('content-type')).toContain('javascript')
  expect(sw.headers.get('cache-control')).toBe('no-cache')
  expect(await sw.text()).toContain("addEventListener('push'")

  // The push API itself is for paired browsers only.
  expect((await fetch(minbox.url + '/api/v3/push', anon)).status).toBe(401)

  // The page links the manifest and covers the notch.
  const html = await (await fetch(minbox.url + '/', anon)).text()
  expect(html).toContain('rel="manifest"')
  expect(html).toContain('viewport-fit=cover')
})

test('turn push on for this browser, send a test, choose events, and turn it off', async ({ page, minbox }) => {
  const push = await fakePushService()
  try {
    await stubPushManager(page, `${push.url}/push/SECRETendpoint`)
    await page.goto(`${minbox.url}/#v=settings&ss=notifications`)
    const state = page.getByTestId('push-state')
    await expect(state).toHaveAttribute('data-state', 'off')

    await page.getByTestId('push-enable').click()
    await expect(state).toHaveAttribute('data-state', 'on')
    const mine = page.locator('[data-testid="push-row"][data-this="true"]')
    await expect(mine).toBeVisible()
    await expect(mine.getByTestId('push-label')).toContainText('Chrome')
    await expect(mine.getByTestId('push-status')).toHaveAttribute('data-state', 'never')
    // The endpoint (a secret) is never shown.
    await expect(page.locator('body')).not.toContainText('SECRETendpoint')
    const api = await (await fetch(minbox.url + '/api/v3/push')).json()
    expect(api.subscriptions).toHaveLength(1)
    expect(JSON.stringify(api)).not.toContain('SECRETendpoint')
    expect(api.subscriptions[0].events).toBe('all')

    // Send test: the fake push service gets an encrypted message signed with the server's key.
    await page.getByTestId('push-test').click()
    await expect(mine.getByTestId('push-test-result')).toHaveText('Test sent')
    await expect.poll(() => push.hits.length).toBe(1)
    const hit = push.hits[0]
    expect(hit.path).toBe('/push/SECRETendpoint')
    expect(hit.headers['content-encoding']).toBe('aes128gcm')
    expect(hit.headers['authorization']).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${api.public_key}$`))
    expect(hit.headers['urgency']).toBe('high')
    expect(hit.bytes).toBeGreaterThan(86)
    await expect(mine.getByTestId('push-status')).toHaveAttribute('data-state', 'ok')

    // Only the messages that need me.
    await mine.getByTestId('push-events-action').click()
    await expect.poll(async () => (await (await fetch(minbox.url + '/api/v3/push')).json()).subscriptions[0].events).toBe('action')
    await expect(mine.getByTestId('push-events-action')).toHaveAttribute('aria-checked', 'true')

    // Turn off: the server forgets it and the browser unsubscribes.
    await page.getByTestId('push-disable').click()
    await expect(state).toHaveAttribute('data-state', 'off')
    await expect(page.getByTestId('push-row')).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { __pushUnsubscribed?: number }).__pushUnsubscribed)).toBe(1)
    expect((await (await fetch(minbox.url + '/api/v3/push')).json()).subscriptions).toHaveLength(0)

    // On again; then the push service says the subscription is gone (410): it is removed.
    await page.getByTestId('push-enable').click()
    await expect(state).toHaveAttribute('data-state', 'on')
    push.status.code = 410
    await page.getByTestId('push-test').click()
    await expect(page.getByTestId('push-row')).toHaveCount(0)
    await expect(state).toHaveAttribute('data-state', 'off')
  } finally {
    await push.close()
  }
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })
  test('the push section fits a phone and says what blocks it', async ({ page, minbox }) => {
    // Notifications blocked for the site.
    await page.addInitScript(() => {
      Object.defineProperty(Notification, 'permission', { get: () => 'denied' })
    })
    await page.goto(`${minbox.url}/#v=settings&ss=notifications`)
    const state = page.getByTestId('push-state')
    await expect(state).toHaveAttribute('data-state', 'denied')
    await expect(state).toContainText('blocked')
    await expect(page.getByTestId('push-enable')).toHaveCount(0)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    const box = await page.getByTestId('push-section').boundingBox()
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
  })
})
