/**
 * The tables an owner picks for a plugin (`@owner-granted`), through the real
 * endpoint and one real plugin worker: what the plugin sees before, after a
 * grant, after it is taken back, and when it is loaded again.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parsePluginManifest } from '@core/plugins/manifest'
import type { PluginManifest } from '@core/plugin-sdk'
import { MAIN_SCOPE } from '../../../server/branches/scope'
import { dispatchApiCall } from '../../../server/plugins/host/apiDispatch'
import { hostPlugins, setPluginHostContext } from '../../../server/plugins/host/registry'
import { loadPluginInWorker, runLifecycleInWorker, runRouteInWorker } from '../../../server/plugins/host/rpc'
import { resetPluginWorker, setApiCallDispatcher } from '../../../server/plugins/host/workerPool'
import { createDataTable } from '../../../server/repositories/data'
import { deletePlugin, installPlugin } from '../../../server/repositories/plugins'
import { listPluginTableGrants } from '../../../server/repositories/pluginTableGrants'
import { createCapabilityTestHarness, type CapabilityTestHarness } from '../helpers/capabilityHarness'

const SHOP = 'acme.shop'
const PLAIN = 'acme.plain'
const PERMISSIONS = ['cms.routes', 'cms.routes.public', 'cms.content.read']
const SOURCE = `
;(function () {
  const __plugin_exports = (globalThis.__plugin_exports = {});
  __plugin_exports.activate = async function activate(api) {
    api.cms.routes.public.get('/tables', async function () {
      return (await api.cms.content.tables.list()).map(function (table) { return table.slug; });
    });
  };
})();
`

let harness: CapabilityTestHarness
let owner = ''
let dir = ''
let manifest: PluginManifest

const manifestOf = (id: string, table: string) => ({
  ...parsePluginManifest({
    id, name: 'Shop', version: '1.0.0', apiVersion: 1, permissions: PERMISSIONS, contentAccess: [{ table, modes: ['read'] }],
  }),
  grantedPermissions: PERMISSIONS,
}) as PluginManifest

async function load() {
  const loaded = await loadPluginInWorker({ manifest, entryFileUrl: join(dir, 'index.js'), assetRootPath: dir, settings: {} })
  if (!loaded.ok) throw new Error(loaded.error ?? 'load failed')
  await runLifecycleInWorker(SHOP, 'activate')
}

async function visible(): Promise<string[]> {
  const res = await runRouteInWorker({
    pluginId: SHOP, method: 'GET', path: '/tables',
    request: new Request(`https://site.example/_instatic/plugins/${SHOP}/tables`), user: null, member: null, app: null,
  })
  return (await res.json()) as string[]
}

const path = (id = SHOP) => `/admin/api/cms/plugins/${id}/table-grants`
const put = (tableIds: string[], cookie = owner, id = SHOP) => harness.cms(path(id), { method: 'PUT', cookie, json: { tableIds } })

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'instatic-table-grants-'))
  harness = await createCapabilityTestHarness({ uploadsDir: dir })
  owner = await harness.setupOwner()
  for (const [id, slug] of [['t_courses', 'courses'], ['t_customers', 'customers']] as const) {
    await createDataTable(harness.db, MAIN_SCOPE, {
      id, name: slug, slug, kind: 'postType', routeBase: `/${slug}`, singularLabel: slug, pluralLabel: slug,
    })
  }
  manifest = manifestOf(SHOP, '@owner-granted')
  await writeFile(join(dir, 'index.js'), SOURCE)
  await installPlugin(harness.db, manifest)
  await installPlugin(harness.db, manifestOf(PLAIN, 'courses'))
  setPluginHostContext({ db: harness.db, uploadsDir: dir })
  setApiCallDispatcher(dispatchApiCall)
  await load()
})

afterAll(async () => {
  await resetPluginWorker()
  hostPlugins.delete(SHOP)
  await harness.cleanup()
  await rm(dir, { recursive: true, force: true })
})

describe('giving a plugin a table', () => {
  it('starts with none, and offers ordinary tables only', async () => {
    expect(await visible()).toEqual([])
    const { tables } = (await (await harness.cms(path(), { cookie: owner })).json()) as { tables: { slug: string; granted: boolean }[] }
    expect(tables.map(({ slug, granted }) => [slug, granted])).toEqual([['courses', false], ['customers', false]])
  })

  it('reaches the running plugin at once, survives a reload, and can be taken back', async () => {
    expect((await put(['t_courses'])).status).toBe(200)
    expect(await visible()).toEqual(['courses'])
    await load()
    expect(await visible()).toEqual(['courses'])
    expect((await put([])).status).toBe(200)
    expect(await visible()).toEqual([])
  })

  it('refuses system and unknown tables, and a plugin that asks for none', async () => {
    for (const id of ['pages', 'posts', 'nope']) expect((await put([id])).status).toBe(400)
    expect((await put(['t_courses'], owner, PLAIN)).status).toBe(400)
    expect(await visible()).toEqual([])
  })

  it('needs both capabilities, and a recent password to change', async () => {
    const member = (slug: string, capabilities: Parameters<typeof harness.createRoleUser>[0]['capabilities']) =>
      harness.createRoleUser({ name: slug, slug, capabilities })
    const configurer = await member('configurer', ['plugins.configure'])
    const reader = await member('reader', ['plugins.read', 'data.custom.tables.read'])
    const both = await member('both', ['plugins.configure', 'data.custom.tables.read'])
    expect((await harness.cms(path(), { cookie: configurer.cookie })).status).toBe(403)
    expect((await harness.cms(path(), { cookie: reader.cookie })).status).toBe(403)
    expect((await harness.cms(path(), { cookie: both.cookie })).status).toBe(200)
    expect((await put(['t_courses'], both.cookie)).status).not.toBe(200)
    expect((await put([], await harness.stepUp(both.cookie))).status).toBe(200)
  })

  it('ends when the plugin is removed', async () => {
    await put(['t_customers'])
    await deletePlugin(harness.db, SHOP)
    expect(await listPluginTableGrants(harness.db, SHOP)).toEqual([])
  })
})
