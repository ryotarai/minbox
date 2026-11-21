// The agent's shell floating over the content (desktop and tablet, the default; see ShellMode in
// layout): it slides in from the right edge of the main area, under the column's header, without moving
// the layout, and slides away when the person presses or focuses anything outside it. Hidden, it stays
// mounted (the same terminal, its socket and scrollback), so showing it again is instant.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Session } from '../api'
import { ShellPane } from '../components/ShellPane'
import type { TerminalHandle } from '../components/Terminal'
import { Resizer } from './layout'

/** What a press or focus does not hide it on: the header button that toggles it (it toggles), dialogs
 *  and the palette over everything, menus, toasts. */
const KEEP = '[data-shell-float-keep], [role="dialog"], [role="menu"], [role="alertdialog"], .v-overlay, [data-testid="notice"]'

export function ShellFloat({
  sess,
  open,
  width,
  onClose,
  onDock,
  onResize,
}: {
  sess: Session
  open: boolean
  /** Its width (the shell pane's, shared with the docked pane). */
  width: number
  onClose: () => void
  onDock: () => void
  onResize: (dx: number, start: number) => void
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

  // Focus goes into the shell when it shows (the terminal also focuses itself when it first opens).
  useEffect(() => {
    if (!shown) return
    const timers = [0, 120, 400].map((ms) =>
      setTimeout(() => {
        if (!ref.current?.contains(document.activeElement)) termRef.current?.focus()
      }, ms),
    )
    return () => timers.forEach(clearTimeout)
  }, [shown])

  // Hidden again when the person presses or focuses outside it. Not on the window losing focus (another
  // app, the devtools), not on Escape (the shell needs it).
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

  // Under the column's header (its buttons, the one that toggles the shell among them, stay in reach).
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
    <div ref={clip} className="v-shellclip" style={{ top, width: width + 40 }}>
      <aside ref={ref} className="v-shellfloat" data-testid="shell-float" data-session={sess.id} data-open={shown || undefined} aria-label="Shell" aria-hidden={!open || undefined} inert={!open} style={{ width }}>
        <Resizer testid="shell-float-resizer" measure={() => ref.current?.offsetWidth ?? width} onDrag={onResize} />
        <div style={{ flex: 1, minWidth: 0, minHeight: 0, paddingLeft: 12 }}>
          <ShellPane session={sess} onClose={onClose} mode="float" onMode={onDock} termRef={termRef} />
        </div>
      </aside>
    </div>
  )
}
