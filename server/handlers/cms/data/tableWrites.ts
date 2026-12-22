/**
 * Creating a custom table and adding fields to one, with the audit entry each
 * leaves. Shared by the HTTP route and the MCP table tools. Callers decide
 * first whether the actor may do it.
 */
import type { DbClient } from '../../../db/client'
import { isUniqueViolation } from '../../../db/errors'
import type { BranchScope } from '../../../branches/scope'
import { createAuditEvent } from '../../../repositories/audit'
import { appendDataTableFields, createDataTable } from '../../../repositories/data'
import type { DataField, DataTable } from '@core/data/schemas'
import { slugFromTitle } from '@core/utils/slug'
import type { DataWriteActor } from './writeActor'

export interface CreateTableInput {
  name: string
  slug?: string
  kind: 'data' | 'postType'
  /** Omitted: derived from the slug. Empty: the table has no public route. */
  routeBase?: string
  singularLabel?: string
  pluralLabel?: string
  primaryFieldId?: string
  fields: DataField[]
}

/** Another table on the branch already has this slug. */
export class TableSlugTakenError extends Error {
  constructor(slug: string, options?: ErrorOptions) {
    super(`A table with the slug "${slug}" already exists`, options)
    this.name = 'TableSlugTakenError'
  }
}

export async function recordTableAuditEvent(
  db: DbClient,
  action: 'data.table.create' | 'data.table.update' | 'data.table.delete' | 'data.table.access',
  table: DataTable,
  actor: DataWriteActor,
): Promise<void> {
  const { metadata, ...origin } = actor.audit
  await createAuditEvent(db, {
    actorUserId: actor.userId,
    action,
    targetType: 'data_table',
    targetId: table.id,
    metadata: { slug: table.slug, ...metadata },
    ...origin,
  })
}

export async function createTable(
  db: DbClient,
  scope: BranchScope,
  input: CreateTableInput,
  actor: DataWriteActor,
): Promise<DataTable> {
  const name = input.name.trim()
  const pluralLabel = input.pluralLabel?.trim() || name
  const slug = slugFromTitle(input.slug?.trim() || pluralLabel)
  let table: DataTable
  try {
    table = await createDataTable(db, scope, {
      name,
      slug,
      kind: input.kind,
      routeBase: input.routeBase,
      singularLabel: input.singularLabel?.trim() || name.replace(/s$/i, '') || name,
      pluralLabel,
      primaryFieldId: input.primaryFieldId?.trim() || undefined,
      fields: input.fields,
      createdByUserId: actor.userId,
      updatedByUserId: actor.userId,
    })
  } catch (err) {
    if (isUniqueViolation(err)) throw new TableSlugTakenError(slug, { cause: err })
    throw err
  }
  await recordTableAuditEvent(db, 'data.table.create', table, actor)
  return table
}

/** Adds the fields whose id the table does not have yet. Null when there is no such table. */
export async function appendTableFields(
  db: DbClient,
  scope: BranchScope,
  tableId: string,
  fields: DataField[],
  actor: DataWriteActor,
): Promise<DataTable | null> {
  const table = await appendDataTableFields(db, scope, tableId, fields, actor.userId)
  if (table) await recordTableAuditEvent(db, 'data.table.update', table, actor)
  return table
}
