/** The plugin's own records, read into types and written back without losing anyone's change. */
import type { PluginRecord, ServerPluginApi } from '@instatic-cms/plugin-sdk'

export type Collection = ReturnType<ServerPluginApi['cms']['storage']['collection']>
type Filter = NonNullable<NonNullable<Parameters<Collection['list']>[0]>['filter']>

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

/** Every matching record, in pages of 1000. */
export async function listAll(collection: Collection, filter?: Filter): Promise<PluginRecord[]> {
  const all: PluginRecord[] = []
  for (;;) {
    const { records, totalCount } = await collection.list({ filter, limit: 1000, offset: all.length })
    all.push(...records)
    if (records.length === 0 || all.length >= totalCount) return all
  }
}

/** Writes the one record kept under a key, whatever was there. */
export async function putByKey(collection: Collection, data: Record<string, unknown>): Promise<void> {
  const { created, record } = await collection.createIfAbsent(data)
  if (!created) await collection.update(record.id, data)
}

/**
 * Reads the record of a key, changes it and writes it back; again from the
 * start when someone else wrote in between. `change` returns the same value
 * for "nothing to do", and may run more than once, so it must not act.
 */
export async function changeByKey<T>(
  collection: Collection,
  key: string,
  codec: { read: (record: PluginRecord) => T; write: (value: T) => Record<string, unknown> },
  change: (value: T) => T,
): Promise<{ before: T; after: T } | null> {
  for (let tries = 1; ; tries++) {
    const record = await collection.getByKey(key)
    if (!record) return null
    const before = codec.read(record)
    const after = change(before)
    if (after === before) return { before, after }
    try {
      await collection.update(record.id, codec.write(after), { ifVersion: record.version })
      return { before, after }
    } catch (err) {
      if (tries >= 8 || !(err instanceof Error && err.message.startsWith('storage_conflict:'))) throw err
    }
  }
}

/** One at a time per key, in this process. Storage stays the judge between processes. */
export function createLocks() {
  const tails = new Map<string, Promise<unknown>>()
  return async function withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = tails.get(key) ?? Promise.resolve()
    const run = before.then(work, work)
    const tail = run.catch(() => undefined)
    tails.set(key, tail)
    try {
      return await run
    } finally {
      if (tails.get(key) === tail) tails.delete(key)
    }
  }
}
