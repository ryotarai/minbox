// A project's pieces outside the agent list's headings (v3/AgentNav.tsx): its dot, icon and badges, its
// menu (rename, folder and default agent, icon, pin, move, archive, delete) and the dialogs it opens.
import { useEffect, useRef, useState } from 'react'
import { api, type Project } from '../api'
import { useApp } from '../lib/app'
import { initials } from '../lib/format'
import { projectHueStyle } from '../lib/projectColor'
import { type ProjectStat } from '../lib/projects'
import { Button, MenuItem, MenuSep, Modal, Popover, cx, type MenuAt } from './ui'

/** The dot of a project: its busiest session. */
export function ProjectDot({ stat, size = 8 }: { stat?: ProjectStat; size?: number }) {
  const state = stat?.state ?? 'empty'
  return (
    <span
      aria-hidden="true"
      data-testid="project-dot"
      data-state={state}
      style={{ width: size, height: size }}
      className={cx(
        'inline-block shrink-0 rounded-full box-border',
        state === 'waiting' && 'bg-wait',
        state === 'working' && 'bg-work mb-pulse',
        state === 'idle' && 'bg-ok',
        (state === 'ended' || state === 'empty') && 'border-[1.5px] border-faint',
      )}
    />
  )
}

/** A project's icon: an emoji, or its image (square, rounded, object-cover). */
export function ProjectIcon({ icon, size }: { icon: NonNullable<Project['icon']>; size: number }) {
  if (icon.kind === 'image') {
    return (
      <img
        src={icon.url}
        alt=""
        data-testid="project-icon"
        data-kind="image"
        draggable={false}
        style={{ width: size, height: size }}
        className="shrink-0 rounded-lg border border-line object-cover"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      data-testid="project-icon"
      data-kind="emoji"
      style={{ width: size, height: size, fontSize: Math.round(size * (size > 24 ? 0.72 : 0.8)), lineHeight: 1 }}
      className="flex shrink-0 items-center justify-center"
    >
      {icon.emoji}
    </span>
  )
}

/** "N tasks need you" (the tasks and goals whose status is needs_you). */
export function needsYouText(n: number): string {
  return `${n} ${n === 1 ? 'task needs' : 'tasks need'} you`
}

/** Needs-you (amber: tasks whose status is needs_you) and unread (grey) counts of a project. */
export function ProjectBadges({ stat }: { stat?: ProjectStat }) {
  if (!stat) return null
  return (
    <>
      {stat.needsYou > 0 && (
        <span
          data-testid="project-waiting"
          role="img"
          aria-label={needsYouText(stat.needsYou)}
          title={needsYouText(stat.needsYou)}
          className="shrink-0 rounded-[6px] bg-accent px-1.5 text-[11px] font-bold leading-[18px] text-onaccent"
        >
          {stat.needsYou}
        </span>
      )}
      {stat.unread > 0 && (
        <span data-testid="project-unread" className="shrink-0 rounded-full bg-chip px-1.5 text-[11px] font-bold leading-[18px] text-fg2">
          {stat.unread}
        </span>
      )}
    </>
  )
}

/** Rename / edit folder / pin / move / archive / delete (a confirm dialog that warns what goes with it).
 *  onMove: Move up / Move down in the agent list (the keyboard's way to do what dragging a heading does);
 *  a side is left out where the project cannot move (the top or bottom of its block). */
export function ProjectMenu({
  project,
  anchor,
  at,
  onClose,
  onRename,
  onMove,
}: {
  project: Project
  anchor: HTMLElement | null
  at?: MenuAt | null
  onClose: () => void
  onRename: () => void
  onMove?: { up?: () => void; down?: () => void }
}) {
  const { error, setOverlay, reloadProjects, reloadSessions, toast } = useApp()
  const run = (fn: () => Promise<unknown>) => () => {
    onClose()
    fn()
      .then(() => (reloadProjects(), reloadSessions()))
      .catch(error)
  }
  return (
    <Popover anchor={anchor} at={at} open={!!anchor || !!at} onClose={onClose} align="start" side="right" className="w-[220px]" testid={at ? 'project-context-menu' : undefined}>
      <MenuItem testid="project-rename" onClick={() => (onClose(), onRename())}>
        Rename
      </MenuItem>
      <MenuItem
        testid="project-edit"
        onClick={() => {
          onClose()
          setOverlay({ kind: 'edit-project', project })
        }}
      >
        Change folder…
      </MenuItem>
      <MenuItem
        testid="project-icon-set"
        onClick={() => {
          onClose()
          setOverlay({ kind: 'project-icon', project })
        }}
      >
        Set icon…
      </MenuItem>
      <MenuItem testid="project-pin" onClick={run(() => api.patchProject(project.id, { pinned: !project.pinned_at }))}>
        {project.pinned_at ? 'Unpin' : 'Pin to top'}
      </MenuItem>
      {onMove?.up && (
        <MenuItem testid="project-move-up" onClick={() => (onClose(), onMove.up!())}>
          Move up
        </MenuItem>
      )}
      {onMove?.down && (
        <MenuItem testid="project-move-down" onClick={() => (onClose(), onMove.down!())}>
          Move down
        </MenuItem>
      )}
      <MenuSep />
      <MenuItem
        testid="project-archive"
        onClick={run(async () => {
          await api.archiveProject(project.id)
          toast(`Archived ${project.name}`, { action: 'Undo', undo: true, onAction: () => api.archiveProject(project.id, false).then(() => (reloadProjects(), reloadSessions())).catch(error) })
        })}
      >
        Archive
      </MenuItem>
      <MenuItem
        testid="project-delete"
        danger
        onClick={() => {
          onClose()
          setOverlay({ kind: 'delete-project', project })
        }}
      >
        Delete
      </MenuItem>
    </Popover>
  )
}

const EMOJIS = (
  '🚀 💡 🔥 ⭐ ✨ 🎯 🧪 🔧 🛠️ ⚙️ 📦 📱 💻 🖥️ 🌐 🔒 🔑 🧠 🤖 🧩 ' +
  '📊 📈 📝 📚 🎨 🎮 🎵 📷 🎬 🛒 💳 💰 🏠 🏢 🏫 🏥 ✈️ 🚗 🌱 🌍 ' +
  '☁️ ⚡ 🐛 🦊 🐙 🐳 🦀 🐍 🍎 🍕 ☕ 🎁 🔔 📮 🗂️ 🧹 🧭 🛰️ 🪐 ❤️'
).split(' ')

/** Set or remove a project's icon: an emoji (typed or picked) or an uploaded image (cropped square on the server). */
export function ProjectIconDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const { error, reloadProjects } = useApp()
  const [emoji, setEmoji] = useState(project.icon?.kind === 'emoji' ? project.icon.emoji : '')
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!file) return setPreview('')
    const u = URL.createObjectURL(file)
    setPreview(u)
    return () => URL.revokeObjectURL(u)
  }, [file])
  const shown = preview || (project.icon?.kind === 'image' && !emoji ? project.icon.url : '')
  const done = () => (reloadProjects(), onClose())
  const fail = (e: unknown) => (setBusy(false), error(e))
  const save = () => {
    const e = emoji.trim()
    if (!file && !e) return onClose()
    setBusy(true)
    ;(file ? api.setProjectImage(project.id, file) : api.setProjectEmoji(project.id, e)).then(done).catch(fail)
  }
  const remove = () => {
    setBusy(true)
    api.clearProjectIcon(project.id).then(done).catch(fail)
  }
  return (
    <Modal label="Project icon" onClose={onClose} className="w-[min(440px,100%)] p-5">
      <h2 className="m-0 mb-3 text-[16px] font-[650]">Icon for {project.name}</h2>
      <div className="flex items-center gap-3">
        <div
          data-testid="project-icon-preview"
          style={projectHueStyle(project.id)}
          className={cx('flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl text-[34px] leading-none', shown || emoji.trim() ? 'proj-tint border border-line' : 'proj-badge')}
        >
          {shown ? <img src={shown} alt="" className="h-full w-full object-cover" /> : emoji.trim() || <span className="text-[14px] font-bold">{initials(project.name)}</span>}
        </div>
        <input
          autoFocus
          aria-label="Emoji"
          data-testid="project-icon-emoji"
          placeholder="Emoji"
          maxLength={16}
          value={emoji}
          onChange={(e) => (setEmoji(e.target.value), setFile(null))}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          className="h-[38px] w-24 rounded-lg border border-linestrong bg-sunken px-2.5 text-center text-[18px] text-fg outline-none focus:border-accent"
        />
        <input
          ref={fileInput}
          type="file"
          accept="image/png,image/jpeg,image/gif"
          data-testid="project-icon-file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) (setFile(f), setEmoji(''))
            e.target.value = ''
          }}
        />
        <Button variant="quiet" data-testid="project-icon-upload" onClick={() => fileInput.current?.click()}>
          Upload image…
        </Button>
      </div>
      <div data-testid="project-icon-grid" className="mt-3 grid grid-cols-10 gap-0.5">
        {EMOJIS.map((em) => (
          <button
            key={em}
            type="button"
            aria-label={em}
            aria-pressed={!file && emoji.trim() === em}
            onClick={() => (setEmoji(em), setFile(null))}
            className={cx('flex h-8 items-center justify-center rounded-md border-0 text-[18px] leading-none hover:bg-raised', !file && emoji.trim() === em ? 'bg-sel' : 'bg-transparent')}
          >
            {em}
          </button>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-end gap-2">
        {project.icon && (
          <Button variant="quiet" data-testid="project-icon-remove" disabled={busy} onClick={remove} className="mr-auto">
            Remove icon
          </Button>
        )}
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" data-testid="project-icon-save" disabled={busy || (!file && !emoji.trim())} onClick={save}>
          Save
        </Button>
      </div>
    </Modal>
  )
}

/** Rename a project (a small dialog). */
export function RenameProject({ project, onClose }: { project: Project; onClose: () => void }) {
  const { error, reloadProjects, reloadSessions } = useApp()
  const [name, setName] = useState(project.name)
  const save = () => {
    const n = name.trim()
    if (!n || n === project.name) return onClose()
    api
      .patchProject(project.id, { name: n })
      .then(() => (reloadProjects(), reloadSessions(), onClose()))
      .catch(error)
  }
  return (
    <Modal label="Rename project" onClose={onClose} className="w-[min(420px,100%)] p-5">
      <h2 className="m-0 mb-3 text-[16px] font-[650]">Rename project</h2>
      <input
        autoFocus
        aria-label="Project name"
        data-testid="project-name-input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => e.key === 'Enter' && save()}
        className="h-[38px] w-full rounded-lg border border-linestrong bg-sunken px-2.5 text-[14px] text-fg outline-none focus:border-accent"
      />
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" data-testid="project-rename-save" onClick={save}>
          Rename
        </Button>
      </div>
    </Modal>
  )
}
