import { useCallback, type Ref } from 'react'
import { type Session } from '../api'
import { useApp } from '../lib/app'
import { homeRelative } from '../lib/format'
import { IconClose, IconPin, IconPinOff } from './icons'
import { TerminalView, type TerminalHandle } from './Terminal'
import { IconButton } from './ui'

/**
 * The agent's companion shell: a login shell in the session's folder. On a desktop or tablet it floats
 * over the content from the right (the default) or is docked as a pane; `onMode` switches between them.
 */
export function ShellPane({
  session,
  onClose,
  mode,
  onMode,
  termRef,
}: {
  session: Session
  onClose: () => void
  /** How it shows now (a phone's sheet has neither, and no button). */
  mode?: 'float' | 'pane'
  onMode?: () => void
  termRef?: Ref<TerminalHandle>
}) {
  const { toast } = useApp()
  const onNotice = useCallback((text: string, isError?: boolean) => toast(text, { error: isError }), [toast])
  return (
    <div className="flex h-full min-w-0 flex-col" data-testid="shell-pane">
      <div className="flex h-14 shrink-0 items-center gap-2 pl-3 pr-3">
        <span className="text-[14px] font-semibold">Shell</span>
        <span className="mono min-w-0 flex-1 truncate text-[12px] text-subtle" title={session.cwd}>
          {homeRelative(session.cwd)}
        </span>
        {mode && onMode && (
          <IconButton
            aria-label={mode === 'float' ? 'Dock as pane' : 'Float'}
            title={mode === 'float' ? 'Dock as pane: keep the shell beside the stream' : 'Float: slide the shell in over the content, hidden again when you click elsewhere'}
            data-testid="shell-mode"
            data-mode={mode}
            onClick={onMode}
          >
            {mode === 'float' ? <IconPin /> : <IconPinOff />}
          </IconButton>
        )}
        <IconButton aria-label="Close shell" title="Close shell (Ctrl+`; the shell keeps running)" data-testid="shell-close" onClick={onClose}>
          <IconClose />
        </IconButton>
      </div>
      <div className="relative mb-3 mr-3 min-h-0 flex-1 overflow-hidden rounded-[10px] border border-line focus-within:border-accent bg-[var(--mb-term-bg)] px-[14px] py-3">
        <TerminalView key={session.id} ref={termRef} sessionId={session.id} shell onNotice={onNotice} />
      </div>
    </div>
  )
}
