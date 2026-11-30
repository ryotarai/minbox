import { IconArchive, MenuItem, MenuSep } from 'minbox-web'

const noop = () => {}

/** A 1px rule between groups of menu items. */
export function BetweenGroups() {
  return (
    <div className="w-[220px] rounded-[10px] border border-linestrong bg-overlay p-[5px] text-[13px] shadow-pop" role="menu">
      <MenuItem onClick={noop}>Open</MenuItem>
      <MenuItem onClick={noop}>Open in a new tab</MenuItem>
      <MenuSep />
      <MenuItem onClick={noop}>Rename…</MenuItem>
      <MenuItem onClick={noop}>Move to project…</MenuItem>
      <MenuSep />
      <MenuItem onClick={noop} danger>
        <IconArchive size={14} /> Archive
      </MenuItem>
    </div>
  )
}
