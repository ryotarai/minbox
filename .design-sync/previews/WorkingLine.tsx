import { WorkingLine } from 'minbox-web'

/** Under a task's conversation while it is Working: a pulsing dot and a shimmering "Working on this…". */
export function Plain() {
  return <WorkingLine />
}

/** With an action to its right (the task view's "Ask for status"). */
export function WithAction() {
  return (
    <WorkingLine
      after={
        <button type="button" className="v-btn sm">
          Ask for status
        </button>
      }
    />
  )
}
