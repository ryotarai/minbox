import { SectionLabel, ThreadStatusBadge } from 'minbox-web'

/** Uppercase headings over the sections of a sidebar or a settings page. */
export function Sections() {
  return (
    <div className="flex w-[320px] flex-col gap-2">
      <SectionLabel>Needs you · 2</SectionLabel>
      <div className="flex items-center justify-between text-[13px] text-fg">
        Fix the login redirect loop <ThreadStatusBadge status="need_action" />
      </div>
      <div className="flex items-center justify-between text-[13px] text-fg">
        Pick a release date <ThreadStatusBadge status="need_action" />
      </div>
      <SectionLabel className="mt-3">Working · 1</SectionLabel>
      <div className="flex items-center justify-between text-[13px] text-fg">
        Retry failed webhooks <ThreadStatusBadge status="working" />
      </div>
    </div>
  )
}
