import { DownloadLink } from 'minbox-web'

/** A file row's download action: a same-origin <a download> drawn as an icon button. */
export function FileRow() {
  return (
    <div className="flex w-[320px] items-center gap-3 rounded-md border border-line bg-surface px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] text-fg">retry-policy.md</div>
        <div className="text-[11.5px] text-subtle">Markdown · 4.2 KB</div>
      </div>
      <DownloadLink href="#retry-policy.md" name="retry-policy.md" />
    </div>
  )
}

/** Sizes: a 24px link with a 14px icon in dense lists, the 32px default. */
export function Sizes() {
  return (
    <div className="flex items-center gap-3">
      <DownloadLink href="#build.log" name="build.log" size={24} iconSize={14} />
      <DownloadLink href="#build.log" name="build.log" />
    </div>
  )
}
