// A task's right-click menu, the same wherever a task shows: the sidebar's rows, an agent's Tasks
// pane's rows, the task view's header, search results, and a task's chips (a message's task badge,
// the stream's task lines). Where only a reference to the task is at hand (a chip), it has Open and
// the copy items; with the task itself also rename, done / reopen, Later (set it aside until something
// new happens on it; Move back), make it a goal and a goal's run.
import { useApp } from '../lib/app'
import { shortcutLabel } from '../lib/shortcuts'
import { Kbd, MenuItem, MenuSep, Popover, type MenuAt } from '../components/ui'
import { copyText } from '../components/ContextMenu'
import { IconGoal } from '../components/icons'
import { v3, type BoardTask, type Task } from './data'
import { laterOf, setLaterLocal } from './taskState'

/** Asks the app to rename a task in its dialog (detail: the task), as E on the Board's focused row. */
export const RENAME_TASK_DIALOG_EVENT = 'minbox:rename-task-dialog'

/** A link that opens the task (in its agent's page). */
export function taskLink(id: string): string {
  return `${location.origin}${location.pathname}#v=task&k=${encodeURIComponent(id)}`
}

/** A link that opens a message in its agent's stream. */
export function messageLink(sessionId: string, messageId: string): string {
  return `${location.origin}${location.pathname}#v=agent&s=${encodeURIComponent(sessionId)}&m=${encodeURIComponent(messageId)}`
}

/** What the menu needs: a reference (id, title), or the task with its status and kind. */
export type MenuTask = Pick<Task, 'id' | 'title'> & Partial<Pick<Task, 'status' | 'kind' | 'auto'>> & Partial<Pick<BoardTask, 'later_at' | 'later_until'>>

export function TaskMenu({
  t,
  at,
  onClose,
  onOpen,
  onOpenAgent,
  onRename,
  onChanged,
  keys,
  testid = 'task-row-menu',
}: {
  t: MenuTask
  at: MenuAt | null
  onClose: () => void
  /** Open the task (omitted where it is open already). */
  onOpen?: () => void
  /** Open the page of the task's agent (name: its name), where its stream, terminal and files are. */
  onOpenAgent?: { name: string; go: () => void }
  /** Rename (default: the app's rename dialog). */
  onRename?: () => void
  /** After a change made here (status, kind, run). */
  onChanged?: () => void
  /** Show the Board's keys beside the items (↵, F2, and the done key if one is picked). */
  keys?: boolean
  testid?: string
}) {
  const { toast, error } = useApp()
  const pick = (f: () => void) => () => {
    onClose()
    f()
  }
  const done = (p: Promise<unknown>, said?: string) =>
    p
      .then(() => {
        if (said) toast(said)
        onChanged?.()
      })
      .catch(error)
  const full = t.status !== undefined
  const goal = t.kind === 'goal'
  // Later (the board's tasks carry it; the sidebar's Later group): moves at once, the server follows.
  const canLater = full && t.status !== 'done'
  const inLater = canLater && !!laterOf(t.id, t)
  const later = (on: boolean) => {
    setLaterLocal(t.id, t, on ? new Date().toISOString() : null)
    ;(on ? v3.later('task', t.id) : v3.unlater(t.id))
      .then(() => {
        if (on) toast('Moved to Later — back when anything new happens', { action: 'Undo', undo: true, onAction: () => later(false) })
        else toast('Moved back from Later')
        onChanged?.()
      })
      .catch((e) => {
        setLaterLocal(t.id, t, on ? null : (t.later_at ?? null), on ? null : (t.later_until ?? null))
        error(e)
      })
  }
  const run = t.auto?.state ?? ''
  return (
    <Popover anchor={null} at={at} open={!!at} onClose={onClose} testid={testid} className="w-[240px]">
      {onOpen && (
        <MenuItem testid="menu-open-task" hint={keys ? <Kbd>↵</Kbd> : undefined} onClick={pick(onOpen)}>
          Open
        </MenuItem>
      )}
      {onOpenAgent && (
        <MenuItem testid="menu-open-agent" onClick={pick(onOpenAgent.go)}>
          Open {onOpenAgent.name}&apos;s page
        </MenuItem>
      )}
      <MenuItem testid="menu-open-task-tab" onClick={pick(() => window.open(taskLink(t.id), '_blank', 'noopener'))}>
        Open in new tab
      </MenuItem>
      {full && (
        <>
          <MenuSep />
          <MenuItem testid="menu-rename-task" hint={keys ? <Kbd>{shortcutLabel('rename') || 'F2'}</Kbd> : undefined} onClick={pick(onRename ?? (() => window.dispatchEvent(new CustomEvent(RENAME_TASK_DIALOG_EVENT, { detail: t }))))}>
            Rename…
          </MenuItem>
          <MenuItem testid="menu-done-task" onClick={pick(() => done(v3.patchTask(t.id, { status: t.status === 'done' ? 'working' : 'done' })))}>
            {t.status === 'done' ? 'Reopen' : 'Mark done'}
          </MenuItem>
          {canLater && (
            <MenuItem testid={inLater ? 'menu-move-back' : 'menu-later'} onClick={pick(() => later(!inLater))}>
              {inLater ? 'Move back from Later' : 'Later'}
            </MenuItem>
          )}
          {!goal && (
            <MenuItem testid="menu-make-goal" onClick={pick(() => done(v3.patchTask(t.id, { kind: 'goal' }), 'Made it a goal · add its criteria on the goal'))}>
              <IconGoal size={14} /> Make it a goal
            </MenuItem>
          )}
          {goal && t.status !== 'done' && t.auto && (
            <>
              {run === 'running' ? (
                <>
                  <MenuItem testid="menu-goal-pause" onClick={pick(() => done(v3.auto(t.id, 'pause')))}>
                    Pause run
                  </MenuItem>
                  <MenuItem testid="menu-goal-stop" onClick={pick(() => done(v3.auto(t.id, 'stop')))}>
                    Stop run
                  </MenuItem>
                </>
              ) : (
                <MenuItem testid="menu-goal-start" onClick={pick(() => done(v3.auto(t.id, 'start')))}>
                  {run === 'paused' ? 'Resume run' : 'Start run'}
                </MenuItem>
              )}
            </>
          )}
        </>
      )}
      <MenuSep />
      <MenuItem testid="menu-copy-task-title" onClick={pick(() => copyText(t.title, toast))}>
        Copy title
      </MenuItem>
      <MenuItem testid="menu-copy-task-link" onClick={pick(() => copyText(taskLink(t.id), toast, 'Link copied'))}>
        Copy link
      </MenuItem>
      <MenuItem testid="menu-copy-task-id" onClick={pick(() => copyText(t.id, toast, 'ID copied'))}>
        Copy ID
      </MenuItem>
    </Popover>
  )
}
