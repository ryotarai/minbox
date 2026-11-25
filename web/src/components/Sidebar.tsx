import { useState, type ReactNode } from 'react'
import { SECTION_ORDER, api, type Section, type Session } from '../api'
import { useApp } from '../lib/app'
import { notificationPermission, requestNotifications } from '../lib/alerts'
import { IconClose, IconInbox } from './icons'
import { Button, MenuItem, MenuSep, Popover, type MenuAt } from './ui'

export function sectionOf(s: Session): Section {
  if (s.archived_at) return 'archived'
  return s.section ?? (s.waiting > 0 ? 'waiting' : s.unread > 0 ? 'new' : 'quiet')
}

export function groupSessions(sessions: Session[]): { section: Section; rows: Session[] }[] {
  const by = new Map<Section, Session[]>()
  for (const s of sessions) {
    const sec = sectionOf(s)
    if (!by.has(sec)) by.set(sec, [])
    by.get(sec)!.push(s)
  }
  const time = (s: Session) => new Date(s.top_thread?.updated_at ?? s.last_activity ?? s.updated_at).getTime()
  return SECTION_ORDER.filter((sec) => by.has(sec)).map((sec) => ({ section: sec, rows: by.get(sec)!.sort((a, b) => time(b) - time(a)) }))
}

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <span aria-hidden="true" style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-[6px] bg-accent text-onaccent">
      <IconInbox size={Math.round(size * 0.64)} />
    </span>
  )
}

export function NotificationAsk() {
  const { settings } = useApp()
  const [dismissed, setDismissed] = useState(() => localStorage.getItem('minbox:notify-asked') === '1')
  const [perm, setPerm] = useState(notificationPermission())
  if (!settings.notifications || dismissed || perm !== 'default') return null
  return (
    <div className="mx-2 mb-1 flex items-center gap-2.5 rounded-[10px] border border-line2 bg-raised px-3 py-2 text-[13px]">
      <span className="flex-1">Notify you when Claude asks something?</span>
      <Button
        variant="primary"
        size="sm"
        className="h-[30px]"
        onClick={async () => {
          setPerm(await requestNotifications())
          localStorage.setItem('minbox:notify-asked', '1')
        }}
      >
        Allow
      </Button>
      <button
        type="button"
        aria-label="Dismiss"
        className="flex border-0 bg-transparent text-subtle hover:text-fg"
        onClick={() => {
          localStorage.setItem('minbox:notify-asked', '1')
          setDismissed(true)
        }}
      >
        <IconClose size={14} />
      </button>
    </div>
  )
}

export function SessionMenu({
  s,
  anchor,
  onClose,
  onRename,
  onEditEnv,
  at,
  top,
}: {
  s: Session
  anchor: HTMLElement | null
  onClose: () => void
  onRename: () => void
  /** Opens the agent's environment variables editor (the stream header's menu). */
  onEditEnv?: () => void
  /** Open as a context menu at this point instead of under `anchor`. */
  at?: MenuAt | null
  /** Shown above the items (the stream header's menu puts the agent's kind, folder and start there). */
  top?: ReactNode
}) {
  const { error, toast, setOverlay, reloadSessions, reloadProjects } = useApp()
  const chief = s.role === 'chief'
  const act = (fn: () => Promise<unknown>) => () => {
    onClose()
    fn()
      .then(() => (reloadSessions(), reloadProjects()))
      .catch(error)
  }
  return (
    <Popover anchor={anchor} at={at} open={!!anchor || !!at} onClose={onClose} testid={at ? 'session-context-menu' : undefined}>
      {top}
      <MenuItem
        testid="menu-rename"
        onClick={() => {
          onClose()
          onRename()
        }}
      >
        Rename
      </MenuItem>
      {onEditEnv && s.kind !== 'shell' && (
        <MenuItem
          testid="menu-edit-env"
          onClick={() => {
            onClose()
            onEditEnv()
          }}
        >
          Environment variables…
        </MenuItem>
      )}
      {/* Chief simply runs: no Stop, Resume, Archive or Delete here (each would turn it off);
          Settings › Chief stops it. Restart (a running Chief's process) stays. */}
      {chief ? (
        s.status !== 'ended' && (
          <MenuItem
            testid="menu-restart"
            onClick={() => {
              if (!window.confirm(`Restart ${s.name}? A running turn is interrupted; the conversation is resumed.`)) return
              act(() => api.restartSession(s.id))()
            }}
          >
            Restart
          </MenuItem>
        )
      ) : s.status === 'ended' ? (
        <MenuItem testid="menu-restart" onClick={act(() => api.restartSession(s.id))}>
          Resume
        </MenuItem>
      ) : (
        <>
          {s.kind !== 'shell' && (
            <MenuItem
              testid="menu-restart"
              onClick={() => {
                if (!window.confirm(`Restart ${s.name}? A running turn is interrupted; the conversation is resumed.`)) return
                act(() => api.restartSession(s.id))()
              }}
            >
              Restart
            </MenuItem>
          )}
          <MenuItem testid="menu-stop" onClick={act(() => api.stopSession(s.id))}>
            Stop
          </MenuItem>
        </>
      )}
      {chief ? null : s.archived_at ? (
        <MenuItem testid="menu-unarchive" onClick={act(() => api.unarchiveSession(s.id))}>
          Unarchive
        </MenuItem>
      ) : (
        <MenuItem
          testid="menu-archive"
          disabled={s.status !== 'ended'}
          hint={s.status !== 'ended' ? 'stop first' : undefined}
          onClick={act(async () => {
            await api.archiveSession(s.id)
            toast(`Archived ${s.name} (agent)`, { action: 'Undo', undo: true, onAction: () => api.unarchiveSession(s.id).then(reloadSessions).catch(error) })
          })}
        >
          Archive
        </MenuItem>
      )}
      {!chief && <MenuSep />}
      {!chief && (
      <MenuItem
        testid="menu-delete"
        danger
        onClick={() => {
          onClose()
          setOverlay({ kind: 'delete-session', session: s })
        }}
      >
        Delete…
      </MenuItem>
      )}
    </Popover>
  )
}

export function RenameRow({ s, onDone }: { s: Session; onDone: () => void }) {
  const { error, reloadSessions } = useApp()
  const [name, setName] = useState(s.name)
  const save = () => {
    const v = name.trim()
    if (v && v !== s.name) api.renameSession(s.id, v).then(reloadSessions).catch(error)
    onDone()
  }
  return (
    <div className="rounded-lg bg-sel px-2.5 py-2">
      <div className="flex items-center gap-2">
        <input
          aria-label="Agent name"
          data-testid="rename-input"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') {
              e.stopPropagation()
              onDone()
            }
          }}
          onBlur={save}
          className="h-7 flex-1 rounded-sm border border-accent bg-sunken px-2 text-[13.5px] text-fg outline-none"
        />
      </div>
      <div className="px-1 pt-1.5 text-[11.5px] text-subtle">↵ save · Esc cancel</div>
    </div>
  )
}

