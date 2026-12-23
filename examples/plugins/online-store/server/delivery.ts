/** What a buyer gets for each product: links to open and texts to read, in the owner's order. */
import type { Collection } from './records'
import { listAll, parseJson, putByKey } from './records'

export interface DeliveryItem {
  kind: 'link' | 'text'
  label: string
  /** The address, or the text. */
  value: string
}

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

export type DeliveryStore = ReturnType<typeof createDeliveryStore>

export function createDeliveryStore(collection: Collection) {
  return {
    /** Items per product id, for the products asked for. A product without items is not ready to be sold. */
    async of(productIds: string[]): Promise<Map<string, DeliveryItem[]>> {
      const ids = [...new Set(productIds)]
      const found = await Promise.all(ids.map((id) => collection.getByKey(id)))
      return new Map(ids.map((id, index) => [id, parseJson<DeliveryItem[]>(found[index]?.data.items, [])]))
    },
    async all(): Promise<Map<string, DeliveryItem[]>> {
      return new Map((await listAll(collection)).map(({ data }) => [String(data.productId), parseJson<DeliveryItem[]>(data.items, [])]))
    },
    save: (productId: string, items: DeliveryItem[]) => putByKey(collection, { productId, type: 'online', items: JSON.stringify(items) }),
  }
}
