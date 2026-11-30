// Search: "where was that said?" Tasks and messages across every agent, as you type; the project chips
// (two projects or more) narrow it to one project, for this page only.
import { useEffect, useRef, useState } from 'react'
import { hhmm, short, v3, STATUS_LABEL, type SearchResult } from './data'
import { useApp } from '../lib/app'
import { BackButton, ProjectChips, StatusDot, TaskLinks, agentName, useNav, useSessionsById } from './parts'
import { IconGoal } from '../components/icons'
import { ContextMenu, copyText, useListContextMenu } from '../components/ContextMenu'
import { MenuItem, MenuSep } from '../components/ui'
import { TaskMenu, messageLink } from './TaskMenu'
import { usePullToRefresh } from '../lib/reload'

type Hit = SearchResult['messages'][number]

function Hl({ s, q }: { s: string; q: string }) {
  const i = q ? s.toLowerCase().indexOf(q.toLowerCase()) : -1
  if (i < 0) return <>{short(s, 140)}</>
  const st = Math.max(0, i - 50)
  return (
    <>
      {st ? '…' : ''}
      {s.slice(st, i)}
      <mark>{s.slice(i, i + q.length)}</mark>
      {short(s.slice(i + q.length), 90)}
    </>
  )
}

export function SearchView() {
  const [project, setProject] = useState('')
  const byId = useSessionsById()
  const nav = useNav()
  const { goBack, toast, isPhone, isTablet } = useApp()
  const [q, setQ] = useState('')
  const [res, setRes] = useState<SearchResult | null>(null)
  // A change made from a result's menu (done, renamed…) shows: the search runs again.
  const [again, setAgain] = useState(0)
  const taskMenu = useListContextMenu<SearchResult['tasks'][number]>({ key: (t) => t.id })
  const msgMenu = useListContextMenu<Hit>({ key: (m) => m.id })
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  // The installed app (no browser reload): a pull down at the top of the results reloads it.
  const results = useRef<HTMLDivElement>(null)
  usePullToRefresh(results)
  useEffect(() => {
    const qq = q.trim()
    if (!qq) {
      setRes(null)
      return
    }
    const t = setTimeout(() => void v3.search(qq, project).then(setRes).catch(() => {}), 150)
    return () => clearTimeout(t)
  }, [q, project, again])
  const qq = q.trim()
  return (
    <div className="v-col" data-testid="search-view">
      <div className="v-head">
        <div className="v-r1">
          {(isPhone || isTablet) && <BackButton />}
          <h1>Search</h1>
        </div>
        <ProjectChips value={project} onChange={setProject} testid="search-project-chips" />
      </div>
      <div className="v-search">
        <input
          ref={input}
          data-testid="search-input"
          placeholder="Search tasks and messages…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              goBack()
            }
          }}
        />
      </div>
      <div className="v-scroll" style={{ background: 'var(--mb-surface)' }} ref={results}>
        {!res && <div className="v-empty">Type to search tasks and messages across all agents{project ? ' of this project' : ''}.</div>}
        {res && (
          <>
            <div className="v-sec" style={{ padding: '0 18px' }}>
              TASKS <span className="v-x">{res.tasks.length}</span>
            </div>
            {res.tasks.map((t) => (
              <button type="button" key={t.id} className="v-res" data-testid="search-task" {...taskMenu.props(t)} onClick={() => nav.task(t.id)}>
                <div>
                  <StatusDot t={t} /> {t.kind === 'goal' && <IconGoal size={14} className="v-goal" />}
                  <Hl s={t.title} q={qq} />
                </div>
                <div className="v-k">
                  {STATUS_LABEL[t.status]} · {t.agents.map((a) => agentName(byId, a.session_id)).join(', ')}
                </div>
              </button>
            ))}
            <div className="v-sec" style={{ padding: '0 18px' }}>
              MESSAGES <span className="v-x">{res.messages.length}</span>
            </div>
            {res.messages.map((m) => (
              <button type="button" key={m.id} className="v-res" data-testid="search-message" {...msgMenu.props(m)} onClick={() => nav.agent(m.session_id, m.id)}>
                <div>
                  <Hl s={m.text.replace(/\s+/g, ' ')} q={qq} />
                </div>
                <div className="v-k">
                  {m.author === 'user' ? 'You → ' : ''}
                  {agentName(byId, m.session_id)} · {new Date(m.created_at).toLocaleDateString()} {hhmm(m.created_at)} <TaskLinks tasks={m.tasks} />
                </div>
              </button>
            ))}
            {!res.tasks.length && !res.messages.length && <div className="v-empty">Nothing matches “{qq}”.</div>}
          </>
        )}
      </div>
      {taskMenu.item && <TaskMenu t={taskMenu.item} at={taskMenu.at} onClose={taskMenu.close} onOpen={() => nav.task(taskMenu.item!.id)} onChanged={() => setAgain((n) => n + 1)} />}
      {msgMenu.item && (
        <ContextMenu at={msgMenu.at} onClose={msgMenu.close} testid="search-message-menu" className="w-[220px]">
          <MenuItem testid="menu-open-message" onClick={() => (msgMenu.close(), nav.agent(msgMenu.item!.session_id, msgMenu.item!.id))}>
            Open
          </MenuItem>
          <MenuItem testid="menu-open-message-tab" onClick={() => (msgMenu.close(), window.open(messageLink(msgMenu.item!.session_id, msgMenu.item!.id), '_blank', 'noopener'))}>
            Open in new tab
          </MenuItem>
          <MenuSep />
          <MenuItem testid="menu-copy-message-text" onClick={() => (msgMenu.close(), copyText(msgMenu.item!.text, toast))}>
            Copy text
          </MenuItem>
          <MenuItem testid="menu-copy-message-link" onClick={() => (msgMenu.close(), copyText(messageLink(msgMenu.item!.session_id, msgMenu.item!.id), toast, 'Link copied'))}>
            Copy link
          </MenuItem>
        </ContextMenu>
      )}
    </div>
  )
}
