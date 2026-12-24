/** What the owner set for each product: what buyers open (links and texts, in the owner's order) and the parts it is sold with. */
import { NO_PARTS, type Parts } from '../shared/parts'
import type { Collection } from './records'
import { listAll, parseJson, putByKey } from './records'

export interface DeliveryItem {
  kind: 'link' | 'text'
  label: string
  /** The address, or the text. */
  value: string
}

export interface Setup {
  items: DeliveryItem[]
  parts: Parts
}
/** Whether buying it leads to anything: something to open, or something the owner does. */
export const isReady = ({ items, parts }: Setup) => items.length > 0 || parts.task !== null

const MAX_ITEMS = 50
const MAX_LABEL = 200
const MAX_TEXT = 5000
const LINK = /^(https?:\/\/[^\s/?#]+[^\s]*|\/(?![/\\])\S*)$/i

/** The items as they will be kept, or what is wrong with them. */
export function readItems(input: unknown): { items: DeliveryItem[] } | { problem: string } {
  if (!Array.isArray(input) || input.length > MAX_ITEMS) return { problem: `A product can have at most ${MAX_ITEMS} items.` }
  const items: DeliveryItem[] = []
  for (const entry of input as Partial<DeliveryItem>[]) {
    const kind = entry?.kind === 'text' ? 'text' : 'link'
    const label = String(entry?.label ?? '').trim()
    const value = String(entry?.value ?? '').trim()
    if (!label && !value) continue
    if (!label || label.length > MAX_LABEL) return { problem: `Give every item a name of at most ${MAX_LABEL} characters.` }
    if (!value || value.length > MAX_TEXT) return { problem: `"${label}" needs something to open or read, at most ${MAX_TEXT} characters.` }
    if (kind === 'link' && !LINK.test(value)) return { problem: `The link of "${label}" must start with https:// or with / for a page of this website.` }
    items.push({ kind, label, value })
  }
  return { items }
}

export type SetupStore = ReturnType<typeof createSetupStore>

export function createSetupStore(collection: Collection) {
  const read = (data: Record<string, unknown> | undefined): Setup => ({
    items: parseJson<DeliveryItem[]>(data?.items, []),
    // `again` is a field of its own since version 1.1, before there were parts.
    parts: { ...NO_PARTS, ...parseJson<Partial<Parts>>(data?.parts, {}), again: data?.again === true },
  })
  return {
    /** Per product id, for the products asked for. */
    async of(productIds: string[]): Promise<Map<string, Setup>> {
      const ids = [...new Set(productIds)]
      const found = await Promise.all(ids.map((id) => collection.getByKey(id)))
      return new Map(ids.map((id, index) => [id, read(found[index]?.data)]))
    },
    async all(): Promise<Map<string, Setup>> {
      return new Map((await listAll(collection)).map(({ data }) => [String(data.productId), read(data)]))
    },
    save: (productId: string, { items, parts }: Setup) =>
      putByKey(collection, { productId, type: 'online', items: JSON.stringify(items), parts: JSON.stringify(parts), again: parts.again }),
  }
}
