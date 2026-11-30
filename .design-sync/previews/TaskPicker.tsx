import { TaskPicker, mockTasks } from 'minbox-web'

// TaskPicker is absolutely positioned under its anchor (top: 100%): it sits in a relative wrapper
// around the control that opened it, with room below.

/** Moving a message: open tasks to pick from (status dot, goal mark), or a new task named by typing. */
export function MoveMessage() {
  return (
    <div style={{ height: 240 }}>
      <div className="relative inline-block text-[12.5px] text-subtle">
        Which task is this about?
        <TaskPicker tasks={mockTasks} exclude={['t-retry']} head="Move this message to…" onPick={() => {}} onClose={() => {}} />
      </div>
    </div>
  )
}

/** No open tasks yet. */
export function Empty() {
  return (
    <div style={{ height: 120 }}>
      <div className="relative inline-block text-[12.5px] text-subtle">
        Put in a task…
        <TaskPicker tasks={[]} exclude={[]} onPick={() => {}} onClose={() => {}} />
      </div>
    </div>
  )
}
