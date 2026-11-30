import { BackButton, mockTasks } from 'minbox-web'

/** "‹" and where it leads, at the start of a view's header: the Inbox when opened directly. */
export function ToInbox() {
  return (
    <div className="flex h-11 items-center gap-2 border-b border-line px-3" style={{ width: 520 }}>
      <BackButton />
      <span className="text-[14px] font-semibold text-fg">Fix the login redirect loop on Safari</span>
    </div>
  )
}

/** Back to an agent (its name), and to a task (its title, shortened by the header width). */
export function ToAgentOrTask() {
  return (
    <div className="flex flex-col" style={{ width: 520 }}>
      <div className="flex h-11 items-center gap-2 border-b border-line px-3">
        <BackButton fallback={{ view: 'agent', s: 's-api', k: null }} />
        <span className="text-[14px] font-semibold text-fg">Search</span>
      </div>
      <div className="flex h-11 items-center gap-2 border-b border-line px-3">
        <BackButton tasks={mockTasks} fallback={{ view: 'agent', s: 's-api', k: 't-retry' }} />
        <span className="text-[14px] font-semibold text-fg">deliver.go</span>
      </div>
    </div>
  )
}
