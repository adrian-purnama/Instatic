/**
 * Integration tests — a host installing and controlling plugins through the
 * Manager API (`/plugins`), up to what a visitor of the live site is served.
 *
 * Real handlers, real plugin workers, real SQLite files in a temp directory.
 */
import '@modules/base'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { pageToCells } from '@core/data/pageFromRow'
import { createDbClient, type DbClient } from '../../../server/db'
import { runMigrations } from '../../../server/db/runMigrations'
import { configurePublicOrigins, resetPublicOrigins } from '../../../server/auth/security'
import { MAIN_SCOPE } from '../../../server/branches/scope'
import { readManagerConfig } from '../../../server/manager/config'
import { tryServeManager } from '../../../server/manager/handler'
import { activateInstalledServerPlugins, unloadPlugin } from '../../../server/plugins/runtime'
import { publishDraftSite } from '../../../server/publish/publishSite'
import { renderPublicResolution } from '../../../server/publish/publicRouter'
import { listDataRows, saveDataRowDraft } from '../../../server/repositories/data'
import { findUserByEmail } from '../../../server/repositories/users'
import type { ServerRuntime } from '../../../server/serverRuntime'
import { makeNode, makePage } from '../fixtures'

const TOKEN = 'manager-token-for-tests-0123456789abcdef'
const BASE = 'http://instance.test/_instatic/manager/v1'
const ID = 'host.badge'

let root: string
let uploadsDir: string
let db: DbClient
let runtime: ServerRuntime
let ownerId: string

async function call(method: string, path: string, body?: BodyInit, token = TOKEN): Promise<Response> {
  const url = new URL(`${BASE}${path}`)
  const req = new Request(url, { method, headers: { authorization: `Bearer ${token}` }, body })
  const res = await tryServeManager(req, runtime, url, url.pathname)
  if (!res) throw new Error('manager route did not claim its namespace')
  return res
}

/** Adds `<!--badge:<version>:<label>-->` to every page. */
function badge(version: string, opts: { permissions?: string[]; activate?: string } = {}): File {
  const manifest = {
    id: ID,
    name: 'Badge',
    version,
    apiVersion: 1,
    permissions: opts.permissions ?? ['cms.hooks'],
    resources: [],
    adminPages: [],
    entrypoints: { server: 'server/index.js' },
    settings: [
      { id: 'label', label: 'Label', type: 'text' },
      { id: 'key', label: 'Key', type: 'password', secret: true },
    ],
  }
  const code = `export async function activate(api) {
    ${opts.activate ?? ''}
    await api.cms.hooks.filter('publish.html', (html) => html + '<!--badge:${version}:' + (api.cms.settings.get('label') ?? '') + '-->')
  }`
  const zip = zipSync({ 'plugin.json': strToU8(JSON.stringify(manifest)), 'server/index.js': strToU8(code) })
  return new File([zip], 'badge.zip', { type: 'application/zip' })
}

function install(file: File, granted: string[] = ['cms.hooks']): Promise<Response> {
  const form = new FormData()
  form.set('file', file)
  form.set('grantedPermissions', JSON.stringify(granted))
  return call('POST', '/plugins', form)
}

async function setHome(text: string): Promise<void> {
  const row = (await listDataRows(db, MAIN_SCOPE, 'pages')).find((item) => item.slug === 'index')
  if (!row) throw new Error('no home page')
  const page = makePage({
    id: row.id,
    title: 'Home',
    slug: 'index',
    rootNodeId: 'root',
    nodes: {
      root: makeNode({ id: 'root', moduleId: 'base.body', children: ['text'] }),
      text: makeNode({ id: 'text', moduleId: 'base.text', props: { text, tag: 'h1' } }),
    },
  })
  await saveDataRowDraft(db, MAIN_SCOPE, row.id, { slug: 'index', cells: pageToCells(page) })
}

/** The home page as a visitor gets it: a finished page from disk, or a render. */
async function visit(): Promise<string> {
  const res = await renderPublicResolution(db, new URL('https://web-jane.example.test/'), uploadsDir)
  if (res?.status !== 200) throw new Error('the home page is not served')
  return res.text()
}

beforeEach(async () => {
  configurePublicOrigins(['https://web-jane.example.test'])
  root = await mkdtemp(join(tmpdir(), 'manager-plugins-'))
  const databaseUrl = `sqlite:${join(root, 'data', 'cms.db')}`
  uploadsDir = join(root, 'uploads')
  await mkdir(uploadsDir, { recursive: true })
  const client = createDbClient(databaseUrl)
  await runMigrations(client.db, client.migrations)
  db = client.db
  await activateInstalledServerPlugins(db, uploadsDir) // as at server start
  runtime = {
    db,
    uploadsDir,
    databaseUrl,
    manager: {
      config: readManagerConfig({ INSTATIC_MANAGER_TOKEN: TOKEN }, uploadsDir, databaseUrl),
      knownMigrationIds: client.migrations.map((m) => m.id),
      requestRestart: () => undefined,
    },
  }
})

afterEach(async () => {
  await unloadPlugin(ID)
  resetPublicOrigins()
  await db.close()
  await rm(root, { recursive: true, force: true })
})

async function bootstrap(): Promise<void> {
  const body = { siteName: 'Jane', ownerEmail: 'owner@host.test', customerEmail: 'jane@example.com' }
  expect((await call('POST', '/bootstrap', JSON.stringify(body))).status).toBe(201)
  ownerId = (await findUserByEmail(db, 'owner@host.test'))?.id ?? ''
}

async function liveSite(): Promise<void> {
  await bootstrap()
  await setHome('Published words')
  await publishDraftSite(db, ownerId, uploadsDir)
}

describe('Manager API plugins', () => {
  it('installs, configures, updates, turns off and removes a plugin on the live pages', async () => {
    await liveSite()
    await setHome('Unfinished draft')
    expect(await visit()).not.toContain('badge:')

    const installed = await install(badge('1.0.0'))
    expect(installed.status).toBe(201)
    expect(await installed.json()).toEqual({
      plugin: { id: ID, name: 'Badge', version: '1.0.0', enabled: true, status: 'active', error: null },
    })
    // Live at once, and the customer's draft stays a draft.
    expect(await visit()).toContain('<!--badge:1.0.0:-->')
    expect(await visit()).toContain('Published words')
    expect(await visit()).not.toContain('Unfinished draft')

    const settings = await call('PUT', `/plugins/${ID}/settings`, JSON.stringify({ settings: { label: 'hi', key: 'sh-secret' } }))
    expect(settings.status).toBe(200)
    expect(await settings.text()).not.toContain('sh-secret')
    const stored = await call('GET', `/plugins/${ID}/settings`)
    expect(stored.status).toBe(200)
    expect((await stored.json()).settings).toEqual({ label: 'hi', key: '***' })
    expect(await visit()).toContain('<!--badge:1.0.0:hi-->')

    const updated = await install(badge('1.1.0'))
    expect(updated.status).toBe(200)
    expect(await visit()).toContain('<!--badge:1.1.0:hi-->')

    expect((await call('PATCH', `/plugins/${ID}`, JSON.stringify({ enabled: false }))).status).toBe(200)
    expect(await visit()).not.toContain('badge:')
    expect((await call('PATCH', `/plugins/${ID}`, JSON.stringify({ enabled: true }))).status).toBe(200)
    expect(await visit()).toContain('<!--badge:1.1.0:hi-->')

    const list = await call('GET', '/plugins')
    const listed = await list.text()
    expect(JSON.parse(listed).plugins).toHaveLength(1)
    expect(listed).not.toContain('sh-secret')
    expect(listed).not.toContain('"hi"')

    const removed = await call('DELETE', `/plugins/${ID}`)
    expect(removed.status).toBe(200)
    expect(await removed.json()).toEqual({ plugin: null })
    expect(await visit()).not.toContain('badge:')
    expect(await (await call('GET', '/plugins')).json()).toEqual({ plugins: [] })
  })

  it('refuses a ZIP that asks for more than the host approved', async () => {
    await bootstrap()
    const res = await install(badge('1.0.0', { permissions: ['cms.hooks', 'cms.storage'] }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('plugin-refused')
    expect(body.message).toContain('cms.storage')
    expect(await (await call('GET', '/plugins')).json()).toEqual({ plugins: [] })
  })

  it('reports a plugin that does not start, and keeps the old version when an update fails', async () => {
    await liveSite()
    const broken = await install(badge('1.0.0', { activate: "throw new Error('no start')" }))
    expect(broken.status).toBe(422)
    const body = await broken.json()
    expect(body.error).toBe('plugin-failed')
    expect(body.message).toContain('no start')

    // Sending it again, repaired, recovers.
    expect((await install(badge('1.0.1'))).status).toBe(200)
    const failedUpdate = await install(badge('1.2.0', { activate: "throw new Error('no start')" }))
    expect(failedUpdate.status).toBe(400)
    expect(await visit()).toContain('<!--badge:1.0.1:-->')
    expect((await install(badge('0.9.0'))).status).toBe(400)
  })

  it('answers unusable requests plainly', async () => {
    expect((await install(badge('1.0.0'))).status).toBe(409)
    await bootstrap()
    expect((await call('GET', '/plugins', undefined, 'wrong')).status).toBe(404)
    expect((await call('POST', '/plugins', 'not a form')).status).toBe(400)
    const form = new FormData()
    form.set('file', new File(['nope'], 'x.zip'))
    expect((await call('POST', '/plugins', form)).status).toBe(400)
    const noSettings = await call('GET', '/plugins/no.such/settings')
    expect(noSettings.status).toBe(404)
    expect((await noSettings.json()).error).toBe('unknown-plugin')
    const unknown = await call('DELETE', '/plugins/no.such')
    expect(unknown.status).toBe(404)
    expect((await unknown.json()).error).toBe('unknown-plugin')
    expect((await call('PUT', '/plugins/no.such', '{}')).status).toBe(404)
  })
})
