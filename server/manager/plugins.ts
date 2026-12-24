/**
 * Installing and controlling plugins on a hosted site, through the Manager
 * API:
 *
 *   GET    /plugins                 what is installed, without settings
 *   POST   /plugins                 install or update from a plugin ZIP
 *   PATCH  /plugins/:id             turn on or off
 *   GET    /plugins/:id/settings    the settings and what each one is; a secret reads '***'
 *   PUT    /plugins/:id/settings    replace the settings
 *   DELETE /plugins/:id             remove, with its data (`?force=true` skips its hooks)
 *
 * The work is done by the admin's own plugin handlers, acting as the site's
 * Owner: the same checks, lifecycle, rollback and audit events. The manager
 * token already grants full control of the instance, so this adds no
 * privilege. It exists because a hosted customer's role has no
 * `plugins.install`, on purpose.
 *
 * A change here reaches the live pages at once. The admin leaves finished
 * pages as they are until the next publish, which a host must not trigger: it
 * would put the customer's unfinished drafts live. Dropping the finished
 * pages instead makes each one render again from what is already published.
 */
import type { CollabRelay } from '../collab/relay'
import type { DbClient } from '../db/client'
import { handlePackageInstall } from '../handlers/cms/plugins/install'
import { pluginsPayload } from '../handlers/cms/plugins/shared'
import { handlePluginSettings } from '../handlers/cms/plugins/settings'
import { handlePluginItem } from '../handlers/cms/plugins/state'
import { jsonResponse, readBytesWithLimit } from '../http'
import { routeVisibilityChanged } from '../publish/tableAccess'
import { findUserById, type AuthUser } from '../repositories/users'
import { exclusive } from './lock'
import { findOwnerUserId } from './loginLinks'

const MAX_PACKAGE_BYTES = 64 * 1024 * 1024
const MAX_BODY_BYTES = 256 * 1024

export interface ManagerPluginsContext {
  req: Request
  db: DbClient
  uploadsDir: string
  databaseUrl: string
  collabRelay?: CollabRelay
}

function refusal(status: number, error: string, message: string): Response {
  return jsonResponse({ error, message }, { status })
}

/** What a host needs to know. Settings stay out: they can hold customer data. */
async function installedPlugins(db: DbClient) {
  return (await pluginsPayload(db)).plugins.map((plugin) => ({
    id: plugin.id,
    name: plugin.name,
    version: plugin.version,
    enabled: plugin.enabled,
    status: plugin.lifecycleStatus,
    error: plugin.lastError ?? null,
  }))
}

/** The request again, with a body known to be within `maxBytes`. */
async function withLimitedBody(req: Request, maxBytes: number): Promise<Request> {
  const body = await readBytesWithLimit(req, maxBytes)
  const headers = new Headers(req.headers)
  headers.delete('content-length')
  return new Request(req.url, { method: req.method, headers, body: body.byteLength > 0 ? body : undefined })
}

/** The admin handlers answer `{ error: <sentence> }`; the Manager API adds a code. */
async function refusedByHandler(res: Response): Promise<Response> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null
  const message = typeof body?.error === 'string' ? body.error : 'The plugin operation failed.'
  return refusal(res.status, res.status === 404 ? 'unknown-plugin' : 'plugin-refused', message)
}

function noOwner(): Response {
  return refusal(409, 'needs-bootstrap', 'This site has no owner account yet.')
}

type PluginAction = (owner: AuthUser) => Promise<Response>

/**
 * Run one change as the Owner, refresh the pages, and answer with the plugin
 * as it is now (null once removed). A plugin whose own code failed is
 * installed but not running: the handlers call that a success, a host must
 * not.
 */
async function change(ctx: ManagerPluginsContext, pluginId: string | null, action: PluginAction): Promise<Response> {
  const ownerId = await findOwnerUserId(ctx.db)
  const owner = ownerId ? await findUserById(ctx.db, ownerId) : null
  if (!owner) return noOwner()

  const res = await action(owner)
  // Also after a refusal: a failed hook or a rollback changes what is running.
  await routeVisibilityChanged(ctx.uploadsDir)
  if (!res.ok) return refusedByHandler(res)

  const answered = (await res.json()) as { plugin?: { id?: string } }
  const id = pluginId ?? answered.plugin?.id
  const plugin = (await installedPlugins(ctx.db)).find((item) => item.id === id) ?? null
  if (plugin?.status === 'error') {
    return jsonResponse(
      { error: 'plugin-failed', message: plugin.error ?? 'The plugin did not start.', plugin },
      { status: 422 },
    )
  }
  return jsonResponse({ plugin }, { status: res.status })
}

/** `rest` is the path after `/plugins`. Null when no route matches. */
export async function handleManagerPlugins(ctx: ManagerPluginsContext, rest: string[]): Promise<Response | null> {
  const { db, req } = ctx
  const { method } = req
  const [id, sub] = rest
  const options = { uploadsDir: ctx.uploadsDir, databaseUrl: ctx.databaseUrl, collabRelay: ctx.collabRelay }

  if (rest.length === 0 && method === 'GET') return jsonResponse({ plugins: await installedPlugins(db) })
  if (id && sub === 'settings' && rest.length === 2 && method === 'GET') {
    const ownerId = await findOwnerUserId(db)
    const owner = ownerId ? await findUserById(db, ownerId) : null
    if (!owner) return noOwner()
    const res = await handlePluginSettings(req, db, owner, id)
    return res.ok ? res : refusedByHandler(res)
  }

  let run: (() => Promise<Response>) | null = null
  if (rest.length === 0 && method === 'POST') {
    if (!req.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data')) {
      return refusal(400, 'bad-request', 'Send the plugin ZIP as multipart form data.')
    }
    run = async () => {
      const limited = await withLimitedBody(req, MAX_PACKAGE_BYTES)
      return change(ctx, null, async (owner) => {
        try {
          return await handlePackageInstall(limited, db, options, owner)
        } catch (err) {
          // The form itself could not be read.
          if (err instanceof TypeError) return jsonResponse({ error: 'Invalid form data' }, { status: 400 })
          throw err
        }
      })
    }
  } else if (id && rest.length === 1 && (method === 'PATCH' || method === 'DELETE')) {
    run = async () => {
      const limited = await withLimitedBody(req, MAX_BODY_BYTES)
      return change(ctx, id, (owner) => handlePluginItem(limited, db, options, owner, id))
    }
  } else if (id && sub === 'settings' && rest.length === 2 && method === 'PUT') {
    run = async () => {
      const limited = await withLimitedBody(req, MAX_BODY_BYTES)
      return change(ctx, id, (owner) => handlePluginSettings(limited, db, owner, id))
    }
  }
  if (!run) return null
  return exclusive(run) ?? refusal(409, 'busy', 'Another manager operation is in progress.')
}
