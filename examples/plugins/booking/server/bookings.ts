/** Where bookings are kept. Fields a list filters or sorts on are columns of their own; the rest travels as JSON. */
import type { PluginRecord } from '@instatic-cms/plugin-sdk'
import { slotGoal, type Booking, type BookingNote, type BookingStatus, type PagePayment, type Slot, type Visit } from './booking'
import { changeByKey, listAll, parseJson, type Collection } from './records'

/** `ownerNew` and `ownerCancelled` go to the owner, the others to whoever booked. */
export const MAIL_KINDS = ['asked', 'confirmed', 'declined', 'cancelled', 'reminder', 'ownerNew', 'ownerCancelled'] as const
export type MailKind = (typeof MAIL_KINDS)[number]
/** `off`: there is nobody to send it to, or the owner turned it off. */
export type MailState = 'due' | 'sent' | 'failed' | 'off'
export interface MailLog { states: Partial<Record<MailKind, MailState>>; tries: number }
export interface StoredBooking extends Booking { mail: MailLog }

export const NO_MAIL: MailLog = { states: {}, tries: 0 }
export const isMailDue = ({ states }: MailLog) => Object.values(states).includes('due')
/** What the round looks for: an email to send again, or a place that is not given or given back yet. */
export const isUnfinished = (booking: StoredBooking) => isMailDue(booking.mail) || slotGoal(booking) !== booking.slot

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const number = (value: unknown) => Number(value) || 0
const codec = {
  read({ data }: PluginRecord): StoredBooking {
    return {
      ref: text(data.ref), key: text(data.key), mode: text(data.mode) as Booking['mode'], status: text(data.status) as BookingStatus,
      source: data.source === 'owner' ? 'owner' : 'site', placeId: text(data.placeId), place: text(data.place), area: text(data.area),
      by: data.by === 'night' ? 'night' : 'time', startAt: number(data.startAt), endAt: number(data.endAt), gap: number(data.gap), people: number(data.people),
      memberId: text(data.memberId), name: text(data.name), email: text(data.email), phone: text(data.phone), note: text(data.note),
      total: number(data.total), due: number(data.due), hourly: number(data.hourly), payment: parseJson<PagePayment | null>(data.payment, null),
      placedAt: text(data.placedAt), visit: text(data.visit) as Visit, startedAt: text(data.startedAt), endedAt: text(data.endedAt),
      slot: text(data.slot) as Slot, message: text(data.message), notes: parseJson<BookingNote[]>(data.notes, []), mail: parseJson<MailLog>(data.mail, NO_MAIL),
    }
  },
  write: (booking: StoredBooking): Record<string, unknown> => ({
    ...booking, payment: JSON.stringify(booking.payment), notes: JSON.stringify(booking.notes), mail: JSON.stringify(booking.mail), unfinished: isUnfinished(booking),
  }),
}

export interface BookingFilter {
  status?: BookingStatus
  /** Only what waits for the owner. */
  todo?: boolean
  /** Only what is not over yet, soonest first. */
  after?: number
  search?: string
}
export type BookingStore = ReturnType<typeof createBookingStore>

export function createBookingStore(collection: Collection) {
  type Filter = Parameters<typeof listAll>[1]
  const find = async (filter: Filter) => (await listAll(collection, filter)).map(codec.read)
  const where = ({ status, todo, after }: BookingFilter): Filter => ({ ...(todo ? { status: { in: ['asked', 'attention'] } } : status ? { status } : {}), ...(after ? { endAt: { gt: after } } : {}) })

  async function matching(filter: BookingFilter): Promise<StoredBooking[]> {
    const needle = filter.search?.trim().toLowerCase() ?? ''
    const found = (await find(where(filter))).filter((booking) =>
      !needle || [booking.ref, booking.name, booking.email, booking.phone, booking.place].some((value) => value.toLowerCase().includes(needle)))
    return found.sort((a, b) => (filter.after ? a.startAt - b.startAt : b.startAt - a.startAt))
  }

  return {
    matching,
    async get(ref: string): Promise<StoredBooking | null> {
      const record = await collection.getByKey(ref)
      return record && codec.read(record)
    },
    /** False when the number is taken. */
    add: async (booking: StoredBooking) => (await collection.createIfAbsent(codec.write(booking))).created,
    change: (ref: string, change: (booking: StoredBooking) => StoredBooking) => changeByKey(collection, ref, codec, change),
    ofMember: async (memberId: string) => (await find({ memberId })).sort((a, b) => b.startAt - a.startAt),
    ofEmail: (email: string, after: number) => find({ email, endAt: { gt: after } }),
    ofStatus: (status: BookingStatus) => find({ status }),
    running: () => find({ visit: 'running' }),
    unfinished: () => find({ unfinished: true }),
    /** Not over at `from`, and begun before `to`. */
    during: (from: number, to: number) => find({ endAt: { gt: from }, startAt: { lt: to } }),

    async page(filter: BookingFilter, limit: number, offset: number): Promise<{ bookings: StoredBooking[]; total: number }> {
      if (filter.search?.trim()) {
        const found = await matching(filter)
        return { bookings: found.slice(offset, offset + limit), total: found.length }
      }
      const { records, totalCount } = await collection.list({ filter: where(filter), orderBy: { startAt: filter.after ? 'asc' : 'desc' }, limit, offset })
      return { bookings: records.map(codec.read), total: totalCount }
    },
  }
}
