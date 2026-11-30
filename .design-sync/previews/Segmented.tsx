import { useState } from 'react'
import { Segmented } from 'minbox-web'

/** The theme picker in Settings (md, the default). */
export function Theme() {
  const [v, setV] = useState('dark')
  return <Segmented value={v} onChange={setV} options={[{ value: 'system', label: 'System' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }]} />
}

/** sm in a filter bar. */
export function Small() {
  const [v, setV] = useState('open')
  return <Segmented size="sm" value={v} onChange={setV} options={[{ value: 'open', label: 'Open' }, { value: 'later', label: 'Later' }, { value: 'done', label: 'Done' }]} />
}

/** lg: full width, equal segments (phone sheets). */
export function Large() {
  const [v, setV] = useState('tasks')
  return (
    <div className="w-[320px]">
      <Segmented size="lg" value={v} onChange={setV} options={[{ value: 'tasks', label: 'Tasks' }, { value: 'terminal', label: 'Terminal' }, { value: 'files', label: 'Files' }]} />
    </div>
  )
}
