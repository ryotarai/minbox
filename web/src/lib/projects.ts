import { useMemo, useSyncExternalStore } from 'react'
import type { Project, Session } from '../api'
import { useApp } from './app'
import { homeRelative } from './format'

/** Folder shown short: `~/work/api`, `…/work/api` when still long. */
export function shortDir(dir: string, max = 26): string {
  if (!dir) return 'no folder'
  const d = homeRelative(dir)
  if (d.length <= max) return d
  const parts = d.split('/').filter(Boolean)
  let out = parts[parts.length - 1] ?? d
  for (let i = parts.length - 2; i >= 0 && (parts[i]! + '/' + out).length < max - 2; i--) out = parts[i] + '/' + out
  return '…/' + out
}

export type ProjectStat = {
  /** Tasks and goals of the project whose status is needs_you (from the server; an open question alone never counts). */
  needsYou: number
  unread: number
  /** Sessions that are not ended or archived. */
  live: number
  working: number
  /** The busiest state, for the dot: 'waiting' when a task needs you. */
  state: 'waiting' | 'working' | 'idle' | 'ended' | 'empty'
}

export function statOf(sessions: Session[], needsYou: number): ProjectStat {
  const live = sessions.filter((s) => !s.archived_at)
  const unread = live.reduce((n, s) => n + (s.unread ?? 0), 0)
  const running = live.filter((s) => s.status !== 'ended')
  const working = running.filter((s) => s.status === 'working').length
  const state = needsYou > 0 ? 'waiting' : working > 0 ? 'working' : running.length > 0 ? 'idle' : live.length > 0 ? 'ended' : 'empty'
  return { needsYou, unread, live: running.length, working, state }
}

/** Stats per project id (and '' = all projects), from the sessions list and the projects' needs_you counts. */
export function useProjectStats(): Map<string, ProjectStat> {
  const { sessions, projects } = useApp()
  return useMemo(() => {
    const by = new Map<string, Session[]>()
    for (const s of sessions ?? []) {
      const k = s.project_id ?? ''
      by.set(k, [...(by.get(k) ?? []), s])
    }
    const needs = new Map<string, number>()
    let all = 0
    for (const p of projects ?? []) {
      needs.set(p.id, p.needs_you ?? 0)
      all += p.needs_you ?? 0
      if (!by.has(p.id)) by.set(p.id, [])
    }
    const out = new Map<string, ProjectStat>()
    for (const [k, v] of by) {
      if (k) out.set(k, statOf(v, needs.get(k) ?? 0))
    }
    out.set('', statOf(sessions ?? [], all))
    return out
  }, [sessions, projects])
}

// There is no "selected project" any more: the agent list shows every project as a heading, and the
// Board and Search each have an in-page filter of their own. What is kept per browser is below.

/** A tiny store kept in localStorage (wrapped: storage may be off), shared by the hooks below. */
function stored<T>(key: string, fallback: T) {
  let cur: T = fallback
  try {
    const v = localStorage.getItem(key)
    if (v) cur = JSON.parse(v) as T
  } catch {
    /* storage off or a bad value: the fallback */
  }
  const listeners = new Set<() => void>()
  return {
    get: () => cur,
    set(v: T) {
      cur = v
      try {
        localStorage.setItem(key, JSON.stringify(v))
      } catch {
        /* storage off: kept for this page only */
      }
      listeners.forEach((l) => l())
    },
    subscribe(l: () => void) {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
  }
}

/** Project headings folded in the agent list (this browser). */
const collapsed = stored<string[]>('minbox:v3-collapsed-projects', [])

export function useCollapsedProjects(): string[] {
  return useSyncExternalStore(collapsed.subscribe, collapsed.get)
}

export function setProjectCollapsed(id: string, fold: boolean) {
  const l = collapsed.get()
  if (fold === l.includes(id)) return
  collapsed.set(fold ? [...l, id] : l.filter((x) => x !== id))
}

/** ⌘K `!` a project: its heading in the agent list unfolds, scrolls into view and flashes. A counter,
 *  so asking for the same project again flashes it again, and a list that mounts later still sees it. */
let reveal = { id: '', n: 0 }
const revealListeners = new Set<() => void>()

export function revealProject(id: string) {
  setProjectCollapsed(id, false)
  reveal = { id, n: reveal.n + 1 }
  revealListeners.forEach((l) => l())
}

export function useProjectReveal(): { id: string; n: number } {
  return useSyncExternalStore(
    (l) => {
      revealListeners.add(l)
      return () => void revealListeners.delete(l)
    },
    () => reveal,
  )
}

/** The project a new message or goal (⇧N) went to last, the dialogs' default when no agent is open. */
const lastProject = stored<string>('minbox:v3-last-project', '')
export const lastNewProject = () => lastProject.get()
export const rememberNewProject = (id: string) => id && lastProject.set(id)

/** The default project of ⇧N / New goal: the open agent's, else the one used last, else the first. */
export function defaultNewProject(projects: Project[] | null, openAgent?: Session): string {
  const live = projects ?? []
  if (openAgent?.project_id && live.some((p) => p.id === openAgent.project_id)) return openAgent.project_id
  const last = lastNewProject()
  if (last && live.some((p) => p.id === last)) return last
  return live[0]?.id ?? ''
}

