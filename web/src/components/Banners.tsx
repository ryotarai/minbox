import { useApp } from '../lib/app'
import { hm } from '../lib/format'
import { reconnectEvents } from '../api'
import { reloadApp } from '../lib/reload'
import { Button } from './ui'

/**
 * Shown while the event stream to the server is down. It keeps reconnecting by itself and goes away
 * once the stream is back; Retry tries again now, Reload loads the page afresh (the installed app has
 * no browser reload button). On a touch screen the buttons are 44 px tall.
 */
export function ConnectionBanner({ className }: { className?: string }) {
  const { conn } = useApp()
  if (conn.connected) return null
  const btn = 'pointer-coarse:h-11 pointer-coarse:px-3.5'
  return (
    <div
      role="alert"
      data-testid="connection-banner"
      className={`mx-[max(8px,env(safe-area-inset-left))] mb-1 flex flex-wrap items-start gap-2.5 rounded-[10px] border border-danger/40 bg-dangerstrong/12 p-3 ${className ?? ''}`}
    >
      <span aria-hidden="true" className="text-[14px] leading-5 text-danger">
        △
      </span>
      <div className="flex min-w-[160px] flex-1 flex-col gap-1">
        <span className="text-[13.5px] font-semibold text-dangerfg">Lost the connection to the server</span>
        <span className="text-[12.5px] text-fg2">
          Reconnecting… (attempt {conn.attempts}).{conn.since ? ` What you see is as of ${hm(conn.since)}.` : ''}
        </span>
      </div>
      <div className="ml-auto flex shrink-0 gap-2">
        <Button size="sm" className={btn} data-testid="connection-retry" onClick={reconnectEvents}>
          Retry
        </Button>
        <Button size="sm" className={btn} data-testid="connection-reload" onClick={reloadApp}>
          Reload
        </Button>
      </div>
    </div>
  )
}
