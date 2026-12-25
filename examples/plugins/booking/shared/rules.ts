/**
 * When a place can be booked and what it costs. Pure, and shared: the page uses
 * it to show what is free, the server to decide.
 *
 * A moment is a whole minute since 1970. A day is `YYYY-MM-DD` in the site's own
 * time zone, which is a fixed number of hours from UTC: Indonesia has no summer
 * time, and the plugin sandbox has no `Intl`.
 */
import type { Place } from './places'

export interface Opening {
  /** Minutes after midnight. `close` may pass 1440: open until after midnight. */
  open: number
  close: number
}
export interface Calendar {
  /** Hours ahead of UTC. */
  zone: number
  /** Sunday first. Null: closed. For places by time. */
  hours: (Opening | null)[]
  /** Days nothing can be booked, by time or by night. */
  closedDays: string[]
  /** By night: minutes after midnight. */
  checkIn: number
  checkOut: number
  /** Minutes before the start that a booking must be made. */
  notice: number
  /** How many days ahead can be booked. */
  ahead: number
}
export type TimeProblem = 'past' | 'soon' | 'far' | 'closed' | 'length'

export const DAY = 1440
export const minuteOf = (at: string | number) => Math.floor((typeof at === 'number' ? at : Date.parse(at)) / 60_000)

export const dayOf = (minute: number, zone: number) => new Date((minute + zone * 60) * 60_000).toISOString().slice(0, 10)
/** The minute a day begins. NaN when it is not a day. */
export function dayStart(day: string, zone: number): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return Number.NaN
  const at = Date.parse(`${day}T00:00:00Z`)
  return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== day ? Number.NaN : at / 60_000 - zone * 60
}
export const addDays = (day: string, days: number) => dayOf(dayStart(day, 0) + days * DAY, 0)
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

export function openingOn(day: string, { hours, closedDays }: Calendar): Opening | null {
  return closedDays.includes(day) ? null : (hours[weekday(day)] ?? null)
}

/** Every start on a day's opening hours that leaves room for the shortest booking. */
export function startsOn(place: Pick<Place, 'min' | 'step'>, day: string, calendar: Calendar): number[] {
  const opening = openingOn(day, calendar)
  if (!opening) return []
  const midnight = dayStart(day, calendar.zone)
  const starts: number[] = []
  for (let at = opening.open; at + place.min <= opening.close; at += place.step) starts.push(midnight + at)
  return starts
}

export const lengthsOf = ({ min, max, step }: Pick<Place, 'min' | 'max' | 'step'>) =>
  Array.from({ length: Math.floor((max - min) / step) + 1 }, (_, index) => min + index * step)

/** From check-in on one day to check-out on another. */
export const nightsPeriod = (from: string, to: string, { zone, checkIn, checkOut }: Calendar) =>
  ({ start: dayStart(from, zone) + checkIn, end: dayStart(to, zone) + checkOut })
export const nightsBetween = (start: number, end: number, zone: number) =>
  Math.round((dayStart(dayOf(end, zone), zone) - dayStart(dayOf(start, zone), zone)) / DAY)

/** Why a visitor cannot book a place then, whoever else has it. Null when they can. */
export function periodProblem(place: Place, start: number, end: number, calendar: Calendar, now: number): TimeProblem | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return 'length'
  const { zone, notice, ahead } = calendar
  const day = dayOf(start, zone)
  if (day > addDays(dayOf(now, zone), ahead)) return 'far'
  if (place.by === 'night') {
    const nights = nightsBetween(start, end, zone)
    const exact = nightsPeriod(day, dayOf(end, zone), calendar)
    if (nights < place.min || nights > place.max || exact.start !== start || exact.end !== end) return 'length'
    // Tonight can be booked after the check-in time too.
    if (day < dayOf(now, zone)) return 'past'
    if (day !== dayOf(now, zone) && start < now + notice) return 'soon'
    for (let night = 0; night < nights; night++) if (calendar.closedDays.includes(addDays(day, night))) return 'closed'
    return null
  }
  const length = end - start
  if (length < place.min || length > place.max || (length - place.min) % place.step !== 0) return 'length'
  if (start < now) return 'past'
  if (start < now + notice) return 'soon'
  // Shortly after midnight belongs to the evening before.
  const fits = [day, addDays(day, -1)].some((date) => {
    const opening = openingOn(date, calendar)
    const from = opening && dayStart(date, zone) + opening.open
    return from !== null && start >= from && end <= from - opening!.open + opening!.close && (start - from) % place.step === 0
  })
  return fits ? null : 'closed'
}

export function priceOf(place: Pick<Place, 'by' | 'per' | 'price'>, start: number, end: number, zone: number): number {
  if (place.by === 'night') return place.price * Math.max(1, nightsBetween(start, end, zone))
  return place.per === 'booking' ? place.price : Math.round((place.price * (end - start)) / 60)
}
/** What is paid when booking. Never more than the price, when there is one. */
export function dueOf({ payment, down }: Pick<Place, 'payment' | 'down'>, total: number): number {
  if (payment === 'none') return 0
  if (payment === 'full') return total
  if (down.kind === 'amount') return total > 0 ? Math.min(down.value, total) : down.value
  // Midtrans takes nothing below Rp1.000.
  return Math.min(total, Math.max(1000, Math.ceil((total * down.value) / 100)))
}

/** Someone has a place from `start` until just before `end`. */
export const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end
