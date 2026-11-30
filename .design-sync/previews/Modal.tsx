import { Button, Modal, SectionLabel } from 'minbox-web'

const noop = () => {}

/** A confirm dialog: dimmed backdrop, overlay panel; the content brings its own padding. */
export function Confirm() {
  return (
    <div style={{ height: 400 }}>
      <Modal label="Archive agent" onClose={noop}>
        <div style={{ width: 420 }}>
        <div className="p-5">
          <h2 className="m-0 text-[16px] font-[650] text-fg">Archive api-server?</h2>
          <p className="mb-0 mt-2 text-[13px] leading-5 text-muted">
            The agent stops and leaves the sidebar. Its tasks and messages stay, and you can restore it from Settings.
          </p>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="ghost" onClick={noop}>
            Cancel
          </Button>
          <Button variant="danger" onClick={noop}>
            Archive
          </Button>
        </div>
        </div>
      </Modal>
    </div>
  )
}

/** A form dialog near the top (top), for longer content. */
export function Form() {
  return (
    <div style={{ height: 400 }}>
      <Modal label="New task" onClose={noop} top>
        <div style={{ width: 460 }}>
        <div className="flex flex-col gap-2 p-5">
          <h2 className="m-0 mb-1 text-[16px] font-[650] text-fg">New task</h2>
          <SectionLabel>Title</SectionLabel>
          <input className="h-9 rounded-md border border-linestrong bg-sunken px-3 text-[13px] text-fg outline-none" defaultValue="Log each webhook retry with its attempt number" />
          <SectionLabel className="mt-2">Agent</SectionLabel>
          <div className="text-[13px] text-fg2">api-server</div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <Button variant="ghost" onClick={noop}>
            Cancel
          </Button>
          <Button variant="primary" onClick={noop}>
            Create task
          </Button>
        </div>
        </div>
      </Modal>
    </div>
  )
}
