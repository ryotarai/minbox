// minbox's service worker: push notifications only.
//
// It caches nothing and has no fetch handler: the app is served by the minbox binary with
// content-hashed assets, and a stale cached shell would be worse than none. It shows the
// notifications the server pushes (internal/server/push.go), opens the right page when one is
// clicked, and keeps the subscription registered when the browser renews it.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  const title = data.title || 'minbox'
  const tag = data.tag || 'minbox'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag,
      // A newer message of the same task replaces the older one, and still alerts.
      renotify: true,
      icon: '/icon-192.png',
      // Android draws the status-bar icon from the badge's alpha only: a white glyph on transparency.
      badge: '/badge-96.png',
      data: { url: data.url || '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin)
  if (target.origin !== self.location.origin) return
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const own = wins.filter((c) => new URL(c.url).origin === self.location.origin)
      const win = own.find((c) => c.focused) || own.find((c) => c.visibilityState === 'visible') || own[0]
      if (win) {
        // The app routes on the URL fragment: tell the open window where to go, then bring it up.
        win.postMessage({ type: 'minbox:navigate', url: target.pathname + target.search + target.hash })
        try {
          await win.focus()
        } catch {
          /* not allowed: the window still navigated */
        }
        return
      }
      await self.clients.openWindow(target.href)
    })(),
  )
})

// The browser renewed (or dropped) the subscription: subscribe again with the same key and tell the
// server, replacing the old endpoint. Best effort: it needs this browser's sign-in to still be valid.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription
      let sub = event.newSubscription
      if (!sub) {
        let key = old && old.options && old.options.applicationServerKey
        if (!key) {
          const r = await fetch('/api/v3/push', { credentials: 'same-origin' })
          if (!r.ok) return
          key = urlB64ToBytes((await r.json()).public_key)
        }
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      }
      const body = { ...sub.toJSON(), old_endpoint: old ? old.endpoint : '' }
      await fetch('/api/v3/push/subscriptions', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    })().catch(() => {}),
  )
})

function urlB64ToBytes(s) {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(b, (c) => c.charCodeAt(0))
}
