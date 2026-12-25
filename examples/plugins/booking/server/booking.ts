/**
 * A booking and the rules that change it. Pure: no storage, no network.
 *
 * What was paid is only ever taken from Midtrans' own answer (`PaymentAnswer`),
 * never from the visitor's browser and never from the notice that made us ask.
 */
import type { Place } from '../shared/places'

/**
 * `waiting` for a payment, `asked` the owner, or `confirmed`. `attention` took
 * money that does not fit the booking: the owner decides.
 */
export type BookingStatus = 'waiting' | 'asked' | 'confirmed' | 'declined' | 'expired' | 'cancelled' | 'refunded' | 'attention'
export type PaymentMode = 'test' | 'live'
/** The visit itself. Empty: they have not come yet. */
export type Visit = '' | 'running' | 'ended' | 'noshow'
export type BookingNote = 'wrong_amount' | 'place_taken' | 'paid_after_end' | 'partial_refund' | 'chargeback' | 'refunded_by_owner' | 'cancelled_by_visitor'
/** Where its time on the place is: held while it is unsettled, firm, given back, or never got. */
export type Slot = 'held' | 'firm' | 'free' | 'lost'

/** The one Midtrans page of a booking. Someone whose page has closed books again. */
export interface PagePayment {
  state: 'open' | 'paid' | 'refunded' | 'closed'
  /** The page stops taking payments at this moment. */
  expiresAt: string
  url: string
  /** Opens the same page in a window on the site. */
  token: string
  method: string
  /** What Midtrans received. */
  amount: number
}

export interface Booking {
  ref: string
  /** Opens the booking without an account. Only its own visitor gets it. */
  key: string
  /** Test or real payments. Empty: nothing is paid online. */
  mode: PaymentMode | ''
  status: BookingStatus
  source: 'site' | 'owner'
  placeId: string
  /** As they were named when it was booked. */
  place: string
  area: string
  by: Place['by']
  /** Whole minutes since 1970. */
  startAt: number
  endAt: number
  /** Minutes kept free behind it. */
  gap: number
  people: number
  memberId: string
  name: string
  email: string
  phone: string
  note: string
  total: number
  /** What is paid when booking. */
  due: number
  /** What an extra hour costs. 0: extending is free. */
  hourly: number
  payment: PagePayment | null
  placedAt: string
  visit: Visit
  startedAt: string
  endedAt: string
  slot: Slot
  /** The owner's words to the visitor. */
  message: string
  notes: BookingNote[]
}

/** What Midtrans says about a payment, in our own words. */
export interface PaymentAnswer {
  state: 'paid' | 'pending' | 'failed' | 'cancelled' | 'expired' | 'refunded' | 'partly_refunded' | 'charged_back' | 'partly_charged_back'
  /** Whole rupiah, or null when Midtrans named another currency or a fraction. */
  amount: number | null
  method: string
}

export const withNote = <B extends Booking>(booking: B, note: BookingNote): B => (booking.notes.includes(note) ? booking : { ...booking, notes: [...booking.notes, note] })
/** Still going to happen, or happening. */
export const isAlive = ({ status, visit }: Pick<Booking, 'status' | 'visit'>) => ['waiting', 'asked', 'confirmed'].includes(status) && visit !== 'ended' && visit !== 'noshow'
/** What Midtrans took and still has. */
export const paidOf = ({ payment }: Pick<Booking, 'payment'>) => (payment?.state === 'paid' ? payment.amount : 0)

/** Whether an answer from Midtrans is money for a booking that can still have its place. */
export const claimsPlace = (before: Booking, after: Booking) =>
  before.payment?.state !== 'paid' && after.payment?.state === 'paid' && (after.status === 'confirmed' || (after.status === 'attention' && !after.notes.includes('paid_after_end')))

/**
 * The booking after Midtrans' answer. The same object when the answer changes
 * nothing, so a notice that comes twice, late or out of order is harmless.
 */
export function applyPayment<B extends Booking>(booking: B, answer: PaymentAnswer): B {
  const { payment } = booking
  if (!payment) return booking
  const mark = (state: PagePayment['state']): B => ({ ...booking, payment: { ...payment, state, method: answer.method || payment.method } })

  // A card payment voided before it settled: that money went back too.
  const voided = answer.state === 'cancelled' && payment.state === 'paid'
  switch (voided ? 'refunded' : answer.state) {
    case 'paid': {
      if (payment.state === 'paid' || payment.state === 'refunded') return booking
      const next = mark('paid')
      next.payment = { ...next.payment!, amount: answer.amount ?? 0 }
      // An expired one may still get its place, if nobody else took it.
      if (booking.status !== 'waiting' && booking.status !== 'expired') return { ...withNote(next, 'paid_after_end'), status: 'attention' }
      return answer.amount === booking.due ? { ...next, status: 'confirmed' } : { ...withNote(next, 'wrong_amount'), status: 'attention' }
    }
    case 'refunded':
    case 'charged_back': {
      if (payment.state === 'refunded') return booking
      const next = answer.state === 'charged_back' ? withNote(mark('refunded'), 'chargeback') : mark('refunded')
      // Someone who already came keeps their visit; the money is the owner's to see.
      return { ...next, status: 'refunded' }
    }
    case 'partly_refunded':
      return payment.state === 'paid' ? withNote(booking, 'partial_refund') : booking
    case 'partly_charged_back':
      return payment.state === 'paid' ? withNote(booking, 'chargeback') : booking
    case 'cancelled':
    case 'expired':
      if (payment.state !== 'open') return booking
      return { ...mark('closed'), status: booking.status === 'waiting' ? 'expired' : booking.status }
    // A refused card can be tried again on the same page.
    case 'failed':
    case 'pending':
      return booking
  }
}

/** The booking once its time to pay has passed, or nobody answered it before it began. */
export function expire<B extends Booking>(booking: B, now: number): B {
  const at = now * 60_000
  if (booking.status === 'waiting' && booking.payment && Date.parse(booking.payment.expiresAt) <= at) {
    return { ...booking, status: 'expired', payment: { ...booking.payment, state: booking.payment.state === 'open' ? 'closed' : booking.payment.state } }
  }
  return booking.status === 'asked' && booking.startAt <= now ? { ...booking, status: 'expired' } : booking
}

/** Where its time on the place belongs now. When it differs from where it is, there is something to do. */
export function slotGoal({ status, visit, slot }: Pick<Booking, 'status' | 'visit' | 'slot'>): Slot {
  if (visit === 'noshow') return 'free'
  if (status === 'asked' || status === 'confirmed') return 'firm'
  if (status === 'waiting' || status === 'attention') return slot
  return slot === 'lost' ? 'lost' : 'free'
}
