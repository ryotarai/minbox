import { AnswerBar, mockMessages } from 'minbox-web'

// The bar shows once answers are drafted: the drafts live in localStorage under the app's key.
const m = {
  ...mockMessages[2],
  id: 'm-answerbar',
  questions: [
    ...mockMessages[2].questions!,
    { key: 'scope', kind: 'multi', prompt: 'Which browsers should the fix be tested on?', choices: [{ label: 'Safari' }, { label: 'Chrome' }, { label: 'Firefox' }] },
  ],
}
try {
  localStorage.setItem('minbox:v3:answers:m-answerbar', JSON.stringify({ samesite: { key: 'samesite', selected: ['Lax'] } }))
  localStorage.setItem('minbox:v3:answers:m-answerbar-2', JSON.stringify({ samesite: { key: 'samesite', selected: ['Lax'] }, scope: { key: 'scope', selected: ['Safari', 'Chrome'] } }))
} catch {
  /* no storage: the bar stays hidden */
}

/** One of two questions answered: "1 of 2 answered", Clear, and the Send button with its shortcut. */
export function OneOfTwo() {
  return (
    <div style={{ width: 460 }}>
      <AnswerBar m={m} onSent={() => {}} />
    </div>
  )
}

/** Both answered: "Send 2 answers". */
export function AllAnswered() {
  return (
    <div style={{ width: 460 }}>
      <AnswerBar m={{ ...m, id: 'm-answerbar-2' }} onSent={() => {}} />
    </div>
  )
}
