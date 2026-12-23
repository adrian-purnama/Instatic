/** Where orders are kept. Fields a list filters or sorts on are columns of their own; the rest travels as JSON. */
import type { PluginRecord } from '@instatic-cms/plugin-sdk'
import type { Attempt, Order, OrderLine, OrderNote, OrderStatus, PaymentMode } from './order'
import { changeByKey, listAll, parseJson, type Collection } from './records'

/** What happened to one of the two emails of a sale. `off`: there is nobody to send it to, or the owner turned it off. */
export type MailState = 'none' | 'due' | 'sent' | 'failed' | 'off'
export interface MailLog {
  buyer: MailState
  seller: MailState
  tries: number
}

export interface StoredOrder extends Order {
  mail: MailLog
}

export const NO_MAIL: MailLog = { buyer: 'none', seller: 'none', tries: 0 }

const text = (value: unknown) => (typeof value === 'string' ? value : '')

const codec = {
  read({ data }: PluginRecord): StoredOrder {
    return {
      ref: text(data.ref),
      mode: data.mode === 'live' ? 'live' : 'test',
      status: text(data.status) as OrderStatus,
      memberId: text(data.memberId),
      buyerName: text(data.buyerName),
      buyerEmail: text(data.buyerEmail),
      lines: parseJson<OrderLine[]>(data.lines, []),
      total: Number(data.total),
      attempts: parseJson<Attempt[]>(data.attempts, []),
      placedAt: text(data.placedAt),
      paidAt: text(data.paidAt),
      invoice: text(data.invoice),
      notes: parseJson<OrderNote[]>(data.notes, []),
      mail: parseJson<MailLog>(data.mail, NO_MAIL),
    }
  },
  write(order: StoredOrder): Record<string, unknown> {
    const mailDue = order.mail.buyer === 'due' || order.mail.seller === 'due'
    return {
      ...order,
      lines: JSON.stringify(order.lines),
      attempts: JSON.stringify(order.attempts),
      notes: JSON.stringify(order.notes),
      mail: JSON.stringify(order.mail),
      // What the hourly round looks for: an email to send again, or an invoice that was never numbered.
      unfinished: mailDue || (order.status === 'delivered' && !order.invoice),
    }
  },
}

export interface OrderFilter {
  status?: OrderStatus
  mode?: PaymentMode
  /** Part of an order number, invoice number, or the buyer's email or name. */
  search?: string
}

export type OrderStore = ReturnType<typeof createOrderStore>

export function createOrderStore(collection: Collection) {
  const newestFirst = (orders: StoredOrder[]) => orders.sort((a, b) => (a.placedAt < b.placedAt ? 1 : -1))
  const find = async (filter: Record<string, string | boolean>) => (await listAll(collection, filter)).map(codec.read)

  const where = ({ status, mode }: OrderFilter) => ({ ...(status ? { status } : {}), ...(mode ? { mode } : {}) })
  /** Every order the filter fits, newest first. */
  async function matching(filter: OrderFilter): Promise<StoredOrder[]> {
    const needle = filter.search?.trim().toLowerCase() ?? ''
    return newestFirst(await find(where(filter))).filter((order) =>
      !needle || [order.ref, order.invoice, order.buyerEmail, order.buyerName].some((value) => value.toLowerCase().includes(needle)),
    )
  }

  return {
    matching,
    async get(ref: string): Promise<StoredOrder | null> {
      const record = await collection.getByKey(ref)
      return record && codec.read(record)
    },
    /** False when the number is taken. */
    async add(order: StoredOrder): Promise<boolean> {
      return (await collection.createIfAbsent(codec.write(order))).created
    },
    change: (ref: string, change: (order: StoredOrder) => StoredOrder) => changeByKey(collection, ref, codec, change),
    ofMember: async (memberId: string) => newestFirst(await find({ memberId })),
    waiting: () => find({ status: 'waiting' }),
    unfinished: () => find({ unfinished: true }),

    async page(filter: OrderFilter, limit: number, offset: number): Promise<{ orders: StoredOrder[]; total: number }> {
      if (filter.search?.trim()) {
        const orders = await matching(filter)
        return { orders: orders.slice(offset, offset + limit), total: orders.length }
      }
      const { records, totalCount } = await collection.list({ filter: where(filter), orderBy: { placedAt: 'desc' }, limit, offset })
      return { orders: records.map(codec.read), total: totalCount }
    },
  }
}
