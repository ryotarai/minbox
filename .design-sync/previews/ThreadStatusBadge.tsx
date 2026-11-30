import { ThreadStatusBadge } from 'minbox-web'

/** The four statuses: Needs action (amber), Working (blue, pulsing dot), Blocked, Finished (check). */
export function AllStatuses() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ThreadStatusBadge status="need_action" />
      <ThreadStatusBadge status="working" />
      <ThreadStatusBadge status="blocked" />
      <ThreadStatusBadge status="finished" />
    </div>
  )
}

/** In thread rows, at the right of the subject. */
export function InThreadList() {
  const rows = [
    ['Fix the login redirect loop on Safari', 'need_action'],
    ['Retry failed webhook deliveries', 'working'],
    ['Speed up the CI pipeline', 'blocked'],
    ['Write the getting-started guide', 'finished'],
  ] as const
  return (
    <div className="flex w-[380px] flex-col rounded-md border border-line bg-surface">
      {rows.map(([s, st]) => (
        <div key={s} className="flex items-center gap-2 border-b border-line px-3 py-2 text-[13px]">
          <span className="min-w-0 flex-1 truncate text-fg">{s}</span>
          <ThreadStatusBadge status={st} />
        </div>
      ))}
    </div>
  )
}

/** Light theme. */
export function LightTheme() {
  return (
    <div data-theme="light" className="flex flex-wrap gap-2 rounded-md bg-bg p-3">
      <ThreadStatusBadge status="need_action" />
      <ThreadStatusBadge status="working" />
      <ThreadStatusBadge status="blocked" />
      <ThreadStatusBadge status="finished" />
    </div>
  )
}
