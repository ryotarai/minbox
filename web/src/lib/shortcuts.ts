import { useSyncExternalStore } from 'react'
import { isMac } from './format'

// The app's global keyboard shortcuts in one place: what each does, its default key, and the key the
// person picked in Settings › Keyboard (kept in this browser). Keys are matched by their place on the
// keyboard (e.code) plus the modifiers, so a JIS or AZERTY keyboard has them in the same spot.
//
// Left fixed (not here): Esc, Enter, the arrows and F2 (aliases of J/K and E), the "g b" / "g a" key
// sequences, and the keys local to one view or dialog (the stream's N/Q/O/F/[/]/E, Decision mode's
// S/Z/1-9, the palette's and the editors' own keys).

export type Combo = { code: string; alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean }

export type ShortcutId =
  | 'palette'
  | 'help'
  | 'new-message'
  | 'search'
  | 'reply'
  | 'next-unread'
  | 'rename'
  | 'board-down'
  | 'board-up'
  | 'done'
  | 'undo'
  | 'terminal'
  | 'tasks-pane'
  | 'files'
  | 'shell'
  | 'task-switcher'
  | 'decide'

export type Shortcut = {
  id: ShortcutId
  label: string
  /** Also while typing in a text box (and, for the palette and the shell, inside a terminal). */
  anywhere?: boolean
  /** Held to switch (the recent-tasks switcher): needs ⌥, ⌃ or ⌘, and no ⇧ (⇧ steps back). */
  hold?: boolean
  def: () => Combo
}

const mod = (code: string): Combo => (isMac() ? { code, meta: true } : { code, ctrl: true })

export const SHORTCUTS: Shortcut[] = [
  { id: 'palette', label: 'Quick actions', anywhere: true, def: () => mod('KeyK') },
  { id: 'help', label: 'Keyboard help', def: () => ({ code: 'Slash', shift: true }) },
  { id: 'new-message', label: 'New message', def: () => ({ code: 'KeyN', shift: true }) },
  { id: 'search', label: 'Search', def: () => ({ code: 'Slash' }) },
  { id: 'reply', label: 'Reply: quote the selection, or focus the reply box', def: () => ({ code: 'KeyR' }) },
  { id: 'next-unread', label: 'Next agent with unread messages', def: () => ({ code: 'KeyN' }) },
  { id: 'rename', label: 'Rename the task (also F2)', def: () => ({ code: 'KeyE' }) },
  { id: 'board-down', label: 'Board: move down (also ↓)', def: () => ({ code: 'KeyJ' }) },
  { id: 'board-up', label: 'Board: move up (also ↑)', def: () => ({ code: 'KeyK' }) },
  { id: 'done', label: 'Done / reopen the focused task', def: () => ({ code: 'KeyX' }) },
  { id: 'undo', label: 'Undo the last action', def: () => ({ code: 'KeyZ' }) },
  { id: 'terminal', label: "Agent's terminal (show / hide)", def: () => ({ code: 'KeyT' }) },
  { id: 'tasks-pane', label: "Agent's tasks pane (show / fold)", def: () => ({ code: 'KeyT', shift: true }) },
  { id: 'files', label: "Agent's files (show / hide)", def: () => ({ code: 'KeyF', shift: true }) },
  { id: 'shell', label: "Agent's shell (show / hide)", anywhere: true, def: () => ({ code: 'Backquote', ctrl: true }) },
  { id: 'task-switcher', label: 'Recent tasks (hold to pick)', anywhere: true, hold: true, def: () => ({ code: 'KeyQ', alt: true }) },
  { id: 'decide', label: 'Decision mode (when on)', def: () => ({ code: 'KeyD', shift: true }) },
]

export const SHORTCUT_BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]))

/** Keys that are not free to pick: [code, why] (with no modifier but ⇧, as they work). */
const RESERVED: { c: Combo; why: string }[] = [
  { c: { code: 'Escape' }, why: 'Esc closes and goes back' },
  { c: { code: 'Enter' }, why: 'Enter opens' },
  { c: { code: 'Tab' }, why: 'Tab moves the focus' },
  { c: { code: 'ArrowUp' }, why: '↑ moves on the Board' },
  { c: { code: 'ArrowDown' }, why: '↓ moves on the Board' },
  { c: { code: 'F2' }, why: 'F2 renames the task' },
  { c: { code: 'KeyG' }, why: 'G starts g b / g a (go to)' },
]

const STORE = 'minbox:shortcuts'

function loadOverrides(): Partial<Record<ShortcutId, Combo>> {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '{}')
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: Partial<Record<ShortcutId, Combo>> = {}
    for (const [k, c] of Object.entries(v)) {
      if (SHORTCUT_BY_ID.has(k as ShortcutId) && c && typeof c === 'object' && typeof (c as Combo).code === 'string') out[k as ShortcutId] = norm(c as Combo)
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

export function bindingOf(id: ShortcutId): Combo {
  return overrides[id] ?? SHORTCUT_BY_ID.get(id)!.def()
}

export function isCustom(id: ShortcutId): boolean {
  const o = overrides[id]
  return !!o && !sameCombo(o, SHORTCUT_BY_ID.get(id)!.def())
}

/** A key with ⌃, ⌥ or ⌘ (single keys go off with Settings › Single-key shortcuts). */
export function hasModifier(c: Combo): boolean {
  return !!(c.alt || c.ctrl || c.meta)
}

/** The event's key as a combo. */
export function comboOf(e: KeyboardEvent): Combo {
  return norm({ code: e.code, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey })
}

/** The key pressed is this shortcut's (its key and exactly its modifiers). */
export function matches(id: ShortcutId, e: KeyboardEvent): boolean {
  if (!e.code) return false
  return sameCombo(bindingOf(id), comboOf(e))
}

/** The key is this hold shortcut's, Shift or not (Shift steps back). */
export function matchesIgnoringShift(id: ShortcutId, e: KeyboardEvent): boolean {
  const b = bindingOf(id)
  return !!e.code && e.code === b.code && !!b.alt === e.altKey && !!b.ctrl === e.ctrlKey && !!b.meta === e.metaKey
}

/** The modifiers of a hold shortcut are all still down. */
export function holdHeld(id: ShortcutId, e: KeyboardEvent | { altKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean {
  const b = bindingOf(id)
  return (!b.alt || e.altKey) && (!b.ctrl || e.ctrlKey) && (!b.meta || e.metaKey)
}

/** The shortcuts this key is (one, unless the stored ones collide). */
export function shortcutsFor(e: KeyboardEvent): ShortcutId[] {
  if (!e.code) return []
  const c = comboOf(e)
  return SHORTCUTS.filter((s) => sameCombo(bindingOf(s.id), c)).map((s) => s.id)
}

/** Why a key cannot be this shortcut's ('' when it can). */
export function refusal(id: ShortcutId, c: Combo): string {
  const s = SHORTCUT_BY_ID.get(id)!
  if (s.hold && !hasModifier(c)) return `${s.label}: hold ${isMac() ? '⌥, ⌃ or ⌘' : 'Alt, Ctrl or Meta'} with the key`
  if (s.hold && c.shift) return `${s.label}: no ${isMac() ? '⇧' : 'Shift'} (it steps back)`
  if (!hasModifier(c)) {
    const r = RESERVED.find((x) => x.c.code === c.code)
    if (r) return `${formatCombo(c)} is taken: ${r.why}`
  }
  const other = conflictWith(id, c)
  if (other) return `${formatCombo(c)} is already “${SHORTCUT_BY_ID.get(other)!.label}”`
  return ''
}

/** The other shortcut that has this key now. */
export function conflictWith(id: ShortcutId, c: Combo): ShortcutId | null {
  return SHORTCUTS.find((s) => s.id !== id && sameCombo(bindingOf(s.id), c))?.id ?? null
}

/** Sets a shortcut's key; the reason it was refused, or ''. */
export function setBinding(id: ShortcutId, c: Combo): string {
  const why = refusal(id, c)
  if (why) return why
  const n = norm(c)
  if (sameCombo(n, SHORTCUT_BY_ID.get(id)!.def())) delete overrides[id]
  else overrides = { ...overrides, [id]: n }
  persist()
  return ''
}

/** Back to the default key; the reason it was refused (another shortcut has it now), or ''. */
export function resetBinding(id: ShortcutId): string {
  const d = SHORTCUT_BY_ID.get(id)!.def()
  const other = conflictWith(id, d)
  if (other) return `${formatCombo(d)} is already “${SHORTCUT_BY_ID.get(other)!.label}”: change that one first`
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

/** The shortcut's key as shown (help, tooltips, the palette). */
export function shortcutLabel(id: ShortcutId): string {
  return formatCombo(bindingOf(id))
}

/** A key that only changes modifiers (no shortcut yet). */
export function isModifierKey(e: KeyboardEvent): boolean {
  return ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS'].includes(e.key) || /^(Shift|Control|Alt|Meta|OS)(Left|Right)$/.test(e.code)
}
