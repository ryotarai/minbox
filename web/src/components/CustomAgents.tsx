// Settings › Coding agents: custom coding agents. Each is one of the agents minbox runs (Claude Code,
// Pi, OpenCode) with environment variables, additional arguments and optionally its own executable;
// New agent offers them next to the built-in ones (internal/server/customagents.go).
//
// The variables' values never come back from the server: an existing one shows masked, with Replace
// value / Remove, like the agent's own Environment variables dialog. The arguments are one line,
// split like a shell splits words (quotes group, nothing is expanded), shown split below the field.
import { useCallback, useEffect, useState } from 'react'
import { api, type AgentKind, type CustomAgent } from '../api'
import { useApp } from '../lib/app'
import { agentKindLabel, useAgents } from '../lib/agents'
import { parseEnvLines, reservedEnvKey } from '../lib/agentEnv'
import { joinArgs, splitArgs } from '../lib/shellArgs'
import { Button, Modal, cx } from './ui'

const KINDS: AgentKind[] = ['claude', 'pi', 'opencode']

/** What the server accepts as an executable (validateCustomAgentExecutable): '' for the default. */
export function executableError(exe: string): string {
  if (!exe) return ''
  if (new TextEncoder().encode(exe).length > 1024) return 'At most 1024 bytes'
  if ([...exe].some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) return 'One line, without control characters'
  if (exe.startsWith('-')) return 'A command name or an absolute path, not a flag (put flags in the arguments)'
  if (exe.startsWith('~')) return '~ is not expanded: give the absolute path'
  if (exe.includes('/') && !exe.startsWith('/')) return 'A command name (found on PATH) or an absolute path, not a relative path'
  if (exe.endsWith('/')) return 'This names a folder, not a file'
  return ''
}

/** The custom agents, kept current (SSE custom_agents). null until the first answer. */
export function useCustomAgents(): CustomAgent[] | null {
  const [list, setList] = useState<CustomAgent[] | null>(null)
  useEffect(() => {
    let live = true
    const load = () =>
      api
        .customAgents()
        .then((r) => live && setList(r.custom_agents ?? []))
        .catch(() => live && setList((cur) => cur ?? []))
    load()
    window.addEventListener('minbox:custom-agents', load)
    return () => {
      live = false
      window.removeEventListener('minbox:custom-agents', load)
    }
  }, [])
  return list
}

export function CustomAgentsSection() {
  const { isPhone, error, toast } = useApp()
  const list = useCustomAgents()
  const [form, setForm] = useState<{ edit?: CustomAgent } | null>(null)
  const [removing, setRemoving] = useState<CustomAgent | null>(null)
  const reload = useCallback(() => window.dispatchEvent(new Event('minbox:custom-agents')), [])
  return (
    <>
      <div className="-mt-4 flex items-center justify-end">
        <Button variant="primary" data-testid="custom-agent-add" onClick={() => setForm({})}>
          + Add coding agent
        </Button>
      </div>
      <p className="m-0 max-w-[680px] text-[13.5px] leading-[1.6] text-muted">
        A custom coding agent is Claude Code, Pi or OpenCode with your own environment variables, extra command-line arguments and, if you like, its own executable. Pick it in New agent; every start of an agent made from it
        (restarts too) uses its current settings.
      </p>
      <div data-testid="custom-agent-list" className="flex max-w-[860px] flex-col rounded-xl border border-line bg-surface">
        {!list && <span className="px-4 py-5 text-[13px] text-subtle">Loading…</span>}
        {list && list.length === 0 && (
          <span data-testid="custom-agent-empty" className="px-4 py-5 text-[13px] text-subtle">
            No custom coding agents yet.
          </span>
        )}
        {list?.map((a) => (
          <div
            key={a.id}
            data-testid="custom-agent-row"
            data-id={a.id}
            className={cx('box-border flex min-h-16 gap-3.5 border-b border-[#1d1d22] px-4 py-3.5 last:border-b-0 [[data-theme=light]_&]:border-line', isPhone ? 'flex-col' : 'items-center')}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
              <span className="flex items-center gap-2">
                <span className="truncate text-[14.5px] font-[650]" data-testid="custom-agent-name">
                  {a.name}
                </span>
                <span className="rounded border border-linestrong px-1.5 text-[11px] leading-[17px] text-muted" data-testid="custom-agent-kind">
                  {agentKindLabel(a.agent)}
                </span>
              </span>
              <span className="mono truncate text-[12px] text-muted" data-testid="custom-agent-summary" title={a.args.length ? joinArgs(a.args) : undefined}>
                {[a.env_keys.length ? a.env_keys.join(' ') : '', a.args.length ? joinArgs(a.args) : ''].filter(Boolean).join(' · ') || 'No variables or arguments'}
              </span>
              {a.executable && (
                <span className="truncate text-[12px] text-muted" data-testid="custom-agent-executable" title={a.executable}>
                  Runs <span className="mono text-fg2">{a.executable}</span>
                </span>
              )}
              {a.session_count > 0 && (
                <span className="text-[12px] text-subtle">
                  {a.session_count} agent{a.session_count === 1 ? '' : 's'} started from it
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" variant="quiet" data-testid="custom-agent-edit" onClick={() => setForm({ edit: a })}>
                Edit
              </Button>
              <Button size="sm" variant="quiet" data-testid="custom-agent-delete" onClick={() => setRemoving(a)}>
                Delete
              </Button>
            </div>
          </div>
        ))}
      </div>
      {form && (
        <CustomAgentForm
          edit={form.edit}
          names={(list ?? []).filter((a) => a.id !== form.edit?.id).map((a) => a.name.toLowerCase())}
          onClose={() => setForm(null)}
          onSaved={(a) => {
            setForm(null)
            reload()
            toast(form.edit ? `Saved ${a.name}` : `Added ${a.name}`)
          }}
        />
      )}
      {removing && (
        <Modal label={`Delete ${removing.name}`} onClose={() => setRemoving(null)} className="flex w-[min(460px,100%)] flex-col gap-3 p-5">
          <h3 className="m-0 text-[16px] font-[650]">Delete {removing.name}?</h3>
          <p className="m-0 text-[13.5px] leading-[1.6] text-muted" data-testid="custom-agent-delete-text">
            It is no longer offered in New agent.
            {removing.session_count > 0
              ? ` The ${removing.session_count} agent${removing.session_count === 1 ? '' : 's'} started from it keep a copy of its current settings and start with them as before.`
              : ''}
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              variant="danger"
              data-testid="custom-agent-delete-confirm"
              onClick={() => {
                const a = removing
                setRemoving(null)
                api
                  .deleteCustomAgent(a.id)
                  .then(() => {
                    reload()
                    toast(`Deleted ${a.name}`)
                  })
                  .catch(error)
              }}
            >
              Delete
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}

function CustomAgentForm({ edit, names, onClose, onSaved }: { edit?: CustomAgent; names: string[]; onClose: () => void; onSaved: (a: CustomAgent) => void }) {
  const { isPhone } = useApp()
  const [name, setName] = useState(edit?.name ?? '')
  const [kind, setKind] = useState<AgentKind>(edit?.agent ?? 'claude')
  const [argsLine, setArgsLine] = useState(edit ? joinArgs(edit.args) : '')
  const [exe, setExe] = useState(edit?.executable ?? '')
  const agentsInfo = useAgents()
  const keys = edit?.env_keys ?? []
  const [replace, setReplace] = useState<Record<string, string>>({})
  const [removed, setRemoved] = useState<Record<string, boolean>>({})
  const [addText, setAddText] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveErr, setSaveErr] = useState('')
  const parsed = parseEnvLines(addText)
  const args = splitArgs(argsLine)
  const kindLocked = !!edit && edit.session_count > 0

  const envErrors = [...parsed.errors]
  const set: Record<string, string> = {}
  for (const k of keys) if (!removed[k] && k in replace) set[k] = replace[k]
  for (const k of parsed.keys) {
    // A key that exists already gets the new value, as in the agent's own editor.
    if (k in set) envErrors.push(`${k} is in Add and has a new value above: keep one`)
    else set[k] = parsed.env[k]
  }
  const unset = keys.filter((k) => removed[k] && !(k in set))
  const trimmed = name.trim()
  const nameErr = !trimmed ? 'A name is required' : names.includes(trimmed.toLowerCase()) ? 'Another custom agent has this name' : ''
  const exeTrimmed = exe.trim()
  const exeErr = executableError(exeTrimmed)
  const defaultCommand = agentsInfo?.agents.find((a) => a.kind === kind)?.command || kind
  const canSave = !busy && !nameErr && !args.error && !exeErr && envErrors.length === 0

  const save = async () => {
    if (!canSave) return
    setBusy(true)
    setSaveErr('')
    try {
      const a = edit
        ? await api.patchCustomAgent(edit.id, { name: trimmed, agent: kindLocked ? undefined : kind, env_set: set, env_unset: unset, args: args.args, executable: exeTrimmed })
        : await api.createCustomAgent({ name: trimmed, agent: kind, env: set, args: args.args, executable: exeTrimmed })
      onSaved(a)
    } catch (e) {
      // The server's message names keys, never values.
      setSaveErr(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  const label = cx('flex flex-col gap-1.5 text-muted', isPhone ? 'text-[13px]' : 'text-[12.5px]')
  const field = cx('min-w-0 rounded-lg border bg-sunken px-2.5 text-fg outline-none', isPhone ? 'h-11 text-[16px]' : 'h-9 text-[13.5px]')
  const noAuto = { spellCheck: false, autoCapitalize: 'off', autoCorrect: 'off', autoComplete: 'off' } as const
  return (
    <Modal
      label={edit ? `Edit ${edit.name}` : 'New coding agent'}
      onClose={onClose}
      bottom={isPhone}
      className={cx('flex flex-col', isPhone ? 'max-h-[88vh] w-full rounded-b-none' : 'max-h-[86vh] w-[min(600px,100%)]')}
    >
      <h2 className="m-0 shrink-0 px-4 pb-1 pt-3.5 text-[15px] font-semibold">{edit ? `Edit ${edit.name}` : 'New coding agent'}</h2>
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 pb-2 pt-1" data-testid="custom-agent-form">
        <label className={label}>
          Name
          <input
            data-testid="custom-agent-name-input"
            autoFocus={!isPhone}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder="e.g. Claude Code (Bedrock)"
            aria-invalid={!!nameErr && name !== ''}
            className={cx(field, nameErr && name !== '' ? 'border-danger' : 'border-linestrong focus:border-accent')}
            {...noAuto}
          />
          {nameErr && name !== '' && <span className="text-[12px] text-dangerfg">{nameErr}</span>}
        </label>
        <div className="flex flex-col gap-1.5">
          <span className={cx('text-muted', isPhone ? 'text-[13px]' : 'text-[12.5px]')}>Agent type</span>
          <div role="radiogroup" aria-label="Agent type" data-testid="custom-agent-kind-picker" className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                disabled={kindLocked && k !== kind}
                data-testid="custom-agent-kind-option"
                data-agent={k}
                onClick={() => setKind(k)}
                className={cx('flex h-9 items-center rounded-[9px] border px-3 text-[13px] font-semibold disabled:opacity-45', kind === k ? 'border-wait/55 bg-wait/10' : 'border-line2 bg-transparent')}
              >
                {agentKindLabel(k)}
              </button>
            ))}
          </div>
          {kindLocked && <span className="text-[12px] text-subtle">Agents were started from it, so its type stays. Add another custom agent for another type.</span>}
        </div>

        <label className={label}>
          Executable
          <input
            data-testid="custom-agent-executable-input"
            value={exe}
            onChange={(e) => setExe(e.target.value)}
            placeholder={`${defaultCommand} (default)`}
            aria-invalid={!!exeErr}
            className={cx(field, 'mono', exeErr ? 'border-danger' : 'border-linestrong focus:border-accent')}
            {...noAuto}
          />
          {exeErr ? (
            <span className="text-[12px] text-dangerfg" data-testid="custom-agent-executable-error">
              {exeErr}
            </span>
          ) : (
            <span className="text-[12px] leading-snug text-subtle">
              Runs instead of {agentKindLabel(kind)}&apos;s usual command. A name (<span className="mono">claude-beta</span>) is looked up on PATH of the machine the agent runs on; or
              an absolute path (<span className="mono">/opt/homebrew/bin/claude</span>). Run directly, not through a shell. Empty: the default.
            </span>
          )}
        </label>

        <div className="flex flex-col gap-1.5">
          <span className={cx('text-muted', isPhone ? 'text-[13px]' : 'text-[12.5px]')}>Environment variables</span>
          {keys.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Current variables">
              {keys.map((k) => {
                const editing = k in replace
                const gone = !!removed[k]
                return (
                  <li key={k} data-testid="custom-agent-env-row" data-key={k} className={cx('flex flex-col gap-1.5 rounded-lg border border-line2 px-2.5 py-2', isPhone ? '' : 'sm:flex-row sm:items-center')}>
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className={cx('mono min-w-0 break-all text-[13px]', gone && 'text-subtle line-through')}>{k}</span>
                      {!editing && !gone && (
                        <span className="mono text-[13px] text-subtle" aria-label="value hidden">
                          ••••
                        </span>
                      )}
                      {gone && <span className="text-[12px] text-dangerfg">removed on save</span>}
                      {reservedEnvKey(k) && <span className="text-[12px] text-subtle">(set by minbox: dropped on save)</span>}
                    </div>
                    {editing && !gone && (
                      <input
                        aria-label={`New value for ${k}`}
                        data-testid="custom-agent-env-replace-input"
                        autoFocus
                        value={replace[k]}
                        onChange={(e) => setReplace((r) => ({ ...r, [k]: e.target.value }))}
                        placeholder="New value"
                        className={cx('mono h-8 flex-1 rounded-md border border-linestrong bg-sunken px-2 text-[13px] text-fg outline-none focus:border-accent')}
                        {...noAuto}
                      />
                    )}
                    <div className="flex shrink-0 gap-1.5">
                      {!gone && (
                        <Button
                          size="sm"
                          variant="outline"
                          data-testid="custom-agent-env-replace"
                          onClick={() =>
                            setReplace((r) => {
                              const n = { ...r }
                              if (editing) delete n[k]
                              else n[k] = ''
                              return n
                            })
                          }
                        >
                          {editing ? 'Keep value' : 'Replace value'}
                        </Button>
                      )}
                      <Button size="sm" variant="quiet" data-testid="custom-agent-env-remove" className={gone ? '' : 'text-dangerfg'} onClick={() => setRemoved((r) => ({ ...r, [k]: !gone }))}>
                        {gone ? 'Undo' : 'Remove'}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          <textarea
            data-testid="custom-agent-env"
            aria-label={keys.length ? 'Add environment variables' : 'Environment variables'}
            value={addText}
            onChange={(e) => setAddText(e.target.value)}
            aria-invalid={envErrors.length > 0}
            rows={3}
            placeholder={'KEY=value\n# a comment'}
            className={cx(
              'mono min-w-0 resize-y rounded-lg border bg-sunken px-2.5 py-2 leading-[1.45] text-fg outline-none',
              isPhone ? 'rounded-[10px] text-[16px]' : 'text-[13px]',
              envErrors.length ? 'border-danger' : 'border-linestrong focus:border-accent',
            )}
            {...noAuto}
          />
          {envErrors.length > 0 && (
            <ul data-testid="custom-agent-env-error" className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12px] text-dangerfg">
              {envErrors.map((er) => (
                <li key={er}>{er}</li>
              ))}
            </ul>
          )}
          <span className="text-[12px] leading-snug text-subtle">
            One <span className="mono">KEY=value</span> per line. Values are never shown again. An agent&apos;s own variables (New agent, or its ⋯ › Environment variables) override these.
            MINBOX_*, TERM, COLORTERM and OPENCODE_CONFIG_CONTENT are set by minbox.
          </span>
        </div>

        <label className={label}>
          Additional arguments
          <input
            data-testid="custom-agent-args"
            value={argsLine}
            onChange={(e) => setArgsLine(e.target.value)}
            placeholder={kind === 'claude' ? '--model opus --effort high' : '--model …'}
            aria-invalid={!!args.error}
            className={cx(field, 'mono', args.error ? 'border-danger' : 'border-linestrong focus:border-accent')}
            {...noAuto}
          />
        </label>
        <div className="-mt-2 flex flex-col gap-1.5">
          {args.error ? (
            <span className="text-[12px] text-dangerfg" data-testid="custom-agent-args-error">
              {args.error}
            </span>
          ) : (
            args.args.length > 0 && (
              <div className="flex flex-wrap gap-1" data-testid="custom-agent-args-preview" aria-label="Arguments as passed">
                {args.args.map((a, i) => (
                  <span key={i} data-testid="custom-agent-arg" className="mono rounded border border-line2 bg-sunken px-1.5 text-[12px] leading-[20px] text-fg2">
                    {a === '' ? '(empty)' : a}
                  </span>
                ))}
              </div>
            )
          )}
          <span className="text-[12px] leading-snug text-subtle">
            Split like a shell splits words: quote an argument with spaces (&quot;two words&quot;). Nothing is expanded ($VAR and ~ stay as typed). Each one is passed as it is, after
            minbox&apos;s own flags; the flags that choose the conversation (such as --resume) are minbox&apos;s.
          </span>
        </div>
        <p className="m-0 text-[12.5px] leading-snug text-fg2">Changes reach an agent started from it when that agent restarts; until then it shows the restart banner.</p>
        {saveErr && (
          <p className="m-0 text-[12px] text-dangerfg" role="alert" data-testid="custom-agent-save-error">
            {saveErr}
          </p>
        )}
      </div>
      <div className={cx('flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line2 px-4 pt-2.5', isPhone ? 'pb-[max(10px,env(safe-area-inset-bottom))]' : 'pb-3')}>
        <Button variant="quiet" onClick={onClose} className={isPhone ? 'h-11' : ''}>
          Cancel
        </Button>
        <Button variant="primary" data-testid="custom-agent-save" disabled={!canSave} onClick={() => void save()} className={isPhone ? 'h-11' : ''}>
          {busy ? 'Saving…' : edit ? 'Save' : 'Add'}
        </Button>
      </div>
    </Modal>
  )
}
