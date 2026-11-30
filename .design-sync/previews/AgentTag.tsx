import { AgentTag, HostTag } from 'minbox-web'

/** The coding agent of a session, marked when it is not Claude Code (agent="claude" renders nothing). */
export function Agents() {
  return (
    <div className="flex items-center gap-2">
      <AgentTag agent="opencode" />
      <AgentTag agent="pi" />
      <AgentTag agent="codex" />
    </div>
  )
}

/** In agent rows: only the non-Claude agents carry a tag; phone sizes it up. */
export function InRows() {
  const rows = [
    ['api-server', 'claude'],
    ['web-ui', 'opencode'],
    ['docs-site', 'pi'],
  ]
  return (
    <div className="flex w-[280px] flex-col">
      {rows.map(([n, a]) => (
        <div key={n} className="flex h-8 items-center gap-2 px-2 text-[13px] text-fg">
          <span className="flex-1">{n}</span>
          <HostTag name={n === 'docs-site' ? 'mac-mini' : undefined} />
          <AgentTag agent={a} />
        </div>
      ))}
      <div className="flex h-9 items-center gap-2 px-2 text-[14px] text-fg">
        <span className="flex-1">web-ui (phone)</span>
        <AgentTag agent="opencode" phone />
      </div>
    </div>
  )
}
