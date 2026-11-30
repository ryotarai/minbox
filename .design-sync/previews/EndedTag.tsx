import { EndedTag, AgentTag } from 'minbox-web'

/** Agent rows: an ended session carries the muted "Ended" label at the end of its row. */
export function InAgentList() {
  const rows = [
    { name: 'api-server', ended: false },
    { name: 'migration-2025', ended: true },
    { name: 'web-ui', ended: false, agent: 'opencode' },
    { name: 'flaky-test-hunt', ended: true },
  ]
  return (
    <div className="flex w-[280px] flex-col">
      {rows.map((r) => (
        <div key={r.name} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px]">
          <span className={r.ended ? 'flex-1 truncate text-muted' : 'flex-1 truncate text-fg'}>{r.name}</span>
          <AgentTag agent={r.agent} />
          {r.ended && <EndedTag />}
        </div>
      ))}
    </div>
  )
}
