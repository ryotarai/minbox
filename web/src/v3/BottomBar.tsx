// The bottom bar (desktop and tablet; a phone has its tabs): one slim row across the bottom of the
// window, under the sidebar and the content, which end above it (V3App: data-bottombar). Items come in
// two places: start (left, free for what comes next) and end (right: Chief's chips, Ask Chief and its
// history; ChiefFloat). Each item is its own component; the bar only places them.
import type { ReactNode } from 'react'

export function BottomBar({ start, end }: { start?: ReactNode; end?: ReactNode }) {
  return (
    <div className="v-bbar" data-testid="bottom-bar" role="toolbar" aria-label="Bottom bar">
      <div className="v-bbar-start" data-testid="bottom-bar-start">
        {start}
      </div>
      <div className="v-bbar-end" data-testid="bottom-bar-end">
        {end}
      </div>
    </div>
  )
}
