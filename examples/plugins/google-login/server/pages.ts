/** The few plain pages the plugin shows itself: why a sign-in stopped, and the setup page. */
import type { AccountProblem } from './accounts'

export type Problem = AccountProblem | 'setup' | 'failed' | 'expired' | 'unverified' | 'busy'
type Language = 'id' | 'en'

const TEXTS: Record<Language, { title: string; again: string; back: string; problems: Record<Problem, string> }> = {
  en: {
    title: 'You are not signed in yet',
    again: 'Try again with Google',
    back: 'Back to the sign-in page',
    problems: {
      closed: 'This website does not accept new accounts, and there is no account with this Google address yet.',
      suspended: 'This account is blocked. Contact the owner of this website.',
      confirm: 'There is already an account with this email address. Sign in the usual way once, then choose Google again on the same device to connect them.',
      setup: 'Signing in with Google is not ready on this website. Please sign in another way.',
      failed: 'Google did not complete the sign-in. Please try again.',
      expired: 'This took too long, or it was started in another tab. Please try again.',
      unverified: 'Your Google account has no confirmed email address. Confirm it at Google first.',
      busy: 'There were too many attempts. Please try again in a minute.',
    },
  },
  id: {
    title: 'Kamu belum masuk',
    again: 'Coba lagi dengan Google',
    back: 'Kembali ke halaman masuk',
    problems: {
      closed: 'Website ini tidak menerima akun baru, dan belum ada akun dengan alamat Google ini.',
      suspended: 'Akun ini diblokir. Hubungi pemilik website ini.',
      confirm: 'Sudah ada akun dengan email ini. Masuk dulu dengan cara biasa, lalu pilih Google lagi di perangkat yang sama untuk menghubungkannya.',
      setup: 'Masuk dengan Google belum siap di website ini. Silakan masuk dengan cara lain.',
      failed: 'Google tidak menyelesaikan proses masuk. Silakan coba lagi.',
      expired: 'Prosesnya terlalu lama, atau dimulai di tab lain. Silakan coba lagi.',
      unverified: 'Email di akun Google kamu belum dikonfirmasi. Konfirmasi dulu di Google.',
      busy: 'Terlalu banyak percobaan. Coba lagi sebentar lagi.',
    },
  },
}

const STATUS: Record<Problem, number> = {
  closed: 403, suspended: 403, confirm: 409, setup: 503, failed: 502, expired: 400, unverified: 403, busy: 429,
}
/** Trying again changes nothing for these. */
const FINAL: Problem[] = ['closed', 'suspended', 'confirm', 'setup']

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const STYLE = `:root{color-scheme:light dark}body{font:16px/1.6 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:12vh 1.25rem 3rem}
h1{font-size:1.5rem;line-height:1.3;margin:0 0 .75rem}p,dl{margin:0 0 1.25rem}dt{font-weight:600}dd{margin:0 0 1rem;overflow-wrap:anywhere}a{display:inline-block;padding:.4rem 0;margin-right:1.5rem}`

function page(status: number, language: Language, title: string, body: string, headers: Record<string, string> = {}) {
  return {
    __response: true, status,
    headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      ...headers,
    },
    body: `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`,
  }
}

/** Indonesian for a browser set to it first, English for everyone else. */
function languageOf(acceptLanguage: string | null): Language {
  return /^\s*(id|in)\b/i.test(acceptLanguage ?? '') ? 'id' : 'en'
}

export function problemPage(
  problem: Problem,
  links: { again: string; back: string },
  acceptLanguage: string | null,
  headers: Record<string, string> = {},
) {
  const language = languageOf(acceptLanguage)
  const texts = TEXTS[language]
  const again = FINAL.includes(problem) ? '' : `<a href="${escapeHtml(links.again)}">${texts.again}</a>`
  return page(STATUS[problem], language, texts.title, `<p>${texts.problems[problem]}</p><p>${again}<a href="${escapeHtml(links.back)}">${texts.back}</a></p>`, headers)
}

/** For the owner. Nothing here is secret: the button shows the same to every visitor. */
export function setupPage(facts: { redirectUri: string | null; startPath: string; clientId: boolean; clientSecret: boolean }) {
  const rows: [string, string][] = [
    ['Authorized redirect URI, to copy into Google', facts.redirectUri ?? 'Not known yet: this website has no public address set.'],
    ['Link for your Google button', facts.startPath],
    ['Client ID', facts.clientId ? 'Entered' : 'Missing. Enter it in the plugin settings.'],
    ['Client Secret', facts.clientSecret ? 'Entered' : 'Missing. Enter it in the plugin settings.'],
  ]
  return page(200, 'en', 'Google Login setup', `<dl>${rows.map(([name, value]) => `<dt>${name}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>`)
}
