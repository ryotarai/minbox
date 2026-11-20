import { useSyncExternalStore } from 'react'

/**
 * The session a new message is composed to. `id` is the last one picked (also the fallback, kept
 * across reloads); `at` is the selected session when it was picked: the pick holds only while the
 * person stays on that session, then the target follows the selection again.
 */
const TARGET_KEY = 'minbox:v2-target'
let target: { id: string; at: string | null } = (() => {
  try {
    return { id: localStorage.getItem(TARGET_KEY) ?? '', at: null }
  } catch {
    return { id: '', at: null }
  }
})()
const tListeners = new Set<() => void>()

export function setComposeTarget(id: string, at: string | null) {
  target = { id, at }
  localStorage.setItem(TARGET_KEY, id)
  tListeners.forEach((l) => l())
}

/**
 * "New thread" (⌘K): asks the thread list's compose box to take the focus. A counter, so the box
 * that mounts after the request (the phone shows the list only once it navigated there) still sees it.
 */
let focusAsk = 0
const fListeners = new Set<() => void>()

export function askQuickComposeFocus() {
  focusAsk++
  fListeners.forEach((l) => l())
}

export function useQuickComposeFocusAsk(): number {
  return useSyncExternalStore(
    (l) => {
      fListeners.add(l)
      return () => fListeners.delete(l)
    },
    () => focusAsk,
  )
}

export function useComposeTargetPick(): { id: string; at: string | null } {
  return useSyncExternalStore(
    (l) => {
      tListeners.add(l)
      return () => tListeners.delete(l)
    },
    () => target,
  )
}
