/**
 * An order and the rules that change it. Pure: no storage, no network, so
 * every way money can arrive, fail or go back is a plain function call.
 *
 * What the buyer paid is only ever taken from Midtrans' own answer about an
 * attempt (`Payment`), never from the buyer's browser and never from the
 * notice that made us ask.
 */

import type { Answer, Detail, OrderFee } from '../shared/parts'

/** `delivered` is paid and open to the buyer. `attention` took money we cannot match: the owner decides. */
export type OrderStatus = 'waiting' | 'delivered' | 'expired' | 'cancelled' | 'refunded' | 'attention'
export type PaymentMode = 'test' | 'live'

/** A product as it was when the order was made. */
export interface OrderLine {
  productId: string
  slug: string
  title: string
  /** Of one piece. */
  price: number
  quantity: number
  /** Taken from the product's stock. */
  counted: boolean
  /** For whoever prepares it: tags that warn, details, and what is to be done. Null: nothing is. */
  warnings: string[]
  details: Detail[]
  task: string | null
  /** There was something to open with it. A parcel has nothing: it is an order, not a purchase to come back to. */
  opens: boolean
}

/** Where the counted pieces of an order are: held for it, taken off for good, or back on the shelf. Empty: none are counted. */
export type StockState = '' | 'held' | 'sold' | 'free'
/** What the owner still has to do for a paid order. Empty: nothing. */
export type TaskState = '' | 'open' | 'done'

/** One Midtrans payment page. Midtrans takes each number once, so a second try is a second attempt. */
export interface Attempt {
  number: number
  state: 'open' | 'paid' | 'refunded' | 'closed'
  createdAt: string
  /** The page stops taking payments at this moment. */
  expiresAt: string
  url: string
  /** Opens the same page in a window on the shop's own site. Orders from before version 1.1 have none. */
  token?: string
  method: string
}

export type OrderNote = 'oversold' | 'wrong_amount' | 'paid_twice' | 'bought_twice' | 'partial_refund' | 'chargeback' | 'buyer_deleted' | 'refunded_by_owner'

export interface Order {
  ref: string
  mode: PaymentMode
  status: OrderStatus
  /** Empty once the buyer deleted their account. */
  memberId: string
  buyerName: string
  buyerEmail: string
  lines: OrderLine[]
  fees: OrderFee[]
  answers: Answer[]
  total: number
  attempts: Attempt[]
  placedAt: string
  paidAt: string
  invoice: string
  notes: OrderNote[]
  stock: StockState
  task: TaskState
  /** What the owner told the buyer about it, such as a tracking number. */
  news: string
}

/** What Midtrans says about one attempt, already read into our own words. */
export interface Payment {
  state: 'paid' | 'pending' | 'failed' | 'cancelled' | 'expired' | 'refunded' | 'partly_refunded' | 'charged_back' | 'partly_charged_back'
  /** Whole rupiah, or null when Midtrans named another currency or a fraction. */
  amount: number | null
  method: string
}

export const withNote = (order: Order, note: OrderNote): Order => (order.notes.includes(note) ? order : { ...order, notes: [...order.notes, note] })

/**
 * The order after Midtrans' answer about one attempt. The same object when the
 * answer changes nothing, so a notice that comes twice, late or out of order
 * is harmless.
 */
export function applyPayment(order: Order, attemptNumber: number, payment: Payment, now: string): Order {
  const attempt = order.attempts.find((item) => item.number === attemptNumber)
  if (!attempt) return order
  const mark = (state: Attempt['state']): Order => ({
    ...order,
    attempts: order.attempts.map((item) => (item === attempt ? { ...item, state, method: payment.method || item.method } : item)),
  })

  // A card payment voided before it settled: that money went back too.
  const voided = payment.state === 'cancelled' && attempt.state === 'paid'
  switch (voided ? 'refunded' : payment.state) {
    case 'paid': {
      if (attempt.state === 'paid' || attempt.state === 'refunded') return order
      const paidBefore = order.attempts.some((item) => item.state === 'paid')
      const next = mark('paid')
      const paidAt = order.paidAt || now
      if (payment.amount !== order.total) {
        const noted = withNote(next, 'wrong_amount')
        // Money already matched to this order keeps it open; the extra is the owner's to return.
        return paidBefore ? noted : { ...noted, status: 'attention', paidAt }
      }
      if (paidBefore) return withNote(next, 'paid_twice')
      if (!order.memberId) return { ...withNote(next, 'buyer_deleted'), status: 'attention', paidAt }
      return { ...next, status: 'delivered', paidAt }
    }

    case 'refunded':
    case 'charged_back': {
      if (attempt.state === 'refunded') return order
      const next = payment.state === 'charged_back' ? withNote(mark('refunded'), 'chargeback') : mark('refunded')
      return next.attempts.some((item) => item.state === 'paid') ? next : { ...next, status: 'refunded' }
    }

    case 'partly_refunded':
      return attempt.state === 'paid' ? withNote(order, 'partial_refund') : order
    case 'partly_charged_back':
      return attempt.state === 'paid' ? withNote(order, 'chargeback') : order

    case 'cancelled':
    case 'expired':
      return closeAttempt(order, mark('closed'), attempt, payment.state as 'cancelled' | 'expired')

    // A refused card can be tried again on the same page, so the order goes on waiting.
    case 'failed':
    case 'pending':
      return order
  }
}

function closeAttempt(before: Order, after: Order, attempt: Attempt, status: 'cancelled' | 'expired'): Order {
  if (attempt.state !== 'open') return before
  const waitsOn = after.attempts.some((item) => item.state === 'open')
  return after.status === 'waiting' && !waitsOn ? { ...after, status } : after
}

/** The order once the time to pay has passed on every page and Midtrans knows of no payment. */
export function expireOrder(order: Order, now: string): Order {
  if (order.status !== 'waiting' || order.attempts.some((item) => item.state === 'open' && item.expiresAt > now)) return order
  return {
    ...order,
    status: 'expired',
    attempts: order.attempts.map((item) => (item.state === 'open' ? { ...item, state: 'closed' } : item)),
  }
}

/** The owner returned the money outside Midtrans, by bank transfer for instance. */
export function refundByOwner(order: Order): Order {
  if (order.status !== 'delivered' && order.status !== 'attention') return order
  return {
    ...withNote(order, 'refunded_by_owner'),
    status: 'refunded',
    attempts: order.attempts.map((item) => (item.state === 'paid' ? { ...item, state: 'refunded' } : item)),
  }
}

/** Where the counted pieces belong now. When it differs from where they are, there is something to do. */
export function stockGoal({ status, stock }: Pick<Order, 'status' | 'stock'>): StockState {
  if (stock === '' || stock === 'sold') return stock
  if (status === 'delivered') return 'sold'
  return status === 'expired' || status === 'cancelled' || status === 'refunded' ? 'free' : stock
}

/** What is left to do once an order is paid, and nothing any more once the money went back. */
export function taskAfter(before: Order, after: Order): TaskState {
  if (after.status === 'refunded') return after.task === 'open' ? '' : after.task
  if (after.status !== 'delivered' || before.status === 'delivered') return after.task
  return after.lines.some((line) => line.task !== null) ? 'open' : ''
}

/** The page a buyer can still pay on, with some minutes left to do it. */
export function openAttempt(order: Order, now: string): Attempt | null {
  const soon = new Date(Date.parse(now) + 2 * 60_000).toISOString()
  return order.attempts.find((item) => item.state === 'open' && item.url && item.expiresAt > soon) ?? null
}

/** Same products, as many of each, at the same prices. */
export function sameLines(a: OrderLine[], b: OrderLine[]): boolean {
  const key = (lines: OrderLine[]) => lines.map((line) => `${line.productId} ${line.price} ${line.quantity} ${line.counted}`).sort().join('\n')
  return key(a) === key(b)
}
