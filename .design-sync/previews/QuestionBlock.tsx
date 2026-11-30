import { QuestionBlock, mockMessages } from 'minbox-web'

const m = mockMessages[2]
const multi = {
  ...m,
  id: 'm-q-multi',
  questions: [{ key: 'browsers', kind: 'multi', prompt: 'Which browsers should the fix be tested on?', choices: [{ label: 'Safari 19', recommended: true }, { label: 'Chrome' }, { label: 'Firefox' }, { label: 'Safari on iOS', recommended: true }] }],
}
const text = {
  ...m,
  id: 'm-q-text',
  questions: [{ key: 'name', kind: 'text', prompt: 'What should the new cookie be called?', recommended_text: 'mb_session' }],
}

/** A single-choice question: choices with descriptions, the recommended one marked, pros and cons. */
export function SingleChoice() {
  return (
    <div style={{ width: 520 }}>
      <QuestionBlock m={m} q={m.questions![0]!} index={0} total={1} />
    </div>
  )
}

/** Pick any (multi). */
export function MultiChoice() {
  return (
    <div style={{ width: 520 }}>
      <QuestionBlock m={multi} q={multi.questions[0]} index={0} total={2} />
    </div>
  )
}

/** A free-text answer with a suggested one. */
export function FreeText() {
  return (
    <div style={{ width: 520 }}>
      <QuestionBlock m={text} q={text.questions[0]} index={1} total={2} />
    </div>
  )
}
