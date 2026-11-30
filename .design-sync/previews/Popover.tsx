import { useState } from 'react'
import { Button, IconArchive, IconCopy, IconFork, IconLink, IconMoreV, IconButton, Kbd, MenuItem, MenuLabel, MenuSep, Popover } from 'minbox-web'

/** A task's ⋮ menu: open under its button (align end), items with icons, a hint, a separator, a danger item. */
export function TaskMenu() {
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(true)
  return (
    <div className="flex h-[300px] justify-end">
      <IconButton ref={setBtn} aria-label="Task menu" onClick={() => setOpen(!open)}>
        <IconMoreV />
      </IconButton>
      <Popover anchor={btn} open={open && !!btn} onClose={() => setOpen(false)}>
        <MenuLabel>Task</MenuLabel>
        <MenuItem onClick={() => setOpen(false)} hint={<Kbd>R</Kbd>}>
          Reply
        </MenuItem>
        <MenuItem onClick={() => setOpen(false)}>
          <IconFork size={14} /> Start new task from here
        </MenuItem>
        <MenuItem onClick={() => setOpen(false)}>
          <IconLink size={14} /> Copy link
        </MenuItem>
        <MenuItem onClick={() => setOpen(false)} disabled>
          <IconCopy size={14} /> Copy text
        </MenuItem>
        <MenuSep />
        <MenuItem danger onClick={() => setOpen(false)}>
          <IconArchive size={14} /> Archive task
        </MenuItem>
      </Popover>
    </div>
  )
}

/** Opened from a Button, aligned to its start, the current choice marked active. */
export function SortMenu() {
  const [btn, setBtn] = useState<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(true)
  const [sort, setSort] = useState('recent')
  const opts = [
    ['recent', 'Most recent'],
    ['needs', 'Needs you first'],
    ['title', 'Title'],
  ]
  return (
    <div style={{ height: 200 }}>
      <Button ref={setBtn} size="sm" onClick={() => setOpen(!open)}>
        Sort: {opts.find((o) => o[0] === sort)![1]}
      </Button>
      <Popover anchor={btn} open={open && !!btn} onClose={() => setOpen(false)} align="start">
        {opts.map(([v, l]) => (
          <MenuItem key={v} active={v === sort} onClick={() => setSort(v!)}>
            {l}
          </MenuItem>
        ))}
      </Popover>
    </div>
  )
}
