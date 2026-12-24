/** The plugin's own records: one JSON value under a key. */
import type { ServerPluginApi } from '@instatic-cms/plugin-sdk'

export type Collection = ReturnType<ServerPluginApi['cms']['storage']['collection']>

export function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return null
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

export async function putByKey(collection: Collection, data: Record<string, unknown>): Promise<void> {
  const { created, record } = await collection.createIfAbsent(data)
  if (!created) await collection.update(record.id, data)
}

export async function deleteByKey(collection: Collection, key: string): Promise<void> {
  const record = await collection.getByKey(key)
  if (record) await collection.delete(record.id)
}
