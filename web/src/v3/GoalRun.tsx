// A goal's autonomous run on its task view: its state and Start / Pause / Stop.
import { useApp } from '../lib/app'
import { v3, type BoardTask } from './data'

/** A goal's autonomous run: its state and Start / Pause / Stop. */
export function GoalRun({ t, reload }: { t: BoardTask; reload: () => void }) {
  const { error } = useApp()
  const run = t.auto?.state ?? ''
  // Why it paused or stopped, as the server says it ("continued 5 times in 2 minutes").
  const why = t.auto?.reason_text || t.auto?.reason || ''
  const act = (a: 'start' | 'pause' | 'stop') => (e: React.MouseEvent) => {
    e.stopPropagation()
    v3.auto(t.id, a).then(reload).catch(error)
  }
  if (t.status === 'done') return <span className="v-pill">met</span>
  return (
    <span style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }} data-testid="goal-run" data-state={run || 'off'}>
      {run === 'running' && (
        <span className="v-pill run">
          running · {t.auto.turns ?? 0}/{t.auto.max_turns ?? 20}
        </span>
      )}
      {run === 'paused' && !why && <span className="v-pill pause">paused</span>}
      {(run === 'paused' || run === 'stopped') && why && (
        <span className={run === 'paused' ? 'v-pill pause v-run-reason' : 'v-run-reason'} data-testid="goal-reason" data-reason={t.auto.reason ?? ''} title={why}>
          {run === 'paused' ? 'Paused' : 'Stopped'}: {why}
        </span>
      )}
      {run === 'running' ? (
        <>
          <button type="button" className="v-btn sm" data-testid="goal-pause" onClick={act('pause')}>
            Pause
          </button>
          <button type="button" className="v-btn sm" data-testid="goal-stop" onClick={act('stop')}>
            Stop
          </button>
        </>
      ) : (
        <button type="button" className="v-btn sm" data-testid="goal-start" onClick={act('start')}>
          {run === 'paused' ? 'Resume' : 'Start run'}
        </button>
      )}
    </span>
  )
}
