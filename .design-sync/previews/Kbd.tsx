import { Kbd } from 'minbox-web'

/** Shortcut hints beside labels, as in menus and the help sheet. */
export function Shortcuts() {
  const rows: [string, string[]][] = [
    ['Reply', ['R']],
    ['Search', ['⌘', 'K']],
    ['Send', ['⌘', '↵']],
    ['Next task', ['J']],
    ['Back', ['Esc']],
  ]
  return (
    <div className="flex w-[260px] flex-col gap-1.5 text-[13px] text-fg">
      {rows.map(([l, keys]) => (
        <div key={l} className="flex items-center justify-between">
          <span>{l}</span>
          <span className="flex gap-1">
            {keys.map((k) => (
              <Kbd key={k}>{k}</Kbd>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

/** Inline in a sentence. */
export function Inline() {
  return (
    <p className="m-0 text-[13px] text-muted">
      Press <Kbd>⌘</Kbd> <Kbd>↵</Kbd> to send, <Kbd>Esc</Kbd> to go back.
    </p>
  )
}
