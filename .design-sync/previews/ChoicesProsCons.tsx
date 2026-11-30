import { ChoicesProsCons } from 'minbox-web'

/** Choices drawn as a row of buttons have no room under each: their pros and cons listed below, one entry per choice. */
export function UnderARow() {
  const choices = [
    { label: 'Lax', description: 'Sent on top-level navigations', pros: ['Fixes the loop', 'Blocks cross-site POSTs'], cons: ['Iframes lose the session'] },
    { label: 'None; Secure', pros: ['Works in iframes'], cons: ['Weaker CSRF protection'] },
    { label: 'Strict', cons: ['Breaks the OAuth callback'] },
  ]
  return (
    <div className="flex flex-col gap-2" style={{ width: 440 }}>
      <div className="flex gap-1.5">
        {choices.map((c) => (
          <span key={c.label} className="rounded-md border border-linestrong px-3 py-1.5 text-[13px] text-fg">
            {c.label}
          </span>
        ))}
      </div>
      <ChoicesProsCons choices={choices} />
    </div>
  )
}
