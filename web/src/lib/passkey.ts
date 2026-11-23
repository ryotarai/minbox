// Passkeys (WebAuthn): a paired browser registers them (Settings › Passkeys), a
// browser not paired yet signs in with one and is paired then with its own
// device key (lib/device.ts). See internal/server/passkeys.go for the checks
// and the host policy: a passkey belongs to the host name it was made on.
import { api } from '../api'
import { deviceKey, deviceName, signChallenge } from './device'

function b64url(buf: ArrayBuffer | ArrayBufferView): string {
  const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function unb64url(s: string): Uint8Array<ArrayBuffer> {
  const t = s.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0))
}

/** Why passkeys do not work on this page, or '' when they do. */
export function passkeyUnavailable(): string {
  const host = location.hostname
  if (/^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[')) {
    return 'Passkeys need a host name, not an IP address: open minbox at localhost or its https:// name.'
  }
  if (!window.isSecureContext) return 'Passkeys need https:// (tailscale serve gives minbox that), or http://localhost.'
  if (typeof PublicKeyCredential === 'undefined' || !navigator.credentials) return 'This browser does not support passkeys.'
  return ''
}

function cancelled(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')
}

/** Registers a passkey for this host; false when the person cancelled. */
export async function registerPasskey(name: string): Promise<boolean> {
  const o = await api.passkeyRegisterOptions(name)
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge: unb64url(o.challenge),
        rp: o.rp,
        user: { id: unb64url(o.user.id), name: o.user.name, displayName: o.user.displayName },
        pubKeyCredParams: o.pubKeyCredParams,
        timeout: o.timeout,
        attestation: 'none',
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        excludeCredentials: o.excludeCredentials.map((c) => ({ type: 'public-key' as const, id: unb64url(c.id) })),
      },
    })) as PublicKeyCredential | null
  } catch (e) {
    if (e instanceof DOMException && e.name === 'InvalidStateError') throw new Error('This authenticator already holds a passkey for this minbox.')
    if (cancelled(e)) return false
    throw e
  }
  if (!cred) return false
  const res = cred.response as AuthenticatorAttestationResponse
  await api.passkeyRegister({
    challenge: o.challenge,
    credential_id: b64url(cred.rawId),
    client_data_json: b64url(res.clientDataJSON),
    attestation_object: b64url(res.attestationObject),
  })
  return true
}

/**
 * Signs in with a passkey (usernameless: the authenticator offers this host's
 * passkeys) and pairs this browser's key. True when signed in, false when the
 * person cancelled.
 */
export async function signInWithPasskey(): Promise<boolean> {
  const k = await deviceKey()
  const o = await api.passkeyLoginOptions(k.publicKey)
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.get({
      publicKey: { challenge: unb64url(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: 'required', allowCredentials: [] },
    })) as PublicKeyCredential | null
  } catch (e) {
    if (cancelled(e)) return false
    throw e
  }
  if (!cred) return false
  const res = cred.response as AuthenticatorAssertionResponse
  await api.passkeyLogin({
    challenge: o.challenge,
    credential_id: b64url(cred.rawId),
    client_data_json: b64url(res.clientDataJSON),
    authenticator_data: b64url(res.authenticatorData),
    signature: b64url(res.signature),
    user_handle: res.userHandle ? b64url(res.userHandle) : '',
    public_key: k.publicKey,
    // This browser holds the key it pairs: its signature over the challenge (as a key sign-in signs).
    // Under a prefix of its own (minbox-passkey-login:), so it never answers a key sign-in's challenge.
    device_signature: await signChallenge(btoa(String.fromCharCode(...new TextEncoder().encode('minbox-passkey-login:'), ...unb64url(o.challenge)))),
    browser: deviceName(),
  })
  return true
}
