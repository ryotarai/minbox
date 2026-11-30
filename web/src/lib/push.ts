// Web Push on this browser: the service worker (public/sw.js), whether push can work here, and
// subscribing / unsubscribing with the server (internal/server/push.go).

import { api, type PushEvents } from '../api'
import { openChiefTask } from '../v3/chiefRoute'

/** What stands between this browser and push notifications, or 'ready' / 'enabled' state. */
export type PushSupport =
  | 'insecure' // not HTTPS (or localhost): browsers offer no service worker or push
  | 'ios-install' // iPhone / iPad Safari: push only works in the home-screen app (iOS 16.4+)
  | 'unsupported' // no service worker, PushManager or Notification
  | 'denied' // the person blocked notifications for this site
  | 'ready' // can be enabled

function isIOS(): boolean {
  const ua = navigator.userAgent
  return /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

/** Running as the installed home-screen app. */
export function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function pushSupport(): PushSupport {
  if (!window.isSecureContext) return 'insecure'
  if (isIOS() && !isStandalone()) return 'ios-install'
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  return 'ready'
}

let registering: Promise<ServiceWorkerRegistration | null> | null = null

/** Registers the service worker once (secure contexts only); null where there is none. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (registering) return registering
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return Promise.resolve(null)
  registering = navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((e) => {
    console.warn('service worker:', e)
    registering = null
    return null
  })
  // A click on a notification asks an open window to show its page (sw.js).
  navigator.serviceWorker.addEventListener('message', (ev: MessageEvent) => {
    const d = ev.data as { type?: string; url?: string } | null
    if (d?.type !== 'minbox:navigate' || !d.url) return
    const u = new URL(d.url, location.origin)
    if (u.origin !== location.origin) return
    // A task of Chief's (#v=task&k=…) while Chief's floating panel is at hand: there, the view staying.
    const h = new URLSearchParams(u.hash.replace(/^#/, ''))
    if (u.pathname === location.pathname && h.get('v') === 'task' && h.get('k') && openChiefTask(h.get('k')!)) return
    if (u.pathname === location.pathname && u.search === location.search) location.hash = u.hash
    else location.assign(u.href)
  })
  return registering
}

function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b = atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(new ArrayBuffer(b.length))
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false
  const x = new Uint8Array(a)
  return x.length === b.length && x.every((v, i) => v === b[i])
}

/** Hex SHA-256 of an endpoint (the server lists subscriptions by it, the endpoint itself masked). */
export async function endpointHash(endpoint: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** This browser's current push subscription, if any. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ready' && pushSupport() !== 'denied') return null
  const reg = await registerServiceWorker()
  if (!reg) return null
  return reg.pushManager.getSubscription()
}

/** A short name for this browser ("iPhone · Safari"). */
export function browserLabel(): string {
  const ua = navigator.userAgent
  const dev = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Browser'
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) || /CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : ''
  return [dev, br, isStandalone() ? 'app' : ''].filter(Boolean).join(' · ')
}

/**
 * Turns push on for this browser: asks for permission (call it from a click), subscribes with the
 * server's key and registers the subscription. Throws with a message the person can read.
 */
export async function enablePush(events?: PushEvents): Promise<void> {
  const support = pushSupport()
  if (support !== 'ready') throw new Error(support === 'denied' ? 'Notifications are blocked for this site in the browser settings' : 'Push notifications are not available here')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked for this site in the browser settings' : 'Notifications were not allowed')
  const reg = await registerServiceWorker()
  if (!reg) throw new Error('The service worker could not be registered')
  await navigator.serviceWorker.ready
  const { public_key } = await api.push()
  const key = b64urlToBytes(public_key)
  let sub = await reg.pushManager.getSubscription()
  // Subscribed with another key (another minbox, or a new key): start over.
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => {})
    sub = null
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const j = sub.toJSON()
  await api.pushSubscribe({ endpoint: sub.endpoint, keys: { p256dh: j.keys?.p256dh ?? '', auth: j.keys?.auth ?? '' }, label: browserLabel(), events })
}

/** Turns push off for this browser: the server forgets it and the browser unsubscribes. */
export async function disablePush(serverID?: string): Promise<void> {
  const sub = await currentSubscription()
  if (serverID) await api.pushUnsubscribe(serverID).catch(() => {})
  await sub?.unsubscribe().catch(() => {})
}
