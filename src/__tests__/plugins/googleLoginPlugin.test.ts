/**
 * The Google Login example plugin: its real `activate` on a stand-in site,
 * with Google played by a replaced `fetch`. The host's half (session, cookie,
 * confirmed address) is covered in `server/pluginMembers.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { PluginRecord, ServerPluginApi } from '@core/plugin-sdk'
import definition from '../../../examples/plugins/google-login/instatic-plugin.config'
import { safePath } from '../../../examples/plugins/google-login/server/browser'
import { activate } from '../../../examples/plugins/google-login/server/index'

const SITE = 'https://site.example'
const BASE = '/_instatic/plugins/oursolution.google-login'
const COOKIE = '__Host-google-login'

type Row = Record<string, unknown>
interface Member { id: string; email: string; status: 'active' | 'suspended' }
interface Answer { status: number; headers: Record<string, string>; body: string; signIn?: { memberId: string } }

function collection(uniqueField: string) {
  const rows: PluginRecord[] = []
  const matches = (row: PluginRecord, filter: Row) => Object.entries(filter).every(([key, want]) =>
    want && typeof want === 'object' ? (want as { in: unknown[] }).in.includes(row.data[key]) : row.data[key] === want)
  return {
    rows,
    getByKey: async (key: string) => rows.find((row) => row.uniqueKey === key) ?? null,
    async createIfAbsent(data: Row) {
      const found = rows.find((row) => row.uniqueKey === data[uniqueField])
      if (found) return { created: false, record: found }
      const at = new Date().toISOString()
      const record = { id: crypto.randomUUID(), pluginId: '', resourceId: '', data, uniqueKey: String(data[uniqueField]), version: 0, createdAt: at, updatedAt: at } as PluginRecord
      rows.push(record)
      return { created: true, record }
    },
    async update(id: string, data: Row) { rows.find((row) => row.id === id)!.data = data },
    async delete(id: string) { rows.splice(rows.findIndex((row) => row.id === id), 1) },
    list: async ({ filter = {} }: { filter?: Row }) => ({ records: rows.filter((row) => matches(row, filter)) }),
  }
}

async function createSite() {
  const settings: Row = { clientId: 'our-client', clientSecret: 'throwaway-secret' }
  const accounts = collection('googleId')
  const progress = collection('key')
  const members: Member[] = []
  const deleted: string[] = []
  const logs: string[] = []
  const site = { url: SITE as string | null, signupMode: 'open', signInPage: '/sign-in' as string | null, afterSignInPage: '/account' as string | null, busy: false }
  const google = { claims: {} as Row, refuse: null as string | null, asked: [] as URLSearchParams[] }
  const routes = new Map<string, (ctx: unknown) => Promise<Answer>>()
  let onDeleted: (event: { memberId: string }) => unknown = () => null
  let exporter: (id: string) => unknown = () => null

  const api = {
    plugin: { id: definition.manifest.id, log: (text: string) => logs.push(text) },
    cms: {
      settings: { get: (id: string) => settings[id] },
      site: { publicUrl: async () => site.url },
      rateLimit: { take: async () => ({ ok: !site.busy }) },
      storage: { collection: (id: string) => (id === 'accounts' ? accounts : progress) },
      hooks: { on: async (_name: string, handler: typeof onDeleted) => { onDeleted = handler } },
      routes: { public: { get: async (path: string, handler: (ctx: unknown) => Promise<Answer>) => { routes.set(path, handler) } } },
      members: {
        get: async (by: Partial<Member>) => members.find((item) => (by.id ? item.id === by.id : item.email.toLowerCase() === by.email!.toLowerCase())) ?? null,
        ensure: async ({ email }: { email: string }) => {
          const member: Member = { id: `m${members.length + 1}`, email, status: 'active' }
          members.push(member)
          return { member, created: true, confirmed: false }
        },
        signInSettings: async () => site,
        deletedSince: async (cursor: string | null) => ({ ids: deleted.slice(Number(cursor ?? 0)), nextCursor: deleted.length ? String(deleted.length) : null }),
        exportProvider: (provider: typeof exporter) => { exporter = provider },
      },
    },
  }
  const start = () => activate(api as unknown as ServerPluginApi)
  await start()

  globalThis.fetch = (async (url: string, init: RequestInit) => {
    expect(url).toBe('https://oauth2.googleapis.com/token')
    google.asked.push(new URLSearchParams(String(init.body)))
    if (google.refuse) return Response.json({ error: google.refuse }, { status: 401 })
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
    return Response.json({ id_token: `${part({ alg: 'RS256' })}.${part(google.claims)}.signature` })
  }) as unknown as typeof fetch

  const visit = (path: string, headers: Row = {}, member: Member | null = null) => {
    const url = new URL(`${SITE}${BASE}${path}`)
    const get = (name: string) => (headers[name] as string | undefined) ?? null
    return routes.get(url.pathname.slice(BASE.length))!({ req: { url: url.href, headers: { get } }, member, ipKey: '203.0.113.7' })
  }

  /** Press the button, and note what the browser keeps. */
  async function press(path = '/start', headers: Row = {}) {
    const answer = await visit(path, headers)
    const cookie = answer.headers['set-cookie']!.split(';')[0]!
    return { answer, cookie, to: new URL(answer.headers.location!) }
  }

  /** The whole way round, with what Google says about the visitor. */
  async function signIn(claims: Row = {}, { member = null as Member | null, path = '/start', query = {} as Row, headers = {} as Row } = {}) {
    const { cookie, to } = await press(path)
    const state = to.searchParams.get('state')!
    google.claims = {
      iss: 'https://accounts.google.com', aud: 'our-client', exp: Date.now() / 1000 + 3600, nonce: state,
      sub: 'g-ada', email: 'ada@gmail.com', email_verified: true, ...claims,
    }
    const answer = await visit(`/callback?${new URLSearchParams({ code: 'one/time', state, ...query } as Record<string, string>)}`, { cookie, ...headers }, member)
    return { ...answer, cookie, state }
  }
  const addMember = (id: string, email: string, status: Member['status'] = 'active') => {
    const member: Member = { id, email, status }
    members.push(member)
    return member
  }
  return {
    settings, accounts, members, deleted, logs, site, google, start, visit, press, signIn, addMember,
    remove: (memberId: string) => onDeleted({ memberId }), exportOf: (id: string) => exporter(id),
  }
}

describe('Google Login plugin', () => {
  const realFetch = globalThis.fetch
  let s: Awaited<ReturnType<typeof createSite>>
  beforeEach(async () => { s = await createSite() })
  afterEach(() => { globalThis.fetch = realFetch })

  it('sends the visitor to Google with a cookie only this browser holds', async () => {
    const { answer, to, cookie } = await s.press()
    expect(answer.status).toBe(303)
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(Object.fromEntries(to.searchParams)).toMatchObject({
      client_id: 'our-client', response_type: 'code', scope: 'openid email profile', redirect_uri: `${SITE}${BASE}/callback`,
    })
    expect(to.href).not.toContain('throwaway-secret')
    expect(cookie).toStartWith(`${COOKIE}=${to.searchParams.get('state')}`)
    expect(answer.headers['set-cookie']).toContain('Path=/; Max-Age=600; HttpOnly; SameSite=Lax; Secure')
    expect((await s.press()).to.searchParams.get('state')).not.toBe(to.searchParams.get('state'))
  })

  it('gives a new visitor an account and signs them in', async () => {
    const answer = await s.signIn()
    expect(answer).toMatchObject({ status: 303, signIn: { memberId: 'm1' }, headers: { location: '/account' } })
    expect(answer.headers['set-cookie']).toContain('Max-Age=0')
    expect(s.members).toMatchObject([{ email: 'ada@gmail.com' }])
    expect(Object.fromEntries(s.google.asked[0]!)).toEqual({
      code: 'one/time', client_id: 'our-client', client_secret: 'throwaway-secret', redirect_uri: `${SITE}${BASE}/callback`, grant_type: 'authorization_code',
    })
  })

  it('knows the same person again after their address changed', async () => {
    await s.signIn()
    s.addMember('other', 'new@gmail.com')
    expect((await s.signIn({ email: 'new@gmail.com' })).signIn).toEqual({ memberId: 'm1' })
  })

  it.each(['closed', 'invite'])('creates no account when sign-up is %s, but lets members in', async (mode) => {
    s.site.signupMode = mode
    const stranger = await s.signIn()
    expect(stranger.status).toBe(403)
    expect(stranger.signIn).toBeUndefined()
    expect(s.members).toHaveLength(0)
    s.addMember('ada', 'Ada@Gmail.com')
    expect((await s.signIn()).signIn).toEqual({ memberId: 'ada' })
  })

  it('opens an existing account only when Google vouches for the address', async () => {
    const ada = s.addMember('ada', 'ada@mail.example')
    const claims = { email: 'ada@mail.example' }
    const refused = await s.signIn(claims)
    expect(refused.status).toBe(409)
    expect(refused.signIn).toBeUndefined()
    expect(s.accounts.rows).toHaveLength(0)
    // Signed in as someone else proves nothing about this account.
    expect((await s.signIn(claims, { member: s.addMember('eve', 'eve@mail.example') })).status).toBe(409)
    // Signed in to it already: connected, and known from then on.
    expect((await s.signIn(claims, { member: ada })).signIn).toEqual({ memberId: 'ada' })
    expect((await s.signIn(claims)).signIn).toEqual({ memberId: 'ada' })
  })

  it('takes the word of a Google Workspace, but not of a lookalike of Gmail', async () => {
    s.addMember('work', 'ada@company.example')
    s.addMember('fake', 'ada@gmail.com.example')
    expect((await s.signIn({ sub: 'g1', email: 'ada@company.example', hd: 'company.example' })).signIn).toEqual({ memberId: 'work' })
    expect((await s.signIn({ sub: 'g2', email: 'ada@gmail.com.example' })).status).toBe(409)
  })

  it('keeps suspended members out, connected or not', async () => {
    const ada = s.addMember('ada', 'ada@gmail.com', 'suspended')
    expect((await s.signIn()).status).toBe(403)
    ada.status = 'active'
    await s.signIn()
    ada.status = 'suspended'
    const answer = await s.signIn()
    expect(answer.status).toBe(403)
    expect(answer.signIn).toBeUndefined()
  })

  it.each<[string, Row, number]>([
    ['another website', { aud: 'other-client' }, 502],
    ['another issuer', { iss: 'https://evil.example' }, 502],
    ['an earlier sign-in', { nonce: 'old' }, 502],
    ['a past hour', { exp: 1 }, 502],
    ['no account', { sub: '' }, 502],
    ['an unconfirmed address', { email_verified: false }, 403],
  ])('refuses an ID token for %s', async (_what, claims, status) => {
    const answer = await s.signIn(claims)
    expect(answer.status).toBe(status)
    expect(answer.signIn).toBeUndefined()
    expect(s.members).toHaveLength(0)
  })

  it('refuses a return that this browser did not start, without asking Google', async () => {
    expect((await s.signIn({}, { query: { state: 'made-up' } })).status).toBe(400)
    expect((await s.signIn({}, { headers: { cookie: '' } })).status).toBe(400)
    expect((await s.signIn({}, { headers: { cookie: `${COOKIE}=; ${COOKIE}=` }, query: { state: '' } })).status).toBe(400)
    expect((await s.signIn({}, { headers: { cookie: `${COOKIE}=.x` }, query: { state: '' } })).status).toBe(400)
    expect(s.google.asked).toHaveLength(0)
  })

  it('goes back quietly when the visitor cancels, and explains every other stop', async () => {
    expect((await s.signIn({}, { query: { error: 'access_denied' } })).headers.location).toBe('/sign-in')
    s.google.refuse = 'invalid_client'
    const wrongKeys = await s.signIn({}, { headers: { 'accept-language': 'id-ID,id;q=0.9' } })
    expect(wrongKeys.status).toBe(503)
    expect(wrongKeys.body).toContain('belum siap')
    expect(s.logs.join()).toContain('invalid_client')
    expect(s.logs.join()).not.toContain('throwaway-secret')
    s.google.refuse = null
    s.site.busy = true
    expect((await s.signIn()).status).toBe(429)
    s.settings.clientSecret = ''
    expect((await s.visit('/start')).status).toBe(503)
  })

  it('returns to the page the visitor came for, and to no other website', async () => {
    expect((await s.signIn({}, { path: '/start?next=/lesson%3Fid%3D2' })).headers.location).toBe('/lesson?id=2')
    expect((await s.signIn({}, { path: '/start?next=//evil.example' })).headers.location).toBe('/account')
    const { cookie } = await s.press('/start', { referer: `${SITE}/sign-in?next=/lesson` })
    expect(cookie).toEndWith('.%2Flesson')
    expect((await s.press('/start', { referer: 'https://evil.example/?next=/lesson' })).cookie).toEndWith('.')
    for (const bad of ['', 'x', '//a', '/\\a', '/.//a', '/a/..//b', '/%2e%2E/x', '/a\nb', '/_instatic/members/logout', 'https://a.example']) expect(safePath(bad)).toBeNull()
    expect(safePath('/a/b?x=//y#z')).toBe('/a/b?x=//y#z')
  })

  it('forgets a deleted member, also one deleted while it was off, and exports what it keeps', async () => {
    await s.signIn()
    expect(await s.exportOf('m1')).toMatchObject({ data: [{ googleAccountId: 'g-ada' }] })
    await s.remove('m1')
    expect(s.accounts.rows).toHaveLength(0)
    await s.signIn()
    s.deleted.push('m1')
    await s.start()
    expect(s.accounts.rows).toHaveLength(0)
  })

  it('gives a fresh account when the member behind a Google account is gone', async () => {
    await s.signIn()
    s.members[0]!.id = 'someone-else'
    s.members[0]!.email = 'else@mail.example'
    expect((await s.signIn()).signIn).toEqual({ memberId: 'm2' })
  })

  it('shows the owner the address for Google and what is missing, never a key', async () => {
    s.settings.clientId = ''
    const { body } = await s.visit('/setup')
    expect(body).toContain(`${SITE}${BASE}/callback`)
    expect(body.match(/Missing/g)).toHaveLength(1)
    expect(body).toContain(`<code>${BASE}/start</code>`)
    expect(body).not.toContain('throwaway-secret')
    s.site.url = null
    expect((await s.visit('/setup')).body).toContain('no public address')
  })
})
