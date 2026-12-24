/**
 * How many are left, for products whose owner counts them.
 *
 * One record per product says how many there are (`count`) and which orders
 * hold some of them (`holds`). An order takes a hold when its payment opens,
 * and either sells it or lets it go. Every step names its order, so doing it
 * twice changes nothing and a step that broke off can simply be done again.
 */
import type { PluginRecord } from '@instatic-cms/plugin-sdk'
import { changeByKey, listAll, parseJson, type Collection } from './records'

interface Stock {
  productId: string
  /** The owner counts this product. */
  on: boolean
  /** Held ones included. Below zero when more was paid for than there was. */
  count: number
  holds: Record<string, number>
  /** Orders already taken off `count`, newest last. */
  sold: string[]
}

/** Long enough for an order that broke off to be finished by the hourly round. */
const REMEMBERED = 200

const codec = {
  read: ({ data }: PluginRecord): Stock => ({
    productId: String(data.productId), on: data.on === true, count: Number(data.count) || 0,
    holds: parseJson<Record<string, number>>(data.holds, {}), sold: parseJson<string[]>(data.sold, []),
  }),
  write: (stock: Stock) => ({ ...stock, holds: JSON.stringify(stock.holds), sold: JSON.stringify(stock.sold) }),
}
const heldBy = (stock: Stock, counts: (ref: string) => boolean) =>
  Object.entries(stock.holds).reduce((sum, [ref, pieces]) => (counts(ref) ? sum + pieces : sum), 0)
const without = (holds: Record<string, number>, gone: (ref: string) => boolean) => Object.fromEntries(Object.entries(holds).filter(([ref]) => !gone(ref)))

export type StockStore = ReturnType<typeof createStockStore>

export function createStockStore(collection: Collection) {
  const get = async (productId: string) => {
    const record = await collection.getByKey(productId)
    return record && codec.read(record)
  }
  const change = (productId: string, rule: (stock: Stock) => Stock) => changeByKey(collection, productId, codec, rule)

  return {
    /** How many each product has left to buy. Products nobody counts are not in it. Pieces held by the orders in `own` are still that buyer's to pay for. */
    async left(productIds: string[], own: Set<string> = new Set()): Promise<Map<string, number>> {
      const found = await Promise.all([...new Set(productIds)].map(get))
      return new Map(found.flatMap((stock) => (stock?.on ? [[stock.productId, Math.max(0, stock.count - heldBy(stock, (ref) => !own.has(ref)))] as const] : [])))
    },

    /** For the owner's screen: what is left, and what unpaid orders hold. */
    async all(): Promise<Map<string, { left: number; held: number }>> {
      const stocks = (await listAll(collection)).map(codec.read).filter((stock) => stock.on)
      return new Map(stocks.map((stock) => {
        const held = heldBy(stock, () => true)
        return [stock.productId, { left: Math.max(0, stock.count - held), held }] as const
      }))
    },

    /**
     * Keeps `pieces` for an order. False when there are not enough. A buyer who
     * changed their cart does not stand in their own way: when it is needed,
     * their earlier unpaid orders (`own`) let go first.
     */
    async hold(productId: string, ref: string, pieces: number, own: Set<string>): Promise<boolean> {
      const changed = await change(productId, (stock) => {
        if (stock.holds[ref] === pieces) return stock
        const others = heldBy(stock, (other) => other !== ref)
        if (stock.count - others >= pieces) return { ...stock, holds: { ...stock.holds, [ref]: pieces } }
        const strangers = heldBy(stock, (other) => other !== ref && !own.has(other))
        if (stock.count - strangers < pieces) return stock
        return { ...stock, holds: { ...without(stock.holds, (other) => own.has(other)), [ref]: pieces } }
      })
      return changed !== null && changed.after.holds[ref] === pieces
    },

    async letGo(productId: string, ref: string): Promise<void> {
      await change(productId, (stock) => (Object.hasOwn(stock.holds, ref) ? { ...stock, holds: without(stock.holds, (other) => other === ref) } : stock))
    },

    /** Takes paid pieces off for good. False when there were not enough: more was paid for than there is. */
    async sell(productId: string, ref: string, pieces: number): Promise<boolean> {
      const changed = await change(productId, (stock) => (stock.sold.includes(ref) ? stock : {
        ...stock, count: stock.count - pieces, holds: without(stock.holds, (other) => other === ref), sold: [...stock.sold, ref].slice(-REMEMBERED),
      }))
      if (!changed || changed.after === changed.before) return true
      return changed.before.count - heldBy(changed.before, (other) => other !== ref) >= pieces
    },

    async stopCounting(productId: string): Promise<void> {
      await change(productId, (stock) => (stock.on ? { ...stock, on: false } : stock))
    },

    /**
     * The owner's new number of pieces left. `was` is the number they saw; when
     * a sale came in between, nothing is changed and the answer is the number
     * there is now, so a sold piece never comes back by itself.
     */
    async set(productId: string, left: number, was: number | null): Promise<{ now: number } | null> {
      const fresh: Stock = { productId, on: true, count: left, holds: {}, sold: [] }
      if ((await collection.createIfAbsent(codec.write(fresh))).created) return null
      const seen: { now: number | null } = { now: null }
      await change(productId, (stock) => {
        const held = heldBy(stock, () => true)
        const current = Math.max(0, stock.count - held)
        seen.now = stock.on && current !== was ? current : null
        return seen.now === null ? { ...stock, on: true, count: left + held } : stock
      })
      return seen.now === null ? null : { now: seen.now }
    },
  }
}
