/** Google's side of the sign-in: the address to send the visitor to, and what comes back. */

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com']

export interface GoogleKeys {
  clientId: string
  clientSecret: string
}

export interface GoogleAccount {
  /** Google's own id for the account. The address can change, this cannot. */
  id: string
  email: string
  /**
   * Google runs this address itself (Gmail, or a company's Google Workspace),
   * so its word is proof of who owns it today. For any other address Google
   * only checked once, when the account was made.
   */
  ownsAddress: boolean
}

/** `keys`: Google refused the Client ID or Secret. `unverified`: the account has no confirmed address. */
export class GoogleError extends Error {
  readonly reason: 'keys' | 'unverified' | 'failed'
  constructor(reason: 'keys' | 'unverified' | 'failed', message: string) {
    super(message)
    this.reason = reason
  }
}

const form = (fields: Record<string, string>) =>
  Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('&')

export function authorizeUrl(clientId: string, redirectUri: string, state: string): string {
  return `${AUTHORIZE_URL}?${form({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
    state, nonce: state, prompt: 'select_account',
  })}`
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** The plugin sandbox has no `atob`. */
function decodeBase64Url(text: string): string {
  const bytes: number[] = []
  let buffer = 0
  let bits = 0
  for (const char of text) {
    const value = ALPHABET.indexOf(char)
    if (value < 0) throw new Error('not base64url')
    buffer = ((buffer << 6) | value) & 0xffff
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 255)
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

function decodeClaims(idToken: string): Record<string, unknown> {
  try {
    const claims: unknown = JSON.parse(decodeBase64Url(idToken.split('.')[1] ?? ''))
    if (claims && typeof claims === 'object') return claims as Record<string, unknown>
  } catch {
    // Answered below, like a token with the wrong contents.
  }
  throw new GoogleError('failed', 'Google sent an ID token that cannot be read')
}

/**
 * Who an ID token is about. It came straight from Google over https, so its
 * signature needs no check (OpenID Connect Core, 3.1.3.7); its contents do.
 */
export function readIdToken(idToken: string, expected: { clientId: string; nonce: string }, now = Date.now()): GoogleAccount {
  const { iss, aud, exp, nonce, sub, email, email_verified: verified, hd } = decodeClaims(idToken)
  if (typeof iss !== 'string' || !ISSUERS.includes(iss)) throw new GoogleError('failed', 'The ID token is not from Google')
  if (aud !== expected.clientId) throw new GoogleError('failed', 'The ID token is for another website')
  if (typeof exp !== 'number' || exp * 1000 <= now) throw new GoogleError('failed', 'The ID token has expired')
  if (nonce !== expected.nonce) throw new GoogleError('failed', 'The ID token belongs to another sign-in')
  if (typeof sub !== 'string' || !sub) throw new GoogleError('failed', 'The ID token names no account')
  if (typeof email !== 'string' || !email || (verified !== true && verified !== 'true')) {
    throw new GoogleError('unverified', 'The Google account has no confirmed email address')
  }
  const ownsAddress = /@gmail\.com$/i.test(email) || (typeof hd === 'string' && hd !== '')
  return { id: sub, email, ownsAddress }
}

/** Trades the code Google gave the visitor for the account it stands for. */
export async function fetchAccount(keys: GoogleKeys, input: { code: string; redirectUri: string; nonce: string }): Promise<GoogleAccount> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form({
      code: input.code, client_id: keys.clientId, client_secret: keys.clientSecret,
      redirect_uri: input.redirectUri, grant_type: 'authorization_code',
    }),
    redirect: 'error',
  })
  const answer = (await response.json().catch(() => ({}))) as { id_token?: unknown; error?: unknown }
  if (!response.ok || typeof answer.id_token !== 'string') {
    const code = typeof answer.error === 'string' ? answer.error.slice(0, 60) : `status ${response.status}`
    const keysRefused = ['invalid_client', 'unauthorized_client', 'redirect_uri_mismatch'].includes(code)
    throw new GoogleError(keysRefused ? 'keys' : 'failed', `Google refused the sign-in: ${code}`)
  }
  return readIdToken(answer.id_token, { clientId: keys.clientId, nonce: input.nonce })
}
