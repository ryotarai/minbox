// "Choose your sidebar": how the sidebar lists the tasks (SidebarTree.tsx), picked from two presets (By
// status, compact; By agent, rich) and then customized (Group by, density, the task states shown, the
// order). Each choice shows a preview: the real sidebar (SidebarTree) drawn with dummy data (mockSidebar),
// inert and hidden from screen readers, so it follows the theme and every change to the sidebar itself.
// Picking a preset fills the controls; changing a control makes it Custom (a third card, its preview the
// settings as they are). Applying writes the sidebar's own keys in this browser's layout (v3SbGroup,
// v3SbDensity, v3SbFilter, v3SbNoRecent, v3SbSort): the same the sidebar's filter menu changes later.
//
// Where it shows: a step of the first-run introduction (Onboarding.tsx), and once per minbox release in
// each browser (SidebarChooserGate): the first load after an upgrade asks, with "Keep current" focused.
// The release is the server's version (GET /api/about) without a build's "-N-gSHA" / "-dirty" suffix, so
// builds between two tags count as one release; a build with no release ("dev", a bare commit) never asks.
// The release last asked about is kept in localStorage (SEEN_KEY); "*" there never asks (the e2e
// fixture's default: specs that drive it opt in with test.use({ sidebarChooser: true })).
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Session } from '../api'
import { AppContext, useApp, type Layout } from '../lib/app'
import type { Board, BoardTask } from './data'
import { SB_DEFAULT_FILTER, SB_DEFAULT_SORT, SB_GROUPS, SB_SORTS, SB_STATES, SidebarTree, groupOf, type SbDensity, type SbGroup, type SbSort, type SbState } from './SidebarTree'
import './sidebarchooser.css'

/** The sidebar's settings the chooser sets. */
export type SbDraft = {
  group: SbGroup
  density: SbDensity
  filter: SbState[]
  sort: SbSort
  /** The agent strip across the top (Status and None; AgentStrip.tsx). */
  strip: boolean
}

const ALL_STATES = SB_STATES.map((s) => s.id)

export const SB_PRESETS: {
  id: 'status' | 'agent'
  label: string
  desc: string
  draft: SbDraft
}[] = [
  {
    id: 'status',
    label: 'By status, compact',
    desc: 'One line per task, under Needs you, Working, Blocked and Done, plus anything unread.',
    draft: {
      group: 'status',
      density: 'compact',
      filter: ['needs', 'working', 'waiting', 'done', 'unread'],
      sort: SB_DEFAULT_SORT,
      strip: true,
    },
  },
  {
    id: 'agent',
    label: 'By agent, rich',
    desc: 'Each agent with its tasks beneath, two lines per task with what it is doing.',
    draft: {
      group: 'agent',
      density: 'rich',
      filter: [...SB_DEFAULT_FILTER],
      sort: SB_DEFAULT_SORT,
      strip: true,
    },
  },
]

/** The settings as the layout keeps them (the same reading as SidebarTree's useSidebarPrefs). */
export function draftOf(layout: Partial<Layout>): SbDraft {
  const f = ((layout.v3SbFilter as SbState[] | undefined) ?? SB_DEFAULT_FILTER).filter((x) => ALL_STATES.includes(x) && x !== 'recent')
  if (!layout.v3SbNoRecent) f.push('recent')
  return {
    group: groupOf(layout.v3SbGroup),
    density: layout.v3SbDensity ?? 'rich',
    filter: ALL_STATES.filter((x) => f.includes(x)),
    sort: SB_SORTS.find((x) => x.id === layout.v3SbSort)?.id ?? SB_DEFAULT_SORT,
    strip: !layout.v3SbNoStrip,
  }
}

/** The layout keys a draft writes. */
export function layoutOf(d: SbDraft): Partial<Layout> {
  return {
    v3SbGroup: d.group,
    v3SbDensity: d.density,
    v3SbFilter: ALL_STATES.filter((x) => x !== 'recent' && d.filter.includes(x)),
    v3SbNoRecent: !d.filter.includes('recent'),
    v3SbSort: d.sort,
    v3SbNoStrip: !d.strip,
  }
}

export function sameDraft(a: SbDraft, b: SbDraft): boolean {
  // The strip only shows grouped by Status or None: by Agent it makes no difference.
  const strip = a.group === 'agent' || a.strip === b.strip
  return a.group === b.group && a.density === b.density && a.sort === b.sort && strip && a.filter.length === b.filter.length && a.filter.every((x) => b.filter.includes(x))
}

// ---- once per release ----

export const SEEN_KEY = 'minbox:sidebar-chooser-seen'

/** The release of a version: "v3.1.0-12-gabc1234-dirty" is v3.1.0; null for a build with none ("dev", a bare commit). */
export function releaseOf(v: string | undefined): string | null {
  const r = (v ?? '')
    .trim()
    .replace(/-dirty$/, '')
    .replace(/-\d+-g[0-9a-f]+$/, '')
  return /^v?\d+\.\d+/.test(r) ? r : null
}

let releaseP: Promise<string | null> | null = null
function currentRelease(): Promise<string | null> {
  releaseP ??= api
    .about()
    .then((a) => releaseOf(a.version))
    .catch(() => {
      releaseP = null
      return null
    })
  return releaseP
}

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

/** This browser has been asked about this release (or chose in the introduction): not again until the next. */
export function markSidebarChooserSeen() {
  void currentRelease().then((rel) => {
    if (!rel || readSeen() === '*') return
    try {
      localStorage.setItem(SEEN_KEY, rel)
    } catch {
      /* storage blocked: it may ask again */
    }
  })
}

/** The first load of a new release in this browser: the chooser over the app, once. Not on a first run
 *  (the introduction has the step), and not over the introduction or a guided review. */
export function SidebarChooserGate() {
  const { overlay, route } = useApp()
  const [show, setShow] = useState(false)
  const checked = useRef(false)
  useEffect(() => {
    if (checked.current) return
    checked.current = true
    Promise.all([currentRelease(), api.settings()])
      .then(([rel, s]) => {
        if (!rel || !s?.onboarded) return
        const seen = readSeen()
        if (seen !== '*' && seen !== rel) setShow(true)
      })
      .catch(() => {})
  }, [])
  if (!show || overlay?.kind === 'onboarding' || route.view === 'review') return null
  return (
    <SidebarChooserDialog
      onClose={() => {
        markSidebarChooserSeen()
        setShow(false)
      }}
    />
  )
}

function SidebarChooserDialog({ onClose }: { onClose: () => void }) {
  const { layout, setLayout } = useApp()
  const current = useMemo(() => draftOf(layout), []) // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState<SbDraft>(current)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
    // Capture: before the app's own Escape (which would close something under the dialog).
    window.addEventListener('keydown', on, true)
    return () => window.removeEventListener('keydown', on, true)
  }, [onClose])
  const changed = !sameDraft(draft, current)
  return (
    <div className="v-overlay sbc-ov" data-testid="sidebar-chooser">
      <div className="sbc-dlg" role="dialog" aria-modal="true" aria-labelledby="sbc-title">
        <div className="sbc-body">
          <h2 id="sbc-title">Choose your sidebar</h2>
          <p className="sbc-lead">minbox was updated. Pick how the sidebar lists your tasks, or keep yours. The filter menu at the top of the sidebar changes it later.</p>
          <SidebarChooser draft={draft} onChange={setDraft} />
        </div>
        <div className="sbc-foot">
          <span className="v-sp" />
          <button type="button" className="v-btn sbc-btn" data-testid="sbc-keep" autoFocus onClick={onClose}>
            Keep current
          </button>
          <button
            type="button"
            className="v-btn pri sbc-btn"
            data-testid="sbc-apply"
            disabled={!changed}
            onClick={() => {
              setLayout(layoutOf(draft))
              onClose()
            }}
          >
            Use this layout
          </button>
        </div>
      </div>
    </div>
  )
}

// ---- the choices ----

const GROUP_WORD: Record<string, string> = {
  agent: 'By agent',
  status: 'By status',
  all: 'Ungrouped',
}

/** The presets (and Custom, while the settings match neither) as cards with their previews, then the
 *  controls. Used by the upgrade dialog and the introduction's Sidebar step. */
export function SidebarChooser({ draft, onChange }: { draft: SbDraft; onChange: (d: SbDraft) => void }) {
  const preset = SB_PRESETS.find((p) => sameDraft(p.draft, draft))
  const groupLabel = SB_GROUPS.find((g) => g.id === draft.group)?.label ?? ''
  const custom = {
    id: 'custom',
    label: 'Custom',
    desc: `${GROUP_WORD[draft.group] ?? groupLabel}, ${draft.density}, ${draft.filter.length} ${draft.filter.length === 1 ? 'state' : 'states'} shown.`,
    draft,
  }
  const cards = preset ? SB_PRESETS : [...SB_PRESETS, custom]
  const sel = preset?.id ?? 'custom'
  const set = (p: Partial<SbDraft>) => onChange({ ...draft, ...p })
  return (
    <div className="sbc" data-testid="sbc" data-choice={sel}>
      <div className={'sbc-cards n' + cards.length} role="radiogroup" aria-label="Sidebar layout">
        {cards.map((c) => (
          <div key={c.id} className={'sbc-card' + (sel === c.id ? ' on' : '')} data-testid={'sbc-card-' + c.id} onClick={() => onChange(c.draft)}>
            <div className="sbc-pv" data-testid="sbc-preview" aria-hidden="true" inert>
              <SidebarPreview draft={c.draft} />
            </div>
            <div className="sbc-cap">
              <input type="radio" name="sbc-preset" id={'sbc-r-' + c.id} data-testid={'sbc-preset-' + c.id} checked={sel === c.id} onChange={() => onChange(c.draft)} />
              <label htmlFor={'sbc-r-' + c.id}>
                <b>{c.label}</b>
                <span>{c.desc}</span>
              </label>
            </div>
          </div>
        ))}
      </div>
      <div className="sbc-ctl" data-testid="sbc-custom" role="group" aria-label="Customize">
        <div className="sbc-row">
          <div className="sbc-f">
            <span className="sbc-k" id="sbc-group-k">
              Group by
            </span>
            <div className="sb-seg sm" role="radiogroup" aria-labelledby="sbc-group-k" data-testid="sbc-group">
              {SB_GROUPS.map((g) => (
                <button key={g.id} type="button" role="radio" aria-checked={draft.group === g.id} data-value={g.id} className={draft.group === g.id ? 'on' : ''} onClick={() => set({ group: g.id })}>
                  {g.label}
                </button>
              ))}
            </div>
          </div>
          <div className="sbc-f">
            <span className="sbc-k" id="sbc-density-k">
              Density
            </span>
            <div className="sb-seg sm" role="radiogroup" aria-labelledby="sbc-density-k" data-testid="sbc-density">
              {(
                [
                  ['compact', 'Compact'],
                  ['rich', 'Rich'],
                ] as const
              ).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={draft.density === v} data-value={v} className={draft.density === v ? 'on' : ''} onClick={() => set({ density: v })}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div className="sbc-f">
            <label className="sbc-k" htmlFor="sbc-sort">
              Sort
            </label>
            <select id="sbc-sort" className="sbc-sel" data-testid="sbc-sort" value={draft.sort} onChange={(e) => set({ sort: e.target.value as SbSort })}>
              {SB_SORTS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="sbc-row sbc-show" role="group" aria-labelledby="sbc-show-k">
          <span className="sbc-k" id="sbc-show-k">
            Show
          </span>
          <div className="sbc-chips">
            {SB_STATES.map((s) => {
              const on = draft.filter.includes(s.id)
              return (
                <label key={s.id} className={'sbc-chip' + (on ? ' on' : '')}>
                  <input
                    type="checkbox"
                    data-testid={'sbc-show-' + s.id}
                    checked={on}
                    onChange={(e) =>
                      set({
                        filter: ALL_STATES.filter((x) => (x === s.id ? e.target.checked : draft.filter.includes(x))),
                      })
                    }
                  />
                  <span>{s.label}</span>
                </label>
              )
            })}
          </div>
        </div>
        {/* The agent strip across the top of the list (Status and None only: off grouped by Agent). */}
        <div className="sbc-row sbc-show" role="group" aria-labelledby="sbc-agents-k">
          <span className="sbc-k" id="sbc-agents-k">
            Agents
          </span>
          <div className="sbc-chips">
            <label className={'sbc-chip' + (draft.strip && draft.group !== 'agent' ? ' on' : '')} title={draft.group === 'agent' ? 'Grouped by agent, the list shows the agents' : undefined}>
              <input type="checkbox" data-testid="sbc-show-strip" checked={draft.strip} disabled={draft.group === 'agent'} onChange={(e) => set({ strip: e.target.checked })} />
              <span>Across the top</span>
            </label>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---- the preview ----

/** The real sidebar list, drawn with dummy data and the draft's settings: its own app context (the
 *  dummy agents, the draft as the layout; navigation and saving do nothing). */
function SidebarPreview({ draft }: { draft: SbDraft }) {
  const app = useApp()
  const mock = useMemo(() => mockSidebar(), [])
  const value = useMemo(
    () => ({
      ...app,
      sessions: mock.sessions,
      layout: {
        ...app.layout,
        ...layoutOf(draft),
        v3SbFold: mock.folds,
        v3SbStatusFold: {},
        v3SbRecent: {},
      },
      setLayout: () => {},
      navigate: () => {},
      route: { ...app.route, view: 'main' as const, s: null, k: null },
    }),
    [app, mock, draft],
  )
  return (
    <AppContext.Provider value={value}>
      <SidebarTree board={mock.board} preview />
    </AppContext.Provider>
  )
}

/** Generic agents and tasks, times relative to now. */
export function mockSidebar(now = Date.now()): {
  sessions: Session[]
  board: Board
  folds: Layout['v3SbFold']
} {
  const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString()
  const agent = (id: string, name: string, status: string, min: number, pos: number) =>
    ({
      id,
      name,
      kind: 'claude',
      agent: 'claude',
      status,
      cwd: '~/src/' + name,
      project_id: 'prj_demo',
      sidebar_pos: pos,
      created_at: iso(5000),
      updated_at: iso(min),
      last_activity: iso(min),
      unread: 0,
      open_questions: 0,
      waiting: 0,
      exit_code: null,
      claude_session_id: '',
    }) as unknown as Session
  const sessions = [agent('ag_api', 'api-server', 'working', 0, 0), agent('ag_web', 'web-app', 'idle', 1, 1), agent('ag_docs', 'docs-site', 'idle', 40, 2), agent('ag_mob', 'mobile', 'idle', 200, 3)]
  const steps = (done: number, all: number) =>
    Array.from({ length: all }, (_, i) => ({
      text: 'Step ' + (i + 1),
      done: i < done,
    }))
  let n = 0
  const task = (owner: string, title: string, status: string, min: number, summary: string, done: number, all: number, extra: Partial<BoardTask> = {}): BoardTask =>
    ({
      id: 'tsk_demo' + n++,
      project_id: 'prj_demo',
      title,
      summary,
      detail: '',
      status,
      steps: steps(done, all),
      report: '',
      links: [],
      created_by: 'agent',
      created_at: iso(min + 600),
      updated_at: iso(min),
      status_at: iso(min),
      done_at: status === 'done' ? iso(min) : null,
      manual_status: '',
      agents: [{ session_id: owner, role: 'assigned', since: iso(min + 600) }],
      kind: '',
      parent_id: '',
      criteria: [],
      auto: { state: '' },
      open_questions: 0,
      unread: 0,
      message_count: 3,
      last_activity: iso(min),
      last_agent: owner,
      criteria_done: 0,
      last_line: '',
      ...extra,
    }) as BoardTask
  const tasks = [
    task('ag_api', 'Pick a cache for session tokens', 'needs_you', 0, 'Asks: Redis, or an in-process LRU?', 2, 5),
    task('ag_api', 'Add rate limiting to the public API', 'working', 0, 'Writing tests for the token bucket', 3, 6),
    task('ag_api', 'Retry failed webhook deliveries', 'working', 1, 'Wiring the backoff into the queue worker', 1, 4),
    task('ag_api', 'Upgrade the HTTP router', 'done', 420, 'Merged; all tests pass', 5, 5),
    task('ag_web', 'Approve the new settings layout', 'needs_you', 1, 'Waiting for your review of the mock', 4, 6, { unread: 1 }),
    task('ag_web', 'Fix flicker when the list reloads', 'working', 7, 'Measuring the first paint', 2, 3),
    task('ag_web', 'Ship the dark theme', 'blocked', 90, 'Blocked on the new icon set', 3, 7),
    task('ag_web', 'Remove unused CSS', 'done', 300, 'Removed 140 rules', 3, 3),
    task('ag_docs', 'Write the getting started guide', 'working', 40, 'Drafting the install section', 2, 5),
    task('ag_docs', 'Fix broken links', 'done', 600, 'Fixed 12 links', 2, 2),
    task('ag_docs', 'Add a search box', 'done', 1500, 'Shipped behind a flag', 4, 4),
    task('ag_mob', 'Choose the minimum iOS version', 'needs_you', 200, 'Asks: iOS 16 or 17?', 1, 3),
    task('ag_mob', 'Renew the push certificate', 'blocked', 300, 'Waits on the account owner', 0, 2),
    task('ag_mob', 'Speed up the cold start', 'working', 210, 'Profiling the launch', 2, 6),
    task('ag_mob', 'Update the app icons', 'done', 900, 'All sizes exported', 2, 2),
  ]
  const board: Board = {
    tasks,
    agents: {
      ag_api: { unread: 0, needs_you: 1 },
      ag_web: { unread: 1, needs_you: 1 },
      ag_docs: { unread: 0, needs_you: 0 },
      ag_mob: { unread: 0, needs_you: 1 },
    },
  }
  // The first two agents open, the others folded (as a long list is kept).
  return {
    sessions,
    board,
    folds: {
      ag_docs: { fold: true, empty: false },
      ag_mob: { fold: true, empty: false },
    },
  }
}
