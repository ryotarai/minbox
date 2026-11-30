import { Icons } from 'minbox-web'

const names = Object.keys(Icons).filter((n) => n.startsWith('Icon') && n !== 'IconAgentKind').sort()

/** Every Icon* (16px, currentColor). Use them as Minbox.IconCheck or Icons.IconCheck. */
export function AllIcons() {
  return (
    <div className="grid gap-1 text-fg2" style={{ width: 760, gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))' }}>
      {names.map((n) => {
        const I = (Icons as Record<string, (p: { size?: number }) => JSX.Element>)[n]!
        return (
          <div key={n} className="flex items-center gap-2 rounded px-1.5 py-1">
            <I />
            <span className="mono truncate text-[10.5px] text-subtle">{n.slice(4)}</span>
          </div>
        )
      })}
    </div>
  )
}

/** The size system: 14px in dense rows, 16px in toolbars (the default), 20px on phone bars; colour follows the text. */
export function SizesAndColour() {
  const { IconCheck, IconWarning, IconInbox, IconSearch } = Icons
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-4 text-fg">
        <IconInbox size={14} />
        <IconInbox />
        <IconInbox size={20} />
        <IconSearch size={14} />
        <IconSearch />
        <IconSearch size={20} />
      </div>
      <div className="flex items-center gap-4">
        <span className="flex items-center gap-1 text-[13px] text-ok"><IconCheck size={14} /> delivered</span>
        <span className="flex items-center gap-1 text-[13px] text-wait"><IconWarning size={14} /> needs you</span>
        <span className="flex items-center gap-1 text-[13px] text-danger"><IconWarning size={14} /> not sent</span>
      </div>
    </div>
  )
}

/** The agent marks (IconAgentKind picks one by kind) and the Linear and Slack marks. */
export function Marks() {
  const { IconAgentKind, IconLinear, IconSlack } = Icons
  return (
    <div className="flex items-center gap-4 text-[12px] text-muted">
      {['claude', 'opencode', 'pi', 'other'].map((k) => (
        <span key={k} className="flex items-center gap-1.5">
          <IconAgentKind kind={k} size={18} /> {k}
        </span>
      ))}
      <span className="flex items-center gap-1.5"><IconLinear size={18} /> Linear</span>
      <span className="flex items-center gap-1.5"><IconSlack size={18} /> Slack</span>
    </div>
  )
}
