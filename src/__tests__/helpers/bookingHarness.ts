/**
 * The Booking example plugin on a stand-in site: its real `activate`, with
 * storage, email, Midtrans and the clock kept in memory. The storage stand-in
 * keeps the two promises the plugin builds on: one winner per unique key, and
 * `ifVersion` refusing a stale write.
 */
import { createHash } from 'node:crypto'
import type { PluginRecord, ServerPluginApi, ServerPluginMember } from '@core/plugin-sdk'
import definition from '../../../examples/plugins/booking/instatic-plugin.config'
import { activate } from '../../../examples/plugins/booking/server/index'

const config = definition.manifest

export const SERVER_KEY = 'throwaway-server-key'
export const SIGNATURE_KEY = 'throwaway-signature-key'
export const SITE = 'https://venue.example'

type Row = Record<string, unknown>
type Handler = (ctx: unknown) => unknown

const OPERATORS: Record<string, (value: never, wanted: never) => boolean> = {
  gt: (value, wanted) => typeof value === typeof wanted && value > wanted,
  lt: (value, wanted) => typeof value === typeof wanted && value < wanted,
  in: (value, wanted) => (wanted as unknown[]).includes(value),
}
function fits(value: unknown, wanted: unknown): boolean {
  if (wanted === null || typeof wanted !== 'object') return value === wanted
  return Object.entries(wanted).every(([name, operand]) => {
    const operator = OPERATORS[name]
    if (!operator) throw new Error(`the stand-in has no "${name}"`)
    return operator(value as never, operand as never)
  })
}

function createCollection(uniqueField: string | undefined, fields: string[]) {
  const rows: PluginRecord[] = []
  let count = 0
  const copy = (record: PluginRecord) => structuredClone(record)
  const pause = () => new Promise((done) => setTimeout(done, 0))
  const check = (data: Row) => {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined || (value !== null && typeof value === 'object')) throw new Error(`"${key}": a record keeps text, numbers and yes/no only`)
      if (!fields.includes(key)) throw new Error(`"${key}" is not declared`)
    }
  }
  const insert = (data: Row) => {
    check(data)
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
      const found = rows.filter((row) => Object.entries(options.filter ?? {}).every(([key, wanted]) => fits(row.data[key], wanted)))
      const [order] = Object.entries(options.orderBy ?? {})
      if (order) found.sort((a, b) => (Number(a.data[order[0]]) - Number(b.data[order[0]])) * (order[1] === 'desc' ? -1 : 1))
      const offset = options.offset ?? 0
      return { records: found.slice(offset, offset + (options.limit ?? 100)).map(copy), totalCount: found.length }
    },
    async getByKey(key: string) {
      await pause()
      const found = rows.find((row) => row.uniqueKey === key)
      return found ? copy(found) : null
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
      check(data)
      found.data = structuredClone(data)
      found.version++
      return copy(found)
    },
  }
}

export type BookingHarness = Awaited<ReturnType<typeof createVenue>>

/** `storage` of an earlier venue makes this a second server on the same database. */
export async function createVenue(startsAt: string, storage?: Map<string, ReturnType<typeof createCollection>>) {
  const settings: Record<string, string> = { mode: 'live', serverKey: SERVER_KEY, signatureKey: SIGNATURE_KEY, clientKey: '' }
  const clock = { now: Date.parse(startsAt) }
  const collections = storage ?? new Map((config.resources ?? []).map((resource) => [resource.id, createCollection(resource.uniqueField, resource.fields.map(({ id }) => id))]))
  const routes = new Map<string, Handler>()
  const hooks = new Map<string, (payload: never) => unknown>()
  const schedules = new Map<string, () => unknown>()
  const sent: { template: string; to: unknown; variables: Record<string, string>; reference: string }[] = []
  const logs: string[] = []
  const site: { url: string | null; mailDown: boolean } = { url: SITE, mailDown: false }
  const limits = { refuse: '' }
  let exporter: (id: string) => unknown = () => null

  /** Midtrans, as far as the plugin can tell. `payments` holds what was done on each page. */
  const midtrans = {
    pages: [] as { id: string; amount: number; body: Row; notice: string | null }[],
    payments: new Map<string, Row>(),
    down: false,
    /** Runs while Midtrans is being asked. */
    during: null as (() => Promise<unknown>) | null,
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
      if (body.item_details.reduce((sum, item) => sum + item.price * item.quantity, 0) !== amount) return Response.json({ error_messages: ['item sum differs'] }, { status: 400 })
      if (midtrans.pages.some((page) => page.id === id)) return Response.json({ error_messages: ['order_id used'] }, { status: 400 })
      midtrans.pages.push({ id, amount, body, notice: headers.get('x-override-notification') })
      return Response.json({ token: `token-${id}`, redirect_url: `https://${url.host}/snap/v4/redirection/${id}` }, { status: 201 })
    }
    const id = url.pathname.split('/')[2]!
    const payment = midtrans.payments.get(id)
    const { during } = midtrans
    midtrans.during = null
    await during?.()
    if (!payment) return Response.json({ status_code: '404', status_message: "Transaction doesn't exist." })
    return Response.json({ order_id: id, status_code: '200', gross_amount: `${midtrans.pages.find((page) => page.id === id)?.amount ?? 0}.00`, currency: 'IDR', payment_type: 'qris', ...payment })
  }) as typeof fetch

  const register = (kind: string, method: string) => async (path: string, ...rest: unknown[]) => {
    if ([...routes.keys()].some((key) => key.endsWith(` ${method} ${path}`))) throw new Error(`${method} ${path} is registered twice`)
    routes.set(`${kind} ${method} ${path}`, rest.find((part) => typeof part === 'function') as Handler)
  }
  const api = {
    plugin: { id: config.id, version: config.version, permissions: [], log: (...parts: unknown[]) => logs.push(parts.join(' ')), assetUrl: (path: string) => path },
    cms: {
      routes: {
        get: register('admin', 'GET'), post: register('admin', 'POST'),
        public: { get: register('public', 'GET'), post: register('public', 'POST') },
        member: { get: register('member', 'GET'), post: register('member', 'POST') },
      },
      rateLimit: { take: async (key: string) => ({ ok: !limits.refuse || !key.startsWith(limits.refuse), remaining: 1, retryAfterMs: 1000 }) },
      site: { publicUrl: async () => site.url },
      settings: { getAll: () => settings },
      storage: { collection: (id: string) => collections.get(id) },
      mail: {
        send: async (input: (typeof sent)[number]) => {
          if (site.mailDown) throw new Error('mail is not set up')
          const template = config.mail!.templates.find((item) => item.key === input.template)
          if (!template) throw new Error(`no template ${input.template}`)
          for (const { name, kind } of template.variables) {
            const value = input.variables[name]
            if (!value) throw new Error(`variable_missing: ${name}`)
            // The host's own rule for text, near enough: nothing that could become an address.
            if (kind !== 'link' && /:\/\/|www\.|@|\S[/\\]\S|[^\d\s][.:]\S|\S[.:][^\d\s]/.test(value)) throw new Error(`variable_not_allowed: ${name}`)
          }
          if (Object.keys(input.variables).some((name) => !template.variables.some((item) => item.name === name))) throw new Error('variable not declared')
          sent.push(input)
          return 'queued'
        },
      },
      members: { deletedSince: async () => ({ ids: [], nextCursor: null }), exportProvider: (provider: typeof exporter) => { exporter = provider } },
      hooks: { on: async (name: string, handler: (payload: never) => unknown) => { hooks.set(name, handler) } },
      schedule: { register: async ({ id, handler }: { id: string; handler: () => unknown }) => { schedules.set(id, handler) } },
    },
  }
  await activate(api as unknown as ServerPluginApi, () => clock.now)

  async function call(kind: 'admin' | 'public' | 'member', method: 'GET' | 'POST', path: string, body: Row = {}, member: ServerPluginMember | null = null) {
    const url = new URL(path, SITE)
    const handler = routes.get(`${kind} ${method} ${url.pathname}`)
    if (!handler) throw new Error(`no route ${kind} ${method} ${url.pathname}`)
    const result = (await handler({ req: { url: url.href }, body, member, user: null, ip: null, ipKey: null })) as { __response?: true; status: number; body: string }
    if (!result.__response) return { status: 200, text: '', json: result as never as Row }
    return { status: result.status, text: result.body, json: result.body.startsWith('{') ? (JSON.parse(result.body) as Row) : {} }
  }
  /** A notice as Midtrans signs it. */
  function notice(id: string, fields: Row = {}) {
    const body: Row = { order_id: id, status_code: '200', gross_amount: `${midtrans.pages.find((page) => page.id === id)?.amount ?? 1}.00`, transaction_status: 'settlement', ...fields }
    const signature = createHash('sha512').update(`${body.order_id}${body.status_code}${body.gross_amount}${settings.signatureKey}`).digest('hex')
    return call('public', 'POST', '/notify', { ...body, signature_key: fields.signature_key ?? signature })
  }

  return {
    settings, collections, sent, logs, site, midtrans, limits, clock, call, notice,
    pass: (minutes: number) => { clock.now += minutes * 60_000 },
    round: () => schedules.get('catch-up')!(),
    emit: (name: string, payload: unknown) => hooks.get(name)!(payload as never),
    exportOf: (id: string) => exporter(id),
    close: () => { globalThis.fetch = realFetch },
  }
}

export const member = (id: string): ServerPluginMember => ({ id, email: `${id}@example.test`, tags: [], profile: { name: `Member ${id}` } })
