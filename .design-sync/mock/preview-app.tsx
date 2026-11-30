// A fixed app state for rendering minbox's v3 parts outside the app (design-sync previews, designs).
// The parts read useApp() (sessions, projects, navigate, toast…); the real AppProvider loads all of
// that from the server and listens to /api/events. PreviewAppProvider hands them the same context
// with the fake data below instead: nothing is fetched, navigation and toasts do nothing.
import { useEffect, useMemo, type ReactNode } from 'react'
import { AppContext, type AppState, type Layout, type Route } from '../../web/src/lib/app'
import { DEFAULT_SETTINGS, type Project, type Session } from '../../web/src/api'
import type { Task, TaskRef, V3Message } from '../../web/src/v3/data'

const T0 = '2026-11-30T09:12:00Z'
const at = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString()

function session(id: string, name: string, agent: Session['agent'], project_id: string, cwd: string): Session {
  return {
    id,
    kind: 'claude',
    agent,
    name,
    cwd,
    status: 'running',
    claude_session_id: '',
    exit_code: null,
    created_at: at(-600),
    updated_at: at(-2),
    last_activity: at(-2),
    unread: 0,
    open_questions: 0,
    waiting: 0,
    project_id,
  } as Session
}

/** Three agents: Claude Code on the API, OpenCode on the web UI, Pi on the docs. */
export const mockSessions: Session[] = [
  session('s-api', 'api-server', 'claude', 'p-minbox', '/Users/me/work/minbox'),
  session('s-web', 'web-ui', 'opencode', 'p-minbox', '/Users/me/work/minbox/web'),
  session('s-docs', 'docs-site', 'pi', 'p-site', '/Users/me/work/site'),
]

export const mockProjects: Project[] = [
  { id: 'p-minbox', name: 'minbox' } as Project,
  { id: 'p-site', name: 'Website' } as Project,
  { id: 'p-ops', name: 'Ops' } as Project,
]

function task(id: string, title: string, status: Task['status'], extra: Partial<Task> = {}): Task {
  return {
    id,
    project_id: 'p-minbox',
    title,
    summary: '',
    detail: '',
    status,
    steps: [],
    report: '',
    links: [],
    created_by: 's-api',
    created_at: at(-300),
    updated_at: at(-5),
    done_at: status === 'done' ? at(-5) : null,
    manual_status: '',
    agents: [{ session_id: 's-api', role: 'assigned', since: at(-300) }],
    kind: '',
    parent_id: '',
    criteria: [],
    auto: { state: '' },
    ...extra,
  }
}

/** Tasks in each status, one goal, steps with a nested level and a current step. */
export const mockTasks: Task[] = [
  task('t-retry', 'Retry failed webhook deliveries with backoff', 'working', {
    summary: 'Writing the backoff schedule and its tests',
    steps: [
      { text: 'Find where deliveries fail silently', done: true },
      { text: 'Add exponential backoff (1s → 5 min)', done: true },
      {
        text: 'Cover it with tests',
        done: false,
        steps: [
          { text: 'Unit tests for the schedule', done: true },
          { text: 'An end-to-end test against a flaky endpoint', done: false },
        ],
      },
      { text: 'Document the retry policy', done: false },
    ],
  }),
  task('t-login', 'Fix the login redirect loop on Safari', 'needs_you', {
    reason: 'Pick the cookie SameSite policy',
    steps: [
      { text: 'Reproduce on Safari 19', done: true },
      { text: 'Choose the SameSite policy', done: false },
      { text: 'Ship the fix', done: false },
    ],
  }),
  task('t-ci', 'Speed up the CI pipeline', 'blocked', {
    reason: 'Waiting on CI run #8812',
    agents: [{ session_id: 's-web', role: 'assigned', since: at(-200) }],
    steps: [
      { text: 'Cache the Go module downloads', done: true },
      { text: 'Split the e2e suite in four shards', done: false },
    ],
  }),
  task('t-docs', 'Write the getting-started guide', 'done', {
    project_id: 'p-site',
    agents: [{ session_id: 's-docs', role: 'assigned', since: at(-400) }],
    steps: [
      { text: 'Outline the guide', done: true },
      { text: 'Write the install section', done: true },
      { text: 'Screenshots of the Inbox', done: true },
    ],
  }),
  task('t-goal', 'Keep the main branch green', 'working', {
    kind: 'goal',
    criteria: [
      { text: 'Every CI job passes on main', done: true },
      { text: 'No flaky test reruns this week', done: true },
      { text: 'go vet and the typecheck are clean', done: false },
    ],
  }),
]

export const mockTaskRef = (id: string): TaskRef => {
  const t = mockTasks.find((x) => x.id === id)!
  return { task_id: t.id, title: t.title, status: t.status, source: 'agent' }
}

function message(id: string, author: 'agent' | 'user', session_id: string, taskId: string, body: string, min: number, extra: Partial<V3Message> = {}): V3Message {
  return {
    id,
    thread_id: 'th-' + session_id,
    author,
    body,
    created_at: at(min),
    read_at: at(min),
    claimed_at: null,
    delivered_at: author === 'user' ? at(min) : null,
    session_id,
    tasks: taskId ? [mockTaskRef(taskId)] : [],
    open: 0,
    ...extra,
  }
}

/** An agent's report, the person's reply, and an agent message with open questions. */
export const mockMessages: V3Message[] = [
  message(
    'm-1',
    'agent',
    's-api',
    't-retry',
    'Deliveries that time out were dropped without a retry. They now retry with backoff.\n\n**Changed** `internal/webhook/deliver.go`: failed deliveries retry 6 times, from 1 s up to 5 min.\n\n**Where** commit `a41c9e2` on `main`.\n\n**Check** `go test ./internal/webhook/...` passes; the new test kills the endpoint twice and the third try lands.',
    -14,
  ),
  message('m-2', 'user', 's-api', 't-retry', 'Looks good. Can you also log each retry with the attempt number?', -9, { delivery: 'delivered', delivered_at: at(-9) }),
  message(
    'm-3',
    'agent',
    's-api',
    't-login',
    'Safari drops the session cookie on the OAuth callback, so the app sends you back to login.',
    -4,
    {
      open: 1,
      questions: [
        {
          key: 'samesite',
          kind: 'single',
          prompt: 'Which SameSite policy should the session cookie use?',
          choices: [
            { label: 'Lax', description: 'Sent on top-level navigations', recommended: true, pros: ['Fixes the loop', 'Still blocks cross-site POSTs'], cons: ['Embedded iframes lose the session'] },
            { label: 'None; Secure', description: 'Sent everywhere over HTTPS', pros: ['Works in iframes'], cons: ['Weaker CSRF protection'] },
            { label: 'Strict', pros: ['Strongest isolation'], cons: ['Breaks the OAuth callback'] },
          ],
        },
      ],
    },
  ),
]

const noop = () => {}
const HOME_ROUTE: Route = { s: null, t: null, f: null, view: 'main', r: null, tab: 'inbox', ss: 'general', issue: null, slack: null, k: null, m: null }
const LAYOUT: Layout = { sidebarW: 272, inboxW: 440, threadW: 520, inboxCollapsed: false, shellW: 460, shellPane: false, terminalPane: false, tasksPane: false, tasksW: 320, filesPane: false, filesW: 360 }

/** Popover and Modal read the zoom of #root (the app's mount node): one must exist on the page. */
function ensureRoot() {
  if (typeof document === 'undefined' || document.getElementById('root')) return
  const el = document.createElement('div')
  el.id = 'root'
  el.style.display = 'none'
  document.body.appendChild(el)
}

/**
 * The app context with fixed data (mockSessions, mockProjects), on a themed surface: minbox's
 * background and text colours, its font, `data-theme="light"` for the light theme (dark is the
 * default). `route` sets the current view (BackButton names where ‹ leads from it); `phone` the
 * phone layout. Nothing is fetched; navigate, toast and error do nothing.
 */
export function PreviewAppProvider({
  children,
  theme = 'dark',
  phone = false,
  route,
  sessions = mockSessions,
  projects = mockProjects,
  padded = true,
}: {
  children: ReactNode
  theme?: 'dark' | 'light'
  phone?: boolean
  route?: Partial<Route>
  sessions?: Session[]
  projects?: Project[]
  /** Pad the surface (12px); false: the children sit flush. */
  padded?: boolean
}) {
  ensureRoot()
  useEffect(ensureRoot, [])
  const value = useMemo<AppState>(
    () => ({
      route: { ...HOME_ROUTE, ...route },
      navigate: noop,
      back: noop,
      goBack: noop,
      sessions,
      setSessions: noop,
      reloadSessions: () => Promise.resolve(),
      hosts: [],
      reloadHosts: noop,
      projects,
      reloadProjects: () => Promise.resolve(),
      settings: DEFAULT_SETTINGS,
      saveSettings: noop,
      conn: { connected: true, attempts: 0, since: null },
      threadsVersion: 0,
      threadVersion: {},
      topicsVersion: 0,
      devicesVersion: 0,
      toasts: [],
      toast: noop,
      dismissToast: noop,
      error: noop,
      undoLast: () => false,
      layout: LAYOUT,
      setLayout: noop,
      overlay: null,
      setOverlay: noop,
      isPhone: phone,
      isTablet: false,
    }),
    [route, sessions, projects, phone],
  )
  return (
    <AppContext.Provider value={value}>
      <div
        data-theme={theme === 'light' ? 'light' : undefined}
        data-testid="preview-app"
        style={{ background: 'var(--mb-bg)', color: 'var(--mb-fg)', fontFamily: 'var(--font-sans)', fontSize: 14, padding: padded ? 12 : 0, borderRadius: 6, colorScheme: theme }}
      >
        {children}
      </div>
    </AppContext.Provider>
  )
}
