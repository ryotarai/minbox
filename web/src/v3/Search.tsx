// Search: "where was that said?" Tasks and messages across every agent, as you type, in a floating dialog
// over whatever is open (there is no Search page: an old #v=search link opens this over the home address).
// The project chips (two projects or more) narrow it to one project, for this dialog only.
//
// Opened from: the sidebar's Search row, the phone's search buttons, ⌘K › Search, and its key (Settings ›
// Keyboard; ⌃⌥F on a Mac, Ctrl+Shift+F elsewhere by default, also from a text box). The input has the
// focus; ↑/↓ move through the results (tasks, then messages), Enter opens the highlighted one (a task in
// its agent's page, a message in its agent's stream scrolled to it) and closes the dialog; Esc (or a
// press outside) closes it and gives the focus back to where it was. A result's right-click menu is the
// page's (TaskMenu for a task; Open, Open in new tab, Copy text, Copy link for a message). On a phone it is
// a full-height sheet with a Cancel button.
import { useEffect, useMemo, useRef, useState } from 'react'
import { hhmm, short, v3, STATUS_LABEL, type SearchResult } from './data'
import { useApp } from '../lib/app'
import { ProjectChips, StatusDot, TaskLinks, agentName, useNav, useSessionsById } from './parts'
import { IconGoal, IconSearch } from '../components/icons'
import { ContextMenu, copyText, useListContextMenu } from '../components/ContextMenu'
import { Kbd, MenuItem, MenuSep, Modal } from '../components/ui'
import { TaskMenu, messageLink } from './TaskMenu'
import { shortcutLabel } from '../lib/shortcuts'
import './search.css'

type Hit = SearchResult['messages'][number]
type Row = { kind: 'task'; t: SearchResult['tasks'][number] } | { kind: 'message'; m: Hit }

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

export function SearchDialog({ onClose }: { onClose: () => void }) {
  const [project, setProject] = useState('')
  const byId = useSessionsById()
  const nav = useNav()
  const { toast, isPhone, route } = useApp()
  const [q, setQ] = useState('')
  const [res, setRes] = useState<SearchResult | null>(null)
  const [sel, setSel] = useState(0)
  // A change made from a result's menu (done, renamed…) shows: the search runs again.
  const [again, setAgain] = useState(0)
  const taskMenu = useListContextMenu<SearchResult['tasks'][number]>({ key: (t) => t.id })
  const msgMenu = useListContextMenu<Hit>({ key: (m) => m.id })
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  // Where the focus goes back to when the dialog is dismissed (not when a result opens: the page it opens
  // takes the focus it wants).
  const [opener] = useState(() => document.activeElement as HTMLElement | null)
  const opened = useRef(false)
  useEffect(() => {
    input.current?.focus()
    return () => {
      if (!opened.current && opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true })
    }
  }, [opener])
  // The page under it changed (the browser's back, a link, a notification): the dialog goes with it. Not
  // the home address landing on its agent (or Agents) under it: an old #v=search link opens it there.
  const was = useRef<string | null>(null)
  useEffect(() => {
    const prev = was.current
    was.current = route.view
    if (prev === null || prev === 'main' || prev === 'search') return
    opened.current = true
    onClose()
  }, [route.view, route.s, route.k, route.ss]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const qq = q.trim()
    if (!qq) {
      setRes(null)
      return
    }
    const t = setTimeout(() => void v3.search(qq, project).then(setRes).catch(() => {}), 150)
    return () => clearTimeout(t)
  }, [q, project, again])
  // A result's menu closed: the typing goes on in the input.
  const menuOpen = !!(taskMenu.item || msgMenu.item)
  useEffect(() => {
    if (!menuOpen) input.current?.focus({ preventScroll: true })
  }, [menuOpen])
  const qq = q.trim()
  const rows = useMemo<Row[]>(() => (res ? [...res.tasks.map((t) => ({ kind: 'task' as const, t })), ...res.messages.map((m) => ({ kind: 'message' as const, m }))] : []), [res])
  useEffect(() => setSel(0), [res])
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [sel, rows])

  const openTask = (id: string) => {
    opened.current = true
    onClose()
    nav.task(id)
  }
  const openMessage = (m: Hit) => {
    opened.current = true
    onClose()
    nav.agent(m.session_id, m.id)
  }
  const openRow = (r: Row) => (r.kind === 'task' ? openTask(r.t.id) : openMessage(r.m))
  // Esc with a result's menu open closes the menu only.
  const dismiss = () => {
    if (taskMenu.item) return taskMenu.close()
    if (msgMenu.item) return msgMenu.close()
    onClose()
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    const last = rows.length - 1
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel((s) => (s >= last ? 0 : s + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel((s) => (s <= 0 ? Math.max(last, 0) : s - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const r = rows[sel]
      if (r) openRow(r)
    }
  }

  const optionProps = (i: number) => ({
    id: `search-row-${i}`,
    role: 'option',
    'aria-selected': i === sel,
    'data-selected': i === sel,
    className: 'v-res' + (i === sel ? ' sel' : ''),
    onMouseMove: () => i !== sel && setSel(i),
    onMouseDown: (e: React.MouseEvent) => e.button === 0 && e.preventDefault(),
  })
  const nTasks = res?.tasks.length ?? 0
  const key = shortcutLabel('search')
  return (
    <Modal label="Search" onClose={dismiss} top={!isPhone} bottom={isPhone} className="v-searchdlg">
      <div data-testid="search-dialog" className="v-searchdlg-in">
        <div className="v-searchdlg-head">
          <label className="v-searchdlg-field">
            <IconSearch size={18} className="text-muted" />
            <input
              ref={input}
              data-testid="search-input"
              aria-label="Search tasks and messages"
              role="combobox"
              aria-expanded={rows.length > 0}
              aria-controls="search-results"
              aria-activedescendant={rows[sel] ? `search-row-${sel}` : undefined}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="search"
              placeholder="Search tasks and messages…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKeyDown}
            />
            {isPhone ? (
              <button type="button" className="v-searchdlg-cancel" data-testid="search-close" onClick={onClose}>
                Cancel
              </button>
            ) : (
              <Kbd>Esc</Kbd>
            )}
          </label>
          <ProjectChips value={project} onChange={setProject} testid="search-project-chips" />
        </div>
        <div ref={list} id="search-results" role="listbox" aria-label="Results" className="v-searchdlg-list" data-testid="search-results">
          {!res && <div className="v-searchdlg-empty">Type to search tasks and messages across all agents{project ? ' of this project' : ''}.</div>}
          {res && (
            <>
              {nTasks > 0 && (
                <div className="v-searchdlg-sec" role="presentation">
                  Tasks <span className="v-x">{nTasks}</span>
                </div>
              )}
              {res.tasks.map((t, i) => (
                <div key={t.id} data-testid="search-task" {...optionProps(i)} {...taskMenu.props(t)} onClick={() => openTask(t.id)}>
                  <div className="v-res-t">
                    <StatusDot t={t} /> {t.kind === 'goal' && <IconGoal size={14} className="v-goal" />}
                    <Hl s={t.title} q={qq} />
                  </div>
                  <div className="v-k">
                    {STATUS_LABEL[t.status]} · {t.agents.map((a) => agentName(byId, a.session_id)).join(', ')}
                  </div>
                </div>
              ))}
              {res.messages.length > 0 && (
                <div className="v-searchdlg-sec" role="presentation">
                  Messages <span className="v-x">{res.messages.length}</span>
                </div>
              )}
              {res.messages.map((m, j) => (
                <div key={m.id} data-testid="search-message" {...optionProps(nTasks + j)} {...msgMenu.props(m)} onClick={() => openMessage(m)}>
                  <div className="v-res-t">
                    <Hl s={m.text.replace(/\s+/g, ' ')} q={qq} />
                  </div>
                  <div className="v-k">
                    {m.author === 'user' ? 'You → ' : ''}
                    {agentName(byId, m.session_id)} · {new Date(m.created_at).toLocaleDateString()} {hhmm(m.created_at)} <TaskLinks tasks={m.tasks} />
                  </div>
                </div>
              ))}
              {!rows.length && (
                <div className="v-searchdlg-empty" data-testid="search-empty">
                  Nothing matches “{qq}”.
                </div>
              )}
            </>
          )}
        </div>
        {!isPhone && (
          <div className="v-searchdlg-foot">
            <span>
              <kbd>↑↓</kbd> move
            </span>
            <span>
              <kbd>↵</kbd> open
            </span>
            <span>
              <kbd>Esc</kbd> close
            </span>
            <span className="flex-1" />
            {key && (
              <span data-testid="search-key-hint">
                <kbd>{key}</kbd> search from anywhere
              </span>
            )}
          </div>
        )}
      </div>
      {taskMenu.item && <TaskMenu t={taskMenu.item} at={taskMenu.at} onClose={taskMenu.close} onOpen={() => openTask(taskMenu.item!.id)} onChanged={() => setAgain((n) => n + 1)} />}
      {msgMenu.item && (
        <ContextMenu at={msgMenu.at} onClose={msgMenu.close} testid="search-message-menu" className="w-[220px]">
          <MenuItem testid="menu-open-message" onClick={() => (msgMenu.close(), openMessage(msgMenu.item!))}>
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
    </Modal>
  )
}
