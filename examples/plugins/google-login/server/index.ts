import type { ServerPluginApi, ServerPluginRouteContext } from '@instatic-cms/plugin-sdk'
import { createAccounts } from './accounts'
import { attemptCookie, clearedCookie, readAttempt, safePath } from './browser'
import { authorizeUrl, fetchAccount, GoogleError, type GoogleKeys } from './google'
import { problemPage, setupPage, type Problem } from './pages'

/** Sign-ins one visitor may finish in a minute. */
const PER_MINUTE = 60

export async function activate(api: ServerPluginApi): Promise<void> {
  const base = `/_instatic/plugins/${api.plugin.id}`
  const accounts = createAccounts(api)

  const setting = (id: string) => String(api.cms.settings.get(id) ?? '').trim()
  const readKeys = (): GoogleKeys => ({ clientId: setting('clientId'), clientSecret: setting('clientSecret') })

  /** The site's own address. Only a site on the owner's computer may leave it unset. */
  async function siteOrigin(ctx: ServerPluginRouteContext): Promise<string | null> {
    const configured = await api.cms.site.publicUrl()
    if (configured) return configured.replace(/\/+$/, '')
    const { protocol, hostname, host } = new URL(ctx.req.url)
    return ['localhost', '127.0.0.1'].includes(hostname) ? `${protocol}//${host}` : null
  }

  /** `?next=` on the button, or on the sign-in page the button is on. */
  function nextOf(ctx: ServerPluginRouteContext, origin: string): string | null {
    const own = new URL(ctx.req.url).searchParams.get('next')
    if (own) return safePath(own)
    const referer = ctx.req.headers.get('referer') ?? ''
    return referer.startsWith(`${origin}/`) ? safePath(new URL(referer).searchParams.get('next')) : null
  }

  async function stop(ctx: ServerPluginRouteContext, problem: Problem, next: string | null, headers: Record<string, string> = {}) {
    const query = next ? `?next=${encodeURIComponent(next)}` : ''
    const { signInPage } = await api.cms.members.signInSettings()
    const back = signInPage ? `${signInPage}${query}` : '/'
    return problemPage(problem, { again: `${base}/start${query}`, back }, ctx.req.headers.get('accept-language'), headers)
  }

  await api.cms.routes.public.get('/start', async (ctx) => {
    const { clientId, clientSecret } = readKeys()
    const origin = await siteOrigin(ctx)
    if (!origin || !clientId || !clientSecret) return stop(ctx, 'setup', null)
    const attempt = { state: crypto.randomUUID(), next: nextOf(ctx, origin) }
    return {
      __response: true, status: 303, body: '',
      headers: {
        location: authorizeUrl(clientId, `${origin}${base}/callback`, attempt.state),
        'set-cookie': attemptCookie(origin, attempt), 'cache-control': 'private, no-store',
      },
    }
  })

  await api.cms.routes.public.get('/callback', async (ctx) => {
    const keys = readKeys()
    const origin = await siteOrigin(ctx)
    if (!origin || !keys.clientId || !keys.clientSecret) return stop(ctx, 'setup', null)
    // Whatever happens next, this attempt is used up.
    const used = { 'set-cookie': clearedCookie(origin), 'cache-control': 'private, no-store' }
    const go = (location: string) => ({ __response: true, status: 303, body: '', headers: { ...used, location } })

    const query = new URL(ctx.req.url).searchParams
    const attempt = readAttempt(origin, ctx.req.headers.get('cookie'))
    if (!attempt || query.get('state') !== attempt.state) return stop(ctx, 'expired', attempt?.next ?? null, used)
    const { next } = attempt

    const pages = await api.cms.members.signInSettings()
    if (query.get('error') === 'access_denied') return go(pages.signInPage ?? '/')
    const code = query.get('code')
    if (!code) return stop(ctx, 'failed', next, used)
    if (!(await api.cms.rateLimit.take(`callback:${ctx.ipKey ?? 'unknown'}`, PER_MINUTE, 60_000)).ok) return stop(ctx, 'busy', next, used)

    try {
      const account = await fetchAccount(keys, { code, redirectUri: `${origin}${base}/callback`, nonce: attempt.state })
      const found = await accounts.memberFor(account, ctx.member)
      if ('problem' in found) return stop(ctx, found.problem, next, used)
      return { ...go(next ?? pages.afterSignInPage ?? '/'), signIn: { memberId: found.memberId } }
    } catch (err) {
      api.plugin.log(err instanceof Error ? err.message : String(err))
      const reason = err instanceof GoogleError ? err.reason : 'failed'
      return stop(ctx, reason === 'keys' ? 'setup' : reason, next, used)
    }
  })

  await api.cms.routes.public.get('/setup', async (ctx) => {
    const { clientId, clientSecret } = readKeys()
    const origin = await siteOrigin(ctx)
    return setupPage({
      redirectUri: origin && `${origin}${base}/callback`, startPath: `${base}/start`,
      clientId: clientId !== '', clientSecret: clientSecret !== '',
    })
  })

  await api.cms.hooks.on('member.deleted', ({ memberId }) => accounts.forget([memberId]))
  api.cms.members.exportProvider(async (memberId) => ({ title: 'Google sign-in', data: await accounts.exportOf(memberId) }))
  await accounts.forgetDeleted()
}
