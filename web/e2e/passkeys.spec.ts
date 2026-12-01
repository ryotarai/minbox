import type { BrowserContext, CDPSession, Page } from '@playwright/test'
import { expect, quietSidebarChooser, test, TEST_DEVICE_NAME } from './fixtures'

// Passkeys: a paired browser registers one in Settings › Passkeys; a browser not paired yet signs
// in with it from the pairing screen and is paired then (Settings › Devices lists it). The
// authenticator is Chrome's virtual one (CDP WebAuthn), its keys made at run time.
//
// WebAuthn wants a host name (an IP address is not a valid RP ID), so these pages open minbox at
// localhost, not 127.0.0.1.

async function virtualAuthenticator(page: Page): Promise<{ cdp: CDPSession; id: string }> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })
  return { cdp, id: authenticatorId }
}

const localURL = (url: string) => url.replace('127.0.0.1', 'localhost')

test('a passkey registered in Settings signs in a browser that is not paired, which is paired then', async ({ page, browser, minbox }) => {
  const url = localURL(minbox.url)
  // The paired browser registers a passkey.
  const auth = await virtualAuthenticator(page)
  await page.goto(`${url}/#v=settings&ss=passkeys`)
  await expect(page.getByTestId('settings')).toBeVisible()
  await expect(page.getByText('None yet.')).toBeVisible()
  await page.getByTestId('passkey-name').fill('Test key')
  await page.getByTestId('passkey-register').click()
  const row = page.getByTestId('passkey-row')
  await expect(row).toHaveCount(1)
  await expect(row.getByTestId('passkey-name-label')).toHaveText('Test key')
  await expect(row.getByTestId('passkey-host')).toContainText('localhost (this host)')
  await expect(row.getByTestId('passkey-host')).toContainText('never used')
  await expect(row.getByTestId('passkey-from')).toContainText(`Registered from ${TEST_DEVICE_NAME}`)

  // Rename it.
  await row.getByTestId('passkey-rename').click()
  await page.getByTestId('passkey-rename-input').fill('Laptop key')
  await page.getByTestId('passkey-rename-input').press('Enter')
  await expect(row.getByTestId('passkey-name-label')).toHaveText('Laptop key')

  // The same passkey, in the authenticator of a fresh browser (as a synced passkey would be there).
  const { credentials } = await auth.cdp.send('WebAuthn.getCredentials', { authenticatorId: auth.id })
  expect(credentials).toHaveLength(1)
  expect(credentials[0].isResidentCredential).toBe(true)
  expect(credentials[0].rpId).toBe('localhost')

  const fresh: BrowserContext = await browser.newContext()

  await quietSidebarChooser(fresh)
  const other = await fresh.newPage()
  const auth2 = await virtualAuthenticator(other)
  await auth2.cdp.send('WebAuthn.addCredential', { authenticatorId: auth2.id, credential: credentials[0] })
  await other.goto(url)
  await expect(other.getByTestId('pair-screen')).toBeVisible()
  expect((await other.request.get(url + '/api/sessions')).status()).toBe(401)
  await other.getByTestId('passkey-signin').click()
  // In: the app, and its API answers.
  await expect(other.getByTestId('pair-screen')).toBeHidden({ timeout: 15_000 })
  await expect.poll(async () => (await other.request.get(url + '/api/sessions')).status()).toBe(200)

  // It is a paired device: Settings › Devices lists it on both browsers, as this browser on the new one.
  await other.goto(`${url}/#v=settings&ss=devices`)
  const mine = other.getByTestId('device-row').filter({ hasText: 'Passkey: Laptop key on' })
  await expect(mine).toContainText('This browser')
  await page.goto(`${url}/#v=settings&ss=devices`)
  await expect(page.getByTestId('device-row').filter({ hasText: 'Passkey: Laptop key on' })).toBeVisible()
  await expect(page.getByTestId('device-row').filter({ hasText: TEST_DEVICE_NAME })).toContainText('This browser')

  // The passkey was used; deleting it leaves the new browser paired.
  await page.goto(`${url}/#v=settings&ss=passkeys`)
  await expect(row.getByTestId('passkey-host')).toContainText('last used')
  page.once('dialog', (d) => void d.accept())
  await row.getByTestId('passkey-delete').click()
  await expect(page.getByTestId('passkey-row')).toHaveCount(0)
  expect((await other.request.get(url + '/api/sessions')).status()).toBe(200)

  // A third browser with the deleted passkey: refused, still on the pairing screen.
  const third = await browser.newContext()
  await quietSidebarChooser(third)
  const p3 = await third.newPage()
  const auth3 = await virtualAuthenticator(p3)
  await auth3.cdp.send('WebAuthn.addCredential', { authenticatorId: auth3.id, credential: credentials[0] })
  await p3.goto(url)
  await p3.getByTestId('passkey-signin').click()
  await expect(p3.getByTestId('passkey-signin-error')).toBeVisible()
  await expect(p3.getByTestId('pair-screen')).toBeVisible()
  await third.close()
  await fresh.close()
})

test('on an IP address the pairing screen says passkeys need a host name', async ({ browser, minbox }) => {
  const fresh = await browser.newContext()
  await quietSidebarChooser(fresh)
  const page = await fresh.newPage()
  await page.goto(minbox.url) // 127.0.0.1
  await expect(page.getByTestId('pair-screen')).toBeVisible()
  await expect(page.getByTestId('passkey-signin')).toHaveCount(0)
  await expect(page.getByTestId('passkey-signin-unavailable')).toContainText('host name')
  await fresh.close()
})
