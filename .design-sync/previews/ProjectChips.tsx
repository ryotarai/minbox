import { useState } from 'react'
import { ProjectChips } from 'minbox-web'

/** A page's project filter: "All" and a chip per project (shown with two projects or more). */
export function Filter() {
  const [v, setV] = useState('')
  return (
    <div style={{ width: 420 }}>
      <ProjectChips value={v} onChange={setV} testid="project-filter" />
    </div>
  )
}

/** One project picked. */
export function Picked() {
  const [v, setV] = useState('p-minbox')
  return (
    <div style={{ width: 420 }}>
      <ProjectChips value={v} onChange={setV} testid="project-filter" />
    </div>
  )
}
