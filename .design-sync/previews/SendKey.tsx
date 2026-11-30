import { SendKey } from 'minbox-web'

/** The send shortcut after a send button's label (⌘↵ on a Mac, Ctrl+↵ elsewhere), in the button's colour. */
export function InButtons() {
  return (
    <div className="flex items-center gap-2">
      <button type="button" className="v-btn pri">
        Send answer
        <SendKey />
      </button>
      <button type="button" className="v-btn">
        Send to all
        <SendKey shift />
      </button>
    </div>
  )
}
