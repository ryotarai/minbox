import { ProsCons } from 'minbox-web'

/** A choice's pros (+) and cons (−) under its label, as inside a question's choice button. */
export function UnderChoice() {
  return (
    <div className="flex w-[360px] flex-col gap-1 rounded-md border border-linestrong bg-surface px-3 py-2 text-[13px] text-fg">
      <span className="font-semibold">Lax</span>
      <span className="text-[12px] text-muted">Sent on top-level navigations</span>
      <ProsCons c={{ label: 'Lax', pros: ['Fixes the redirect loop', 'Still blocks cross-site POSTs'], cons: ['Embedded iframes lose the session'] }} />
    </div>
  )
}

/** Only cons, and the phone size. */
export function ConsOnlyPhone() {
  return (
    <div className="flex w-[320px] flex-col gap-1 rounded-md border border-linestrong bg-surface px-3 py-2 text-[14px] text-fg">
      <span className="font-semibold">Strict</span>
      <ProsCons phone c={{ label: 'Strict', cons: ['Breaks the OAuth callback', 'Links from email open logged out'] }} />
    </div>
  )
}
