/**
 * Custom tables over MCP: make one, add fields to one, delete rows from one.
 *
 * The admin asks for the password again before a table is made or changed. A
 * connection has no session to confirm, so holding `data.custom.tables.manage`
 * stands in for it: granting that permission took a fresh password check. In
 * return these tools only ever add. Renaming, retyping, access rules and
 * deleting a table stay in the admin, system tables are refused, and every
 * change is logged under the connection that made it.
 *
 * Kept out of the built-in assistant's toolset: that one runs in the owner's
 * browser, where the admin's own dialog and password check are available.
 */
import { Type, type Static } from '@core/utils/typeboxHelpers'
import {
  buildPostTypeDefaultFields,
  dataTableHasField,
  isPrimaryFieldCandidate,
} from '@core/data/fields'
import {
  POST_TYPE_MANDATORY_FIELD_IDS,
  POST_TYPE_OPTIONAL_BUILTIN_FIELD_IDS,
  type DataTable,
} from '@core/data/schemas'
import type { AiTool, ToolContext } from '../../runtime/types'
import { canEditDataRow, canManageTable, canReadTable, resolveRowAccess, type DataPrincipal } from '../../../auth/dataAccess'
import { appendTableFields, createTable } from '../../../handlers/cms/data/tableWrites'
import { deleteRow } from '../../../handlers/cms/data/rowWrites'
import type { DataWriteActor } from '../../../handlers/cms/data/writeActor'
import { getDataTable, listDataTables } from '../../../repositories/data'
import { FieldListInputSchema, parseFieldList } from './dataFieldInput'
import { mcpAuditMetadata, type McpToolRuntime } from './toolRuntime'

const MAX_DELETED_ROWS = 100

const CreateTableInput = Type.Object(
  {
    name: Type.String({ minLength: 1, maxLength: 200, description: 'Display name, e.g. "Menu items".' }),
    kind: Type.Union([Type.Literal('data'), Type.Literal('postType')], {
      description:
        '"postType": entries are drafted, published and get their own page; use it for anything visitors read. "data": plain rows with no pages of their own, e.g. form submissions.',
    }),
    slug: Type.Optional(Type.String({
      maxLength: 200,
      description: 'Derived from the name when omitted. A post type serves its entries under /<slug>, so pick one no page uses.',
    })),
    singularLabel: Type.Optional(Type.String({ maxLength: 200 })),
    pluralLabel: Type.Optional(Type.String({ maxLength: 200 })),
    fields: Type.Optional(FieldListInputSchema),
    builtInFields: Type.Optional(Type.Array(
      Type.Union(POST_TYPE_OPTIONAL_BUILTIN_FIELD_IDS.map((id) => Type.Literal(id))),
      {
        uniqueItems: true,
        description: 'postType only: which optional built-in fields to keep. All of them when omitted. title and slug are always there.',
      },
    )),
    primaryFieldId: Type.Optional(Type.String({
      description: 'The field that names a row in lists. Defaults to title for a post type, else the first suitable field.',
    })),
  },
  { additionalProperties: false },
)

const AddFieldsInput = Type.Object(
  {
    tableId: Type.String({ minLength: 1 }),
    fields: FieldListInputSchema,
  },
  { additionalProperties: false },
)

const DeleteRowsInput = Type.Object(
  {
    tableId: Type.String({ minLength: 1 }),
    rowIds: Type.Array(Type.String({ minLength: 1 }), { minItems: 1, maxItems: MAX_DELETED_ROWS, uniqueItems: true }),
  },
  { additionalProperties: false },
)

export function createDataTableMcpTools(runtime?: McpToolRuntime): AiTool[] {
  const actorOf = (ctx: ToolContext): DataWriteActor => ({
    userId: ctx.userId,
    audit: { metadata: mcpAuditMetadata(runtime) },
  })

  return [
    {
      name: 'data_create_table',
      description:
        'Create a custom data table or post type on the main site. Returns its id, field ids and select option ids: pass the table id as data-table-id on a loop or data-instatic-target-table on a form, name each form control after a field id, and filter a loop on a select by the option id. It cannot rename, retype or delete anything; a person does that in Data. Requires the connector to have data.custom.tables.manage.',
      scope: 'data',
      execution: 'server',
      mutates: true,
      requiredCapabilities: ['data.custom.tables.manage'],
      inputSchema: CreateTableInput,
      handler: async (input, ctx) => {
        const args = input as Static<typeof CreateTableInput>
        if (!args.name.trim()) throw new Error('The table needs a name.')
        if (args.kind === 'data' && args.builtInFields) throw new Error('builtInFields is for a postType table.')

        const custom = parseFieldList(args.fields ?? [], {
          existingIds: [],
          kind: args.kind,
          canTarget: await relationTargets(ctx),
        })
        const wanted: readonly string[] = [
          ...POST_TYPE_MANDATORY_FIELD_IDS,
          ...(args.builtInFields ?? POST_TYPE_OPTIONAL_BUILTIN_FIELD_IDS),
        ]
        const fields = args.kind === 'postType'
          ? [...buildPostTypeDefaultFields().filter((field) => wanted.includes(field.id)), ...custom]
          : custom

        const candidates = fields.filter(isPrimaryFieldCandidate).map((field) => field.id)
        const primaryFieldId = args.primaryFieldId ?? candidates[0]
        if (!primaryFieldId) throw new Error('The table needs at least one field that can name a row, such as a text field.')
        if (!candidates.includes(primaryFieldId)) {
          throw new Error(`primaryFieldId "${primaryFieldId}" cannot name a row. Pick one of: ${candidates.join(', ')}.`)
        }

        const table = await createTable(
          ctx.db,
          ctx.branch,
          {
            name: args.name,
            slug: args.slug,
            kind: args.kind,
            // Rows of a data table have no page of their own, as in the admin.
            routeBase: args.kind === 'data' ? '' : undefined,
            singularLabel: args.singularLabel,
            pluralLabel: args.pluralLabel,
            primaryFieldId,
            fields,
          },
          actorOf(ctx),
        )
        return { table: projectTable(table) }
      },
    },
    {
      name: 'data_add_fields',
      description:
        'Add new fields to a custom data table or post type on the main site. Existing fields and rows stay as they are: a field id that is already there is refused, not replaced. Returns the whole table with field ids and select option ids. Requires the connector to have data.custom.tables.manage.',
      scope: 'data',
      execution: 'server',
      mutates: true,
      requiredCapabilities: ['data.custom.tables.manage'],
      inputSchema: AddFieldsInput,
      handler: async (input, ctx) => {
        const { tableId, fields } = input as Static<typeof AddFieldsInput>
        const table = await loadCustomTable(ctx, tableId)
        if (!canManageTable(principalOf(ctx), table)) throw new Error(`Table ${tableId} not found.`)
        const additions = parseFieldList(fields, {
          existingIds: table.fields.map((field) => field.id),
          kind: table.kind === 'postType' ? 'postType' : 'data',
          canTarget: await relationTargets(ctx),
        })
        const updated = await appendTableFields(ctx.db, ctx.branch, tableId, additions, actorOf(ctx))
        if (!updated || !additions.every((field) => dataTableHasField(updated, field.id))) {
          throw new Error(`Table ${tableId} changed while the fields were being added. Read it again and retry.`)
        }
        return { table: projectTable(updated) }
      },
    },
    {
      name: 'data_delete_rows',
      description:
        `Delete rows of one custom data table or post type on the main site, e.g. test form submissions. Up to ${MAX_DELETED_ROWS} row ids from content_list_documents (table ids: site_list_loop_sources); read a row with content_get_document first when its title does not say what it is. Every row is checked first: if one is missing, in another table or not yours to edit, nothing is deleted. The admin has no undo for this, so only delete rows the user asked you to delete. For pages use site_delete_page.`,
      scope: 'data',
      execution: 'server',
      mutates: true,
      requiredCapabilities: ['content.edit.own', 'content.edit.any', 'content.manage'],
      inputSchema: DeleteRowsInput,
      handler: async (input, ctx) => {
        const { tableId, rowIds } = input as Static<typeof DeleteRowsInput>
        await loadCustomTable(ctx, tableId)
        for (const rowId of rowIds) {
          const access = await resolveRowAccess(ctx.db, ctx.branch, rowId, principalOf(ctx), canEditDataRow)
          if (access.kind === 'not-found' || access.row.tableId !== tableId) {
            throw new Error(`Row ${rowId} not found in table ${tableId}. Nothing was deleted.`)
          }
          if (access.kind === 'forbidden') {
            throw new Error(`This connection may not delete row ${rowId}. Nothing was deleted.`)
          }
        }
        const deleted: string[] = []
        for (const rowId of rowIds) {
          const row = await deleteRow(ctx.db, ctx.branch, rowId, { ...actorOf(ctx), uploadsDir: runtime?.uploadsDir })
          if (row) deleted.push(row.id)
        }
        return { deletedRowIds: deleted }
      },
    },
  ]
}

function principalOf(ctx: ToolContext): DataPrincipal {
  return { id: ctx.userId, capabilities: ctx.capabilities }
}

/** A table this connection can open. System tables have tools of their own. */
async function loadCustomTable(ctx: ToolContext, tableId: string): Promise<DataTable> {
  const table = await getDataTable(ctx.db, ctx.branch, tableId)
  if (!table || !canReadTable(principalOf(ctx), table)) throw new Error(`Table ${tableId} not found.`)
  if (table.system) {
    throw new Error(`"${table.name}" is a system table. This tool works on custom tables only.`)
  }
  return table
}

async function relationTargets(ctx: ToolContext): Promise<(tableId: string) => boolean> {
  const tables = await listDataTables(ctx.db, ctx.branch)
  const ids = new Set(tables.filter((table) => canReadTable(principalOf(ctx), table)).map((table) => table.id))
  return (tableId) => ids.has(tableId)
}

function projectTable(table: DataTable) {
  return {
    id: table.id,
    name: table.name,
    slug: table.slug,
    kind: table.kind,
    routeBase: table.routeBase,
    primaryFieldId: table.primaryFieldId,
    fields: table.fields,
  }
}
