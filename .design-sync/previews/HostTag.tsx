import { AgentTag, HostTag } from 'minbox-web'

/** The host a session runs on, as a small mono tag (renders nothing without a name). */
export function Hosts() {
  return (
    <div className="flex items-center gap-2">
      <HostTag name="mac-mini" />
      <HostTag name="build-01.internal" />
      <HostTag name="devbox" phone />
    </div>
  )
}

/** In an agent row, before the agent tag. */
export function InRow() {
  return (
    <div className="flex h-8 w-[300px] items-center gap-2 px-2 text-[13px] text-fg">
      <span className="flex-1">integration-tests</span>
      <HostTag name="build-01" />
      <AgentTag agent="pi" />
    </div>
  )
}
