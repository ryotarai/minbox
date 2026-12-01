import { useSyncExternalStore } from 'react'
import { isMac } from './format'

// The app's global keyboard shortcuts in one place: what each does, its default key, and the key the
// person picked in Settings › Keyboard (kept in this browser). Keys are matched by their place on the
// keyboard (e.code) plus the modifiers, so a JIS or AZERTY keyboard has them in the same spot.
//
// Every shortcut needs ⌃, ⌥ or ⌘ (⇧ alone is not enough): there are no single-key shortcuts. Most
// have no key by default (unbound: the buttons and the palette reach them); the person can give one a
// key with a modifier in Settings. A key kept from an older version without a modifier is ignored.
//
// ⌘N (New message) is a default too, with a second key for a browser tab, which keeps ⌘N for itself.
//
// Left fixed (not here): Esc, Enter, the arrows and F2 (rename), ⌘↵, and the keys of the palette, the
// menus and the editors.

export type Combo = { code: string; alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean }

export type ShortcutId =
  | 'palette'
  | 'help'
  | 'new-message'
  | 'new-message-alt'
  | 'search'
  | 'reply'
  | 'next-unread'
  | 'rename'
  | 'undo'
  | 'terminal'
  | 'tasks-pane'
  | 'files'
  | 'shell'
  | 'task-switcher'
  | 'decide'
  | 'mark-read'
  | 'all-agents'

export type Shortcut = {
  id: ShortcutId
  label: string
  /** Also while typing in a text box (and, for the palette, the shell and the switcher, inside a terminal). */
  anywhere?: boolean
  /** Held to switch (the recent-tasks switcher): needs ⌥, ⌃ or ⌘, and no ⇧ (⇧ steps back). */
  hold?: boolean
  /** The default key; null: none (unbound until the person picks one). */
  def: () => Combo | null
}

const mod = (code: string): Combo => (isMac() ? { code, meta: true } : { code, ctrl: true })

const none = () => null

// A key that types nothing, also in a text box: ⌃⌥ on a Mac (⌥ alone types "å", a dead accent…, and
// people want those characters); Alt elsewhere (there Alt with a letter types nothing; Ctrl+Alt is
// AltGr on many layouts and would).
const nav = (code: string): Combo => (isMac() ? { code, ctrl: true, alt: true } : { code, alt: true })

export const SHORTCUTS: Shortcut[] = [
  { id: 'palette', label: 'Quick actions', anywhere: true, def: () => mod('KeyK') },
  { id: 'help', label: 'Keyboard help', def: none },
  // ⌃⌥F on a Mac (types nothing in a text box; no browser uses it; ⌘⇧F is Chrome's full-screen toolbar),
  // Ctrl+Shift+F elsewhere (Alt+F opens the browser's menu there). Also from a text box, not in a terminal.
  { id: 'search', label: 'Search', anywhere: true, def: () => (isMac() ? { code: 'KeyF', ctrl: true, alt: true } : { code: 'KeyF', ctrl: true, shift: true }) },
  // ⌘N / Ctrl+N: browsers keep it for a new window in a normal tab (Chrome, Safari, Firefox: the page
  // never sees it); an installed app's window (the PWA) passes it to the page. The second key (⌃⌥N on a
  // Mac, Alt+Shift+N elsewhere) is one no browser takes, so New message has a key in a tab too.
  { id: 'new-message', label: 'New message', anywhere: true, def: () => mod('KeyN') },
  { id: 'new-message-alt', label: 'New message (a key browsers let through in a tab)', anywhere: true, def: () => (isMac() ? { code: 'KeyN', ctrl: true, alt: true } : { code: 'KeyN', alt: true, shift: true }) },
  { id: 'reply', label: 'Reply: quote the selection, or focus the reply box', def: none },
  { id: 'next-unread', label: 'Next agent with unread messages', def: none },
  { id: 'rename', label: 'Rename the task (also F2)', def: none },
  { id: 'undo', label: 'Undo the last action', def: none },
  { id: 'terminal', label: "Agent's terminal (show / hide)", def: none },
  { id: 'tasks-pane', label: "Agent's tasks pane (show / fold)", def: none },
  { id: 'files', label: "Agent's files (show / hide)", def: none },
  { id: 'shell', label: "Agent's shell (show / hide)", anywhere: true, def: () => ({ code: 'Backquote', ctrl: true }) },
  // ⌃Q on every platform, the physical Control key on a Mac too (⌘Q quits the browser; Ctrl+Tab is the
  // browser's). Firefox on Linux keeps Ctrl+Q for quitting: pick another key there in Settings.
  { id: 'task-switcher', label: 'Recent tasks and agents (hold to pick)', anywhere: true, hold: true, def: () => ({ code: 'KeyQ', ctrl: true }) },
  { id: 'decide', label: 'Decision mode (when on)', def: none },
  { id: 'mark-read', label: "Mark the agent's stream read", def: none },
  { id: 'all-agents', label: 'Open Agents (type to find one, ↓ / ↑ and Enter open it)', anywhere: true, def: () => nav('KeyA') },
]

export const SHORTCUT_BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]))

const STORE = 'minbox:shortcuts'

function loadOverrides(): Partial<Record<ShortcutId, Combo>> {
  try {
    const raw = localStorage.getItem(STORE)
    const v = JSON.parse(raw ?? '{}')
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Partial<Record<ShortcutId, Combo>> = {}
    let dropped = false
    for (const [k, c] of Object.entries(v)) {
      if (!SHORTCUT_BY_ID.has(k as ShortcutId) || !c || typeof c !== 'object' || typeof (c as Combo).code !== 'string') continue
      // A single key kept from before (no ⌃, ⌥ or ⌘): ignored, the shortcut is back to its default.
      if (!hasModifier(c as Combo)) {
        dropped = true
        continue
      }
      out[k as ShortcutId] = norm(c as Combo)
    }
    if (dropped) {
      if (Object.keys(out).length) localStorage.setItem(STORE, JSON.stringify(out))
      else localStorage.removeItem(STORE)
    }
    return out
  } catch {
    return {}
  }
}

let overrides = loadOverrides()
let version = 0
const listeners = new Set<() => void>()
function changed() {
  version++
  for (const l of listeners) l()
}
if (typeof window !== 'undefined') {
  // Another tab of this browser changed them.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE && e.key !== null) return
    overrides = loadOverrides()
    changed()
  })
}

function persist() {
  try {
    if (Object.keys(overrides).length) localStorage.setItem(STORE, JSON.stringify(overrides))
    else localStorage.removeItem(STORE)
  } catch {
    /* storage off: this page's memory only */
  }
  changed()
}

function norm(c: Combo): Combo {
  const o: Combo = { code: c.code }
  if (c.ctrl) o.ctrl = true
  if (c.alt) o.alt = true
  if (c.shift) o.shift = true
  if (c.meta) o.meta = true
  return o
}

export function sameCombo(a: Combo, b: Combo): boolean {
  return a.code === b.code && !!a.alt === !!b.alt && !!a.ctrl === !!b.ctrl && !!a.meta === !!b.meta && !!a.shift === !!b.shift
}

/** The shortcut's key; null when it has none. */
export function bindingOf(id: ShortcutId): Combo | null {
  return overrides[id] ?? SHORTCUT_BY_ID.get(id)!.def()
}

export function isCustom(id: ShortcutId): boolean {
  const o = overrides[id]
  const d = SHORTCUT_BY_ID.get(id)!.def()
  return !!o && !(d && sameCombo(o, d))
}

/** A key with ⌃, ⌥ or ⌘ (every shortcut needs one; ⇧ alone is not enough). */
export function hasModifier(c: Combo): boolean {
  return !!(c.alt || c.ctrl || c.meta)
}

/** The event's key as a combo. */
export function comboOf(e: KeyboardEvent): Combo {
  return norm({ code: e.code, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey })
}

/** The key pressed is this shortcut's (its key and exactly its modifiers). */
export function matches(id: ShortcutId, e: KeyboardEvent): boolean {
  const b = bindingOf(id)
  if (!e.code || !b) return false
  return sameCombo(b, comboOf(e))
}

/** The key is this hold shortcut's, Shift or not (Shift steps back). */
export function matchesIgnoringShift(id: ShortcutId, e: KeyboardEvent): boolean {
  const b = bindingOf(id)
  return !!b && !!e.code && e.code === b.code && !!b.alt === e.altKey && !!b.ctrl === e.ctrlKey && !!b.meta === e.metaKey
}

/** The modifiers of a hold shortcut are all still down. */
export function holdHeld(id: ShortcutId, e: KeyboardEvent | { altKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  const b = bindingOf(id)
  if (!b) return false
  return (!b.alt || e.altKey) && (!b.ctrl || e.ctrlKey) && (!b.meta || e.metaKey)
}

/** The shortcuts this key is (one, unless the stored ones collide). */
export function shortcutsFor(e: KeyboardEvent): ShortcutId[] {
  if (!e.code) return []
  const c = comboOf(e)
  return SHORTCUTS.filter((s) => {
    const b = bindingOf(s.id)
    return !!b && sameCombo(b, c)
  }).map((s) => s.id)
}

/** Why a key cannot be this shortcut's ('' when it can). */
export function refusal(id: ShortcutId, c: Combo): string {
  const s = SHORTCUT_BY_ID.get(id)!
  if (s.hold && !hasModifier(c)) return `${s.label}: hold ${isMac() ? '⌥, ⌃ or ⌘' : 'Alt, Ctrl or Meta'} with the key`
  if (s.hold && c.shift) return `${s.label}: no ${isMac() ? '⇧' : 'Shift'} (it steps back)`
  if (!hasModifier(c)) return `${formatCombo(c)}: add ${isMac() ? '⌘, ⌃ or ⌥' : 'Ctrl, Alt or Meta'} (${isMac() ? '⇧' : 'Shift'} alone is not enough; single-key shortcuts are off)`
  const other = conflictWith(id, c)
  if (other) return `${formatCombo(c)} is already “${SHORTCUT_BY_ID.get(other)!.label}”`
  return ''
}

/** The other shortcut that has this key now. */
export function conflictWith(id: ShortcutId, c: Combo): ShortcutId | null {
  return (
    SHORTCUTS.find((s) => {
      const b = bindingOf(s.id)
      return s.id !== id && !!b && sameCombo(b, c)
    })?.id ?? null
  )
}

/** Sets a shortcut's key; the reason it was refused, or ''. */
export function setBinding(id: ShortcutId, c: Combo): string {
  const why = refusal(id, c)
  if (why) return why
  const n = norm(c)
  const d = SHORTCUT_BY_ID.get(id)!.def()
  if (d && sameCombo(n, d)) {
    const next = { ...overrides }
    delete next[id]
    overrides = next
  } else overrides = { ...overrides, [id]: n }
  persist()
  return ''
}

/** Back to the default key; the reason it was refused (another shortcut has it now), or ''. */
export function resetBinding(id: ShortcutId): string {
  const d = SHORTCUT_BY_ID.get(id)!.def()
  const other = d && conflictWith(id, d)
  if (d && other) return `${formatCombo(d)} is already “${SHORTCUT_BY_ID.get(other)!.label}”: change that one first`
  const next = { ...overrides }
  delete next[id]
  overrides = next
  persist()
  return ''
}

/** Every shortcut back to its default key. */
export function resetAll() {
  overrides = {}
  persist()
}

/** Re-renders when the keys change (Settings, another tab). */
export function useShortcuts(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
  )
}

const NAMES: Record<string, string> = {
  Slash: '/',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  IntlYen: '¥',
  IntlRo: 'ろ',
  Space: 'Space',
  Backspace: '⌫',
  Delete: 'Del',
  Enter: '↵',
  Escape: 'Esc',
  Tab: 'Tab',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Home: 'Home',
  End: 'End',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
}

export function keyName(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit\d$/.test(code)) return code.slice(5)
  if (/^Numpad\d$/.test(code)) return 'Num' + code.slice(6)
  return NAMES[code] ?? code
}

/** "⌥Q", "⇧N", "?", "⌘K" on a Mac; "Alt+Q", "Shift+N", "Ctrl+K" elsewhere. */
export function formatCombo(c: Combo): string {
  // ⇧/ is the question mark on US and JIS keyboards alike.
  if (c.code === 'Slash' && c.shift && !hasModifier(c)) return '?'
  const k = keyName(c.code)
  if (isMac()) return (c.ctrl ? '⌃' : '') + (c.alt ? '⌥' : '') + (c.shift ? '⇧' : '') + (c.meta ? '⌘' : '') + k
  return [c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift', c.meta && 'Meta', k].filter(Boolean).join('+')
}

/** The shortcut's key as shown (help, tooltips, the palette); '' when it has none. */
export function shortcutLabel(id: ShortcutId): string {
  const b = bindingOf(id)
  return b ? formatCombo(b) : ''
}

/** " (⌘K)" after a tooltip's text, or '' when the shortcut has no key. */
export function keyHint(id: ShortcutId): string {
  const l = shortcutLabel(id)
  return l ? ` (${l})` : ''
}

/** A key that only changes modifiers (no shortcut yet). */
export function isModifierKey(e: KeyboardEvent): boolean {
  return ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS'].includes(e.key) || /^(Shift|Control|Alt|Meta|OS)(Left|Right)$/.test(e.code)
}
