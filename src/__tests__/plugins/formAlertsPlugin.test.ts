/** The Form Alerts example plugin: what a message says, who gets it, and what happens when it cannot be sent. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import type { PluginRecord, ServerPluginApi } from '@core/plugin-sdk'
import { mailValueProblem, renderMailTemplate } from '@core/mail'
import { pluginMailTemplateDefinitions } from '@core/plugins/manifestMail'
import definition from '../../../examples/plugins/form-alerts/instatic-plugin.config'
import { activate } from '../../../examples/plugins/form-alerts/server/index'
import { newAlert, type Alert } from '../../../examples/plugins/form-alerts/shared/alert'
import {
  fillText, forTelegram, isBlank, mailLines, mailSafe, mailSubject, mailVariables, MAIL_LINES, unknownNames, type Column, type Entry,
} from '../../../examples/plugins/form-alerts/shared/message'

const manifest = definition.manifest
const TOKEN = '123456789:throwaway-token-for-tests-only-00000'
const SITE = 'https://site.example'
const COLUMNS: Column[] = [
  { id: 'c1', label: 'Name', type: 'text' }, { id: 'c2', label: 'E-mail', type: 'email' }, { id: 'c3', label: 'Message', type: 'longText' },
  { id: 'c4', label: 'Day', type: 'date' }, { id: 'c5', label: 'Kind', type: 'select', options: [{ value: 'q', label: 'Question' }] }, { id: 'c6', label: 'News', type: 'boolean' },
]
const CELLS = { c1: 'Budi', c2: 'budi@mail.com', c3: 'Halo.\nBuka jam 9:30?', c4: '2026-12-24', c5: 'q', c6: true }
const entry = (cells: Record<string, unknown> = CELLS): Entry => ({ tableName: 'Contact', columns: COLUMNS, cells, createdAt: '2026-12-24T03:05:00.000Z', link: `${SITE}/admin/data` })
const STYLE = { language: 'id' as const, offset: 420 }

describe('the text of a message', () => {
  it('puts in columns, by name or id, and the extras', () => {
    expect(fillText('{Name} / { e-mail } / {c5} / {Day} / {News}', entry(), STYLE)).toBe('Budi / budi@mail.com / Question / 24 Des 2026 / Ya')
    expect(fillText('{table name} {time added} {admin link}', entry(), STYLE)).toBe(`Contact 24 Des 2026, 10:05 ${SITE}/admin/data`)
    expect(fillText('{all fields}', entry({ c1: 'Budi', c2: '', c6: false }), { language: 'en', offset: 0 })).toBe('Name: Budi\nNews: No')
  })
  it('finds a renamed column, shows a typo, and never fills in what a visitor typed', () => {
    expect(fillText('{Nama}', entry(), STYLE, { Nama: 'c1' })).toBe('Budi')
    expect(fillText('{Nmae}', entry(), STYLE)).toBe('{Nmae}')
    expect(unknownNames('{Nmae} {Name} {all fields}', COLUMNS)).toEqual(['Nmae'])
    expect(fillText('{Name}', entry({ c1: '{E-mail}', c2: 'secret' }), STYLE)).toBe('{E-mail}')
  })
  it('knows an empty row', () => {
    expect(isBlank(COLUMNS, { c1: '', c6: false, c4: null })).toBe(true)
    expect(isBlank(COLUMNS, { c1: 'x' })).toBe(false)
  })
  it('fits Telegram', () => {
    expect(forTelegram('x'.repeat(5000))).toHaveLength(4096)
  })
})

describe('a text in an email', () => {
  const HARD = [
    'budi@mail.co.id', 'https://a.example/x?y=1&z=a@b.c', 'www.shop.example', 'wa.me/62812', 'S.Kom', 'and/or', '24/12/2026', 'Rp1.500.000.000', '192.168.1.1',
    'a::b', 'C:\\Users\\x', 'Name:Budi', '10:30:15', '..a..b..', 'x@@y@z', 'full。stop', 'a．b．c', 'ｗｗｗ．ｘ．ｙ', 'a\u200b.b', 'dots…more', '(@budi.s)', 'WWW.X', 'http://', '://', 'node.js:8080/path',
    '1.2.3.4.5', 'a.1', '1.a', '@', '.', '½', 'a⁄b', 'mailto:a@b.c', 'x\u2028y', 'tab\there', '2026-12-24T10:00:00.000Z', 'ftp://1.2.3.4:21', '٣.٤', 'a\ue000.b',
  ]
  it('is always one Instatic accepts', () => {
    // A fixed sequence, so a failure can be repeated.
    let seed = 7
    const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below
    const pieces = [...'.:/\\@ 1a…。．', 'www', '://', 'ａ', '12', 'x.y', '…']
    const made = Array.from({ length: 20_000 }, () => Array.from({ length: 1 + next(9) }, () => pieces[next(pieces.length)]).join(''))
    const refused = [...HARD, ...made].map((text) => [text, mailSafe(text)] as const).filter(([, safe]) => mailValueProblem('text', safe) !== null)
    expect(refused).toEqual([])
  })
  it('stays readable', () => {
    expect(mailSafe('Rp150.000, jam 10:30')).toBe('Rp150.000, jam 10:30')
    expect(mailSafe('Budi: budi@mail.com')).toBe('Budi: budi (at) mail (dot) com')
    expect(mailSafe('S.Kom')).toBe('S. Kom')
  })
  it('renders through the real templates, whatever is in it', () => {
    for (const template of pluginMailTemplateDefinitions(manifest).filter((item) => item.key.includes('~alert'))) {
      const given = { subject: mailSubject('Dari {x} budi@mail.com'), ...mailVariables(HARD.join('\n')), adminLink: `${SITE}/admin/data?table=a&row=b` }
      const mail = renderMailTemplate({ key: template.key, subject: template.defaultSubject, body: template.defaultBody, variables: template.variables }, { 'site.name': 'Site', 'site.url': SITE, ...given })
      expect(mail.refused).toEqual([])
      expect(mail.missing).toEqual([])
      expect(mail.html).toContain('href="https://site.example/admin/data?table=a&amp;row=b"')
      expect(mail.html.match(/<a /g)).toHaveLength(1)
    }
  })
  it('keeps every line, also when there are too many', () => {
    const lines = mailLines(Array.from({ length: 40 }, (_, index) => `n${index}`).join('\n\n'))
    expect(lines).toHaveLength(MAIL_LINES)
    expect(lines.at(-1)).toContain('n39')
  })
})

// -- The plugin on a stand-in site.

type Row = Record<string, unknown>
function createCollection(uniqueField: string) {
  const rows: PluginRecord[] = []
  let count = 0
  const copy = (record: PluginRecord) => structuredClone(record)
  const matches = (value: unknown, wanted: unknown) => (typeof wanted === 'object' && wanted !== null ? Number(value) <= (wanted as { lte: number }).lte : value === wanted)
  return {
    rows,
    async list({ filter = {}, limit = 100 }: { filter?: Row; limit?: number } = {}) {
      const found = rows.filter((row) => Object.entries(filter).every(([key, wanted]) => matches(row.data[key], wanted)))
      return { records: found.slice(0, limit).map(copy), totalCount: found.length }
    },
    async getByKey(key: string) {
      const found = rows.find((row) => row.uniqueKey === key)
      return found ? copy(found) : null
    },
    async createIfAbsent(data: Row) {
      const found = rows.find((row) => row.uniqueKey === String(data[uniqueField]))
      if (found) return { created: false, record: copy(found) }
      const at = new Date().toISOString()
      const record = { id: `r${++count}`, pluginId: manifest.id, resourceId: '', data: structuredClone(data), uniqueKey: String(data[uniqueField]), version: 0, createdAt: at, updatedAt: at } as PluginRecord
      rows.push(record)
      return { created: true, record: copy(record) }
    },
    async update(id: string, data: Row, { ifVersion }: { ifVersion?: number } = {}) {
      const found = rows.find((row) => row.id === id)
      if (!found) return null
      if (ifVersion !== undefined && ifVersion !== found.version) throw new Error('storage_conflict: changed')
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

const realFetch = globalThis.fetch
const realNow = Date.now
const settle = () => new Promise((done) => setTimeout(done, 20))

async function createSite() {
  const settings: Row = {}
  const collections = new Map(manifest.resources!.map((resource) => [resource.id, createCollection(resource.uniqueField!)]))
  const routes = new Map<string, (ctx: unknown) => Promise<{ status: number; body: string }>>()
  const hooks = new Map<string, (payload: never) => Promise<void>>()
  const tables = [{ slug: 'contact', name: 'Contact', fields: COLUMNS }]
  const rows = new Map<string, Row>()
  const mails: { template: string; to: { address: string }; variables: Record<string, string> }[] = []
  const telegrams: { chat_id: string; text: string }[] = []
  const logs: string[] = []
  const world = { mailError: '', telegram: 'ok' as 'ok' | 'down' | 'blocked' | 'slow' }
  let sweep: () => Promise<void> = async () => {}
  let clock = 0
  Date.now = () => realNow() + clock

  globalThis.fetch = (async (input: string, init: RequestInit) => {
    const [, bot, method] = new URL(input).pathname.split('/')
    if (world.telegram === 'down') throw new Error(`no route to ${input}`)
    if (world.telegram === 'slow') await new Promise(() => {})
    if (bot !== `bot${TOKEN}`) return Response.json({ ok: false, error_code: 401, description: 'Unauthorized' })
    if (method === 'getMe') return Response.json({ ok: true, result: { username: 'shop_bot' } })
    if (method === 'getUpdates') {
      return Response.json({ ok: true, result: [{ message: { chat: { id: 5, first_name: 'Ani' } } }, { my_chat_member: { chat: { id: -100, title: 'Team' } } }, { message: { chat: { id: 5, first_name: 'Ani' } } }] })
    }
    if (world.telegram === 'blocked') return Response.json({ ok: false, error_code: 403, description: 'Forbidden' })
    telegrams.push(JSON.parse(String(init.body)))
    return Response.json({ ok: true, result: {} })
  }) as typeof fetch

  const route = async (path: string, _capability: string, handler: never) => { routes.set(path, handler) }
  await activate({
    plugin: { id: manifest.id, log: (...parts: unknown[]) => logs.push(parts.join(' ')) },
    cms: {
      routes: { get: route, post: route },
      site: { publicUrl: async () => SITE },
      settings: { get: (key: string) => settings[key], replace: async (next: Row) => { Object.assign(settings, next) } },
      storage: { collection: (id: string) => collections.get(id) },
      content: {
        tables: { list: async () => tables, get: async (slug: string) => tables.find((table) => table.slug === slug) ?? null },
        table: () => ({ get: async (id: string) => (rows.has(id) ? { id, cells: rows.get(id), createdAt: '2026-12-24T03:05:00.000Z' } : null) }),
      },
      mail: {
        send: async (input: (typeof mails)[number]) => {
          if (world.mailError) throw new Error(world.mailError)
          const declared = manifest.mail!.templates.find((item) => item.key === input.template)!.variables
          for (const { name, kind } of declared) {
            const problem = mailValueProblem(kind, input.variables[name]!)
            if (problem) throw new Error(`variable_not_allowed: ${name} ${problem}`)
          }
          mails.push(input)
          return 'queued'
        },
      },
      hooks: { on: async (name: string, handler: never) => { hooks.set(name, handler) } },
      schedule: { register: async ({ handler }: { handler: () => Promise<void> }) => { sweep = handler } },
    },
  } as unknown as ServerPluginApi)

  const call = async (path: string, body: unknown = {}) => {
    const { status, body: text } = await routes.get(path)!({ body })
    return { status, json: JSON.parse(text) as Row & { error?: string } }
  }
  let made = 0
  return {
    settings, tables, rows, mails, telegrams, logs, world, call, waiting: collections.get('waiting')!.rows, stored: collections,
    async add(cells: Row = CELLS, actor: Row = { kind: 'system' }, table = tables[0]!.slug) {
      const id = `row${++made}`
      rows.set(id, cells)
      await hooks.get('content.entry.created')!({ tableSlug: table, entryId: id, actor } as never)
      return id
    },
    failed: (reference: string) => hooks.get('mail.failed')!({ reference } as never),
    async later(minutes: number) { clock += minutes * 60_000; await sweep() },
    async state() { return (await call('/state')).json as unknown as { alerts: Alert[]; results: Record<string, { sentAt: string; problem: string }>; hasToken: boolean } },
  }
}

let site: Awaited<ReturnType<typeof createSite>>
const alert = (change: Partial<Alert> = {}): Alert => ({
  ...newAlert('en', 'alert00001'), tables: [{ slug: 'contact', columns: {} }],
  email: { on: true, to: ['owner@example.test'], subject: 'From {Name}', text: '{all fields}' }, telegram: { on: true, text: '{Name}: {E-mail}' }, ...change,
})
const NO_MAIL = { on: false, to: [], subject: '', text: '' }

beforeEach(async () => {
  site = await createSite()
  expect((await site.call('/telegram/token', { token: TOKEN })).json.bot).toBe('shop_bot')
  expect((await site.call('/telegram/chat', { id: '5', name: 'Ani' })).status).toBe(200)
  site.telegrams.length = 0
})
afterEach(() => {
  globalThis.fetch = realFetch
  Date.now = realNow
})

describe('a new entry', () => {
  it('is told by email and Telegram, once', async () => {
    expect((await site.call('/alert', { alert: alert() })).json).toEqual({ ok: true })
    await site.add()
    await settle()
    expect(site.telegrams).toMatchObject([{ chat_id: '5', text: 'Budi: budi@mail.com' }])
    expect(site.mails).toHaveLength(1)
    expect(site.mails[0]).toMatchObject({ template: 'alert-en', to: { address: 'owner@example.test' }, variables: { subject: 'From Budi', line1: 'Name: Budi', line2: 'E-mail: budi (at) mail (dot) com', adminLink: `${SITE}/admin/data?table=contact&row=row1` } })
    await site.later(60)
    expect(site.telegrams).toHaveLength(1)
    expect(site.waiting).toHaveLength(0)
    expect((await site.state()).results['alert00001.email']).toMatchObject({ problem: '' })
  })
  it('goes only where it is ticked, and nowhere when the alert is off', async () => {
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    await site.add()
    await site.call('/alert/on', { id: 'alert00001', on: false })
    await site.add()
    await settle()
    expect([site.mails.length, site.telegrams.length]).toEqual([0, 1])
  })
  it('does not keep the visitor waiting', async () => {
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    site.world.telegram = 'slow'
    const quick = await Promise.race([site.add().then(() => 'answered'), new Promise((done) => setTimeout(done, 500, 'waited'))])
    expect(quick).toBe('answered')
  })
  it('typed in the admin is told when it is filled in', async () => {
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    const id = await site.add({ c1: '' }, { kind: 'user', userId: 'u' })
    await site.later(5)
    expect(site.telegrams).toHaveLength(0)
    site.rows.set(id, CELLS)
    await site.later(10)
    expect(site.telegrams).toHaveLength(1)
  })
  it('that is deleted in the meantime is not told', async () => {
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    site.world.telegram = 'down'
    site.rows.delete(await site.add())
    await settle()
    site.world.telegram = 'ok'
    await site.later(10)
    expect([site.telegrams.length, site.waiting.length]).toEqual([0, 0])
  })
  it('keeps no answers of visitors', async () => {
    await site.call('/alert', { alert: alert() })
    site.world.telegram = 'down'
    site.world.mailError = 'down'
    await site.add()
    await settle()
    expect(site.waiting).toHaveLength(2)
    expect(JSON.stringify([...site.stored.values()].map((collection) => collection.rows))).not.toContain('budi@mail.com')
  })
})

describe('an alert for several tables', () => {
  const BOTH = [{ slug: 'contact', columns: {} }, { slug: 'orders', columns: {} }]
  const ORDER = { o1: 'Sari', o2: 3 }
  beforeEach(() => {
    site.tables.push({ slug: 'orders', name: 'Orders', fields: [{ id: 'o1', label: 'Name', type: 'text' }, { id: 'o2', label: 'Pieces', type: 'number' }] })
  })
  it('fills in each one with its own columns, and leaves out what it does not have', async () => {
    const text = '{table name}: {Name} {E-mail}{Pieces}'
    expect((await site.call('/alert', { alert: alert({ tables: BOTH, email: NO_MAIL, telegram: { on: true, text } }) })).json).toEqual({ ok: true })
    await site.add()
    await site.add(ORDER, { kind: 'system' }, 'orders')
    await settle()
    expect(site.telegrams.map((item) => item.text)).toEqual(['Contact: Budi budi@mail.com', 'Orders: Sari 3'])
  })
  it('refuses only what no table has, and hears no table that is not in it', async () => {
    const telegram = { on: true, text: '{E-mail}' }
    expect((await site.call('/alert', { alert: alert({ tables: [BOTH[1]!], email: NO_MAIL, telegram }) })).json.error).toContain('not a column of Orders')
    expect((await site.call('/alert', { alert: alert({ tables: BOTH, email: NO_MAIL, telegram: { on: true, text: '{Nope}' } }) })).json.error).toContain('Contact or Orders')
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    await site.add(ORDER, { kind: 'system' }, 'orders')
    await settle()
    expect(site.telegrams).toHaveLength(0)
  })
  it('tests with the table on the screen, and groups a rush by table', async () => {
    const both = alert({ tables: BOTH, email: NO_MAIL, telegram: { on: true, text: '{table name}' } })
    await site.call('/alert/test', { alert: both, table: 'orders' })
    expect(site.telegrams.map((item) => item.text)).toEqual(['Orders'])
    await site.call('/alert', { alert: both })
    site.world.telegram = 'down'
    for (let index = 0; index < 5; index++) { await site.add(); await site.add(ORDER, { kind: 'system' }, 'orders') }
    await settle()
    site.world.telegram = 'ok'
    await site.later(30)
    expect(site.telegrams.slice(1).map((item) => item.text.split('\n')[0]).sort()).toEqual(['There are 5 new entries in Contact.', 'There are 5 new entries in Orders.'])
  })
})

describe('when it cannot be sent', () => {
  it('is tried again, says why, and forgets the problem afterwards', async () => {
    await site.call('/alert', { alert: alert() })
    site.world.telegram = 'down'
    await site.add()
    await settle()
    expect(site.mails).toHaveLength(1)
    expect((await site.state()).results['alert00001.telegram']!.problem).toContain('did not answer')
    site.world.telegram = 'ok'
    await site.later(5)
    expect(site.telegrams).toHaveLength(1)
    expect((await site.state()).results['alert00001.telegram']!.problem).toBe('')
  })
  it('gives up after a day', async () => {
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    site.world.telegram = 'blocked'
    await site.add()
    await settle()
    await site.later(25 * 60)
    expect(site.waiting).toHaveLength(0)
    expect((await site.state()).results['alert00001.telegram']!.problem).toContain('press Start')
  })
  it('a rush becomes one message', async () => {
    await site.call('/alert', { alert: alert({ telegram: { on: false, text: '' } }) })
    site.world.mailError = 'This plugin has already sent 20 emails to that recipient this hour.'
    for (let index = 0; index < 7; index++) await site.add()
    await settle()
    expect((await site.state()).results['alert00001.email']!.problem).toContain('together in one email')
    site.world.mailError = ''
    await site.later(61)
    expect(site.mails).toMatchObject([{ template: 'many-en', variables: { count: '7', table: 'Contact' } }])
    expect(site.waiting).toHaveLength(0)
  })
  it('rows added in the admin are told together too, without the empty ones', async () => {
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    for (const cells of [CELLS, CELLS, { c1: '' }, CELLS, CELLS]) await site.add(cells, { kind: 'user', userId: 'u' })
    await site.later(5)
    expect(site.telegrams.map(({ text }) => text)).toEqual([`There are 4 new entries in Contact.\n${SITE}/admin/data?table=contact`])
    expect(site.waiting).toHaveLength(1)
  })
  it('hears from the mail queue', async () => {
    await site.call('/alert', { alert: alert() })
    await site.failed('alert00001')
    await site.failed('test')
    expect(Object.keys((await site.state()).results)).toEqual(['alert00001.email'])
  })
  it('never writes the bot token down', async () => {
    await site.call('/alert', { alert: alert() })
    site.world.telegram = 'down'
    await site.add()
    await settle()
    const seen = JSON.stringify([site.logs, await site.state(), [...site.stored.values()].map((collection) => collection.rows)])
    expect(seen).not.toContain(TOKEN)
  })
})

describe('the settings', () => {
  it('refuse what cannot work, in words', async () => {
    const refused = async (change: Partial<Alert>) => (await site.call('/alert', { alert: alert(change) })).json.error
    expect(await refused({ tables: [] })).toContain('table')
    expect(await refused({ tables: [{ slug: 'secret', columns: {} }] })).toContain('cannot be read')
    expect(await refused({ email: NO_MAIL, telegram: { on: false, text: '' } })).toContain('Tick')
    expect(await refused({ email: { ...alert().email, to: ['nobody'] } })).toContain('not an email address')
    expect(await refused({ telegram: { on: true, text: '{Nmae}' } })).toContain('{Nmae}')
    await site.call('/telegram/disconnect')
    expect(await refused({})).toContain('Connect Telegram')
    expect((await site.state()).hasToken).toBe(false)
  })
  it('refuse a wrong token and keep the old one', async () => {
    expect((await site.call('/telegram/token', { token: 'hello' })).status).toBe(400)
    expect((await site.call('/telegram/token', { token: '987654321:another-token-nobody-knows-000000000' })).json.error).toContain('BotFather')
    expect(site.settings.botToken).toBe(TOKEN)
  })
  it('find the chats, newest first', async () => {
    expect((await site.call('/telegram/chats')).json.chats).toEqual([{ id: '5', name: 'Ani' }, { id: '-100', name: 'Team' }])
  })
  it('send a test of a text that is not saved', async () => {
    expect((await site.call('/alert/test', { alert: alert() })).json.sent).toEqual(['owner@example.test', 'Telegram'])
    expect(site.telegrams[0]!.text).toBe('Budi: budi@example.com')
    expect((await site.state()).alerts).toEqual([])
  })
  it('follow a table that is renamed, and no other table', async () => {
    await site.call('/alert', { alert: alert({ email: NO_MAIL }) })
    site.tables[0] = { slug: 'other', name: 'Other', fields: [{ id: 'z', label: 'Name', type: 'text' }] }
    await site.add()
    site.tables[0] = { slug: 'messages', name: 'Messages', fields: COLUMNS }
    await site.add()
    await settle()
    expect(site.telegrams).toHaveLength(1)
    expect((await site.state()).alerts[0]!.tables[0]!.slug).toBe('messages')
  })
  it('forget everything of a deleted alert', async () => {
    await site.call('/alert', { alert: alert() })
    site.world.telegram = 'down'
    await site.add()
    await settle()
    await site.call('/alert/delete', { id: 'alert00001' })
    expect(site.waiting).toHaveLength(0)
    expect((await site.state()).results).toEqual({})
  })
})
