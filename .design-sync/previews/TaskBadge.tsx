import { TaskBadge, mockTaskRef, mockTasks } from 'minbox-web'

/** The task pill at the top of a message: the task's status dot, then its title. */
export function ByStatus() {
  return (
    <div className="flex flex-col items-start gap-2">
      <TaskBadge task={mockTaskRef('t-retry')} tasks={mockTasks} />
      <TaskBadge task={mockTaskRef('t-login')} tasks={mockTasks} />
      <TaskBadge task={mockTaskRef('t-ci')} tasks={mockTasks} />
      <TaskBadge task={mockTaskRef('t-docs')} tasks={mockTasks} />
      <TaskBadge task={mockTaskRef('t-goal')} tasks={mockTasks} />
    </div>
  )
}
