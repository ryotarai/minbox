import { ActionBlock, mockMessages } from 'minbox-web'

const items = [
  { key: 'dns', kind: 'action', prompt: 'Add the TXT record for the new domain in Cloudflare' },
  { key: 'key', kind: 'action', prompt: 'Rotate the webhook signing key and paste it into 1Password' },
]
const open = { ...mockMessages[2], id: 'm-actions', questions: items }
const done = {
  ...open,
  id: 'm-actions-done',
  answer_state: { dns: { key: 'dns', selected: ['Done'] }, key: { key: 'key', skipped: true } },
}

/** Things only the person can do: each marked Done or not, and Skip for all of them. */
export function Open() {
  return (
    <div style={{ width: 520 }}>
      <ActionBlock m={open} items={items} />
    </div>
  )
}

/** Answered: read-only, one done and one skipped. */
export function Answered() {
  return (
    <div style={{ width: 520 }}>
      <ActionBlock m={done} items={items} />
    </div>
  )
}
