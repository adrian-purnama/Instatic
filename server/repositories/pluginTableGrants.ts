/**
 * The content tables an owner let a plugin read: what the manifest's
 * `@owner-granted` contentAccess marker resolves against.
 *
 * Rows go with the plugin (foreign key), so an uninstall ends every grant and
 * a later install of the same id starts with none. `table_id` is the table's
 * logical id: a renamed table keeps its grant, and a new table that takes the
 * old one's slug never inherits it.
 */
import type { DbClient } from '../db/client'
import { nowIso } from '@core/utils/isoDate'

export async function listPluginTableGrants(db: DbClient, pluginId: string): Promise<string[]> {
  const { rows } = await db<{ table_id: string }>`
    select table_id from plugin_table_grants where plugin_id = ${pluginId} order by table_id
  `
  return rows.map((row) => row.table_id)
}

/** Make `tableIds` the whole set of tables the plugin may read. */
export async function replacePluginTableGrants(
  db: DbClient,
  pluginId: string,
  tableIds: readonly string[],
  grantedByUserId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx`delete from plugin_table_grants where plugin_id = ${pluginId}`
    for (const tableId of tableIds) {
      await tx`
        insert into plugin_table_grants (plugin_id, table_id, granted_by_user_id, granted_at)
        values (${pluginId}, ${tableId}, ${grantedByUserId}, ${nowIso()})
      `
    }
  })
}
