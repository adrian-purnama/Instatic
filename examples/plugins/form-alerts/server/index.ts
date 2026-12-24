import type { ServerPluginApi } from '@instatic-cms/plugin-sdk'
import { alertProblem, CHANNELS, elsewhere, readAlert, readConfig, type Alert, type AlertTable, type Channel, type Config } from '../shared/alert'
import {
  columnMap, fillText, forTelegram, isBlank, mailSafe, mailSubject, mailVariables, sampleEntry, unknownNames, type Column, type Entry,
} from '../shared/message'
import { createOutbox, type Waiting } from './outbox'
import { deleteByKey, parseJson, putByKey } from './records'
import { botName, looksLikeToken, recentChats, sendTelegram, TelegramError } from './telegram'

const MAX_ALERTS = 50
const SWEEP_MS = 45_000

/** Words for the owner, sent back as they are. */
class Refusal extends Error {}

const answer = (status: number, body: unknown) => ({
  __response: true, status, body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' },
})
const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'It could not be sent.')

export async function activate(api: ServerPluginApi): Promise<void> {
  const { content } = api.cms
  const configs = api.cms.storage.collection('config')
  const alerts = api.cms.storage.collection('alerts')
  const results = api.cms.storage.collection('results')

  const config = async (): Promise<Config> => readConfig(parseJson((await configs.getByKey('config'))?.data.value))
  const saveConfig = (value: Config) => putByKey(configs, { key: 'config', value: JSON.stringify(value) })
  const token = () => String(api.cms.settings.get('botToken') ?? '').trim()

  async function listAlerts(): Promise<Alert[]> {
    const { records } = await alerts.list({ limit: MAX_ALERTS * 2 })
    return records.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1)).map((record) => readAlert(parseJson(record.data.value)))
  }
  async function findAlert(id: string): Promise<Alert | null> {
    const record = await alerts.getByKey(id)
    return record ? readAlert(parseJson(record.data.value)) : null
  }
  const saveAlert = (alert: Alert) => putByKey(alerts, { key: alert.id, value: JSON.stringify(alert) })

  /**
   * Alerts name their tables by address name. When a table got another
   * one, the alerts move along: if one table is gone, one is new, and the new
   * one has every column the alert knew.
   */
  async function followRenames(all: Alert[]): Promise<Alert[]> {
    const readable = (await content.tables.list()).map((table) => table.slug)
    const used = all.flatMap((alert) => alert.tables.map((table) => table.slug))
    const lost = new Set(used.filter((slug) => !readable.includes(slug)))
    const fresh = readable.filter((slug) => !used.includes(slug))
    if (lost.size !== 1 || fresh.length !== 1) return all
    const ids = new Set((await content.tables.get(fresh[0]!))?.fields.map((field) => field.id))
    const same = ({ slug, columns }: AlertTable) => lost.has(slug) && Object.values(columns).length > 0 && Object.values(columns).every((id) => ids.has(id))
    const moved = all.map((alert) => (alert.tables.some(same) ? { ...alert, tables: alert.tables.map((table) => (same(table) ? { ...table, slug: fresh[0]! } : table)) } : alert))
    for (const alert of moved) if (!all.includes(alert)) await saveAlert(alert)
    return moved
  }

  /** The table or one entry in the admin. */
  async function adminLink(table: string, entryId = ''): Promise<string> {
    const site = await api.cms.site.publicUrl()
    return site ? `${site.replace(/\/+$/, '')}/admin/data?table=${encodeURIComponent(table)}${entryId ? `&row=${encodeURIComponent(entryId)}` : ''}` : ''
  }

  // -- Sending.

  async function mail(to: string, template: string, variables: Record<string, string>, link: string, reference: string) {
    if (!link) throw new Error('The site has no public address yet, so an email cannot link to it.')
    let state: string
    try {
      state = await api.cms.mail.send({ template, to: { address: to }, variables: { ...variables, adminLink: link }, reference })
    } catch (err) {
      const said = messageOf(err)
      if (/this hour/.test(said)) throw new Error('The most emails for one hour are sent. The rest follow, together in one email.', { cause: err })
      throw err
    }
    if (state === 'disabled') throw new Error('This email is turned off under Email, Templates.')
  }

  async function sendEntry(alert: Alert, table: string, channel: Channel, to: string, entry: Entry, settings: Config, reference: string) {
    const remembered = alert.tables.find((item) => item.slug === table)?.columns
    const fill = (text: string) => fillText(text, entry, settings, remembered, elsewhere(alert, table))
    if (channel === 'email') {
      const { subject, text } = alert.email
      // The link is the button below the text: an email may not carry an address inside it.
      const variables = { subject: mailSubject(fill(subject)), ...mailVariables(fill(text)) }
      return mail(to, `alert-${settings.language}`, variables, entry.link, reference)
    }
    if (!token() || !settings.chat) throw new TelegramError('Telegram is not connected. Do that under Settings.')
    await sendTelegram(token(), settings.chat.id, forTelegram(fill(alert.telegram.text)) || entry.tableName)
  }

  const hasTable = (alert: Alert, slug: string) => alert.tables.some((table) => table.slug === slug)

  /** The alert a message is for, unless it was turned off, deleted or changed since. */
  async function stillWanted({ alertId, table, channel, to }: Waiting): Promise<Alert | null> {
    const alert = await findAlert(alertId)
    if (!alert?.on || !hasTable(alert, table) || !alert[channel].on || (channel === 'email' && !alert.email.to.includes(to))) return null
    return alert
  }

  const outbox = createOutbox(api.cms.storage.collection('waiting'), {
    async ready({ table: slug, entryId }) {
      const table = await content.tables.get(slug)
      const row = table && (await content.table(table.slug).get(entryId))
      // What is gone needs no waiting either: sending it finds that out.
      return !table || !row || !isBlank(table.fields as Column[], row.cells)
    },
    async one(item) {
      const alert = await stillWanted(item)
      const table = alert && (await content.tables.get(item.table))
      const row = table && (await content.table(table.slug).get(item.entryId))
      if (!alert || !table || !row) return 'gone'
      const columns = table.fields as Column[]
      const entry: Entry = { tableName: table.name, columns, cells: row.cells, createdAt: row.createdAt, link: await adminLink(table.slug, row.id) }
      await sendEntry(alert, table.slug, item.channel, item.to, entry, await config(), item.alertId)
      return 'sent'
    },
    async many(items) {
      const item = items[0]!
      const alert = await stillWanted(item)
      const table = alert && (await content.tables.get(item.table))
      if (!alert || !table) return 'gone'
      const settings = await config()
      const link = await adminLink(table.slug)
      if (item.channel === 'email') {
        await mail(item.to, `many-${settings.language}`, { count: String(items.length), table: mailSafe(table.name) }, link, item.alertId)
      } else {
        if (!token() || !settings.chat) throw new TelegramError('Telegram is not connected. Do that under Settings.')
        const words = settings.language === 'id' ? `Ada ${items.length} data baru di ${table.name}.` : `There are ${items.length} new entries in ${table.name}.`
        await sendTelegram(token(), settings.chat.id, [words, link].filter(Boolean).join('\n'))
      }
      return 'sent'
    },
    async result({ alertId, channel }, problem) {
      if (!(await findAlert(alertId))) return
      const key = `${alertId}.${channel}`
      const before = await results.getByKey(key)
      await putByKey(results, { key, sentAt: problem ? String(before?.data.sentAt ?? '') : new Date().toISOString(), problem: problem ?? '' })
    },
  })

  await api.cms.hooks.on('content.entry.created', async ({ tableSlug, entryId, actor }) => {
    let all = await listAlerts()
    if (!all.some((alert) => hasTable(alert, tableSlug))) all = await followRenames(all)
    const keys: string[] = []
    for (const alert of all) {
      if (alert.on && hasTable(alert, tableSlug)) keys.push(...(await outbox.add(alert, tableSlug, entryId, actor.kind === 'user')))
    }
    // Not waited for: the visitor's form gets its answer now. What does not get through is sent by the job below.
    if (keys.length > 0) void outbox.sendNow(keys).catch((err: unknown) => api.plugin.log('An alert was not sent right away:', messageOf(err)))
  })

  // The mail queue has given up on an email: say so where the owner looks.
  await api.cms.hooks.on('mail.failed', async ({ reference }) => {
    const id = String(reference ?? '')
    if (!(await findAlert(id))) return
    const key = `${id}.email`
    const before = await results.getByKey(key)
    await putByKey(results, { key, sentAt: String(before?.data.sentAt ?? ''), problem: 'An email did not arrive. See Activity for the reason.' })
  })

  await api.cms.schedule.register({
    id: 'send-waiting', cadence: { interval: 'every', minutes: 5 }, overlap: 'skip', maxDurationMs: 60_000,
    handler: () => outbox.sweep(Date.now() + SWEEP_MS),
  })

  // -- The admin screen.

  type Body = Record<string, unknown>
  /** A route whose refusals are words, and whose other errors go to the log. */
  const respond = (work: (body: Body) => Promise<unknown>) => async ({ body }: { body?: unknown }) => {
    try {
      return answer(200, (await work((body ?? {}) as Body)) ?? { ok: true })
    } catch (err) {
      if (err instanceof Refusal || err instanceof TelegramError) return answer(400, { error: err.message })
      api.plugin.log('A request failed:', messageOf(err))
      return answer(500, { error: 'Something went wrong. Try again.' })
    }
  }

  await api.cms.routes.get('/state', 'plugins.configure', respond(async () => {
    const [settings, summaries, found, last] = await Promise.all([config(), content.tables.list(), listAlerts().then(followRenames), results.list({ limit: 1000 })])
    const tables = await Promise.all(summaries.map(({ slug }) => content.tables.get(slug)))
    return {
      config: settings,
      hasToken: token() !== '',
      alerts: found,
      tables: tables.filter((table) => table !== null).map(({ slug, name, fields }) => ({ slug, name, columns: fields })),
      results: Object.fromEntries(last.records.map(({ data }) => [String(data.key), { sentAt: String(data.sentAt ?? ''), problem: String(data.problem ?? '') }])),
      site: await api.cms.site.publicUrl(),
    }
  }))

  interface ReadTable { name: string; slug: string; columns: Column[] }
  /** An alert that can be used, with its tables as they are now. */
  async function checked(value: unknown): Promise<{ alert: Alert; tables: ReadTable[] }> {
    const given = readAlert(value)
    const problem = alertProblem(given, token() !== '' && (await config()).chat !== null)
    if (problem) throw new Refusal(problem)
    const tables: ReadTable[] = []
    const remembered: AlertTable[] = []
    for (const { slug, columns: before } of given.tables) {
      const table = await content.tables.get(slug)
      if (!table) throw new Refusal(`The table “${slug}” cannot be read. Remove it, or add it again.`)
      const columns = table.fields as Column[]
      tables.push({ name: table.name, slug, columns })
      // Old names of columns that still exist are kept, so a text that uses one goes on working.
      const now = columnMap(columns)
      const old = Object.entries(before).filter(([, columnId]) => Object.values(now).includes(columnId))
      remembered.push({ slug, columns: { ...Object.fromEntries(old), ...now } })
    }
    const alert = { ...given, tables: remembered }
    const texts = [...(alert.email.on ? [alert.email.subject, alert.email.text] : []), ...(alert.telegram.on ? [alert.telegram.text] : [])]
    // A column of one table is enough: for the others it stays empty.
    const [unknown] = texts.flatMap((text) => tables.map(({ columns }, index) => unknownNames(text, columns, remembered[index]!.columns)).reduce((all, some) => all.filter((name) => some.includes(name))))
    if (unknown !== undefined) throw new Refusal(`{${unknown}} is not a column of ${tables.map(({ name }) => name).join(' or ')}. Pick one from the list, or remove it.`)
    return { alert, tables }
  }

  await api.cms.routes.post('/alert', 'plugins.configure', respond(async (body) => {
    const { alert } = await checked(body.alert)
    if (!(await findAlert(alert.id)) && (await listAlerts()).length >= MAX_ALERTS) throw new Refusal(`There can be ${MAX_ALERTS} alerts at most.`)
    await saveAlert(alert)
  }))

  await api.cms.routes.post('/alert/on', 'plugins.configure', respond(async ({ id, on }) => {
    const alert = await findAlert(String(id))
    if (!alert) throw new Refusal('This alert no longer exists.')
    await saveAlert({ ...alert, on: on === true })
  }))

  await api.cms.routes.post('/alert/delete', 'plugins.configure', respond(async (body) => {
    const id = String(body.id)
    await deleteByKey(alerts, id)
    for (const channel of CHANNELS) await deleteByKey(results, `${id}.${channel}`)
    await outbox.forget(id)
  }))

  /** Sends the text as it is on the screen, saved or not, with made-up values for one of its tables. */
  await api.cms.routes.post('/alert/test', 'plugins.configure', respond(async (body) => {
    const { alert, tables } = await checked(body.alert)
    const table = tables.find(({ slug }) => slug === body.table) ?? tables[0]!
    const settings = await config()
    const entry = sampleEntry(table.name, table.columns, await adminLink(table.slug))
    const sent: string[] = []
    try {
      for (const to of alert.email.on ? alert.email.to : []) {
        await sendEntry(alert, table.slug, 'email', to, entry, settings, 'test')
        sent.push(to)
      }
      if (alert.telegram.on) {
        await sendEntry(alert, table.slug, 'telegram', '', entry, settings, 'test')
        sent.push('Telegram')
      }
    } catch (err) {
      throw new Refusal(`${sent.length > 0 ? `Sent to ${sent.join(', ')}, but then: ` : ''}${messageOf(err)}`, { cause: err })
    }
    return { sent }
  }))

  await api.cms.routes.post('/config', 'plugins.configure', respond(async (body) => {
    const { language, offset } = readConfig(body)
    await saveConfig({ ...(await config()), language, offset })
  }))

  await api.cms.routes.post('/telegram/token', 'plugins.configure', respond(async (body) => {
    const given = String(body.token ?? '').trim()
    if (!looksLikeToken(given)) throw new Refusal('That is not a bot token. It looks like 123456789:AAE… and comes from @BotFather.')
    const bot = await botName(given)
    await api.cms.settings.replace({ botToken: given })
    // Another bot does not know the old chat.
    await saveConfig({ ...(await config()), chat: null })
    return { bot }
  }))

  await api.cms.routes.post('/telegram/chats', 'plugins.configure', respond(async () => {
    if (!token()) throw new Refusal('Save the bot token first.')
    return { chats: await recentChats(token()) }
  }))

  await api.cms.routes.post('/telegram/chat', 'plugins.configure', respond(async (body) => {
    const settings = await config()
    const { chat } = readConfig({ ...settings, chat: body })
    if (!token()) throw new Refusal('Save the bot token first.')
    if (!chat) throw new Refusal('That is not a chat ID. It is a number, such as 123456789, or -100… for a group.')
    await sendTelegram(token(), chat.id, settings.language === 'id' ? '✅ Terhubung. Pemberitahuan akan masuk ke sini.' : '✅ Connected. Your alerts will arrive here.')
    await saveConfig({ ...settings, chat })
  }))

  await api.cms.routes.post('/telegram/disconnect', 'plugins.configure', respond(async () => {
    await api.cms.settings.replace({ botToken: '' })
    await saveConfig({ ...(await config()), chat: null })
  }))
}
