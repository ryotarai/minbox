/**
 * A tiny marker shared by the minbox Pi extensions in one Pi process (minbox.ts and subagent.ts).
 *
 * minbox.ts treats Pi as working until agent_settled, but gives up on a turn that shows no sign of
 * life for BUSY_STALE_MS (it assumes an agent_settled was missed). A minbox_subagent "wait" produces
 * few Pi events of its own, so subagent.ts calls touchBusy() on every child event (and on a
 * heartbeat) and minbox.ts counts a changed `busySeq()` as a sign of life. It is a counter, not a
 * time, so the reader's clock (a fake one in tests) does not matter.
 *
 * It also carries how many minbox_subagent children run (or wait to run) in the background:
 * minbox.ts sends that count in its heartbeat (`background`), and the server counts a non-zero one as
 * the agent's activity, so an idle main agent whose subagents still work is not nudged.
 *
 * Pi loads each extension separately, so the marker lives on globalThis under a Symbol.for key and
 * does not depend on this module being instantiated once.
 */
const KEY = Symbol.for('minbox.pi.busy')

type Marker = { seq: number; background?: number }

function marker(): Marker {
  const g = globalThis as any
  return (g[KEY] ??= { seq: 0 })
}

/** Something is alive (a subagent produced output, or a heartbeat fired). */
export function touchBusy(): void {
  marker().seq++
}

/** Changes whenever touchBusy() was called. */
export function busySeq(): number {
  return marker().seq
}

/** How many subagents run or wait to run in the background (subagent.ts sets it). */
export function setBackground(n: number): void {
  marker().background = n
}

/** The count setBackground set (0 if none). */
export function backgroundCount(): number {
  return marker().background ?? 0
}
