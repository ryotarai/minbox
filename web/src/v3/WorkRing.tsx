// The Working mark: a dashed ring in Working Blue, the size of the other status marks (the 10px .sb-ic
// slot). On a task row it turns slowly (one turn in 3s, linear: .sb-work-ring.spin, the v-ring-spin
// keyframes in sidebar.css), so a working task reads as alive without a word; shimmer.ts pins every turn
// to the document timeline, so all rows turn in unison. Reduced motion: still. In the filter menu: still.

/** The dashed ring (currentColor). spin: it turns (a task row). */
export function WorkRing({ spin = false }: { spin?: boolean }) {
  return (
    <svg className={'sb-work-ring' + (spin ? ' spin' : '')} data-testid="sb-work-ring" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false">
      {/* pathLength 24: eight dashes of 1.7 and gaps of 1.3, even all round (no seam where the path closes). */}
      <circle cx="5" cy="5" r="3.5" pathLength="24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="1.7 1.3" />
    </svg>
  )
}
