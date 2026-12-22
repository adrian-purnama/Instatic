/**
 * Deleting one data row with everything that hangs off it: the baked public
 * page, the render cache, the plugin event and the audit entry. Shared by the
 * HTTP route and the MCP row tool. Callers check the row's permission first.
 */
import type { DbClient } from '../../../db/client'
import { isMainScope, type BranchScope } from '../../../branches/scope'
import { emitContentEntryDeleted } from '../../../publish/contentEvents'
import { retractDataRowArtefacts } from '../../../publish/publishRow'
import { bumpPublishVersionSerialized } from '../../../publish/publishState'
import { createAuditEvent } from '../../../repositories/audit'
import { softDeleteDataRow } from '../../../repositories/data'
import type { DeletedRowSummary } from '@core/data/schemas'
import type { DataWriteActor } from './writeActor'

export async function deleteRow(
  db: DbClient,
  scope: BranchScope,
  rowId: string,
  actor: DataWriteActor & { uploadsDir: string | undefined },
): Promise<DeletedRowSummary | null> {
  const row = await softDeleteDataRow(db, scope, rowId, actor.userId)
  if (!row) return null
  const wasPublished = row.status === 'published'
  // Prune the baked public artefact — a deleted row must stop being served
  // by Layer A, which reads the disk slot with no DB awareness (ISS-039) —
  // along with the baked pages that list it through a loop over its table.
  // Only main is served: a branch row never had an artefact or a cached route.
  if (actor.uploadsDir && isMainScope(scope)) {
    await retractDataRowArtefacts(db, actor.uploadsDir, row, { wasPublished }).catch((err) => {
      console.error('[publish:row] failed to remove artefact for deleted row', rowId, err)
    })
  }
  // Layer B mirror of the artefact prune: a published row's route is
  // retracted, so the render cache must stop serving it.
  if (wasPublished && isMainScope(scope)) await bumpPublishVersionSerialized()
  await emitContentEntryDeleted(db, scope, rowId, { kind: 'user', userId: actor.userId })
  const { metadata, ...origin } = actor.audit
  await createAuditEvent(db, {
    actorUserId: actor.userId,
    action: 'data.row.delete',
    targetType: 'data_row',
    targetId: row.id,
    metadata: { tableId: row.tableId, slug: row.slug, ...metadata },
    ...origin,
  })
  return row
}
