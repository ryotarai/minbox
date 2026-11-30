// A checklist's progress as a small ring (a row's note: the sidebar's task rows in every view and
// density, the phone's Now and Agents rows): a grey track and an
// arc for the done part in the task's status colour (amber only while it needs the person); all done, a
// full green ring with a check. Its text ("2 of 10 steps") is in its title and aria-label. Static: no
// sweep (nothing to animate under reduced motion). Shared so the task header and the iOS port can draw
// the same mark (iOS: the same geometry, 14pt, 2pt stroke, butt caps, from 12 o'clock clockwise).
import type { Step } from './data'
import { leaves, type BoardTask } from './data'

/** The status tones the ring's arc takes (SidebarTree's words: wait, work, bad, ok, subtle). */
const TONE: Record<string, string> = { wait: 'var(--mb-wait)', work: 'var(--mb-work)', bad: 'var(--mb-danger)', ok: 'var(--mb-ok)', subtle: 'var(--mb-subtle)' }

/** A task's checklist (a goal: its criteria) as done / all; null when it has none. */
export function progressOf(t: Pick<BoardTask, 'kind' | 'criteria' | 'steps'>): { done: number; all: number } | null {
  const items: Step[] = t.kind === 'goal' && t.criteria?.length ? t.criteria : leaves(t.steps ?? [])
  return items.length ? { done: items.filter((s) => s.done).length, all: items.length } : null
}

/** "2 of 10 steps" (a goal: "criteria"). */
export function progressText(done: number, all: number, goal = false): string {
  return `${done} of ${all} ${goal ? (all === 1 ? 'criterion' : 'criteria') : all === 1 ? 'step' : 'steps'}`
}

export function ProgressRing({ done, all, tone = 'subtle', size = 13, goal = false, testid }: { done: number; all: number; tone?: string; size?: number; goal?: boolean; testid?: string }) {
  const sw = 2
  const r = (size - sw) / 2
  const c = 2 * Math.PI * r
  const full = all > 0 && done >= all
  const frac = all > 0 ? Math.max(0, Math.min(1, done / all)) : 0
  const color = full ? 'var(--mb-ok)' : (TONE[tone] ?? TONE.subtle)
  const label = progressText(done, all, goal)
  return (
    <svg
      className="v-ring"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      data-testid={testid}
      data-done={done}
      data-all={all}
      data-full={full || undefined}
    >
      <title>{label}</title>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={full ? color : 'color-mix(in srgb, var(--mb-faint) 40%, transparent)'} strokeWidth={sw} />
      {!full && frac > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeDasharray={`${c * frac} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
      {full && <path d={`M${size * 0.3} ${size * 0.52} L${size * 0.45} ${size * 0.66} L${size * 0.71} ${size * 0.36}`} fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  )
}
