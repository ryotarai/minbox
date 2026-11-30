import { Bar, mockTasks } from 'minbox-web'

const byId = (id: string) => mockTasks.find((t) => t.id === id)!

/** A segment per step: done, the current one (blue working, amber needs you, grey blocked), and "n/m". */
export function ByStatus() {
  return (
    <div className="flex w-[300px] flex-col gap-3 text-[12.5px] text-fg2">
      {['t-retry', 't-login', 't-ci', 't-docs'].map((id) => (
        <div key={id} className="flex flex-col gap-1">
          <span className="truncate">{byId(id).title}</span>
          <div className="flex items-center gap-2">
            <Bar t={byId(id)} />
          </div>
        </div>
      ))}
    </div>
  )
}

/** A goal counts its criteria; count={false} drops the "n/m". */
export function GoalNoCount() {
  return (
    <div className="flex w-[300px] flex-col gap-3 text-[12.5px] text-fg2">
      <div className="flex items-center gap-2">
        <Bar t={byId('t-goal')} />
      </div>
      <div className="flex items-center gap-2">
        <Bar t={byId('t-retry')} count={false} />
      </div>
    </div>
  )
}
