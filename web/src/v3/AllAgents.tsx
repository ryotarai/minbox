// All agents (#v=alltasks: the sidebar's Tasks, the phone's Tasks tab, the top of its agents list): laid out as an agent's page. The Tasks pane
// lists every agent's tasks, each naming its agent (see AllTasksPane); beside it, where an agent's
// stream would be, the task picked there (#v=alltasks&k=…): its card, checklist and messages, as in an
// agent's page, its reply going to the task's agent. With a task picked the header is that agent's, as
// on its page (state, name, ⋯ actions, terminal / shell / files, their keys), its panes beside the
// task, staying in All agents. With no task picked: "Select a task" and no agent controls (there is no
// one agent they would act on). On a phone: with no task picked, the tasks list itself fills the page
// (a row opens that task here; back from it comes back to the list, back from the list to Agents); with
// a task picked, "Tasks N ›" opens the tasks as a sheet (back closes it), with the agent's Terminal,
// Shell and Files tabs, as an agent's page does.
import { useEffect, useMemo, useState } from 'react'
import type { Attachment, Session } from '../api'
import { useApp } from '../lib/app'
import { IconChevronRight } from '../components/icons'
import { useLive, v3, type BoardTask, type Stream, type V3Message } from './data'
import { BackButton, taskOwner, useNav } from './parts'
import { SidebarButton } from './AgentNav'
import { AgentTaskList, agentTasks, useAllTasksSelect, useOwnerName } from './AgentTasks'
import { TaskView } from './TaskView'
import { AgentHeadline, AgentPaneToggles, AgentSidePanes } from './AgentPanes'
import type { SideCtl } from './StreamView'
import { StaleAgentBanner } from './StaleAgent'

/** All agents: the agent of the task picked there (see taskOwner: the agent its reply goes to, whose
 *  row in the Tasks pane names), the one its header and panes act on. null: no task picked (or no agent). */
export function useAllAgentsOwner(tasks: BoardTask[]): string | null {
  const { route, sessions } = useApp()
  const k = route.view === 'alltasks' ? route.k : null
  const known = k ? tasks.find((t) => t.id === k) : undefined
  // A task the Board does not list (done long ago): its own record.
  const [fetched, setFetched] = useState<{ id: string; t: Parameters<typeof taskOwner>[0] } | null>(null)
  useEffect(() => {
    if (!k || known || fetched?.id === k) return
    let gone = false
    v3.task(k)
      .then((d) => !gone && setFetched({ id: k, t: d.task }))
      .catch(() => {})
    return () => {
      gone = true
    }
  }, [k, !!known]) // eslint-disable-line react-hooks/exhaustive-deps
  const t = known ?? (fetched && fetched.id === k ? fetched.t : undefined)
  return useMemo(() => (t && sessions ? taskOwner(t, sessions) : null), [t, sessions])
}

export function AllAgentsView({
  agents,
  tasks,
  highlight,
  agent,
  side,
  narrow = false,
  sheet = false,
  onOpenAttachment,
}: {
  /** The agents listed (every live agent): whose tasks show. */
  agents: Session[]
  tasks: BoardTask[]
  highlight: string | null
  /** The picked task's agent (see useAllAgentsOwner): the header's and the panes'. */
  agent: Session | undefined
  side: SideCtl
  /** The column is narrow beside the agent's panes: its header keeps to the buttons' icons. */
  narrow?: boolean
  /** Phone: the tasks as a full-screen sheet (#…&tab=tasks). */
  sheet?: boolean
  onOpenAttachment: (a: Attachment, m: V3Message) => void
}) {
  const { isPhone, navigate } = useApp()
  const { detail } = useAllTasksSelect(tasks)
  const nav = useNav()
  const owner = useOwnerName()
  const ids = agents.map((a) => a.id)
  const openTasks = agentTasks(tasks, ids).open
  const sess = detail ? agent : undefined
  // A task from a phone's list (the page's or the sheet's): shown here, pushed, so back comes back to the list.
  const select = (k: string | null) => navigate({ view: 'alltasks', k, m: null, tab: 'inbox' }, { push: true })
  // The agent's stream thread, for its Files pane (they refresh when it moves): fetched while it shows;
  // floating, from the first time it shows on (hidden, the float keeps its tree).
  const filesShown = side.shown.includes('files') || side.floats.files.open
  const [filesFloated, setFilesFloated] = useState<string | null>(null)
  useEffect(() => {
    if (sess && side.floats.files.open) setFilesFloated(sess.id)
  }, [sess?.id, side.floats.files.open]) // eslint-disable-line react-hooks/exhaustive-deps
  const [stream] = useLive<Stream>(sess && (filesShown || (side.floats.files.float && filesFloated === sess.id)) ? sess.id : null, () => v3.stream(sess!.id))
  return (
    <>
      <div className={'v-col' + (narrow ? ' v-narrow' : '')} data-testid="all-agents-view" data-detail={detail ?? undefined} data-session={sess?.id}>
        <div className="v-head">
          <div className="v-r1">
            <SidebarButton />
            {/* A task picked: the agent's header alone, no ‹ nor "All agents ›" (the sidebar's Tasks is
                there; Esc or the task's row again goes back to "Select a task"). A phone has no
                sidebar: its ‹ stays, the way back. */}
            {(isPhone || !detail) && <BackButton tasks={tasks} fallback={detail ? { k: null } : undefined} />}
            {!sess && (
              <h2 data-testid="all-agents-title" className="v-tline">
                <span>All agents</span>
              </h2>
            )}
            {sess ? (
              <AgentHeadline sess={sess} onOpen={() => nav.agent(sess.id)} />
            ) : (
              <span className="v-hide-phone v-kind" style={{ color: 'var(--mb-subtle)', fontSize: 12 }}>
                {agents.length} {agents.length === 1 ? 'agent' : 'agents'}
              </span>
            )}
            {isPhone && detail && (
              <button type="button" className="v-chip v-sheetbtn" data-testid="agent-sheet-open" aria-label={`Tasks (${openTasks.length} open)` + (sess ? ', terminal, shell and files' : '')} onClick={() => navigate({ tab: 'tasks' }, { push: true })}>
                Tasks <b>{openTasks.length}</b> <IconChevronRight size={12} />
              </button>
            )}
            {sess && <AgentPaneToggles sess={sess} side={side} />}
          </div>
        </div>
        {sess && <StaleAgentBanner session={sess} />}
        {/* A stuck agent's banner: TaskView's, above the task (one per agent of the task). */}
        {detail ? (
          <div className="v-colsone" data-testid="agent-task-detail">
            <div className="v-colcell">
              <TaskView key={detail} id={detail} highlight={highlight} tasks={tasks} onOpenAttachment={onOpenAttachment} />
            </div>
          </div>
        ) : isPhone ? (
          // A phone has no Tasks pane beside: the list is the page (the sheet's rows, full width).
          <div className="v-tasks-body" data-testid="all-agents-list">
            <AgentTaskList tasks={tasks} sessionId={ids} owner={owner} keyboard onSelect={select} />
          </div>
        ) : (
          <div className="v-empty" data-testid="all-agents-empty">
            Select a task
            <div className="v-hint" data-testid="all-agents-hint" style={{ marginTop: 4 }}>
              Picked, its agent’s actions, terminal, shell and files are here, as on the agent’s page.
            </div>
          </div>
        )}
      </div>
      <AgentSidePanes
        sess={sess}
        side={side}
        sheet={sheet}
        closeLabel="Back to All agents"
        closeTitle="Back"
        threadId={stream?.stream_thread_id}
        draftKey={detail ? 'v3:task:' + detail : ''}
        tasksList={<AgentTaskList tasks={tasks} sessionId={ids} owner={owner} keyboard selected={detail} onSelect={(k) => (side.only('tasks'), select(k === detail ? null : k))} />}
      />
    </>
  )
}
