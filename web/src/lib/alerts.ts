// Ways minbox gets the person's attention: the tab title and favicon count,
// browser notifications and a two-tone chime.

let audio: AudioContext | null = null

/** "Ding-dong": two soft sine tones, made on the fly (no asset). */
export function dingDong() {
  try {
    audio ??= new AudioContext()
    const ctx = audio
    const tone = (freq: number, at: number) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.type = 'sine'
      o.frequency.value = freq
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at)
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + at + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.55)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + at)
      o.stop(ctx.currentTime + at + 0.6)
    }
    tone(880, 0)
    tone(660, 0.28)
  } catch {
    /* no audio */
  }
}

let baseIcon: HTMLImageElement | null = null

/** Draws the favicon with a count badge (0 clears it). */
export function setFaviconCount(n: number) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) return
  if (!link.dataset.base) link.dataset.base = link.href
  if (n <= 0) {
    link.href = link.dataset.base
    return
  }
  const draw = () => {
    try {
      drawBadge(link, n)
    } catch {
      /* no canvas: the favicon stays as it is */
    }
  }
  if (baseIcon?.complete) draw()
  else {
    baseIcon = new Image()
    baseIcon.onload = draw
    baseIcon.src = link.dataset.base
  }
}

function drawBadge(link: HTMLLinkElement, n: number) {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')
  if (!g || !baseIcon) return
  g.drawImage(baseIcon, 0, 0, 64, 64)
  g.fillStyle = '#e5664a'
  g.beginPath()
  g.arc(46, 18, 18, 0, Math.PI * 2)
  g.fill()
  g.fillStyle = '#fff'
  g.font = 'bold 26px system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(n > 9 ? '9+' : String(n), 46, 19)
  link.href = c.toDataURL('image/png')
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  try {
    return 'Notification' in window ? Notification.permission : 'unsupported'
  } catch {
    return 'unsupported'
  }
}

export async function requestNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (!('Notification' in window)) return 'unsupported'
  try {
    return await Notification.requestPermission()
  } catch {
    return 'unsupported'
  }
}

export type NotifyOptions = {
  /** The same-origin link a click opens when the service worker shows it ("/#s=…"); sw.js reads data.url. */
  url?: string
  /** Notifications with the same tag replace each other. Default: "minbox". */
  tag?: string
  /** Run on a click when the page itself shows the notification (desktop without a service worker). */
  onClick?: () => void
  /**
   * Show it even when this browser has a Web Push subscription. By default it is skipped then: the
   * server pushes the same agent message to this browser (sw.js shows it), and two notifications
   * for one event is noise.
   */
  evenWithPush?: boolean
}

/** The service worker registration once it is active; null where there is none (never hangs). */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  const reg = await navigator.serviceWorker.getRegistration()
  if (!reg) return null
  if (reg.active) return reg
  // Registered but still installing: wait for it a little.
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 3000))])
}

/**
 * Shows an OS notification: through the service worker when there is one (Android Chrome has no
 * page notifications, `new Notification` always throws "Illegal constructor" there), else the
 * page's own Notification (desktop). Never throws: a notification that cannot be shown is dropped.
 */
export function notify(title: string, body: string, opts: NotifyOptions = {}): void {
  try {
    if (notificationPermission() !== 'granted') return
    show(title, body, opts).catch((e: unknown) => console.warn('notification:', e))
  } catch (e) {
    console.warn('notification:', e)
  }
}

/**
 * The notification's small icon. Android draws the status-bar icon from this image's alpha alone,
 * so it is a white glyph on transparency (web/public/badge.svg); an opaque icon shows as a square.
 */
const BADGE = '/badge-96.png'

async function show(title: string, body: string, opts: NotifyOptions) {
  const tag = opts.tag ?? 'minbox'
  const reg = await activeRegistration().catch(() => null)
  if (reg) {
    if (!opts.evenWithPush) {
      const sub = await Promise.resolve(reg.pushManager?.getSubscription()).catch(() => null)
      if (sub) return
    }
    await reg.showNotification(title, { body, tag, icon: '/icon-192.png', badge: BADGE, data: { url: opts.url ?? '/' } })
    return
  }
  if (typeof Notification !== 'function') return
  try {
    const n = new Notification(title, { body, tag, icon: '/favicon.svg', badge: BADGE })
    n.onclick = () => {
      window.focus()
      opts.onClick?.()
      n.close()
    }
  } catch {
    /* no page notifications here (Android Chrome): nothing to show */
  }
}
