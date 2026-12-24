/**
 * Integration tests — Manager API bootstrap (`POST /bootstrap`,
 * `POST /invitations`, `POST /customer-status`) and the
 * `INSTATIC_PUBLIC_SETUP=off` switch.
 *
 * Real handlers on a real SQLite file in a temp directory.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDbClient, type DbClient } from '../../../server/db'
import { runMigrations } from '../../../server/db/runMigrations'
import { tryServeManager } from '../../../server/manager/handler'
import { readManagerConfig } from '../../../server/manager/config'
import { CUSTOMER_ROLE_SLUG, customerCapabilities } from '../../../server/manager/bootstrap'
import { handleSetupRoutes, publicSetupAllowed } from '../../../server/handlers/cms/setup'
import { configurePublicOrigins, resetPublicOrigins } from '../../../server/auth/security'
import { getSetupStatus } from '../../../server/repositories/setup'
import { listRoles } from '../../../server/repositories/roles'
import { findUserByEmail } from '../../../server/repositories/users'
import { userInvitationIsLive } from '../../../server/repositories/userInvitations'
import { passwordResetTokenIsLive } from '../../../server/repositories/passwordResets'
import type { ServerRuntime } from '../../../server/serverRuntime'

const TOKEN = 'manager-token-for-tests-0123456789abcdef'
const BASE = 'http://instance.test/_instatic/manager/v1'
const ORIGIN = 'https://web-jane.example.test'
const BODY = { siteName: 'Jane Bakery', ownerEmail: 'sites+jane@host.test', customerEmail: 'Jane@Example.com' }

let root: string
let db: DbClient
let runtime: ServerRuntime

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'manager-bootstrap-'))
  const databaseUrl = `sqlite:${join(root, 'data', 'cms.db')}`
  const uploadsDir = join(root, 'uploads')
  await mkdir(uploadsDir, { recursive: true })
  const config = readManagerConfig({ INSTATIC_MANAGER_TOKEN: TOKEN }, uploadsDir, databaseUrl)
  const client = createDbClient(databaseUrl)
  await runMigrations(client.db, client.migrations)
  db = client.db
  runtime = {
    db,
    uploadsDir,
    databaseUrl,
    manager: { config, knownMigrationIds: client.migrations.map((m) => m.id), requestRestart: () => undefined },
  }
  configurePublicOrigins([ORIGIN])
})

afterEach(async () => {
  resetPublicOrigins()
  await db.close()
  await rm(root, { recursive: true, force: true })
})

async function call(path: string, body: unknown, token: string | null = TOKEN): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  const url = new URL(`${BASE}${path}`)
  const req = new Request(url, { method: 'POST', headers, body: JSON.stringify(body) })
  const res = await tryServeManager(req, runtime, url, url.pathname)
  if (!res) throw new Error('manager route did not claim its namespace')
  return res
}

function inviteToken(link: string): string {
  return new URL(link).hash.replace('#invite=', '')
}

describe('Manager API: bootstrap', () => {
  it('creates the site, an owner, the Customer role, a starter page and the customer invitation', async () => {
    const res = await call('/bootstrap', BODY)
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const result = await res.json()
    expect(result.siteCreated).toBe(true)
    expect(result.customer).toBe('invited')
    expect(result.invitation.link.startsWith(`${ORIGIN}/admin/invitation#invite=`)).toBe(true)
    expect(await userInvitationIsLive(db, inviteToken(result.invitation.link))).toBe(true)

    expect((await getSetupStatus(db)).needsSetup).toBe(false)
    const owner = await findUserByEmail(db, BODY.ownerEmail)
    expect(owner?.role.id).toBe('owner')

    const role = (await listRoles(db)).find((item) => item.slug === CUSTOMER_ROLE_SLUG)
    expect(role).toBeDefined()
    expect(role?.capabilities).toContain('pages.publish')
    expect(role?.capabilities).not.toContain('plugins.install')
    expect(role?.capabilities).toContain('users.manage')

    const customer = await findUserByEmail(db, 'jane@example.com')
    expect(customer?.role.id).toBe(role?.id)

    const { rows } = await db<{ count: number }>`select count(*) as count from data_rows where table_id = 'pages'`
    expect(Number(rows[0]?.count)).toBe(1)
  })

  it('is safe to repeat: nothing is made twice and a sent link keeps working', async () => {
    const first = await (await call('/bootstrap', BODY)).json()
    const again = await call('/bootstrap', BODY)
    expect(again.status).toBe(200)
    const second = await again.json()
    expect(second).toEqual({ siteCreated: false, customer: 'pending', invitation: null })
    expect(await userInvitationIsLive(db, inviteToken(first.invitation.link))).toBe(true)
    const customers = (await listRoles(db)).filter((item) => item.slug === CUSTOMER_ROLE_SLUG)
    expect(customers.length).toBe(1)
  })

  it('needs the manager token, a valid body and PUBLIC_ORIGIN', async () => {
    expect((await call('/bootstrap', BODY, null)).status).toBe(404)
    expect((await call('/bootstrap', { ...BODY, extra: 1 })).status).toBe(400)
    const same = await call('/bootstrap', { ...BODY, customerEmail: BODY.ownerEmail })
    expect(same.status).toBe(400)
    resetPublicOrigins()
    const noOrigin = await call('/bootstrap', BODY)
    expect(noOrigin.status).toBe(409)
    expect((await noOrigin.json()).error).toBe('no-public-origin')
    expect((await getSetupStatus(db)).needsSetup).toBe(true)
  })

  it('uses only the Customer capabilities it was designed with', () => {
    const caps = customerCapabilities()
    expect(caps).toContain('site.content.edit')
    expect(caps).toContain('pages.publish')
    expect(caps).toContain('media.write')
    expect(caps).toContain('users.manage')
    expect(caps).toContain('plugins.configure')
    expect(caps).not.toContain('plugins.install')
    expect(caps).not.toContain('roles.manage')
    expect(new Set(caps).size).toBe(caps.length)
  })
})

describe('Manager API: invitations', () => {
  it('replaces a pending invitation: the new link works, the old one stops', async () => {
    const first = await (await call('/bootstrap', BODY)).json()
    const res = await call('/invitations', { email: BODY.customerEmail })
    expect(res.status).toBe(201)
    const fresh = await res.json()
    expect(await userInvitationIsLive(db, inviteToken(fresh.link))).toBe(true)
    expect(await userInvitationIsLive(db, inviteToken(first.invitation.link))).toBe(false)
  })

  it('refuses before bootstrap and once the customer is active', async () => {
    const early = await call('/invitations', { email: BODY.customerEmail })
    expect(early.status).toBe(409)
    expect((await early.json()).error).toBe('needs-bootstrap')

    await call('/bootstrap', BODY)
    await db`update users set status = 'active', invitation_hash = null, invitation_expires_at = null where email_normalized = 'jane@example.com'`
    const active = await call('/invitations', { email: BODY.customerEmail })
    expect(active.status).toBe(409)
    expect((await active.json()).error).toBe('already-active')
  })
})

describe('Manager API: password resets', () => {
  it('gives an active customer a one-time link to choose a new password', async () => {
    await call('/bootstrap', BODY)
    await db`update users set status = 'active', invitation_hash = null, invitation_expires_at = null where email_normalized = 'jane@example.com'`
    const res = await call('/password-resets', { email: 'JANE@example.com' })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { link, expiresAt } = await res.json()
    const url = new URL(link)
    expect(`${url.origin}${url.pathname}`).toBe(`${ORIGIN}/admin/reset-password`)
    expect(await passwordResetTokenIsLive(db, url.searchParams.get('token') ?? '')).toBe(true)
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now())
  })

  it('refuses before bootstrap, while invited, for the owner, and without the token', async () => {
    const early = await call('/password-resets', { email: BODY.customerEmail })
    expect(early.status).toBe(409)
    expect((await early.json()).error).toBe('needs-bootstrap')

    await call('/bootstrap', BODY)
    const invited = await call('/password-resets', { email: BODY.customerEmail })
    expect(invited.status).toBe(409)
    expect((await invited.json()).error).toBe('not-active')

    const owner = await call('/password-resets', { email: BODY.ownerEmail })
    expect(owner.status).toBe(403)
    expect((await owner.json()).error).toBe('owner')

    const anonymous = await call('/password-resets', { email: BODY.customerEmail }, null)
    expect(anonymous.status).toBe(404)
  })
})

describe('Manager API: customer status', () => {
  it('follows the customer from no site to an active account', async () => {
    const before = await (await call('/customer-status', { email: BODY.customerEmail })).json()
    expect(before).toEqual({ siteCreated: false, customer: 'none', invitationExpiresAt: null })

    await call('/bootstrap', BODY)
    const invited = await call('/customer-status', { email: 'JANE@example.com' })
    expect(invited.status).toBe(200)
    expect(invited.headers.get('cache-control')).toBe('no-store')
    const pending = await invited.json()
    expect(pending.siteCreated).toBe(true)
    expect(pending.customer).toBe('pending')
    expect(Date.parse(pending.invitationExpiresAt)).toBeGreaterThan(Date.now())

    await db`update users set invitation_expires_at = '2000-01-01T00:00:00.000Z' where email_normalized = 'jane@example.com'`
    expect((await (await call('/customer-status', { email: BODY.customerEmail })).json()).customer).toBe('expired')

    await db`update users set status = 'active', invitation_hash = null, invitation_expires_at = null where email_normalized = 'jane@example.com'`
    const active = await (await call('/customer-status', { email: BODY.customerEmail })).json()
    expect(active).toEqual({ siteCreated: true, customer: 'active', invitationExpiresAt: null })
  })

  it('needs the token and a valid address, and changes nothing', async () => {
    expect((await call('/customer-status', { email: BODY.customerEmail }, null)).status).toBe(404)
    expect((await call('/customer-status', { email: 'not an address' })).status).toBe(400)
    await call('/customer-status', { email: BODY.customerEmail })
    expect(await findUserByEmail(db, BODY.customerEmail)).toBeNull()
  })
})

describe('Public setup switch', () => {
  const saved = process.env.INSTATIC_PUBLIC_SETUP
  afterEach(() => {
    if (saved === undefined) delete process.env.INSTATIC_PUBLIC_SETUP
    else process.env.INSTATIC_PUBLIC_SETUP = saved
  })

  it('reads INSTATIC_PUBLIC_SETUP', () => {
    expect(publicSetupAllowed({})).toBe(true)
    expect(publicSetupAllowed({ INSTATIC_PUBLIC_SETUP: 'on' })).toBe(true)
    expect(publicSetupAllowed({ INSTATIC_PUBLIC_SETUP: ' OFF ' })).toBe(false)
  })

  it('with it off, the browser can neither see nor run setup', async () => {
    process.env.INSTATIC_PUBLIC_SETUP = 'off'
    const status = await handleSetupRoutes(new Request('http://instance.test/admin/api/cms/setup/status'), db)
    expect((await status!.json()).needsSetup).toBe(false)

    const post = await handleSetupRoutes(new Request('http://instance.test/admin/api/cms/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ siteName: 'Mine', email: 'attacker@example.com', password: 'a-long-enough-password' }),
    }), db)
    expect(post!.status).toBe(403)
    expect((await getSetupStatus(db)).needsSetup).toBe(true)
  })
})
