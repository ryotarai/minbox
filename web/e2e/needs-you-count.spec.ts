import { expect, test } from '@playwright/test'
import { countNeedsYou, needsYouTitle, needsYouWords, sumNeedsYou } from '../src/v3/needsYou'

// "Needs you" in its one unit (web/src/v3/needsYou.ts), on its own (no server): each open request,
// plus each task set to Needs you with none.

const req = (id: string, task_id: string, kind = 'question', session_id = 'a', later = false) => ({ id, task_id, session_id, kind, later })

test('a task with two questions is 2, never 3; a Needs-you task with none is 1 more', () => {
  const c = countNeedsYou(
    [
      { id: 't1', col: 'needs', owner: 'a' },
      { id: 't2', col: 'needs', owner: 'a' },
      { id: 't3', col: 'work', owner: 'a' },
    ],
    [req('r1', 't1'), req('r2', 't1')],
  )
  expect(c.all).toEqual({ total: 3, questions: 2, confirms: 0, tasks: 1 })
  expect(c.byAgent.get('a')).toEqual(c.all)
  expect(c.byTask.get('t1')!.total).toBe(2)
  expect(c.byTask.get('t2')!.total).toBe(1)
  expect(c.byTask.has('t3')).toBe(false)
})

test('requests to confirm, per agent; a request in Later counts nowhere, nor does its task', () => {
  const c = countNeedsYou(
    [
      { id: 't1', col: 'needs', owner: 'a' },
      { id: 't2', col: 'needs', owner: 'b' },
    ],
    [req('r1', 't1', 'approval'), req('r2', 't1', 'command'), req('r3', 't2', 'question', 'b', true)],
  )
  expect(c.all).toEqual({ total: 2, questions: 0, confirms: 2, tasks: 0 })
  expect(c.byAgent.get('a')!.total).toBe(2)
  expect(c.byAgent.has('b')).toBe(false)
})

test('the agents add up to the summary; the words and the title', () => {
  const c = countNeedsYou(
    [
      { id: 't1', col: 'needs', owner: 'a' },
      { id: 't2', col: 'needs', owner: 'b' },
      { id: 't3', col: 'needs', owner: null },
    ],
    [req('r1', 't1'), req('r2', 'tx', 'action', 'b')],
  )
  expect(sumNeedsYou(...c.byAgent.values()).total + 1).toBe(c.all.total) // t3 has no agent
  expect(needsYouWords(1)).toBe('1 needs you')
  expect(needsYouWords(3)).toBe('3 need you')
  expect(needsYouTitle(c.all)).toBe('4 need you: 1 question, 1 to confirm, 2 tasks waiting on you')
  expect(needsYouTitle({ total: 0, questions: 0, confirms: 0, tasks: 0 })).toBe('0 need you')
})
