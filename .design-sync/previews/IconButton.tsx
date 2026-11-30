import { IconButton, IconClose, IconCopy, IconMoreV, IconPanelRight, IconRefresh, IconSearch, IconSettings } from 'minbox-web'

/** A header toolbar: 32px square buttons, 16px icons, muted until hovered. Always give an aria-label. */
export function Toolbar() {
  return (
    <div className="flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1">
      <span className="mr-auto text-[13px] font-semibold text-fg">api-server</span>
      <IconButton aria-label="Search" title="Search">
        <IconSearch />
      </IconButton>
      <IconButton aria-label="Reload" title="Reload">
        <IconRefresh />
      </IconButton>
      <IconButton aria-label="Side pane" title="Side pane">
        <IconPanelRight />
      </IconButton>
      <IconButton aria-label="More" title="More">
        <IconMoreV />
      </IconButton>
    </div>
  )
}

/** Sizes: 24px with 14px icons in dense rows, 32px (default), 40px with 20px icons on phone bars. */
export function Sizes() {
  return (
    <div className="flex items-center gap-3">
      <IconButton size={24} aria-label="Copy">
        <IconCopy size={14} />
      </IconButton>
      <IconButton aria-label="Settings">
        <IconSettings />
      </IconButton>
      <IconButton size={40} aria-label="Close">
        <IconClose size={20} />
      </IconButton>
    </div>
  )
}
