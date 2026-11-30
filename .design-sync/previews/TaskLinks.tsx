import { TaskLinks, mockTaskRef } from 'minbox-web'

/** The tasks a search result is about, as small links (24 characters each). */
export function InSearchResult() {
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-line bg-surface px-3 py-2" style={{ width: 460 }}>
      <div className="text-[13px] text-fg">…the session cookie on the OAuth callback, so the app sends you back to login.</div>
      <div className="flex flex-wrap items-center gap-1.5">
        <TaskLinks tasks={[mockTaskRef('t-login'), mockTaskRef('t-retry')]} />
      </div>
    </div>
  )
}
