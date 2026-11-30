import { Steps, mockTasks } from 'minbox-web'

const byId = (id: string) => mockTasks.find((t) => t.id === id)!

/** A task's checklist: done steps checked, the current one marked "now", one nested level. */
export function Checklist() {
  return (
    <div className="w-[360px]">
      <Steps t={byId('t-retry')} />
    </div>
  )
}

/** A goal's criteria (criteria), and a task with no steps yet. */
export function CriteriaAndEmpty() {
  return (
    <div className="flex w-[360px] flex-col gap-3">
      <Steps t={byId('t-goal')} criteria />
      <Steps t={{ ...byId('t-ci'), steps: [] }} />
    </div>
  )
}
