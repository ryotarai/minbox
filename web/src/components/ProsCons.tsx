// A choice's pros and cons (a request's question): two compact lists under the choice, + pros and
// − cons, muted. Spans only, so it can sit inside the choice's button.
import type { Choice } from '../api'
import './proscons.css'

export function hasProsCons(c: Choice): boolean {
  return !!(c.pros?.some((x) => x.trim()) || c.cons?.some((x) => x.trim()))
}

/** The pros and cons of choices drawn as a row of buttons (no room under each): one entry per choice
 *  that has some, its label then its two lists. */
export function ChoicesProsCons({ choices, phone }: { choices: Choice[]; phone?: boolean }) {
  const cs = choices.filter(hasProsCons)
  if (!cs.length) return null
  return (
    <div className="pc-all" data-testid="choices-proscons">
      {cs.map((c) => (
        <div className="pc-ch" key={c.label}>
          <div className="pc-ch-l">{c.label}</div>
          {c.description && <div className="pc-ch-d">{c.description}</div>}
          <ProsCons c={c} phone={phone} />
        </div>
      ))}
    </div>
  )
}

export function ProsCons({ c, phone }: { c: Choice; phone?: boolean }) {
  const pros = (c.pros ?? []).filter((x) => x.trim())
  const cons = (c.cons ?? []).filter((x) => x.trim())
  if (!pros.length && !cons.length) return null
  return (
    <span className={'pc' + (phone ? ' ph' : '')} data-testid="choice-proscons">
      {pros.length > 0 && (
        <span className="pc-l pro" data-testid="choice-pros" aria-label="Pros">
          {pros.map((x, i) => (
            <span className="pc-i" key={i}>
              <span className="pc-s" aria-hidden="true">
                +
              </span>
              <span className="pc-t">{x}</span>
            </span>
          ))}
        </span>
      )}
      {cons.length > 0 && (
        <span className="pc-l con" data-testid="choice-cons" aria-label="Cons">
          {cons.map((x, i) => (
            <span className="pc-i" key={i}>
              <span className="pc-s" aria-hidden="true">
                −
              </span>
              <span className="pc-t">{x}</span>
            </span>
          ))}
        </span>
      )}
    </span>
  )
}
