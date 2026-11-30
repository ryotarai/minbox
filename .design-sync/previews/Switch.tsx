import { useState } from 'react'
import { Switch } from 'minbox-web'

/** Settings rows: label and hint on the left, the switch on the right (amber when on). */
export function SettingsRows() {
  const [a, setA] = useState(true)
  const [b, setB] = useState(false)
  const [c, setC] = useState(true)
  const rows = [
    ['Notifications', 'A ding when an agent needs you', a, setA],
    ['Send viewport log to server', 'Diagnostics for layout bugs', b, setB],
    ['Show the terminal pane', 'Beside the stream on desktop', c, setC],
  ] as const
  return (
    <div className="flex w-[380px] flex-col">
      {rows.map(([l, h, on, set]) => (
        <div key={l} className="flex items-center gap-3 border-b border-line py-2.5">
          <div className="flex-1">
            <div className="text-[13px] text-fg">{l}</div>
            <div className="text-[12px] text-subtle">{h}</div>
          </div>
          <Switch on={on} onChange={set} label={l} />
        </div>
      ))}
    </div>
  )
}

/** On and off side by side. */
export function OnOff() {
  return (
    <div className="flex items-center gap-4">
      <Switch on onChange={() => {}} label="On" />
      <Switch on={false} onChange={() => {}} label="Off" />
    </div>
  )
}
