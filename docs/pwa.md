# Home-screen app and push notifications

minbox can be added to a phone's home screen as an app (a PWA), and it can send **Web Push**
notifications to that phone (or any browser) for new messages from agents, without Slack and
without minbox open.

## Requirements

- **HTTPS.** Browsers offer service workers and push only on secure origins. Reach minbox over its
  Tailscale address: `minbox start --tailscale` serves it at `https://<machine>.<tailnet>.ts.net`
  (tailscale serve). `http://localhost` also counts as secure, which is enough on the Mac itself;
  a plain `http://` LAN address is not.
- **iPhone / iPad: iOS (iPadOS) 16.4 or later, and the home-screen app.** Safari supports Web Push
  only in a web app added to the home screen, not in a Safari tab.
- **Android / desktop:** Chrome, Edge and Firefox support push in a normal tab; installing the app is
  optional.

## Install the app

1. Open minbox at its HTTPS (Tailscale) address on the phone.
2. iPhone: Share › **Add to Home Screen**. Android Chrome: menu › **Install app** (or *Add to Home
   screen*).
3. Open minbox from the new icon.

**Pair again in the app (iOS).** A home-screen app on iOS has its own cookies and storage, separate
from Safari: the app starts unpaired even when Safari on the same phone is paired. Pair it as any new
browser (accept the request on a paired browser, or with `minbox pair accept <code>` on the Mac). It
shows up as its own device in *Settings › Devices*.

## Turn on push notifications

In the app (or the browser): *Settings › Notifications › Push notifications on this device* ›
**Turn on for this browser**. The browser asks for permission; allow it. **Send test notification**
checks the whole path.

The section says what is missing when push cannot work here: not HTTPS, iOS outside the home-screen
app, notifications blocked in the browser's site settings, or a browser without push.

Each subscribed browser is listed, with the last delivery result:

- **Every message / Needs you only:** every new message from an agent, or only the ones that need
  you (an open question or commands to run). These are the same messages and the same filter as a
  Slack destination's *Notify for*.
- **Remove** stops pushes to a browser (an old phone). Revoking a device in *Settings › Devices*
  removes its subscriptions too.

Tapping a notification opens its task (or thread) in an open minbox window, or opens the app.
Notifications of one task replace each other, so a busy task shows one notification, not a pile.

## How it works

- `web/public/manifest.webmanifest` (served as `application/manifest+json`) and `web/public/sw.js`
  are static files of the embedded UI and are served without sign-in, like the app shell; the API
  they talk to is not.
- The service worker only handles `push`, `notificationclick` and `pushsubscriptionchange`. It
  caches nothing and has no fetch handler: each minbox build serves its own content-hashed UI, and a
  stale cached shell would be worse than none. It is served with `Cache-Control: no-cache`, so the
  browser picks up a new one with each release.
- The server makes a VAPID key pair (P-256) once and keeps it in `<data dir>/vapid-key` (0600).
  Subscriptions are stored in the database (`push_subscriptions`), linked to the paired device.
- Each push is encrypted for the browser (RFC 8291, `aes128gcm`) and signed with the VAPID key
  (RFC 8292), using Go's standard library only (`internal/webpush`). Messages that need you are sent
  with `Urgency: high`; a push service's `404` / `410` removes the subscription.
- The payload is small JSON: `{title, body, url, tag}`; `url` is a same-origin link
  (`/#v=task&k=…`), so the public URL setting is not needed for push.
- API (paired browsers only): `GET /api/v3/push` (VAPID public key and subscriptions),
  `POST /api/v3/push/subscriptions`, `PATCH|DELETE /api/v3/push/subscriptions/{id}`,
  `POST /api/v3/push/subscriptions/{id}/test`.

A new VAPID key (deleting `vapid-key`) invalidates every subscription: turn push on again on each
device.
