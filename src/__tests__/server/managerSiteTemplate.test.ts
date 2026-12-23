/**
 * Integration tests — using a site export on a hosted site through the
 * Manager API (`POST /site-templates`), straight on a new site and in a
 * branch of one that is live, through to merging and publishing it.
 *
 * Real handlers on real SQLite files in a temp directory.
 */
import '@modules/base'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pageToCells } from '@core/data/pageFromRow'
import { createDbClient, type DbClient } from '../../../server/db'
import { runMigrations } from '../../../server/db/runMigrations'
import { applyBranchMerge } from '../../../server/branches/merge'
import { MAIN_SCOPE } from '../../../server/branches/scope'
import { createSession } from '../../../server/auth/sessions'
import { createSessionToken, hashSessionToken, SESSION_COOKIE_NAME, sessionExpiry } from '../../../server/auth/tokens'
import { configurePublicOrigins, resetPublicOrigins } from '../../../server/auth/security'
import { handleExportRoute } from '../../../server/handlers/cms/export'
import { readManagerConfig } from '../../../server/manager/config'
import { tryServeManager } from '../../../server/manager/handler'
import { publishDraftSite } from '../../../server/publish/publishSite'
import { listBranches } from '../../../server/repositories/branches'
import { createDataRow, listDataRows, saveDataRowDraft, softDeleteDataRow } from '../../../server/repositories/data'
import { importDataRowRedirect } from '../../../server/repositories/data/publish'
import { importMediaAsset } from '../../../server/repositories/media'
import { importMediaFolder } from '../../../server/repositories/mediaFolders'
import { getPublishedPageBySlug } from '../../../server/repositories/publish'
import { getDraftSite, saveDraftSite } from '../../../server/repositories/site'
import { findUserByEmail } from '../../../server/repositories/users'
import type { ServerRuntime } from '../../../server/serverRuntime'
import { makeNode, makePage } from '../fixtures'

const TOKEN = 'manager-token-for-tests-0123456789abcdef'
const BASE = 'http://instance.test/_instatic/manager/v1'
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

interface Site {
  root: string
  uploadsDir: string
  db: DbClient
  ownerId: string
  runtime: ServerRuntime
}

let sites: Site[]

beforeEach(() => {
  sites = []
  configurePublicOrigins(['https://web-jane.example.test'])
})

afterEach(async () => {
  resetPublicOrigins()
  for (const site of sites) {
    await site.db.close()
    await rm(site.root, { recursive: true, force: true })
  }
})

async function post(site: Site, path: string, body: BodyInit): Promise<Response> {
  const url = new URL(`${BASE}${path}`)
  const req = new Request(url, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` }, body })
  const res = await tryServeManager(req, site.runtime, url, url.pathname)
  if (!res) throw new Error('manager route did not claim its namespace')
  return res
}

/** A site the way a host leaves it: bootstrapped, nobody has touched it. */
async function newSite(siteName: string): Promise<Site> {
  const root = await mkdtemp(join(tmpdir(), 'manager-template-'))
  const databaseUrl = `sqlite:${join(root, 'data', 'cms.db')}`
  const uploadsDir = join(root, 'uploads')
  await mkdir(uploadsDir, { recursive: true })
  const client = createDbClient(databaseUrl)
  await runMigrations(client.db, client.migrations)
  const site: Site = {
    root,
    uploadsDir,
    db: client.db,
    ownerId: '',
    runtime: {
      db: client.db,
      uploadsDir,
      databaseUrl,
      manager: {
        config: readManagerConfig({ INSTATIC_MANAGER_TOKEN: TOKEN }, uploadsDir, databaseUrl),
        knownMigrationIds: client.migrations.map((m) => m.id),
        requestRestart: () => undefined,
      },
    },
  }
  sites.push(site)
  const res = await post(site, '/bootstrap', JSON.stringify({ siteName, ownerEmail: 'owner@host.test', customerEmail: 'jane@example.com' }))
  expect(res.status).toBe(201)
  site.ownerId = (await findUserByEmail(site.db, 'owner@host.test'))?.id ?? ''
  return site
}

function textPage(id: string, title: string, slug: string, text: string) {
  return makePage({
    id,
    title,
    slug,
    rootNodeId: 'root',
    nodes: {
      root: makeNode({ id: 'root', moduleId: 'base.body', children: ['text'] }),
      text: makeNode({ id: 'text', moduleId: 'base.text', props: { text, tag: 'h1' } }),
    },
  })
}

async function addPage(site: Site, page: ReturnType<typeof textPage>): Promise<void> {
  await createDataRow(site.db, MAIN_SCOPE, { id: page.id, tableId: 'pages', slug: page.slug, cells: pageToCells(page) })
}

async function home(site: Site) {
  const row = (await listDataRows(site.db, MAIN_SCOPE, 'pages')).find((item) => item.slug === 'index')
  if (!row) throw new Error('no home page')
  return row
}

async function setHome(site: Site, text: string): Promise<void> {
  const row = await home(site)
  await saveDataRowDraft(site.db, MAIN_SCOPE, row.id, { slug: 'index', cells: pageToCells(textPage(row.id, 'Home', 'index', text)) })
}

/** A template: two published pages, a post, a picture in a folder. */
async function templateZip(): Promise<ArrayBuffer> {
  const site = await newSite('Kedai Template')
  await setHome(site, 'Template home')
  await addPage(site, textPage('tpl-menu', 'Menu', 'menu', 'Template menu'))
  await createDataRow(site.db, MAIN_SCOPE, { id: 'tpl-post', tableId: 'posts', slug: 'hello', cells: { title: 'Template post' } })
  await importMediaFolder(site.db, { id: 'tpl-folder', parentId: null, name: 'Template pictures', slug: 'template-pictures', sortOrder: 0 })
  await addPicture(site, 'tpl-pic', 'tpl-mug.png')
  await publishDraftSite(site.db, site.ownerId)

  const token = createSessionToken()
  await createSession(site.db, {
    idHash: await hashSessionToken(token),
    userId: site.ownerId,
    expiresAt: sessionExpiry(),
    ipAddress: null,
    userAgent: null,
    stepUpExpiresAt: new Date(Date.now() + 3_600_000),
  })
  const req = new Request('http://instance.test/admin/api/cms/export?includeMedia=1')
  req.headers.set('cookie', `${SESSION_COOKIE_NAME}=${token}`)
  const res = await handleExportRoute(req, site.db, MAIN_SCOPE, { uploadsDir: site.uploadsDir })
  expect(res?.status).toBe(200)
  return res!.arrayBuffer()
}

async function addPicture(site: Site, id: string, storagePath: string): Promise<void> {
  await writeFile(join(site.uploadsDir, storagePath), PIXEL)
  await importMediaAsset(site.db, {
    id, filename: storagePath, mimeType: 'image/png', sizeBytes: PIXEL.length, contentHash: null,
    storagePath, publicPath: `/uploads/${storagePath}`, altText: '', caption: '', title: '', tags: [],
    width: 1, height: 1, durationMs: null, dominantColor: null, blurHash: null, posterPath: null,
  })
}

function slugs(rows: ReadonlyArray<{ slug: string }>): string[] {
  return rows.map((row) => row.slug).sort()
}

async function liveText(site: Site, slug: string): Promise<unknown> {
  const page = (await getPublishedPageBySlug(site.db, slug))?.site.pages.find((item) => item.slug === slug)
  return page?.nodes.text?.props.text
}

describe('Manager API: a template straight on a new site', () => {
  it('puts its pages live at once under the site\'s own name', async () => {
    const zip = await templateZip()
    const site = await newSite('Jane Bakery')
    const res = await post(site, '/site-templates?applyId=apply-0001&target=main', zip)
    expect(await res.json()).toEqual({ target: 'main', branch: null })
    expect(res.status).toBe(200)

    expect(await liveText(site, 'index')).toBe('Template home')
    expect(await liveText(site, 'menu')).toBe('Template menu')
    expect((await getPublishedPageBySlug(site.db, 'index'))?.site.name).toBe('Jane Bakery')
    expect((await getDraftSite(site.db, MAIN_SCOPE))?.name).toBe('Jane Bakery')
    expect(existsSync(join(site.uploadsDir, 'tpl-mug.png'))).toBe(true)
    // The accounts are the site's own.
    expect(await findUserByEmail(site.db, 'jane@example.com')).not.toBeNull()
  })

  it('answers a repeated call without touching what the customer did since', async () => {
    const zip = await templateZip()
    const site = await newSite('Jane Bakery')
    await post(site, '/site-templates?applyId=apply-0001&target=main', zip)
    await setHome(site, 'Edited by Jane')
    const again = await post(site, '/site-templates?applyId=apply-0001&target=main', zip)
    expect(again.status).toBe(200)
    expect(JSON.stringify((await home(site)).cells)).toContain('Edited by Jane')
  })

  it('refuses a site somebody has worked on', async () => {
    const zip = await templateZip()
    const edited = await newSite('Jane Bakery')
    await setHome(edited, 'Edited by Jane')
    const res = await post(edited, '/site-templates?applyId=apply-0001&target=main', zip)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('site-in-use')
    expect(JSON.stringify((await home(edited)).cells)).toContain('Edited by Jane')
  })

  it('refuses a bad request, a file that is no export and a missing token', async () => {
    const site = await newSite('Jane Bakery')
    expect((await post(site, '/site-templates?target=main', 'x')).status).toBe(400)
    expect((await post(site, '/site-templates?applyId=apply-0001&target=other', 'x')).status).toBe(400)
    expect((await post(site, '/site-templates?applyId=apply-0001&target=branch', 'x')).status).toBe(400)
    const bad = await post(site, '/site-templates?applyId=apply-0001&target=main', 'not a zip at all, just some text')
    expect(bad.status).toBe(400)
    expect((await bad.json()).error).toBe('bad-template')
    // Still a new site, so the right file works afterwards.
    expect((await post(site, '/site-templates?applyId=apply-0002&target=main', await templateZip())).status).toBe(200)

    const url = new URL(`${BASE}/site-templates?applyId=apply-0003&target=main`)
    const anonymous = await tryServeManager(new Request(url, { method: 'POST', body: 'x' }), site.runtime, url, url.pathname)
    expect(anonymous?.status).toBe(404)
  })
})

describe('Manager API: a template in a branch', () => {
  async function liveSite(): Promise<Site> {
    const site = await newSite('Jane Bakery')
    await setHome(site, 'Jane home')
    await addPage(site, textPage('jane-about', 'About', 'about', 'About Jane'))
    await createDataRow(site.db, MAIN_SCOPE, { id: 'jane-post', tableId: 'posts', slug: 'opening', cells: { title: 'We are open' } })
    await importMediaFolder(site.db, { id: 'jane-folder', parentId: null, name: 'Jane pictures', slug: 'jane-pictures', sortOrder: 0 })
    await addPicture(site, 'jane-pic', 'jane-bread.png')
    await importDataRowRedirect(site.db, { id: 'jane-redirect', tableId: 'posts', fromRouteBase: '/posts', fromSlug: 'old', targetRowId: 'jane-post' })
    await publishDraftSite(site.db, site.ownerId)
    return site
  }

  it('leaves the live site, its drafts, pictures, folders and redirects alone', async () => {
    const zip = await templateZip()
    const site = await liveSite()
    const res = await post(site, '/site-templates?applyId=apply-0001&target=branch&name=Kedai%20Blirik', zip)
    expect(await res.json()).toEqual({ target: 'branch', branch: { id: 'kedai-blirik', name: 'Kedai Blirik' } })

    expect(await liveText(site, 'index')).toBe('Jane home')
    expect(slugs(await listDataRows(site.db, MAIN_SCOPE, 'pages'))).toEqual(['about', 'index'])
    expect(slugs(await listDataRows(site.db, { branchId: 'kedai-blirik' }, 'pages'))).toEqual(['index', 'menu'])
    expect((await getDraftSite(site.db, { branchId: 'kedai-blirik' }))?.name).toBe('Jane Bakery')

    expect(existsSync(join(site.uploadsDir, 'jane-bread.png'))).toBe(true)
    expect(existsSync(join(site.uploadsDir, 'tpl-mug.png'))).toBe(true)
    const folders = await site.db<{ id: string }>`select id from media_folders`
    expect(folders.rows.map((row) => row.id)).toEqual(['jane-folder'])
    const redirects = await site.db<{ id: string }>`select id from data_row_redirects`
    expect(redirects.rows.map((row) => row.id)).toEqual(['jane-redirect'])
  })

  it('gives every use its own branch, and a repeated call the same one', async () => {
    const zip = await templateZip()
    const site = await liveSite()
    await post(site, '/site-templates?applyId=apply-0001&target=branch&name=Kedai', zip)
    const repeated = await post(site, '/site-templates?applyId=apply-0001&target=branch&name=Kedai', zip)
    expect((await repeated.json()).branch.id).toBe('kedai')
    const second = await post(site, '/site-templates?applyId=apply-0002&target=branch&name=Kedai', zip)
    expect((await second.json()).branch.id).toBe('kedai-2')
    expect((await listBranches(site.db)).map((branch) => branch.id).sort()).toEqual(['kedai', 'kedai-2', 'main'])
  })

  it('leaves no branch behind when the file cannot be imported', async () => {
    const zip = await templateZip()
    const site = await liveSite()
    // Cut off after the manifest: the picture is missing.
    const cut = zip.slice(0, zip.byteLength - 600)
    const res = await post(site, '/site-templates?applyId=apply-0001&target=branch&name=Kedai', cut)
    expect(res.status).toBe(400)
    expect((await listBranches(site.db)).map((branch) => branch.id)).toEqual(['main'])
  })

  it('merging replaces the site\'s pages and posts, live only after publishing', async () => {
    const zip = await templateZip()
    const site = await liveSite()
    await post(site, '/site-templates?applyId=apply-0001&target=branch&name=Kedai', zip)
    await applyBranchMerge(site.db, { branchId: 'kedai', direction: 'merge', resolutions: {}, actorUserId: site.ownerId, uploadsDir: site.uploadsDir })

    const pages = await listDataRows(site.db, MAIN_SCOPE, 'pages')
    expect(slugs(pages)).toEqual(['index', 'menu'])
    expect(slugs(await listDataRows(site.db, MAIN_SCOPE, 'posts'))).toEqual(['hello'])
    // The home page stays up, unchanged, until they publish. A page the
    // template does not have is gone at once.
    expect(await liveText(site, 'index')).toBe('Jane home')
    expect(await liveText(site, 'menu')).toBeUndefined()
    expect(await getPublishedPageBySlug(site.db, 'about')).toBeNull()

    await publishDraftSite(site.db, site.ownerId)
    expect(await liveText(site, 'index')).toBe('Template home')
    expect(await liveText(site, 'menu')).toBe('Template menu')
    expect(await getPublishedPageBySlug(site.db, 'about')).toBeNull()
  })

  it('works on a site that already uses the same template, with a page renamed and one deleted', async () => {
    const zip = await templateZip()
    const site = await newSite('Jane Bakery')
    await post(site, '/site-templates?applyId=apply-0001&target=main', zip)
    // Jane's own page now sits at an address of the template, and the
    // template's page of that address moved.
    const menu = (await listDataRows(site.db, MAIN_SCOPE, 'pages')).find((row) => row.slug === 'menu')!
    await saveDataRowDraft(site.db, MAIN_SCOPE, menu.id, { slug: 'old-menu', cells: pageToCells(textPage(menu.id, 'Old', 'old-menu', 'Old menu')) })
    await addPage(site, textPage('jane-menu', 'Menu', 'menu', 'Jane menu'))
    await softDeleteDataRow(site.db, MAIN_SCOPE, 'tpl-post', site.ownerId)

    const res = await post(site, '/site-templates?applyId=apply-0002&target=branch&name=Again', zip)
    expect(res.status).toBe(200)
    await applyBranchMerge(site.db, { branchId: 'again', direction: 'merge', resolutions: {}, actorUserId: site.ownerId, uploadsDir: site.uploadsDir })
    await publishDraftSite(site.db, site.ownerId)
    expect(slugs(await listDataRows(site.db, MAIN_SCOPE, 'pages'))).toEqual(['index', 'menu'])
    expect(await liveText(site, 'menu')).toBe('Template menu')
    expect(slugs(await listDataRows(site.db, MAIN_SCOPE, 'posts'))).toEqual(['hello'])
  })
})
