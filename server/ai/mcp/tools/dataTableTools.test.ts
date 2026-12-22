import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport } from '@modelcontextprotocol/server'
import type { CoreCapability } from '@core/capabilities'
import type { DataField } from '@core/data/schemas'
import { createCapabilityTestHarness, type CapabilityTestHarness } from '../../../../src/__tests__/helpers/capabilityHarness'
import { MAIN_SCOPE } from '../../../branches/scope'
import { createDataRow, createDataTable, getDataRow, getDataTable, listDataTables } from '../../../repositories/data'
import { buildMcpServer } from '../server'

const MANAGE: CoreCapability[] = ['ai.chat', 'ai.tools.write', 'data.custom.tables.manage']
const EDIT_ROWS: CoreCapability[] = ['ai.chat', 'ai.tools.write', 'data.custom.tables.read', 'content.edit.any']

interface ToolTable {
  id: string
  slug: string
  kind: string
  routeBase: string
  primaryFieldId: string
  fields: DataField[]
}

let harness: CapabilityTestHarness
let userId: string

beforeEach(async () => {
  harness = await createCapabilityTestHarness()
  await harness.setupOwner()
  const { rows } = await harness.db<{ id: string }>`select id from users limit 1`
  userId = rows[0]!.id
})

afterEach(async () => {
  await harness.cleanup()
})

/** One call through the real MCP server: input validation and permission gate included. */
async function call(
  name: string,
  args: Record<string, unknown>,
  capabilities: readonly CoreCapability[] = MANAGE,
): Promise<{ error: string | null; data: { table: ToolTable; deletedRowIds: string[] } }> {
  const server = buildMcpServer({ db: harness.db, userId, connectorId: 'conn-1', capabilities })
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'test', version: '0' })
  await client.connect(clientSide)
  try {
    const result = await client.callTool({ name, arguments: args })
    const text = (result.content as Array<{ text: string }>)[0]!.text
    return result.isError ? { error: text, data: {} as never } : { error: null, data: JSON.parse(text) }
  } finally {
    await client.close()
  }
}

async function lastAudit(): Promise<{ action: string; metadata: Record<string, unknown> } | undefined> {
  const { rows } = await harness.db<{ action: string; metadata_json: Record<string, unknown> }>`
    select action, metadata_json from audit_events where action like 'data.%' order by created_at desc, rowid desc limit 1
  `
  return rows[0] && { action: rows[0].action, metadata: rows[0].metadata_json }
}

/** A custom table that only exists on another branch. */
async function branchOnlyTable(): Promise<string> {
  await harness.db`insert into site_branches (id, name) values ('b1', 'Draft work')`
  const table = await createDataTable(harness.db, { branchId: 'b1' }, {
    name: 'Branch only', slug: 'branch-only', singularLabel: 'Row', pluralLabel: 'Rows',
    fields: [{ type: 'text', id: 'name', label: 'Name' }], primaryFieldId: 'name',
  })
  return table.id
}

describe('data_create_table', () => {
  it('creates a data table wired for forms and loops, and logs the connection', async () => {
    const { error, data } = await call('data_create_table', {
      name: 'Inbox',
      kind: 'data',
      fields: [
        { type: 'boolean', label: 'Handled' },
        { type: 'text', label: 'Full name', required: true },
        { type: 'select', id: 'topic', label: 'Topic', options: [{ label: 'Price list' }, { label: 'Other', value: 'misc' }], defaultValue: 'Other' },
      ],
    })

    expect(error).toBeNull()
    const [handled, name, topic] = data.table.fields
    expect(handled?.id).toBe('handled')
    expect(name).toMatchObject({ id: 'full_name', required: true })
    if (topic?.type !== 'select') throw new Error('topic is not a select')
    expect(topic.options.map((option) => option.value)).toEqual(['price_list', 'misc'])
    expect(topic.options.every((option) => option.id.length > 0)).toBe(true)
    expect(topic.defaultValue).toBe(topic.options[1]!.id)
    // No public address for form submissions.
    expect(data.table.routeBase).toBe('')

    const stored = await getDataTable(harness.db, MAIN_SCOPE, data.table.id)
    expect(stored).toMatchObject({ slug: 'inbox', kind: 'data', createdByUserId: userId, fields: data.table.fields })
    expect(await lastAudit()).toEqual({
      action: 'data.table.create',
      metadata: { slug: 'inbox', source: 'mcp', connectorId: 'conn-1' },
    })
  })

  it('creates a post type with its built-in fields first, all of them or the ones asked for', async () => {
    const all = await call('data_create_table', { name: 'Services', kind: 'postType' })
    expect(all.data.table.fields.map((field) => field.id)).toEqual(
      ['title', 'slug', 'body', 'featuredMedia', 'seoTitle', 'seoDescription'],
    )
    const some = await call('data_create_table', {
      name: 'Menu', slug: 'daftar-menu', kind: 'postType', builtInFields: ['featuredMedia'],
      fields: [{ type: 'number', label: 'Price', format: 'currency', currency: 'IDR' }],
    })
    expect(some.data.table).toMatchObject({ slug: 'daftar-menu', routeBase: '/daftar-menu', primaryFieldId: 'title' })
    expect(some.data.table.fields.map((field) => field.id)).toEqual(['title', 'slug', 'featuredMedia', 'price'])
  })

  it('is refused without the table permission, or without write access', async () => {
    const args = { name: 'Inbox', kind: 'data', fields: [{ type: 'text', label: 'Name' }] }
    for (const capabilities of [
      ['ai.chat', 'ai.tools.write', 'data.custom.tables.read', 'data.system.tables.manage', 'content.manage'],
      ['ai.chat', 'data.custom.tables.manage'],
    ] as CoreCapability[][]) {
      expect((await call('data_create_table', args, capabilities)).error).toContain('Unknown tool')
    }
    expect((await listDataTables(harness.db, MAIN_SCOPE)).some((table) => !table.system)).toBe(false)
  })

  it('names what is wrong with a field instead of dropping it, and creates nothing', async () => {
    const cases: Array<[fields: unknown[], message: RegExp]> = [
      [[{ type: 'colour', label: 'Tint' }], /"Tint": type "colour" is not one of: text,/],
      [[{ type: 'pageTree', label: 'Body' }], /not one of/],
      [[{ type: 'repeater', label: 'Hours', fields: [{ type: 'repeater', label: 'Nested' }] }], /"Nested"/],
      [[{ type: 'text', label: 'Name', currency: 'IDR' }], /"Name": currency does not apply to a text field/],
      [[{ type: 'number', label: 'Price', format: 'money' }], /"Price"/],
      [[{ type: 'select', label: 'Topic' }], /at least one option/],
      [[{ type: 'select', label: 'Topic', options: [{ label: 'A' }, { label: 'a' }] }], /two options/],
      [[{ type: 'select', label: 'Topic', options: [{ label: 'A' }], defaultValue: 'B' }], /not one of its options/],
      [[{ type: 'relation', label: 'Author', targetTableId: 'nope' }], /not a table/],
      [[{ type: 'repeater', label: 'Hours' }], /at least one item field/],
      [[{ type: 'text', label: 'Name' }, { type: 'text', label: 'name' }], /already in use/],
      [[{ type: 'text', id: 'Full Name', label: 'Name' }], /lowercase letter/],
      [[{ type: 'text', label: '名前' }], /Give it an id/],
      [[{ type: 'text', label: 'Name', builtIn: true }], /builtIn/],
      [[{ type: 'multiSelect', label: 'Tags', options: [{ label: 'A' }] }], /name a row/],
    ]
    for (const [fields, message] of cases) {
      expect((await call('data_create_table', { name: 'Bad', kind: 'data', fields })).error).toMatch(message)
    }
    expect((await call('data_create_table', { name: 'Bad', kind: 'data' })).error).toMatch(/at least one field/)
    expect((await call('data_create_table', {
      name: 'Bad', kind: 'postType', fields: [{ type: 'text', label: 'Title' }],
    })).error).toMatch(/built-in/)
    expect((await listDataTables(harness.db, MAIN_SCOPE)).some((table) => !table.system)).toBe(false)
  })

  it('says so when the slug is taken', async () => {
    const args = { name: 'Menu', kind: 'postType' }
    await call('data_create_table', args)
    expect((await call('data_create_table', args)).error).toBe('A table with the slug "menu" already exists')
  })
})

describe('data_add_fields', () => {
  async function inbox(): Promise<ToolTable> {
    return (await call('data_create_table', {
      name: 'Inbox', kind: 'data', fields: [{ type: 'text', label: 'Name' }],
    })).data.table
  }

  it('adds fields after the existing ones and logs the connection', async () => {
    const table = await inbox()
    const { error, data } = await call('data_add_fields', { tableId: table.id, fields: [{ type: 'email', label: 'Email' }] })
    expect(error).toBeNull()
    expect(data.table.fields.map((field) => field.id)).toEqual(['name', 'email'])
    expect(await lastAudit()).toMatchObject({ action: 'data.table.update', metadata: { connectorId: 'conn-1' } })
  })

  it('refuses an id the table already has, and leaves the field alone', async () => {
    const table = await inbox()
    const result = await call('data_add_fields', { tableId: table.id, fields: [{ type: 'number', id: 'name', label: 'Name' }] })
    expect(result.error).toMatch(/already in use/)
    expect((await getDataTable(harness.db, MAIN_SCOPE, table.id))?.fields).toEqual(table.fields)
  })

  it('refuses a system table, even with the system permission', async () => {
    const result = await call(
      'data_add_fields',
      { tableId: 'posts', fields: [{ type: 'text', label: 'Extra' }] },
      [...MANAGE, 'data.system.tables.manage'],
    )
    expect(result.error).toMatch(/system table/)
  })

  it('is refused without the table permission, and does not see another branch', async () => {
    const table = await inbox()
    const fields = [{ type: 'text', label: 'Extra' }]
    expect((await call('data_add_fields', { tableId: table.id, fields }, EDIT_ROWS)).error).toContain('Unknown tool')
    expect((await call('data_add_fields', { tableId: await branchOnlyTable(), fields })).error).toMatch(/not found/)
  })
})

describe('data_delete_rows', () => {
  async function inboxWithRows(): Promise<{ tableId: string; otherTableId: string }> {
    const make = (name: string) => createDataTable(harness.db, MAIN_SCOPE, {
      name, slug: name.toLowerCase(), singularLabel: name, pluralLabel: name,
      fields: [{ type: 'text', id: 'name', label: 'Name' }], primaryFieldId: 'name', routeBase: '',
    })
    const [table, other] = [await make('Inbox'), await make('Other')]
    for (const [id, tableId] of [['r1', table.id], ['r2', table.id], ['r3', other.id]] as const) {
      await createDataRow(harness.db, MAIN_SCOPE, { id, tableId, cells: { name: id }, slug: '' }, userId)
    }
    return { tableId: table.id, otherTableId: other.id }
  }
  const exists = async (id: string) => (await getDataRow(harness.db, MAIN_SCOPE, id)) !== null

  it('deletes only the named rows and logs each', async () => {
    const { tableId } = await inboxWithRows()
    const { error, data } = await call('data_delete_rows', { tableId, rowIds: ['r1'] }, EDIT_ROWS)
    expect(error).toBeNull()
    expect(data.deletedRowIds).toEqual(['r1'])
    expect([await exists('r1'), await exists('r2')]).toEqual([false, true])
    expect(await lastAudit()).toEqual({
      action: 'data.row.delete',
      metadata: { tableId, slug: '', source: 'mcp', connectorId: 'conn-1' },
    })
  })

  it('deletes nothing when one row is missing or in another table', async () => {
    const { tableId } = await inboxWithRows()
    for (const bad of ['nope', 'r3']) {
      expect((await call('data_delete_rows', { tableId, rowIds: ['r1', bad] }, EDIT_ROWS)).error).toMatch(/Nothing was deleted/)
    }
    expect([await exists('r1'), await exists('r3')]).toEqual([true, true])
  })

  it('checks the permission on the tool, the table and the row', async () => {
    const { tableId } = await inboxWithRows()
    const args = { tableId, rowIds: ['r1'] }
    expect((await call('data_delete_rows', args, MANAGE)).error).toContain('Unknown tool')
    expect((await call('data_delete_rows', args, ['ai.chat', 'ai.tools.write', 'content.edit.any'])).error).toMatch(/not found/)

    await harness.db`
      insert into users (id, email, email_normalized, display_name, password_hash, role_id)
      values ('u2', 'u2@example.com', 'u2@example.com', 'User Two', 'x', 'admin')
    `
    await harness.db`update data_rows set author_user_id = 'u2', created_by_user_id = 'u2' where logical_id = 'r1'`
    const ownOnly: CoreCapability[] = ['ai.chat', 'ai.tools.write', 'data.custom.tables.read', 'content.edit.own']
    expect((await call('data_delete_rows', args, ownOnly)).error).toMatch(/may not delete row r1/)
    expect(await exists('r1')).toBe(true)
  })

  it('leaves system tables and other branches alone', async () => {
    const all: CoreCapability[] = [...EDIT_ROWS, 'data.system.tables.manage']
    expect((await call('data_delete_rows', { tableId: 'pages', rowIds: ['x'] }, all)).error).toMatch(/system table/)
    expect((await call('data_delete_rows', { tableId: await branchOnlyTable(), rowIds: ['x'] }, all)).error).toMatch(/not found/)
  })
})
