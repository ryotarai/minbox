// The agent's terminal, its shell or its files floating over the content (desktop and tablet, the
// default; see FloatMode in layout): it slides in from the right edge of the main area, under the
// column's header, without moving the layout, and slides away when the person presses or focuses anything
// outside it. Hidden, it stays mounted (the same terminal, its socket and scrollback; the files' tree as it
// was), so showing it again is instant. One shows at a time: opening one hides the others (V3App keeps
// which one is over the content).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Session } from '../api'
import type { TerminalHandle } from '../components/Terminal'
import { Resizer, type FloatKind } from './layout'

/** What a press or focus does not hide it on: the header buttons that toggle the floats (they toggle, or
 *  switch to the other one), dialogs and the palette over everything, menus, toasts. */
const KEEP = '[data-float-keep], [role="dialog"], [role="menu"], [role="alertdialog"], .v-overlay, [data-testid="notice"]'

export function PaneFloat({
  kind,
  label,
  sess,
  open,
  width,
  onClose,
  onResize,
  children,
}: {
  kind: FloatKind
  /** Its name for assistive tech ("Shell", "Claude Code terminal", "Files"). */
  label: string
  sess: Session
  open: boolean
  /** Its width (its pane's, shared with the docked pane). */
  width: number
  onClose: () => void
  onResize: (dx: number, start: number) => void
  /** The pane in it; the ref is its terminal's, focused when the float shows (no terminal, as the
   *  files': the float itself takes the focus). */
  children: (termRef: RefObject<TerminalHandle | null>) => ReactNode
}) {
  const clip = useRef<HTMLDivElement>(null)
  const ref = useRef<HTMLElement>(null)
  const termRef = useRef<TerminalHandle>(null)
  // Mounted the first time it opens, then kept (hidden) while this agent's page stays.
  const [mounted, setMounted] = useState(open)
  // In view: a frame after it mounts, so it slides in the first time too.
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!open) return setShown(false)
    setMounted(true)
    let id = requestAnimationFrame(() => (id = requestAnimationFrame(() => setShown(true))))
    return () => cancelAnimationFrame(id)
  }, [open])

  // Focus goes into its terminal when it shows (the terminal also focuses itself when it first opens);
  // with none (the files), into the float, so its keys and a focus elsewhere work as with the others.
  useEffect(() => {
    if (!shown) return
    const timers = [0, 120, 400].map((ms) =>
      setTimeout(() => {
        if (ref.current?.contains(document.activeElement)) return
        if (termRef.current) termRef.current.focus()
        else ref.current?.focus({ preventScroll: true })
      }, ms),
    )
    return () => timers.forEach(clearTimeout)
  }, [shown])

  // Hidden again when the person presses or focuses outside it. Not on the window losing focus (another
  // app, the devtools), not on Escape (the terminal needs it: Claude Code's interrupt, the shell's own).
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const keep = (t: EventTarget | null) => {
      if (!(t instanceof Node)) return true
      if (ref.current?.contains(t)) return true
      const el = t instanceof Element ? t : t.parentElement
      return !!el?.closest(KEEP)
    }
    const down = (e: PointerEvent) => !keep(e.target) && closeRef.current()
    const focus = (e: FocusEvent) => !keep(e.target) && closeRef.current()
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('focusin', focus, true)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('focusin', focus, true)
    }
  }, [open])

  // Under the column's header (its buttons, the ones that toggle the floats among them, stay in reach).
  const [top, setTop] = useState(0)
  useLayoutEffect(() => {
    const head = clip.current?.parentElement?.querySelector<HTMLElement>(':scope > .v-col > .v-head')
    if (!head) return
    const set = () => setTop(head.offsetHeight)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(head)
    return () => ro.disconnect()
  }, [mounted, open])

  if (!mounted) return null
  return (
    // Its clip: it slides out of view, never out of the page.
    <div ref={clip} className="v-floatclip" data-float={kind} style={{ top, width: width + 40 }}>
      <aside ref={ref} className="v-panefloat" data-testid={kind + '-float'} data-session={sess.id} data-open={shown || undefined} aria-label={label} aria-hidden={!open || undefined} inert={!open} tabIndex={-1} style={{ width }}>
        <Resizer testid={kind + '-float-resizer'} measure={() => ref.current?.offsetWidth ?? width} onDrag={onResize} />
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, paddingLeft: kind === 'shell' ? 12 : 0, overflow: kind === 'files' ? 'hidden' : undefined }}>{children(termRef)}</div>
      </aside>
    </div>
  )
}
