import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import { autoReloadOnce, crashDetails, crashInfo, isChunkLoadError, onCrash, reportCrash, type CrashInfo } from '../lib/crash'

/**
 * The app's outermost error boundary: a render error anywhere shows the crash screen (Reload, the
 * error's details) instead of React unmounting everything into a blank page. A failed chunk load
 * (the build was replaced while the page was open) reloads once by itself. Errors outside render that
 * call for the screen (lib/crash.ts showCrash) land here too.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { crash: CrashInfo | null }> {
  state = { crash: null as CrashInfo | null }
  static getDerivedStateFromError(err: unknown) {
    // The screen at once; componentDidCatch adds the component stack.
    return { crash: crashInfo(isChunkLoadError(err) ? 'chunk' : 'render', err) }
  }
  componentDidMount() {
    onCrash((crash) => this.setState((s) => (s.crash ? s : { crash })))
  }
  componentWillUnmount() {
    onCrash(null)
  }
  componentDidCatch(err: Error, info: ErrorInfo) {
    const chunk = isChunkLoadError(err)
    const crash = crashInfo(chunk ? 'chunk' : 'render', err, info.componentStack ?? '')
    reportCrash(crash)
    console.error('minbox crashed', err)
    if (chunk && autoReloadOnce()) return
    this.setState({ crash })
  }
  render() {
    if (this.state.crash) return <CrashScreen crash={this.state.crash} />
    return this.props.children
  }
}

export function CrashScreen({ crash }: { crash: CrashInfo }) {
  const [copied, setCopied] = useState(false)
  const details = crashDetails(crash)
  const updated = crash.kind === 'chunk'
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(details)
    } catch {
      // No clipboard (http on a phone): select the text so the person can copy it by hand.
      const ta = document.createElement('textarea')
      ta.value = details
      ta.style.cssText = 'position:fixed;opacity:0'
      document.body.appendChild(ta)
      ta.select()
      try {
        document.execCommand('copy')
      } catch {
        /* nothing more to try */
      }
      ta.remove()
    }
    setCopied(true)
  }
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <div
      role="alert"
      data-testid="crash-screen"
      className="fixed inset-0 z-[2147483646] flex flex-col items-center justify-center overflow-auto bg-bg text-fg"
      style={{
        paddingTop: 'max(24px, env(safe-area-inset-top))',
        paddingBottom: 'max(24px, env(safe-area-inset-bottom))',
        paddingLeft: 'max(16px, env(safe-area-inset-left))',
        paddingRight: 'max(16px, env(safe-area-inset-right))',
      }}
    >
      <div className="flex w-full max-w-[520px] flex-col items-center gap-3 text-center">
        <strong className="text-[17px] font-[650]">{updated ? 'minbox was updated' : 'Something went wrong'}</strong>
        <p className="m-0 text-[13.5px] leading-[1.55] text-muted">
          {updated ? 'This page is from an older version. Reload to get the new one.' : 'The page hit an error and stopped. Reload to continue; if it keeps happening, copy the details below and report them.'}
        </p>
        <button
          type="button"
          data-testid="crash-reload"
          autoFocus
          onClick={() => location.reload()}
          className="mt-1 inline-flex h-11 min-w-[160px] items-center justify-center rounded-md border-0 bg-accent px-5 text-[15px] font-[650] text-onaccent hover:brightness-110"
        >
          Reload
        </button>
        <button
          type="button"
          data-testid="crash-copy"
          onClick={() => void copy()}
          className="inline-flex h-9 items-center justify-center rounded-md border border-linestrong bg-transparent px-3.5 text-[13px] hover:bg-raised"
        >
          {copied ? 'Copied' : 'Copy error details'}
        </button>
        <details className="mt-2 w-full text-left text-[12.5px] text-muted">
          <summary className="cursor-default select-none text-center">Details</summary>
          <pre data-testid="crash-details" className="mono mt-2 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-sunken p-3 text-[11.5px] leading-[1.5] text-fg2">
            {details}
          </pre>
        </details>
      </div>
    </div>
  )
}

/**
 * Test-only: a render error on demand, for the e2e tests of the crash screen. Nothing in the UI
 * dispatches this event; a test does with `window.dispatchEvent(new Event('minbox:test-crash'))`.
 */
export function TestCrashProbe() {
  const [crash, setCrash] = useState(false)
  useEffect(() => {
    const on = () => setCrash(true)
    window.addEventListener('minbox:test-crash', on)
    return () => window.removeEventListener('minbox:test-crash', on)
  }, [])
  if (crash) throw new Error('Test crash (minbox:test-crash)')
  return null
}
