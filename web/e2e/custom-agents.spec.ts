// Settings › Coding agents: custom coding agents (a kind, environment variables, additional
// arguments). Create / edit / delete in Settings; New agent offers them next to the built-in agents
// and keeps its own environment variables field (added on top); the fake agent writes the variables
// and arguments it got. Editing the custom agent makes the running agent stale until a restart.
// CUSTOM_AGENT_SHOTS=<dir> saves screenshots (Settings list, editor, New agent picker).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, expectTerminal, test } from './fixtures'
import { api, startAgent, openAgent, runAction } from './v3'

// Fake values built at run time: never a real credential.
const SECRET = ['fake', 'custom', 'agent', 'secret', String(4242)].join('-')
const NEW_SECRET = ['fake', 'custom', 'agent', 'new', String(9999)].join('-')
const shots = process.env.CUSTOM_AGENT_SHOTS

function readJSON(path: string): any {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
}

test('custom coding agents: create, edit and delete in Settings; New agent starts one with its variables and arguments', async ({ page, minbox }) => {
  const envDump = join(minbox.dataDir, 'custom-env.json')
  const argsDump = join(minbox.dataDir, 'custom-args.json')
  await startAgent(minbox, 'first')

  await page.goto(`${minbox.url}/#v=settings&ss=agents`)
  await expect(page.getByTestId('custom-agent-empty')).toBeVisible()

  // Create.
  await page.getByTestId('custom-agent-add').click()
  const form = page.getByRole('dialog', { name: 'New coding agent' })
  await expect(form).toBeVisible()
  await expect(form.getByTestId('custom-agent-save')).toBeDisabled() // no name yet
  await form.getByTestId('custom-agent-name-input').fill('Opus (big)')
  await expect(form.getByTestId('custom-agent-kind-option').and(page.locator('[data-agent=claude]'))).toHaveAttribute('aria-checked', 'true')
  const env = form.getByTestId('custom-agent-env')
  await env.fill('MINBOX_TOKEN=x')
  await expect(form.getByTestId('custom-agent-env-error')).toContainText('MINBOX_TOKEN is set by minbox itself')
  await expect(form.getByTestId('custom-agent-save')).toBeDisabled()
  await env.fill(`E2E_TOKEN=${SECRET}\nE2E_SHARED=from-custom\nE2E_ENV_DUMP=${envDump}\nE2E_ARGS_DUMP=${argsDump}`)
  const args = form.getByTestId('custom-agent-args')
  await args.fill(`--e2e-flag "two words" 'single $HOME'`)
  await expect(form.getByTestId('custom-agent-arg')).toHaveText(['--e2e-flag', 'two words', 'single $HOME'])
  await args.fill(`--e2e-flag "unclosed`)
  await expect(form.getByTestId('custom-agent-args-error')).toHaveText('Unclosed double quote')
  await expect(form.getByTestId('custom-agent-save')).toBeDisabled()
  await args.fill(`--e2e-flag "two words" 'single $HOME'`)
  await expect(form.getByTestId('custom-agent-save')).toBeEnabled()
  if (shots) await page.screenshot({ path: join(shots, 'custom-agent-editor.png') })
  await form.getByTestId('custom-agent-save').click()
  await expect(form).toHaveCount(0)
  const row = page.getByTestId('custom-agent-row')
  await expect(row).toHaveCount(1)
  await expect(row.getByTestId('custom-agent-name')).toHaveText('Opus (big)')
  await expect(row.getByTestId('custom-agent-kind')).toHaveText('Claude Code')
  await expect(row.getByTestId('custom-agent-summary')).toContainText('E2E_TOKEN')
  await expect(row.getByTestId('custom-agent-summary')).toContainText(`--e2e-flag 'two words' 'single $HOME'`)
  await expect(page.getByText(SECRET)).toHaveCount(0)
  const listed = JSON.stringify(await api(minbox, 'GET', '/api/custom-agents'))
  expect(listed).not.toContain(SECRET)
  if (shots) await page.screenshot({ path: join(shots, 'custom-agents-settings.png') })

  // New agent: the custom agent is offered; the Advanced env field stays and is added on top.
  await page.getByTestId('sidebar').getByTestId('nav-agents').click()
  await runAction(page, 'new agent', 'new-agent')
  const dlg = page.getByRole('dialog', { name: 'New agent' })
  await expect(dlg).toBeVisible()
  const opt = dlg.getByTestId('new-session-custom-agent-option')
  await expect(opt).toHaveCount(1)
  await expect(opt).toContainText('Opus (big)')
  await opt.click()
  await expect(opt).toHaveAttribute('aria-checked', 'true')
  await expect(dlg.getByTestId('new-session-agent-option').and(page.locator('[aria-checked=true]'))).toHaveCount(0)
  await expect(dlg.getByTestId('new-session-custom-agent-note')).toContainText('E2E_TOKEN')
  await expect(dlg.getByTestId('new-session-start')).toHaveText(/Start Opus \(big\)/)
  await dlg.getByTestId('new-session-name').fill('custom-one')
  await dlg.getByTestId('new-session-advanced').click()
  await expect(dlg.getByTestId('new-session-env')).toBeVisible()
  await dlg.getByTestId('new-session-env').fill('E2E_SHARED=from-new-agent\nE2E_OWN=mine')
  if (shots) await page.screenshot({ path: join(shots, 'new-agent-custom-picker.png') })
  await dlg.getByTestId('new-session-start').click()
  await expect(page.getByTestId('stream-view')).toBeVisible()
  await expectTerminal(page, 'ready>')
  await expect.poll(() => readJSON(envDump), { timeout: 15_000 }).toEqual({
    E2E_TOKEN: SECRET,
    E2E_SHARED: 'from-new-agent',
    E2E_OWN: 'mine',
    E2E_ENV_DUMP: envDump,
    E2E_ARGS_DUMP: argsDump,
  })
  const argv: string[] = readJSON(argsDump)
  expect(argv.slice(-3)).toEqual(['--e2e-flag', 'two words', 'single $HOME'])
  expect(argv.indexOf('--plugin-dir')).toBeGreaterThanOrEqual(0)
  expect(argv.indexOf('--plugin-dir')).toBeLessThan(argv.length - 3)
  const sessions = await api(minbox, 'GET', '/api/sessions')
  const s = sessions.find((x: any) => x.name === 'custom-one')
  expect(s.custom_agent_name).toBe('Opus (big)')
  expect(s.env_keys).toEqual(['E2E_OWN', 'E2E_SHARED'])
  expect(JSON.stringify(sessions)).not.toContain(SECRET)
  await page.getByTestId('agent-menu').click()
  await expect(page.getByTestId('agent-info-custom-agent')).toHaveText('Opus (big)')
  await page.keyboard.press('Escape')

  // Edit in Settings: replace the secret, change the arguments. The running agent is stale.
  await page.goto(`${minbox.url}/#v=settings&ss=agents`)
  await row.getByTestId('custom-agent-edit').click()
  const edit = page.getByRole('dialog', { name: 'Edit Opus (big)' })
  await expect(edit).toBeVisible()
  await expect(edit.getByTestId('custom-agent-args')).toHaveValue(`--e2e-flag 'two words' 'single $HOME'`)
  await expect(edit.getByTestId('custom-agent-env-row')).toHaveCount(4)
  await expect(edit.getByText(SECRET)).toHaveCount(0)
  const tokenRow = edit.getByTestId('custom-agent-env-row').filter({ hasText: 'E2E_TOKEN' })
  await expect(tokenRow).toContainText('••••')
  await tokenRow.getByTestId('custom-agent-env-replace').click()
  await tokenRow.getByTestId('custom-agent-env-replace-input').fill(NEW_SECRET)
  await edit.getByTestId('custom-agent-args').fill('--e2e-edited')
  await edit.getByTestId('custom-agent-save').click()
  await expect(edit).toHaveCount(0)
  await expect(row.getByTestId('custom-agent-summary')).toContainText('--e2e-edited')
  await expect(row).toContainText('1 agent started from it')

  await page.getByTestId('sidebar').getByTestId('nav-agents').click()
  await openAgent(page, 'custom-one')
  const banner = page.getByTestId('stale-agent-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toHaveAttribute('data-reasons', 'custom_agent')
  await expect(banner).toContainText('the previous settings of Opus (big)')
  rmSync(envDump)
  rmSync(argsDump)
  await page.getByTestId('stale-agent-restart').click()
  await expect.poll(() => readJSON(argsDump), { timeout: 20_000 }).not.toBeNull()
  expect((readJSON(argsDump) as string[]).slice(-1)).toEqual(['--e2e-edited'])
  expect(readJSON(argsDump)).not.toContain('two words')
  expect(readJSON(envDump)?.E2E_TOKEN).toBe(NEW_SECRET)
  await expect(banner).toHaveCount(0, { timeout: 20_000 })

  // Delete: the agent keeps a copy and New agent no longer offers it.
  await page.goto(`${minbox.url}/#v=settings&ss=agents`)
  await row.getByTestId('custom-agent-delete').click()
  await expect(page.getByTestId('custom-agent-delete-text')).toContainText('The 1 agent started from it keep a copy')
  await page.getByTestId('custom-agent-delete-confirm').click()
  await expect(page.getByTestId('custom-agent-empty')).toBeVisible()
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).find((x: any) => x.name === 'custom-one')?.custom_agent_deleted).toBe(true)
  await page.getByTestId('sidebar').getByTestId('nav-agents').click()
  await runAction(page, 'new agent', 'new-agent')
  await expect(page.getByRole('dialog', { name: 'New agent' })).toBeVisible()
  await expect(page.getByTestId('new-session-custom-agent-option')).toHaveCount(0)
  await expect(page.getByTestId('new-session-advanced')).toBeVisible()
})

// The executable: the editor's field (placeholder = the default command, validation), the list shows
// it, an agent started from it runs it (with minbox's flags around it), and a missing one fails with
// a message that names it.
test('custom coding agent executable: set in the editor, shown in the list, run at the start; a missing one fails clearly', async ({ page, minbox }) => {
  const ranFile = join(minbox.dataDir, 'exe-ran.txt')
  const argsDump = join(minbox.dataDir, 'exe-args.json')
  // A fake executable (in a folder with a space: no shell sees it) that records how it was run and
  // hands over to the fake claude.
  const exe = join(minbox.dataDir, 'bin dir', 'claude-beta')
  mkdirSync(dirname(exe), { recursive: true })
  writeFileSync(exe, `#!/bin/sh\nprintf '%s' "$0" > '${ranFile}'\nexec python3 '${join(dirname(fileURLToPath(import.meta.url)), 'fake-claude.py')}' "$@"\n`, { mode: 0o755 })
  await startAgent(minbox, 'first')

  await page.goto(`${minbox.url}/#v=settings&ss=agents`)
  await page.getByTestId('custom-agent-add').click()
  const form = page.getByRole('dialog', { name: 'New coding agent' })
  await form.getByTestId('custom-agent-name-input').fill('Beta')
  const field = form.getByTestId('custom-agent-executable-input')
  await expect(field).toHaveAttribute('placeholder', /fake-claude\.py \(default\)$/)
  for (const [bad, msg] of [
    ['bin/claude', 'not a relative path'],
    ['~/bin/claude', '~ is not expanded'],
    ['--claude', 'not a flag'],
  ]) {
    await field.fill(bad)
    await expect(form.getByTestId('custom-agent-executable-error')).toContainText(msg)
    await expect(form.getByTestId('custom-agent-save')).toBeDisabled()
  }
  await field.fill(`  ${exe}  `)
  await expect(form.getByTestId('custom-agent-executable-error')).toHaveCount(0)
  await form.getByTestId('custom-agent-env').fill(`E2E_ARGS_DUMP=${argsDump}`)
  await form.getByTestId('custom-agent-args').fill('--e2e-exe')
  if (shots) await page.screenshot({ path: join(shots, 'executable.png') })
  await form.getByTestId('custom-agent-save').click()
  await expect(form).toHaveCount(0)
  const row = page.getByTestId('custom-agent-row')
  await expect(row.getByTestId('custom-agent-executable')).toHaveText(`Runs ${exe}`)
  const listed = (await api(minbox, 'GET', '/api/custom-agents')).custom_agents
  expect(listed[0].executable).toBe(exe)

  // Started from it: the executable runs, minbox's flags and the extra argument around it.
  const s = await startAgent(minbox, 'beta-one', 'proj', { custom_agent: listed[0].id })
  await expect.poll(() => (existsSync(ranFile) ? readFileSync(ranFile, 'utf8') : ''), { timeout: 15_000 }).toBe(exe)
  const argv: string[] = readJSON(argsDump)
  expect(argv.indexOf('--plugin-dir')).toBeGreaterThanOrEqual(0)
  expect(argv.slice(-1)).toEqual(['--e2e-exe'])

  // Edit: the editor shows it; another executable is a change (the agent is stale until it restarts).
  await row.getByTestId('custom-agent-edit').click()
  const edit = page.getByRole('dialog', { name: 'Edit Beta' })
  await expect(edit.getByTestId('custom-agent-executable-input')).toHaveValue(exe)
  await edit.getByTestId('custom-agent-executable-input').fill('minbox-e2e-no-such-agent')
  await edit.getByTestId('custom-agent-save').click()
  await expect(edit).toHaveCount(0)
  await expect(row.getByTestId('custom-agent-executable')).toHaveText('Runs minbox-e2e-no-such-agent')
  await expect.poll(async () => (await api(minbox, 'GET', '/api/sessions')).find((x: any) => x.id === s.id)?.stale_reasons ?? []).toContain('custom_agent')

  // Missing: New agent shows the server's message (no agent is created), and so does a restart.
  await page.getByTestId('sidebar').getByTestId('nav-agents').click()
  await runAction(page, 'new agent', 'new-agent')
  const dlg = page.getByRole('dialog', { name: 'New agent' })
  await dlg.getByTestId('new-session-custom-agent-option').click()
  await dlg.getByTestId('new-session-name').fill('never')
  await dlg.getByTestId('new-session-start').click()
  await expect(page.getByText(/executable "minbox-e2e-no-such-agent" was not found on the PATH of this machine/).first()).toBeVisible()
  expect((await api(minbox, 'GET', '/api/sessions')).some((x: any) => x.name === 'never')).toBe(false)
  const res = await fetch(`${minbox.url}/api/sessions/${s.id}/restart`, { method: 'POST' })
  expect(res.status).toBe(400)
  expect(await res.text()).toContain('Settings › Coding agents')
})
