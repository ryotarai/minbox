import { useCallback, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { isTyping } from '../lib/hotkeys'
import { useLongPress } from '../lib/useLongPress'
import { Popover, type MenuAt } from './ui'

// Right-click menus. An item gets one with `useContextMenu()` (a list: `useListContextMenu()`, one
// menu for all its rows): spread `props` on it and render the menu (a <ContextMenu>, or any menu that
// passes `at` on to its <Popover>) while `at` is set.
//   - right-click opens it at the pointer; Shift+F10 / the context-menu key opens it under the item;
//   - on touch a long press (~500 ms) opens it at the finger; moving or scrolling cancels the press,
//     and the tap that ends the press does not also open the item;
//   - the item opened on carries data-menu-open while its menu is open (it is shown highlighted); the
//     right-click does not select or open it (a list whose selection is keyboard focus, the Board,
//     moves its focus there through onOpen);
//   - fields, links, the terminal and selected text keep the browser's own menu, and so does
//     Shift+right-click anywhere.
// The menu itself (Popover with `at`): at the pointer, flipped and clamped inside the viewport, focus
// on its first item, arrows / Home / End / Enter, closes on Esc, a click outside, scroll, resize, blur.

/** Where the browser's own menu is the better one: fields, links, the terminal. */
function nativeTarget(target: EventTarget): boolean {
  return !!(target as Element).closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], a[href], .xterm, [data-native-menu]')
}

/** Text is selected inside the item (the browser's menu has Copy for it). */
function hasSelection(item: Element): boolean {
  const sel = window.getSelection()
  return !!sel && !sel.isCollapsed && !!sel.toString().trim() && !!sel.anchorNode && item.contains(sel.anchorNode)
}

/** One context menu for many items (the rows of a list): `props(item)` on each row; `item` is the one
 *  whose menu is open. key: tells rows apart (data-menu-open on the open one). */
export function useListContextMenu<T>({ longPress = true, key, onOpen }: { longPress?: boolean; key?: (item: T) => string; onOpen?: (item: T) => void } = {}) {
  const [state, setState] = useState<{ item: T; at: MenuAt } | null>(null)
  const close = useCallback(() => setState(null), [])
  const onOpenRef = useRef(onOpen)
  onOpenRef.current = onOpen
  const show = useCallback((item: T, at: MenuAt) => {
    onOpenRef.current?.(item)
    setState({ item, at })
  }, [])
  const byKey = useRef(0)
  // The selection as it was when the right button went down: on macOS the press itself selects the word under it.
  const selAtDown = useRef<{ t: number; sel: boolean } | null>(null)
  const pressed = useRef<T | null>(null)
  const lp = useLongPress((p) => pressed.current !== null && show(pressed.current, p), { pointerTypes: ['touch', 'pen'], contextMenu: false })
  const props = (item: T) => {
    const onContextMenu = (e: MouseEvent<HTMLElement>) => {
      // An element inside the item opened its own menu already.
      if (e.defaultPrevented || nativeTarget(e.target)) return
      // The contextmenu event a key sends after its keydown (not a right-click: button 2).
      const keyed = Date.now() - byKey.current < 500 && e.button !== 2
      // Shift+right-click: the browser's own menu.
      if (e.shiftKey && !keyed) return
      const down = selAtDown.current
      selAtDown.current = null
      if (down && Date.now() - down.t < 2000 ? down.sel : hasSelection(e.currentTarget)) return
      e.preventDefault()
      // The key that opened it may also send a contextmenu event (Windows): one menu, under the item.
      if (keyed) return
      const el = e.currentTarget
      // From the keyboard there is no pointer position: under the item.
      if (e.button !== 2 && e.clientX === 0 && e.clientY === 0) show(item, { el })
      else show(item, { el, x: e.clientX, y: e.clientY })
    }
    const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
      if (!((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu')) return
      if (e.defaultPrevented || isTyping(e.target)) return
      e.preventDefault()
      byKey.current = Date.now()
      show(item, { el: e.currentTarget })
    }
    const open = state !== null && (key ? key(state.item) === key(item) : state.item === item)
    return {
      'aria-haspopup': 'menu' as const,
      'data-menu-open': open ? '' : undefined,
      onContextMenu,
      onKeyDown,
      onMouseDownCapture: (e: MouseEvent<HTMLElement>) => {
        if (e.button === 2) selAtDown.current = { t: Date.now(), sel: hasSelection(e.currentTarget) }
      },
      ...(longPress
        ? {
            style: lp.style,
            onPointerDown: (e: PointerEvent<HTMLElement>) => {
              pressed.current = item
              lp.onPointerDown(e)
            },
            onPointerMove: lp.onPointerMove,
            onPointerUp: lp.onPointerUp,
            onPointerCancel: lp.onPointerCancel,
            onPointerLeave: lp.onPointerLeave,
            onClickCapture: lp.onClickCapture,
          }
        : {}),
    }
  }
  // open: from a "…" button of the item (under the button), or the keyboard of a list that keeps its own focus.
  return { item: state?.item ?? null, at: state?.at ?? null, close, open: show, props }
}

/** A context menu for one item. */
export function useContextMenu({ longPress = true }: { longPress?: boolean } = {}) {
  const m = useListContextMenu<true>({ longPress })
  const open = (at: MenuAt) => m.open(true, at)
  return { at: m.at, close: m.close, open, props: m.props(true) }
}

/** A context menu at `at` (from useContextMenu); children are MenuItems that close it themselves. */
export function ContextMenu({ at, onClose, children, className, testid = 'context-menu' }: { at: MenuAt | null; onClose: () => void; children: ReactNode; className?: string; testid?: string }) {
  return (
    <Popover anchor={null} at={at} open={!!at} onClose={onClose} className={className} testid={testid}>
      {children}
    </Popover>
  )
}

/** Puts text on the clipboard. The Clipboard API needs a secure context, and minbox is often served over
 *  plain http on a LAN or tailnet: there, a hidden textarea and execCommand('copy') do it instead. */
export async function writeClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Denied or unavailable: try the old way.
    }
  }
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'
  const prev = document.activeElement as HTMLElement | null
  document.body.appendChild(ta)
  ta.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  ta.remove()
  prev?.focus?.({ preventScroll: true })
  return ok
}

/** Copies text, saying so in a toast. */
export function copyText(text: string, toast: (s: string) => void, said = 'Copied') {
  void writeClipboard(text).then((ok) => toast(ok ? said : 'Could not copy'))
}
