/**
 * Which content tables the owner lets a plugin read.
 *
 *   GET /admin/api/cms/plugins/:id/table-grants — the tables that can be
 *       granted, each with whether it is.
 *   PUT /admin/api/cms/plugins/:id/table-grants — replace the grants. Applies
 *       to the running plugin at once.
 *
 * Only for a plugin whose manifest declares the `@owner-granted` contentAccess
 * marker. The grant is read-only (the manifest parser allows no other mode)
 * and never covers a system table. Handing a plugin a table is handing it what
 * the person can read, so both methods also need `data.custom.tables.read`.
 */
import { OWNER_GRANTED_TABLES_MARKER } from '@core/plugin-sdk'
import type { DataTable } from '@core/data/schemas'
import { Type } from '@core/utils/typeboxHelpers'
import { canReadTable } from '../../../auth/dataAccess'
import { MAIN_SCOPE } from '../../../branches/scope'
import type { DbClient } from '../../../db/client'
import { badRequest, jsonResponse, methodNotAllowed, readValidatedBody } from '../../../http'
import { hostPlugins } from '../../../plugins/host/registry'
import { createAuditEvent } from '../../../repositories/audit'
import { listDataTables } from '../../../repositories/data'
import { getInstalledPlugin } from '../../../repositories/plugins'
import { listPluginTableGrants, replacePluginTableGrants } from '../../../repositories/pluginTableGrants'
import type { AuthUser } from '../../../repositories/users'
import { requestAuditContext } from '../shared'
import { pluginNotFound } from './shared'

export const PluginTableGrantsBodySchema = Type.Object({
  tableIds: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 50, uniqueItems: true }),
})

function grantsResponse(tables: readonly DataTable[], granted: ReadonlySet<string>): Response {
  return jsonResponse({
    tables: tables.map(({ id, slug, name }) => ({ id, slug, name, granted: granted.has(id) })),
  })
}

export async function handlePluginTableGrants(
  req: Request,
  db: DbClient,
  user: AuthUser,
  pluginId: string,
): Promise<Response> {
  if (!canReadTable(user, { system: false })) {
    return jsonResponse({ error: 'You may not read the tables a plugin could be given.' }, { status: 403 })
  }
  const result = await getInstalledPlugin(db, pluginId)
  if (result?.kind !== 'ok') return pluginNotFound()
  const declares = result.plugin.manifest.contentAccess?.some((entry) => entry.table === OWNER_GRANTED_TABLES_MARKER)
  if (!declares) return badRequest(`Plugin "${pluginId}" does not ask for a table`)

  const tables = (await listDataTables(db, MAIN_SCOPE)).filter((table) => !table.system)
  if (req.method === 'GET') return grantsResponse(tables, new Set(await listPluginTableGrants(db, pluginId)))
  if (req.method !== 'PUT') return methodNotAllowed()

  const body = await readValidatedBody(req, PluginTableGrantsBodySchema)
  if (!body) return badRequest('Invalid request body')
  if (!body.tableIds.every((id) => tables.some((table) => table.id === id))) {
    return badRequest('One of these tables does not exist, or cannot be given to a plugin')
  }
  await replacePluginTableGrants(db, pluginId, body.tableIds, user.id)
  const granted = new Set(body.tableIds)
  const running = hostPlugins.get(pluginId)
  if (running) running.grantedTableIds = granted
  await createAuditEvent(db, {
    actorUserId: user.id,
    action: 'plugin.settings.update',
    targetType: 'plugin',
    targetId: pluginId,
    metadata: { pluginId, grantedTables: tables.filter((table) => granted.has(table.id)).map((table) => table.slug) },
    ...requestAuditContext(req),
  })
  return grantsResponse(tables, granted)
}
