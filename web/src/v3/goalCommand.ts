// The composer's slash commands. "/goal" (any case, at the very start of the text) sets a goal for
// the agent the message is written to: the first line is the outcome, the "- " / "* " lines are its
// "done when" criteria, other lines are notes. The server reads the same text (internal/server/
// goalcommand.go); this copy only drives the composer's hint, its button and the suggestions.
// "\/goal" sends the text instead.

/** The slash commands the composer offers when the text starts with "/". */
export const SLASH_COMMANDS = [{ name: 'goal', hint: 'Set a goal: the outcome, then “- ” lines for done when' }] as const

/** A "/goal" text: its outcome (title) and criteria, as the server will read them. Null: not a goal. */
export function goalOf(words: string): { title: string; criteria: string[] } | null {
  if (!/^\/goal(?:\s|$)/i.test(words)) return null
  let title = ''
  const criteria: string[] = []
  for (const l of words.slice(5).replace(/\r\n/g, '\n').split('\n')) {
    const m = /^\s*[-*]\s+(?:\[[ xX]?\]\s*)?(.*)$/.exec(l)
    if (m) {
      const c = m[1]!.trim().replace(/\s+/g, ' ')
      if (c) criteria.push(c)
    } else if (!title && l.trim()) title = l.trim().replace(/\s+/g, ' ')
  }
  return { title, criteria }
}

/** The text without its "/goal" prefix (Esc in the composer). */
export const dropGoal = (words: string) => words.replace(/^\/goal[ \t]*\n?/i, '')

const GOAL_EVENT = 'minbox:v3-start-goal'

/** ⌘K › Set a goal: starts "/goal " in the reply box on screen (the main one, not the Tasks pane's). */
export function startGoalInComposer() {
  window.dispatchEvent(new Event(GOAL_EVENT))
}

/** Is there a reply box on screen for ⌘K › Set a goal? */
export const composerOnScreen = () => !!document.querySelector('[data-composer]:not([data-compact])')

/** The Composer's side of startGoalInComposer. */
export function onStartGoal(run: () => void): () => void {
  window.addEventListener(GOAL_EVENT, run)
  return () => window.removeEventListener(GOAL_EVENT, run)
}

/** The slash command being typed: the whole text is "/" and a part of a command's name. */
export function slashQuery(words: string): string | null {
  const m = /^\/([a-z]*)$/i.exec(words)
  return m ? m[1]!.toLowerCase() : null
}
