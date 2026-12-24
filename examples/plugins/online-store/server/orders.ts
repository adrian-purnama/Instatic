/** Where orders are kept. Fields a list filters or sorts on are columns of their own; the rest travels as JSON. */
import type { PluginRecord } from '@instatic-cms/plugin-sdk'
import type { Answer, OrderFee } from '../shared/parts'
import { stockGoal, type Attempt, type Order, type OrderLine, type OrderNote, type OrderStatus, type PaymentMode, type StockState, type TaskState } from './order'
import { changeByKey, listAll, parseJson, type Collection } from './records'

/** What happened to one of the emails of a sale. `off`: there is nobody to send it to, or the owner turned it off. */
export type MailState = 'none' | 'due' | 'sent' | 'failed' | 'off'
export interface MailLog {
  buyer: MailState
  seller: MailState
  /** To the buyer, when the owner has news about the order. */
  news: MailState
  tries: number
}

export interface StoredOrder extends Order {
  mail: MailLog
}

export const NO_MAIL: MailLog = { buyer: 'none', seller: 'none', news: 'none', tries: 0 }
export const isMailDue = ({ buyer, seller, news }: MailLog) => [buyer, seller, news].includes('due')

/** What a line of an order from before version 1.2 does not say. */
const OLD_LINE = { quantity: 1, counted: false, warnings: [], details: [], task: null, opens: true }

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** What the hourly round looks for: an email to send again, an invoice that was never numbered, or pieces that are not where they belong. */
export const isUnfinished = (order: StoredOrder) => isMailDue(order.mail) || (order.status === 'delivered' && !order.invoice) || stockGoal(order) !== order.stock

const codec = {
  read({ data }: PluginRecord): StoredOrder {
    return {
      ref: text(data.ref),
      mode: data.mode === 'live' ? 'live' : 'test',
      status: text(data.status) as OrderStatus,
      memberId: text(data.memberId),
      buyerName: text(data.buyerName),
      buyerEmail: text(data.buyerEmail),
      lines: parseJson<OrderLine[]>(data.lines, []).map((line) => ({ ...OLD_LINE, ...line })),
      fees: parseJson<OrderFee[]>(data.fees, []),
      answers: parseJson<Answer[]>(data.answers, []),
      total: Number(data.total),
      attempts: parseJson<Attempt[]>(data.attempts, []),
      placedAt: text(data.placedAt),
      paidAt: text(data.paidAt),
      invoice: text(data.invoice),
      notes: parseJson<OrderNote[]>(data.notes, []),
      stock: text(data.stock) as StockState,
      task: text(data.task) as TaskState,
      news: text(data.news),
      mail: { ...NO_MAIL, ...parseJson<Partial<MailLog>>(data.mail, {}) },
    }
  },
  write(order: StoredOrder): Record<string, unknown> {
    return {
      ...order,
      lines: JSON.stringify(order.lines),
      fees: JSON.stringify(order.fees),
      answers: JSON.stringify(order.answers),
      attempts: JSON.stringify(order.attempts),
      notes: JSON.stringify(order.notes),
      mail: JSON.stringify(order.mail),
      unfinished: isUnfinished(order),
    }
  },
}

export interface OrderFilter {
  status?: OrderStatus
  mode?: PaymentMode
  task?: TaskState
  /** Part of an order number, invoice number, or the buyer's email or name. */
  search?: string
}

export type OrderStore = ReturnType<typeof createOrderStore>

export function createOrderStore(collection: Collection) {
  const newestFirst = (orders: StoredOrder[]) => orders.sort((a, b) => (a.placedAt < b.placedAt ? 1 : -1))
  const find = async (filter: Record<string, string | boolean>) => (await listAll(collection, filter)).map(codec.read)

  const where = ({ status, mode, task }: OrderFilter) => ({ ...(status ? { status } : {}), ...(mode ? { mode } : {}), ...(task ? { task } : {}) })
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
