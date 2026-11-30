import { Button, IconCheck, IconFork, IconPlus, IconSend } from 'minbox-web'

/** The five variants: primary (amber) for the one main action, outline (the default), ghost, quiet, danger. */
export function Variants() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary">Send answer</Button>
      <Button>Open task</Button>
      <Button variant="ghost">Skip</Button>
      <Button variant="quiet">Later</Button>
      <Button variant="danger">Archive agent</Button>
    </div>
  )
}

/** sm 30px, md 36px (default), lg 40px. */
export function Sizes() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" size="sm">
        Approve
      </Button>
      <Button variant="primary">Approve</Button>
      <Button variant="primary" size="lg">
        Approve
      </Button>
    </div>
  )
}

/** An Icon* before the label (gap-2 is built in). */
export function WithIcons() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary">
        <IconSend size={14} /> Send
      </Button>
      <Button>
        <IconPlus size={14} /> New task
      </Button>
      <Button variant="ghost">
        <IconFork size={14} /> Start new task from here
      </Button>
    </div>
  )
}

/** Disabled: 45% opacity, in every variant. */
export function Disabled() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="primary" disabled>
        <IconCheck size={14} /> Sending…
      </Button>
      <Button disabled>Open task</Button>
      <Button variant="danger" disabled>
        Archive agent
      </Button>
    </div>
  )
}

/** A dialog's footer in the light theme: quiet cancel, primary confirm. */
export function LightTheme() {
  return (
    <div data-theme="light" className="flex items-center justify-end gap-2 rounded-md bg-bg p-3 text-fg">
      <Button variant="ghost">Cancel</Button>
      <Button variant="primary">Create task</Button>
    </div>
  )
}
