import { TaskChip, mockTaskRef } from 'minbox-web'

/** A task as a link (its title, shortened to shortN characters); its colour comes from the task id. */
export function Links() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TaskChip task={mockTaskRef('t-retry')} />
      <TaskChip task={mockTaskRef('t-login')} />
      <TaskChip task={mockTaskRef('t-ci')} />
    </div>
  )
}

/** A goal (its mark before the title), a shortened title, and a removable chip (×). */
export function GoalShortRemovable() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TaskChip task={mockTaskRef('t-goal')} goal />
      <TaskChip task={mockTaskRef('t-retry')} shortN={20} />
      <TaskChip task={mockTaskRef('t-docs')} onRemove={() => {}} />
    </div>
  )
}
