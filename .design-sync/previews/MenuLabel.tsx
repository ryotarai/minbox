import { MenuItem, MenuLabel, MenuSep } from 'minbox-web'

const noop = () => {}

/** Small uppercase headings over groups of items. */
export function Groups() {
  return (
    <div className="w-[220px] rounded-[10px] border border-linestrong bg-overlay p-[5px] text-[13px] shadow-pop" role="menu">
      <MenuLabel>Status</MenuLabel>
      <MenuItem onClick={noop} active>
        Working
      </MenuItem>
      <MenuItem onClick={noop}>Needs you</MenuItem>
      <MenuItem onClick={noop}>Done</MenuItem>
      <MenuSep />
      <MenuLabel>Project</MenuLabel>
      <MenuItem onClick={noop}>minbox</MenuItem>
      <MenuItem onClick={noop}>Website</MenuItem>
    </div>
  )
}
