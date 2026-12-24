/** What is kept in the visitor's browser between leaving for Google and coming back. */

const MINUTES = 10

/** A path on this site that is safe to go to after signing in, or null. */
export function safePath(value: string | null | undefined): string | null {
  if (!value || value.length > 600 || !/^\/(?![/\\])/.test(value)) return null
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f\\]/.test(value)) return null
  const path = value.split(/[?#]/)[0]!
  // `/.//host` is another site to a browser, and `/_instatic/` holds no pages.
  if (path.includes('//') || /\/(\.|%2e){1,2}(\/|$)/i.test(path) || path.startsWith('/_instatic/')) return null
  return value
}

export interface Attempt {
  state: string
  next: string | null
}

/** `__Host-` keeps another subdomain from planting this cookie; it needs https. */
const nameFor = (origin: string) => (origin.startsWith('https://') ? '__Host-google-login' : 'google-login')

function cookie(origin: string, value: string, maxAge: number): string {
  const secure = origin.startsWith('https://') ? '; Secure' : ''
  return `${nameFor(origin)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`
}

export const attemptCookie = (origin: string, { state, next }: Attempt) =>
  cookie(origin, `${state}.${encodeURIComponent(next ?? '')}`, MINUTES * 60)

export const clearedCookie = (origin: string) => cookie(origin, '', 0)

export function readAttempt(origin: string, header: string | null): Attempt | null {
  const prefix = `${nameFor(origin)}=`
  const found = (header ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(prefix))
  if (found.length !== 1) return null
  const [state, next] = found[0]!.slice(prefix.length).split('.', 2)
  if (!state) return null
  try {
    return { state, next: safePath(decodeURIComponent(next ?? '')) }
  } catch {
    return { state, next: null }
  }
}
