import { IconArchive, IconCopy, IconFork, IconLink, Kbd, MenuItem, MenuLabel, MenuSep } from 'minbox-web'

const noop = () => {}

/** The items of a menu as they sit inside a Popover (the Popover panel's classes reproduced around them). */
export function States() {
  return (
    <div className="w-[260px] rounded-[10px] border border-linestrong bg-overlay p-[5px] text-[13px] shadow-pop" role="menu">
      <MenuLabel>Message</MenuLabel>
      <MenuItem onClick={noop} hint={<Kbd>R</Kbd>}>
        Reply
      </MenuItem>
      <MenuItem onClick={noop} active>
        <IconFork size={14} /> Start new task from here
      </MenuItem>
      <MenuItem onClick={noop} hint="⌘C">
        <IconLink size={14} /> Copy link
      </MenuItem>
      <MenuItem onClick={noop} disabled>
        <IconCopy size={14} /> Copy text
      </MenuItem>
      <MenuSep />
      <MenuItem onClick={noop} danger>
        <IconArchive size={14} /> Archive
      </MenuItem>
    </div>
  )
}
