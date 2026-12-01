import { useEffect } from 'react'
import { V3App } from './v3/V3App'
import { SearchDialog } from './v3/Search'
import { AppProvider, useApp } from './lib/app'
import { useHotkeys } from './lib/hotkeys'
import { GuidedReview } from './components/GuidedReview'
import { DecisionMode, DeleteProject, DeleteSession, DraftsList, Toasts } from './components/Overlays'
import { ProjectIconDialog } from './components/ProjectMenu'
import { NewSessionDialog } from './components/NewSession'
import { DeviceGate } from './components/Devices'
import { Onboarding } from './v3/Onboarding'
import { useOpenCompose } from './v3/ComposeDialog'
import { SidebarChooserGate } from './v3/SidebarChooser'

export function App() {
  return (
    <DeviceGate>
      <AppProvider>
        <Root />
      </AppProvider>
    </DeviceGate>
  )
}

function Root() {
  const { route, navigate, overlay, setOverlay, undoLast, settings } = useApp()
  const openCompose = useOpenCompose()
  // New message (⌘N where the browser lets it through, ⌃⌥N / Alt+Shift+N everywhere): also from a text
  // box; not in a terminal (lib/hotkeys) or the palette (Ctrl+N is its next item). Open already: its
  // field or box takes the focus back.
  const newMessage = (e: KeyboardEvent) => {
    const t = (e.composedPath?.()[0] ?? e.target) as HTMLElement | null
    if (!e.metaKey && t?.closest?.('[data-testid="palette"]')) return false
    if (e.repeat) return
    if (overlay?.kind === 'compose') return void document.querySelector<HTMLElement>('[data-testid="compose-dialog"] input, [data-testid="compose-dialog"] textarea[data-composer]')?.focus()
    openCompose()
  }

  // Older links: the All inbox, Inbox, Topics, Board and Tasks pages are the home address now.
  useEffect(() => {
    if ((route.view as string) === 'inbox' || route.view === 'tasks') navigate({ view: 'main' }, { push: false })
  }, [route.view, navigate])
  // An older session or thread link (#s=…[&t=…]) opens that agent's stream.
  useEffect(() => {
    if (route.view === 'main' && route.s) navigate({ view: 'agent', t: null }, { push: false })
  }, [route.view, route.s, route.t, navigate])


  // Search is a dialog, not a page: an old #v=search link (bookmarks, history) opens it over the home address.
  useEffect(() => {
    if (route.view !== 'search') return
    navigate({ view: 'main', s: null, k: null, m: null }, { push: false })
    setOverlay({ kind: 'search' })
  }, [route.view, navigate, setOverlay])

  // ⌘K everywhere (also inside a terminal or a text box): the quick actions. Their keys are the ones
  // picked in Settings › Keyboard.
  useHotkeys({
    '#palette': () => setOverlay(overlay?.kind === 'palette' ? null : { kind: 'palette' }),
    // Search (⌃⌥F / Ctrl+Shift+F by default): from any view, also from a text box; not in a terminal (lib/hotkeys).
    // Over another dialog it does nothing (the palette lists Search too); again over Search, it closes it.
    '#search': () => {
      if (overlay && overlay.kind !== 'search') return false
      setOverlay(overlay?.kind === 'search' ? null : { kind: 'search' })
    },
    '#undo': () => undoLast(),
    '#new-message': newMessage,
    '#new-message-alt': newMessage,
    '#decide': () => {
      if (!settings.decision_mode) return false
      setOverlay({ kind: 'decide' })
    },
  })

  const close = () => setOverlay(null)
  return (
    <>
      {/* Every screen (Settings, My issues and Slack too) is V3App's: the sidebar or its ☰ drawer beside it. */}
      <V3App />
      {route.view === 'review' && route.r && <GuidedReview attachmentId={route.r} />}
      {overlay?.kind === 'search' && <SearchDialog onClose={close} />}
      {overlay?.kind === 'decide' && <DecisionMode onClose={close} />}
      {overlay?.kind === 'delete-session' && <DeleteSession session={overlay.session} onClose={close} />}
      {overlay?.kind === 'drafts' && <DraftsList onClose={close} />}
      {overlay?.kind === 'new-session' && <NewSessionDialog projectId={overlay.projectId} onClose={close} />}
      {overlay?.kind === 'delete-project' && <DeleteProject project={overlay.project} onClose={close} />}
      {overlay?.kind === 'project-icon' && <ProjectIconDialog project={overlay.project} onClose={close} />}
      {overlay?.kind === 'edit-project' && <NewSessionDialog mode="project-edit" project={overlay.project} onClose={close} />}
      <Onboarding />
      <SidebarChooserGate />
      <Toasts />
    </>
  )
}
