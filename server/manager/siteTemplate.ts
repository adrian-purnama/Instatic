/**
 * Using a ready-made site (a site export ZIP) on a hosted site, through the
 * Manager API:
 *
 *   POST /_instatic/manager/v1/site-templates?applyId=<id>&target=main
 *   POST /_instatic/manager/v1/site-templates?applyId=<id>&target=branch&name=<branch name>
 *
 * - `main` replaces the starter content of a site nobody has worked on yet
 *   and puts the template's published pages live. Refused once the site has
 *   content of its own, so a customer's work can never be wiped.
 * - `branch` makes a new branch holding the template. The live site does not
 *   change; the customer previews the branch and merges it when they want.
 *
 * The site keeps its own name either way. `applyId` names one use of a
 * template: a host that got no answer repeats the call with the same id, and
 * a use that already finished answers with its first result.
 */
import { slugifyBranchName, BRANCH_NAME_MAX_LENGTH } from '@core/branches'
import { SiteBundleArchiveManifestSchema, type SiteBundleArchiveManifest } from '@core/data/bundleArchive'
import { isRecord } from '@core/utils/isRecord'
import { parseValue } from '@core/utils/typeboxHelpers'
import { nanoid } from 'nanoid'
import { ZipBodyReader } from '../archive/zipBodyReader'
import { deleteBranch } from '../branches/deleteBranch'
import { forkBranch } from '../branches/fork'
import { MAIN_SCOPE } from '../branches/scope'
import type { CollabRelay } from '../collab/relay'
import type { DbClient } from '../db/client'
import { applyImportArchive, ImportArchiveError, readArchiveManifest } from '../handlers/cms/importArchive'
import { requestAuditContext } from '../handlers/cms/shared'
import { runPublishFlush } from '../publish/publishFlush'
import { createAuditEvent } from '../repositories/audit'
import { branchExists } from '../repositories/branches'
import { listDataRows } from '../repositories/data'
import { getDraftSite } from '../repositories/site'

const APPLY_ID = /^[A-Za-z0-9_-]{8,64}$/
const ACTION = 'site.template.apply'

export type SiteTemplateTarget = 'main' | 'branch'

export interface AppliedSiteTemplate {
  target: SiteTemplateTarget
  /** The branch it was put in; null for `main`. */
  branch: { id: string; name: string } | null
}

export class SiteTemplateError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.name = 'SiteTemplateError'
    this.status = status
    this.code = code
  }
}

interface SiteTemplateRequest {
  applyId: string
  target: SiteTemplateTarget
  name: string
}

export function parseSiteTemplateRequest(params: URLSearchParams): SiteTemplateRequest {
  const applyId = params.get('applyId') ?? ''
  const target = params.get('target')
  const name = (params.get('name') ?? '').trim().replace(/\s+/g, ' ').slice(0, BRANCH_NAME_MAX_LENGTH).trim()
  if (!APPLY_ID.test(applyId)) throw new SiteTemplateError(400, 'bad-request', 'applyId is missing or invalid.')
  if (target !== 'main' && target !== 'branch') throw new SiteTemplateError(400, 'bad-request', 'target must be main or branch.')
  if (target === 'branch' && !name) throw new SiteTemplateError(400, 'bad-request', 'A branch needs a name.')
  return { applyId, target, name }
}

type Progress = { done: false } | { done: true; result: AppliedSiteTemplate }

/** How far an earlier call with this id got; null when there was none. */
async function earlierUse(db: DbClient, applyId: string): Promise<Progress | null> {
  const { rows } = await db<{ metadata_json: unknown }>`
    select metadata_json from audit_events
    where action = ${ACTION} and target_id = ${applyId}
  `
  if (rows.length === 0) return null
  for (const row of rows) {
    const raw = row.metadata_json
    const metadata: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!isRecord(metadata) || metadata.finished !== true) continue
    const { branchId, branchName } = metadata
    return {
      done: true,
      result: typeof branchId === 'string' && typeof branchName === 'string'
        ? { target: 'branch', branch: { id: branchId, name: branchName } }
        : { target: 'main', branch: null },
    }
  }
  return { done: false }
}

async function record(db: DbClient, req: Request, applyId: string, result: AppliedSiteTemplate, finished: boolean): Promise<void> {
  await createAuditEvent(db, {
    actorUserId: null,
    action: ACTION,
    targetType: 'site_template',
    targetId: applyId,
    metadata: {
      target: result.target,
      finished,
      ...(result.branch ? { branchId: result.branch.id, branchName: result.branch.name } : {}),
      source: 'manager',
    },
    ...requestAuditContext(req),
  })
}

/**
 * Whether main still holds only what bootstrap seeded: one page with
 * nothing on it, never published.
 */
export async function siteIsUntouched(db: DbClient): Promise<boolean> {
  // Edits still in an open editor's debounce window count as work.
  await runPublishFlush()
  const { rows } = await db<{ table_id: string; cells_json: unknown; versions: number }>`
    select table_id, cells_json,
      (select count(*) from data_row_versions v where v.row_id = data_rows.id) as versions
    from data_rows
    where branch_id = ${MAIN_SCOPE.branchId}
    limit 2
  `
  if (rows.length === 0) return true
  const [row] = rows
  if (rows.length > 1 || !row || row.table_id !== 'pages' || Number(row.versions) > 0) return false
  const cells: unknown = typeof row.cells_json === 'string' ? JSON.parse(row.cells_json) : row.cells_json
  const body = isRecord(cells) ? cells.body : null
  const nodes = isRecord(body) ? body.nodes : null
  return isRecord(nodes) && Object.keys(nodes).length <= 1
}

/** The template under the site's own name. */
function named(manifest: SiteBundleArchiveManifest, name: string): SiteBundleArchiveManifest {
  return {
    ...manifest,
    ...(manifest.site ? { site: { ...manifest.site, name } } : {}),
    ...(manifest.publication
      ? {
          publication: {
            ...manifest.publication,
            snapshots: manifest.publication.snapshots.map((snapshot) => ({ ...snapshot, site: { ...snapshot.site, name } })),
          },
        }
      : {}),
  }
}

/**
 * What a branch may take. Media folders and redirects belong to every
 * branch and the live site at once, and importing them replaces them all;
 * published versions exist on main only.
 */
function forBranch(manifest: SiteBundleArchiveManifest): SiteBundleArchiveManifest {
  const { publication: _publication, redirects: _redirects, mediaFolders: _folders, ...rest } = manifest
  return rest
}

/**
 * Give each template page at an address the site already uses (the home
 * page, always) the id of the site's own page there. Merging then changes
 * that page instead of deleting it and creating another, so the live page
 * stays up until the customer publishes.
 */
async function takingOverPages(db: DbClient, manifest: SiteBundleArchiveManifest): Promise<SiteBundleArchiveManifest> {
  const current = new Map((await listDataRows(db, MAIN_SCOPE, 'pages')).map((row) => [row.slug, row.id]))
  const pages = manifest.rows.filter((row) => row.tableId === 'pages')
  const newIds = new Map<string, string>()
  for (const page of pages) {
    const id = current.get(page.slug)
    if (id && id !== page.id) newIds.set(page.id, id)
  }
  if (newIds.size === 0) return manifest
  // Another page of the template may hold an id just given away.
  const given = new Set(newIds.values())
  for (const row of manifest.rows) {
    if (given.has(row.id) && !newIds.has(row.id)) newIds.set(row.id, nanoid())
  }
  // Links and references hold ids as whole strings, anywhere in the content.
  const swap = (value: unknown): unknown => {
    if (typeof value === 'string') return newIds.get(value) ?? value
    if (Array.isArray(value)) return value.map(swap)
    if (!isRecord(value)) return value
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, swap(inner)]))
  }
  const { rows, site, attachments, ...rest } = manifest
  return parseValue(SiteBundleArchiveManifestSchema, {
    ...rest,
    rows: swap(rows),
    ...(site ? { site: swap(site) } : {}),
    ...(attachments ? { attachments } : {}),
  })
}

async function freeBranchId(db: DbClient, name: string): Promise<string> {
  const base = slugifyBranchName(name).slice(0, 58).replace(/[-.]+$/g, '') || 'template'
  for (let n = 1; ; n += 1) {
    const id = n === 1 ? base : `${base}-${n}`
    if (id !== MAIN_SCOPE.branchId && !(await branchExists(db, id))) return id
  }
}

export interface ApplySiteTemplateOptions {
  uploadsDir: string
  collabRelay?: CollabRelay
}

export async function applySiteTemplate(
  db: DbClient,
  req: Request,
  input: SiteTemplateRequest,
  options: ApplySiteTemplateOptions,
): Promise<AppliedSiteTemplate> {
  const earlier = await earlierUse(db, input.applyId)
  if (earlier?.done) return earlier.result
  const site = await getDraftSite(db, MAIN_SCOPE)
  if (!site) throw new SiteTemplateError(409, 'needs-bootstrap', 'This site has not been bootstrapped yet.')
  // An earlier try that stopped halfway is finished by this one.
  if (input.target === 'main' && !earlier && !(await siteIsUntouched(db))) {
    throw new SiteTemplateError(409, 'site-in-use', 'This site already has content. Use the template in a branch.')
  }
  if (!req.body) throw new SiteTemplateError(400, 'bad-request', 'The request body must be the site export ZIP.')

  const reader = new ZipBodyReader(req.body.getReader())
  try {
    const manifest = await readArchiveManifest(reader).catch((err: unknown) => {
      throw new SiteTemplateError(400, 'bad-template', err instanceof Error ? err.message : 'Not a site export.')
    })
    if (!manifest.site) throw new SiteTemplateError(400, 'bad-template', 'The export leaves out the site\'s design.')
    const template = named(manifest, site.name)
    if (input.target === 'main') {
      const result: AppliedSiteTemplate = { target: 'main', branch: null }
      if (!earlier) await record(db, req, input.applyId, result, false)
      await applyImportArchive(db, MAIN_SCOPE, {
        reader,
        manifest,
        selectedManifest: template,
        strategy: 'replace',
        mayChangePageStructure: true,
        uploadsDir: options.uploadsDir,
      })
      await record(db, req, input.applyId, result, true)
      return result
    }
    return await applyToNewBranch(db, req, input, options, reader, manifest, await takingOverPages(db, forBranch(template)))
  } catch (err) {
    if (err instanceof ImportArchiveError) throw new SiteTemplateError(400, 'bad-template', err.message)
    throw err
  } finally {
    reader.release()
  }
}

async function applyToNewBranch(
  db: DbClient,
  req: Request,
  input: SiteTemplateRequest,
  options: ApplySiteTemplateOptions,
  reader: ZipBodyReader,
  manifest: SiteBundleArchiveManifest,
  template: SiteBundleArchiveManifest,
): Promise<AppliedSiteTemplate> {
  const id = await freeBranchId(db, input.name)
  const branch = await forkBranch(db, { id, name: input.name, fromBranchId: MAIN_SCOPE.branchId, createdByUserId: null })
  await options.collabRelay?.rememberBranch(id)
  try {
    await applyImportArchive(db, { branchId: id }, {
      reader,
      manifest,
      selectedManifest: template,
      strategy: 'replace',
      mayChangePageStructure: true,
      uploadsDir: options.uploadsDir,
    })
  } catch (err) {
    // A branch holding a plain copy of the site would only confuse.
    await deleteBranch(db, id, options.collabRelay ?? null)
    throw err
  }
  const result: AppliedSiteTemplate = { target: 'branch', branch: { id, name: branch.name } }
  await record(db, req, input.applyId, result, true)
  return result
}
