// The New goal dialog is gone: a goal is set by writing "/goal …" in an agent's reply box
// (goalCommand.ts, docs/v3/redesign.md §12). What is left is the ⇧N dialog's Message / Goal switch,
// which now shows nothing (New message only makes messages).

export type NewMode = 'message' | 'goal'

/** The ⇧N dialog's Message / Goal switch: no Goal any more, so nothing to switch. */
export function NewModeToggle(_: { mode: NewMode; onMode: (m: NewMode) => void }) {
  return null
}
