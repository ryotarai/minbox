import { MessageView, mockMessages, mockTasks } from 'minbox-web'

const noop = () => {}
const [report, reply, question] = mockMessages

/** The agent stream's flat rows: an agent's finished-work report (a Report card), then the person's reply. */
export function FlatStream() {
  return (
    <div className="flex flex-col">
      <MessageView m={report} tasks={mockTasks} flat={{ group: false, chip: true, thumbs: 1, done: false }} onOpenAttachment={noop} onChanged={noop} />
      <MessageView m={reply} tasks={mockTasks} latest flat={{ group: false, chip: false, thumbs: 0, done: false }} onOpenAttachment={noop} onChanged={noop} />
    </div>
  )
}

/** An agent message whose question still waits on the person: "Needs you" under it. */
export function NeedsYou() {
  return <MessageView m={question} tasks={mockTasks} flat={{ group: false, chip: true, thumbs: 0, done: false }} onOpenAttachment={noop} onChanged={noop} />
}

/** The bubble layout (no flat): the task badge at the top of the box, ⋮ beside it. */
export function Bubble() {
  return (
    <div className="flex flex-col gap-3">
      <MessageView m={question} tasks={mockTasks} onOpenAttachment={noop} onChanged={noop} />
      <MessageView m={reply} tasks={mockTasks} latest onOpenAttachment={noop} onChanged={noop} />
    </div>
  )
}
