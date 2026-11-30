import { Skeleton } from 'minbox-web'

/** A list loading: three rows (the default). */
export function ListLoading() {
  return (
    <div className="w-[340px] rounded-md border border-line bg-surface">
      <Skeleton />
    </div>
  )
}

/** Five rows. */
export function FiveRows() {
  return (
    <div className="w-[340px] rounded-md border border-line bg-surface">
      <Skeleton rows={5} />
    </div>
  )
}
