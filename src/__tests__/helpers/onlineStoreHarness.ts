/**
 * The Online Store example plugin on a stand-in site: its real `activate`,
 * with storage, content, email and Midtrans kept in memory. The storage
 * stand-in keeps the two promises the plugin builds on: one winner per unique
 * key, and `ifVersion` refusing a stale write.
 */
import { createHash } from 'node:crypto'
import type { PluginRecord, ServerPluginApi, ServerPluginMember } from '@core/plugin-sdk'
import definition from '../../../examples/plugins/online-store/instatic-plugin.config'
import { activate } from '../../../examples/plugins/online-store/server/index'

const config = definition.manifest

export const SERVER_KEY = 'throwaway-server-key'
export const SIGNATURE_KEY = 'throwaway-signature-key'
export const CLIENT_KEY = 'Mid-client-for-visitors'
export const SITE = 'https://shop.example'

type Row = Record<string, unknown>
type Handler = (ctx: unknown) => unknown

function createCollection(uniqueField: string | undefined) {
  const rows: PluginRecord[] = []
  let count = 0
  const copy = (record: PluginRecord) => structuredClone(record)
  const pause = () => new Promise((done) => setTimeout(done, 0))
  const insert = (data: Row) => {
    for (const value of Object.values(data)) if (typeof value === 'object') throw new Error('a record keeps text, numbers and yes/no only')
    const at = new Date().toISOString()
    const record: PluginRecord = {
      id: `r${++count}`, pluginId: config.id, resourceId: '', data: structuredClone(data),
      uniqueKey: uniqueField ? String(data[uniqueField]) : null, version: 0, createdAt: at, updatedAt: at,
    }
    rows.push(record)
    return copy(record)
  }
  return {
    rows,
    async list(options: { filter?: Row; orderBy?: Record<string, 'asc' | 'desc'>; limit?: number; offset?: number } = {}) {
      await pause()
      if ((options.limit ?? 100) > 1000) throw new Error('limit is at most 1000')
      const found = rows.filter((row) => Object.entries(options.filter ?? {}).every(([key, value]) => row.data[key] === value))
      const [order] = Object.entries(options.orderBy ?? {})
      if (order) found.sort((a, b) => (String(a.data[order[0]]) < String(b.data[order[0]]) ? -1 : 1) * (order[1] === 'desc' ? -1 : 1))
      const offset = options.offset ?? 0
      return { records: found.slice(offset, offset + (options.limit ?? 100)).map(copy), totalCount: found.length }
    },
    async get(id: string) {
      await pause()
      const found = rows.find((row) => row.id === id)
      return found ? copy(found) : null
    },
    async getByKey(key: string) {
      await pause()
      const found = rows.find((row) => row.uniqueKey === key)
      return found ? copy(found) : null
    },
    async create(data: Row) {
      await pause()
      return insert(data)
    },
    async createIfAbsent(data: Row) {
      await pause()
      const found = rows.find((row) => row.uniqueKey === String(data[uniqueField!]))
      return found ? { created: false, record: copy(found) } : { created: true, record: insert(data) }
    },
    async update(id: string, data: Row, options: { ifVersion?: number } = {}) {
      await pause()
      const found = rows.find((row) => row.id === id)
      if (!found) return null
      if (options.ifVersion !== undefined && options.ifVersion !== found.version) throw new Error('storage_conflict: changed')
      found.data = structuredClone(data)
      found.version++
      return copy(found)
    },
    async delete(id: string) {
      const index = rows.findIndex((row) => row.id === id)
      if (index >= 0) rows.splice(index, 1)
      return index >= 0
    },
  }
}

/** A table the owner gave the plugin. Tests change it as an owner would. */
export interface FakeTable {
  slug: string
  name: string
  routeBase: string
  fields: { id: string; label: string; type: string }[]
  rows: { id: string; slug: string; status: string; cells: Row; published: { slug: string; cells: Row } | null }[]
}

export interface FakePayment {
  transaction_status: string
  gross_amount?: string
  [key: string]: unknown
}

export type StoreHarness = Awaited<ReturnType<typeof createStore>>

export async function createStore(tables: FakeTable[]) {
  const settings: Record<string, string> = { mode: 'live', serverKey: SERVER_KEY, signatureKey: SIGNATURE_KEY }
  const collections = new Map((config.resources ?? []).map((resource) => [resource.id, createCollection(resource.uniqueField)]))
  const routes = new Map<string, Handler>()
  const hooks = new Map<string, (payload: never) => unknown>()
  const schedules = new Map<string, () => unknown>()
  const sent: { template: string; to: unknown; variables: Record<string, string>; reference: string }[] = []
  const logs: string[] = []
  const site: { url: string | null; mailDown: boolean } = { url: SITE, mailDown: false }
  let exporter: (id: string) => unknown = () => null

  /** Midtrans, as far as the plugin can tell. */
  const midtrans = {
    pages: [] as { id: string; amount: number; body: Row; notice: string | null }[],
    payments: new Map<string, FakePayment>(),
    down: false,
    asked: 0,
  }
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input)
    const headers = new Headers(init.headers)
    if (!(config.networkAllowedHosts ?? []).includes(url.host)) throw new Error(`not allowed: ${url.host}`)
    if (midtrans.down) throw new Error('no answer')
    if (headers.get('authorization') !== `Basic ${btoa(`${settings.serverKey}:`)}`) return Response.json({ status_code: '401' }, { status: 401 })
    if (url.pathname === '/snap/v1/transactions') {
      const body = JSON.parse(String(init.body)) as { transaction_details: { order_id: string; gross_amount: number }; item_details: { price: number; quantity: number }[] } & Row
      const { order_id: id, gross_amount: amount } = body.transaction_details
      const items = body.item_details.reduce((sum, item) => sum + item.price * item.quantity, 0)
      if (items !== amount) return Response.json({ error_messages: ['item sum differs'] }, { status: 400 })
      if (midtrans.pages.some((page) => page.id === id)) return Response.json({ error_messages: ['order_id used'] }, { status: 400 })
      midtrans.pages.push({ id, amount, body, notice: headers.get('x-override-notification') })
      return Response.json({ token: `token-${id}`, redirect_url: `https://${url.host}/snap/v4/redirection/${id}` }, { status: 201 })
    }
    midtrans.asked++
    const id = url.pathname.split('/')[2]!
    const payment = midtrans.payments.get(id)
    if (!payment) return Response.json({ status_code: '404', status_message: "Transaction doesn't exist." })
    const amount = midtrans.pages.find((page) => page.id === id)?.amount ?? 0
    return Response.json({ order_id: id, status_code: '200', gross_amount: `${amount}.00`, currency: 'IDR', payment_type: 'qris', ...payment })
  }) as typeof fetch

  const register = (kind: string, method: string) => async (path: string, ...rest: unknown[]) => {
    // The host keeps one route per method and path, whatever its kind.
    if ([...routes.keys()].some((key) => key.endsWith(` ${method} ${path}`))) throw new Error(`${method} ${path} is registered twice`)
    routes.set(`${kind} ${method} ${path}`, rest.find((part) => typeof part === 'function') as Handler)
  }
  const schemaOf = ({ slug, name, routeBase, fields, rows }: FakeTable) => ({ slug, name, routeBase, fields, kind: 'postType', system: false, primaryFieldId: 'title', fieldCount: fields.length, rowCount: rows.length })
  const entryOf = (row: FakeTable['rows'][number]) => ({ id: row.id, slug: row.slug, status: row.status, cells: row.cells })
  const api = {
    plugin: { id: config.id, version: config.version, permissions: [], log: (...parts: unknown[]) => logs.push(parts.join(' ')), assetUrl: (path: string) => path },
    cms: {
      routes: {
        get: register('admin', 'GET'), post: register('admin', 'POST'),
        public: { get: register('public', 'GET'), post: register('public', 'POST') },
        member: { get: register('member', 'GET'), post: register('member', 'POST') },
      },
      rateLimit: { take: async () => ({ ok: true, remaining: 1, retryAfterMs: 0 }) },
      site: { publicUrl: async () => site.url },
      settings: { getAll: () => settings },
      storage: { collection: (id: string) => collections.get(id) },
      content: {
        tables: {
          list: async () => tables.map(schemaOf),
          get: async (slug: string) => { const table = tables.find((item) => item.slug === slug); return table ? schemaOf(table) : null },
        },
        table: (slug: string) => ({
          getBySlug: async (rowSlug: string) => { const row = tables.find((item) => item.slug === slug)?.rows.find((item) => item.slug === rowSlug); return row ? entryOf(row) : null },
          list: async ({ status }: { status?: string }) => {
            const rows = (tables.find((item) => item.slug === slug)?.rows ?? []).filter((row) => !status || row.status === status)
            return { entries: rows.map(entryOf), totalCount: rows.length }
          },
        }),
        getPublishedSnapshot: async (id: string) => {
          const row = tables.flatMap((table) => table.rows).find((item) => item.id === id)
          return row?.published ? { entryId: id, ...row.published } : null
        },
      },
      mail: {
        send: async (input: (typeof sent)[number]) => {
          if (site.mailDown) throw new Error('mail is not set up')
          const template = config.mail!.templates.find((item) => item.key === input.template)!
          for (const { name } of template.variables) if (!input.variables[name]) throw new Error(`variable_missing: ${name}`)
          sent.push(input)
          return 'queued'
        },
      },
      members: { deletedSince: async () => ({ ids: [], nextCursor: null }), exportProvider: (provider: typeof exporter) => { exporter = provider } },
      hooks: { on: async (name: string, handler: (payload: never) => unknown) => { hooks.set(name, handler) } },
      schedule: { register: async ({ id, handler }: { id: string; handler: () => unknown }) => { schedules.set(id, handler) } },
    },
  }
  await activate(api as unknown as ServerPluginApi)

  async function call(kind: 'admin' | 'public' | 'member', method: 'GET' | 'POST', path: string, body: Row = {}, member: ServerPluginMember | null = null) {
    const url = new URL(path, SITE)
    const handler = routes.get(`${kind} ${method} ${url.pathname}`)
    if (!handler) throw new Error(`no route ${kind} ${method} ${url.pathname}`)
    const result = (await handler({ req: { url: url.href }, body, member, user: null })) as { __response?: true; status: number; headers: Record<string, string>; body: string | Uint8Array }
    if (!result.__response) return { status: 200, headers: {} as Record<string, string>, body: '' as string | Uint8Array, json: result as never as Row }
    const json = typeof result.body === 'string' && result.body.startsWith('{') ? (JSON.parse(result.body) as Row) : {}
    return { ...result, json }
  }

  /** A notice as Midtrans signs it. */
  function notice(id: string, fields: Row = {}) {
    const body: Row = { order_id: id, status_code: '200', gross_amount: `${midtrans.pages.find((page) => page.id === id)?.amount ?? 1}.00`, transaction_status: 'settlement', ...fields }
    const signature = createHash('sha512').update(`${body.order_id}${body.status_code}${body.gross_amount}${settings.signatureKey}`).digest('hex')
    return call('public', 'POST', '/notify', { ...body, signature_key: fields.signature_key ?? signature })
  }

  return {
    settings, tables, collections, sent, logs, site, midtrans, call, notice,
    hourly: () => schedules.get('catch-up')!(),
    emit: (name: string, payload: unknown) => hooks.get(name)!(payload as never),
    exportOf: (id: string) => exporter(id),
    close: () => { globalThis.fetch = realFetch },
  }
}

export const buyer = (id: string, email = `${id}@example.test`): ServerPluginMember => ({ id, email, tags: [], profile: { name: `Buyer ${id}` } })
