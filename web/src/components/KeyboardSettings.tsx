import { useEffect, useState } from 'react'
import { useApp } from '../lib/app'
import {
  SHORTCUTS,
  SHORTCUT_BY_ID,
  bindingOf,
  comboOf,
  conflictWith,
  formatCombo,
  hasModifier,
  isCustom,
  isModifierKey,
  resetAll,
  resetBinding,
  setBinding,
  shortcutLabel,
  useShortcuts,
  type ShortcutId,
} from '../lib/shortcuts'
import { Button, Switch, cx } from './ui'

// Settings › Keyboard: single keys on or off, and the key of each global shortcut. A shortcut's key is
// picked by pressing it (record mode); a key another shortcut has, or one minbox keeps (Esc, Enter, the
// arrows…), is refused with the reason. The keys are kept in this browser (localStorage): they follow
// the keyboard in front of the person (a Mac's ⌥ and ⌘ are not a PC's), not the account.
export function KeyboardSection() {
  const { settings, saveSettings } = useApp()
  useShortcuts()
  const [recording, setRecording] = useState<ShortcutId | null>(null)
  const [err, setErr] = useState<{ id: ShortcutId; msg: string } | null>(null)

  useEffect(() => {
    if (!recording) return
    const down = (e: KeyboardEvent) => {
      // Ours alone while recording: no other shortcut, no Esc leaving Settings.
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      if (e.isComposing || isModifierKey(e)) return
      if (e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        setRecording(null)
        setErr(null)
        return
      }
      const why = setBinding(recording, comboOf(e))
      if (why) return setErr({ id: recording, msg: why })
      setErr(null)
      setRecording(null)
    }
    // Before everything else (the app's keys are on the window too).
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [recording])

  return (
    <>
      <section className="flex max-w-[720px] flex-col gap-3">
        <h2 className="m-0 text-[14px] font-[650] text-muted">Single keys</h2>
        <div className="flex min-h-[52px] items-center gap-4 border-b border-line py-1.5">
          <span className="flex flex-1 flex-col gap-0.5">
            <span className="text-[14px]">Single-key shortcuts</span>
            <span className="text-[12.5px] text-subtle">J K R E Z / and so on: the keys below with no ⌘, ⌃ or ⌥. Always off inside the terminal.</span>
          </span>
          <Switch label="Single-key shortcuts" on={settings.single_key} onChange={(v) => saveSettings({ single_key: v })} />
        </div>
      </section>
      <section className="flex max-w-[720px] flex-col gap-3" data-testid="keyboard-shortcuts">
        <div className="flex items-center gap-3">
          <h2 className="m-0 flex-1 text-[14px] font-[650] text-muted">Keyboard shortcuts</h2>
          <Button
            size="sm"
            variant="quiet"
            data-testid="shortcuts-reset-all"
            disabled={!SHORTCUTS.some((s) => isCustom(s.id))}
            onClick={() => {
              resetAll()
              setErr(null)
              setRecording(null)
            }}
          >
            Reset all
          </Button>
        </div>
        <p className="m-0 text-[13px] leading-[1.6] text-muted">
          Click a key, then press the new one (Esc cancels). Keys are matched by their place on the keyboard, so they stay put on a JIS or AZERTY layout. Kept in this browser.
        </p>
        <div className="flex flex-col">
          {SHORTCUTS.map((s) => {
            const rec = recording === s.id
            const other = conflictWith(s.id, bindingOf(s.id))
            const off = !settings.single_key && !hasModifier(bindingOf(s.id))
            const e = err?.id === s.id ? err.msg : ''
            return (
              <div key={s.id} data-testid="shortcut-row" data-id={s.id} className="flex min-h-[48px] flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-1.5">
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[14px]">{s.label}</span>
                  {other && (
                    <span className="text-[12.5px] text-dangerfg" data-testid="shortcut-conflict">
                      Same key as “{SHORTCUT_BY_ID.get(other)!.label}”: change one of them
                    </span>
                  )}
                  {off && !other && <span className="text-[12.5px] text-subtle">Off: single-key shortcuts are off</span>}
                  {e && (
                    <span role="alert" className="text-[12.5px] text-dangerfg" data-testid="shortcut-error">
                      {e}
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  data-testid={`shortcut-key-${s.id}`}
                  aria-label={rec ? `${s.label}: press the new key` : `${s.label}: ${shortcutLabel(s.id)}, click to change`}
                  aria-pressed={rec}
                  onClick={() => {
                    setErr(null)
                    setRecording(rec ? null : s.id)
                  }}
                  onBlur={() => {
                    if (rec) {
                      setRecording(null)
                      setErr(null)
                    }
                  }}
                  className={cx(
                    'mono h-[30px] min-w-[96px] rounded-[6px] border px-2.5 text-[13px]',
                    rec ? 'border-accent bg-sel text-fg' : other ? 'border-danger bg-transparent text-fg' : 'border-linestrong bg-transparent text-fg',
                  )}
                >
                  {rec ? 'Press keys…' : shortcutLabel(s.id)}
                </button>
                <span className="w-[64px] shrink-0 text-right">
                  {isCustom(s.id) && (
                    <Button
                      size="sm"
                      variant="quiet"
                      data-testid={`shortcut-reset-${s.id}`}
                      title={`Back to ${formatCombo(s.def())}`}
                      onClick={() => {
                        const why = resetBinding(s.id)
                        setErr(why ? { id: s.id, msg: why } : null)
                        setRecording(null)
                      }}
                    >
                      Reset
                    </Button>
                  )}
                </span>
              </div>
            )
          })}
        </div>
        <p className="m-0 text-[12.5px] leading-[1.6] text-subtle">
          Fixed: Esc, Enter, ↑ ↓, F2, g b · g a, ⌘↵ (send), and the keys of one view (the stream&apos;s N Q O F [ ], Decision mode&apos;s S Z 1–9).
        </p>
      </section>
    </>
  )
}
