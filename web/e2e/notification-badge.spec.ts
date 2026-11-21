import { expect, test } from './fixtures'

// Android draws a notification's status-bar icon from its `badge` image, alpha channel only. An
// opaque image (the app icon) shows as a plain white square, so every notification names a badge
// that is a white glyph on transparency, and the server serves it to anyone.

const anon = { headers: { cookie: 'none=1' } }

test('the badge is a transparent PNG served without a paired browser, and the manifest lists it as monochrome', async ({ page, minbox }) => {
  const r = await fetch(minbox.url + '/badge-96.png', anon)
  expect(r.status).toBe(200)
  expect(r.headers.get('content-type')).toBe('image/png')
  const png = Buffer.from(await r.arrayBuffer())

  // Decode it in the browser: 96×96, transparent corners, some opaque white glyph, nothing coloured.
  await page.goto(minbox.url + '/')
  const info = await page.evaluate(async (b64) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + b64
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const g = c.getContext('2d')!
    g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    const alpha = (x: number, y: number) => d[(y * c.width + x) * 4 + 3]
    let opaque = 0
    let transparent = 0
    let coloured = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) transparent++
      else if (d[i + 3] === 255) opaque++
      if (d[i + 3] === 255 && (d[i] < 250 || d[i + 1] < 250 || d[i + 2] < 250)) coloured++
    }
    const w = c.width - 1
    const h = c.height - 1
    return { w: c.width, h: c.height, corners: [alpha(0, 0), alpha(w, 0), alpha(0, h), alpha(w, h)], opaque, transparent, coloured }
  }, png.toString('base64'))
  expect(info.w).toBe(96)
  expect(info.h).toBe(96)
  expect(info.corners).toEqual([0, 0, 0, 0])
  expect(info.transparent).toBeGreaterThan(96 * 96 * 0.25)
  expect(info.opaque).toBeGreaterThan(96 * 96 * 0.2)
  expect(info.coloured).toBe(0)

  const manifest = await (await fetch(minbox.url + '/manifest.webmanifest', anon)).json()
  expect(manifest.icons).toContainEqual(expect.objectContaining({ src: '/badge-96.png', purpose: 'monochrome' }))
})

test('the service worker shows a pushed message with the monochrome badge and the full-colour icon', async ({ minbox }) => {
  const src = await (await fetch(minbox.url + '/sw.js', anon)).text()
  // Run sw.js against a fake service-worker global and dispatch a push to its handler.
  const handlers: Record<string, (e: unknown) => void> = {}
  const shown: { title: string; opts: Record<string, unknown> }[] = []
  const self = {
    addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
    location: { origin: 'https://minbox.test' },
    registration: {
      showNotification: async (title: string, opts: Record<string, unknown>) => {
        shown.push({ title, opts })
      },
    },
  }
  new Function('self', src)(self)
  let done: Promise<unknown> = Promise.resolve()
  handlers.push({
    data: { json: () => ({ title: 'api: a question', body: 'Deploy now?', tag: 'minbox:t1', url: '/#v=agent' }) },
    waitUntil: (p: Promise<unknown>) => (done = p),
  })
  await done
  expect(shown).toHaveLength(1)
  expect(shown[0].title).toBe('api: a question')
  expect(shown[0].opts).toMatchObject({ body: 'Deploy now?', tag: 'minbox:t1', badge: '/badge-96.png', icon: '/icon-192.png' })
  expect((await fetch(minbox.url + String(shown[0].opts.badge), anon)).status).toBe(200)
})
