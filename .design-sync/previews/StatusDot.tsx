import { StatusDot } from 'minbox-web'

/** A task's status dot: working (blue, pulsing), needs you (amber), blocked, done, and a working goal. */
export function AllStatuses() {
  const rows = [
    ['Working', { status: 'working', kind: '' }],
    ['Needs you', { status: 'needs_you', kind: '' }],
    ['Blocked', { status: 'blocked', kind: '' }],
    ['Done', { status: 'done', kind: '' }],
    ['Goal, working', { status: 'working', kind: 'goal' }],
  ] as const
  return (
    <div className="flex flex-col gap-2 text-[13px] text-fg2">
      {rows.map(([l, t]) => (
        <div key={l} className="flex items-center gap-2">
          <StatusDot t={t} />
          {l}
        </div>
      ))}
    </div>
  )
}
