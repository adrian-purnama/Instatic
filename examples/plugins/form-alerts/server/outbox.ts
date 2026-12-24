/**
 * What still has to be sent. An entry is written down first and sent right
 * after, so a visitor's form never waits for Telegram, and nothing is lost
 * when an email server is away for a while. Only ids are kept: the entry is
 * read again when its message is made.
 */
import type { PluginRecord } from '@instatic-cms/plugin-sdk'
import type { Alert, Channel } from '../shared/alert'
import type { Collection } from './records'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** A new row in the admin is empty at first: time to fill it in. */
const BY_HAND_WAIT = 3 * MINUTE
/** How long one sender has for a message before another may try. */
const CLAIM = 2 * MINUTE
/** From this many on, one message tells them all. */
const MANY = 4
const BATCH = 500

export interface Waiting { alertId: string; table: string; entryId: string; channel: Channel; to: string; byHand: boolean; since: number }
/** `later`: try again. `gone`: nothing to tell any more. */
export type Outcome = 'sent' | 'later' | 'gone'
export interface Sender {
  /** Whether there is something to tell: a new row in the admin starts empty. */
  ready: (item: Waiting) => Promise<boolean>
  one: (item: Waiting) => Promise<Outcome>
  many: (items: Waiting[]) => Promise<Outcome>
  /** `null` when it went well, otherwise words for the owner. */
  result: (item: Waiting, problem: string | null) => Promise<void>
}

const read = ({ data }: PluginRecord): Waiting => ({
  alertId: String(data.alertId), table: String(data.table), entryId: String(data.entryId), channel: data.channel === 'telegram' ? 'telegram' : 'email',
  to: String(data.to ?? ''), byHand: data.byHand === true, since: Number(data.since),
})

export function createOutbox(waiting: Collection, sender: Sender, now: () => number = Date.now) {
  /** Notes an entry for everyone the alert goes to. Noting it twice changes nothing. */
  async function add(alert: Alert, table: string, entryId: string, byHand: boolean): Promise<string[]> {
    const targets: [Channel, string][] = [
      ...(alert.email.on ? alert.email.to.map((to): [Channel, string] => ['email', to]) : []),
      ...(alert.telegram.on ? [['telegram', ''] as [Channel, string]] : []),
    ]
    const keys: string[] = []
    for (const [channel, to] of targets) {
      const key = `${alert.id}.${entryId}.${channel}.${to}`
      const at = now()
      await waiting.createIfAbsent({ key, alertId: alert.id, table, entryId, channel, to, byHand, since: at, due: byHand ? at + BY_HAND_WAIT : at })
      keys.push(key)
    }
    return byHand ? [] : keys
  }

  /** Takes a message for this sender. False when another one has it. */
  async function claim(record: PluginRecord): Promise<PluginRecord | null> {
    try {
      return await waiting.update(record.id, { ...record.data, due: now() + CLAIM }, { ifVersion: record.version })
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('storage_conflict:')) return null
      throw err
    }
  }

  async function deliver(records: PluginRecord[], send: (items: Waiting[]) => Promise<Outcome>): Promise<void> {
    const mine = (await Promise.all(records.map(claim))).filter((record) => record !== null)
    if (mine.length === 0) return
    const items = mine.map(read)
    let outcome: Outcome
    let problem: string | null = null
    try {
      outcome = await send(items)
    } catch (err) {
      outcome = 'later'
      problem = err instanceof Error ? err.message.slice(0, 300) : 'It could not be sent.'
    }
    for (const [index, record] of mine.entries()) {
      const { since } = items[index]!
      if (outcome !== 'later' || now() - since > DAY) await waiting.delete(record.id)
      // Soon at first, then once an hour at most.
      else await waiting.update(record.id, { ...record.data, due: now() + Math.min(60 * MINUTE, Math.max(4 * MINUTE, (now() - since) / 2)) })
    }
    if (outcome === 'sent' || problem) await sender.result(items[0]!, problem)
  }
  const single = (record: PluginRecord) => deliver([record], ([item]) => sender.one(item!))

  return {
    add,
    /** Sends what was just noted. */
    async sendNow(keys: string[]): Promise<void> {
      for (const key of keys) {
        const record = await waiting.getByKey(key)
        if (record && Number(record.data.due) <= now()) await single(record)
      }
    },
    /** Sends everything whose time has come. A long row from one table for one address becomes one message. */
    async sweep(until = Infinity): Promise<void> {
      const { records } = await waiting.list({ filter: { due: { lte: now() } }, orderBy: { due: 'asc' }, limit: BATCH })
      const groups = new Map<string, PluginRecord[]>()
      for (const record of records) {
        const { alertId, table, channel, to } = read(record)
        const key = `${alertId}.${table}.${channel}.${to}`
        groups.set(key, [...(groups.get(key) ?? []), record])
      }
      for (const group of groups.values()) {
        const full: PluginRecord[] = []
        for (const record of group) {
          if (now() > until) return
          if (record.data.byHand !== true || (await sender.ready(read(record)))) full.push(record)
          // Still empty: looked at again in a while.
          else await deliver([record], async () => 'later')
        }
        if (now() > until) return
        if (full.length >= MANY) await deliver(full, sender.many)
        else for (const record of full) await single(record)
      }
    },
    /** Forgets what waits for an alert that is deleted. */
    async forget(alertId: string): Promise<void> {
      for (;;) {
        const { records } = await waiting.list({ filter: { alertId }, limit: BATCH })
        if (records.length === 0) return
        for (const record of records) await waiting.delete(record.id)
      }
    },
  }
}
