/** Everything the owner sets under Settings. The map is kept apart (`places.ts`), and payment keys are encrypted plugin settings. */
import { cleanText as clean } from './clean'
import { DAY, dayStart, type Calendar, type Opening } from './rules'
import { DEFAULT_TEXTS, type Language, type TextKey } from './texts'

export type Asked = 'no' | 'optional' | 'required'
export interface BookingConfig extends Calendar {
  /** The language of the visitor's words and emails. */
  language: Language
  /** Visitors can book without an account. */
  guests: boolean
  /** Pages of this website. `login` is only needed when guests cannot book. */
  pages: { book: string; booking: string; login: string }
  /** What is asked besides a name and an email address. */
  phone: Asked
  note: boolean
  /** How long a place is held while someone pays. */
  expiryMinutes: number
  /** Until how many hours before the start visitors can cancel. Null: only the owner can. */
  cancelHours: number | null
  /** Hours before the start that a reminder goes out. 0: none. */
  reminderHours: number
  /** Who hears about new bookings. Empty: nobody. */
  noticeAddress: string
  /** Who can pay in test mode, where nobody really pays. */
  testers: string[]
  /** The member profile field that holds the name. */
  nameField: string
  /** The owner's own wording; a missing key keeps the default. */
  texts: Partial<Record<TextKey, string>>
}

const DAYTIME: Opening = { open: 9 * 60, close: 21 * 60 }
export const DEFAULT_CONFIG: BookingConfig = {
  language: 'id', zone: 7, guests: true,
  hours: Array.from({ length: 7 }, () => DAYTIME), closedDays: [], checkIn: 14 * 60, checkOut: 12 * 60, notice: 60, ahead: 60,
  pages: { book: '', booking: '', login: '' },
  phone: 'required', note: true, expiryMinutes: 30, cancelHours: 24, reminderHours: 0, noticeAddress: '', testers: [], nameField: 'name', texts: {},
}
/** Western, Central and Eastern Indonesian Time. */
export const ZONES = [{ hours: 7, name: 'WIB (Jakarta)' }, { hours: 8, name: 'WITA (Makassar, Bali)' }, { hours: 9, name: 'WIT (Jayapura)' }]

const LINE = 200
export const EMAIL = /^[^\s@<>",;:\\]+@[^\s@<>",;:\\]+\.[^\s@<>",;:\\]+$/
/** A page of this site: one leading slash, no other site, no query. */
const PAGE_PATH = /^\/(?![/\\])[^\s?#\\]*$/

type Json = Record<string, unknown>
const objectOf = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
function number(value: unknown, usual: number): number {
  const read = Math.round(Number(value ?? usual))
  return Number.isFinite(read) ? read : usual
}

/** Reads a stored or submitted configuration: unknown keys are dropped, missing ones get their default. */
export function readConfig(input: unknown): BookingConfig {
  const from = objectOf(input)
  const [pages, texts] = [objectOf(from.pages), objectOf(from.texts)]
  const usual = DEFAULT_CONFIG
  const hours = listOf(from.hours)
  return {
    language: from.language === 'en' ? 'en' : 'id',
    zone: ZONES.some((zone) => zone.hours === from.zone) ? (from.zone as number) : usual.zone,
    guests: from.guests !== false,
    hours: hours.length !== 7 ? usual.hours : hours.map((day) => (day === null ? null : { open: number(objectOf(day).open, DAYTIME.open), close: number(objectOf(day).close, DAYTIME.close) })),
    closedDays: [...new Set(listOf(from.closedDays).map((day) => clean(day, 20)).filter(Boolean))].sort().slice(0, 400),
    checkIn: number(from.checkIn, usual.checkIn), checkOut: number(from.checkOut, usual.checkOut),
    notice: number(from.notice, usual.notice), ahead: number(from.ahead, usual.ahead),
    pages: { book: clean(pages.book, LINE), booking: clean(pages.booking, LINE), login: clean(pages.login, LINE) },
    phone: from.phone === 'no' || from.phone === 'optional' ? from.phone : 'required',
    note: from.note !== false,
    expiryMinutes: number(from.expiryMinutes, usual.expiryMinutes),
    cancelHours: from.cancelHours === null ? null : number(from.cancelHours, 24),
    reminderHours: number(from.reminderHours, usual.reminderHours),
    noticeAddress: clean(from.noticeAddress, LINE),
    testers: listOf(from.testers).map((email) => clean(email, LINE).toLowerCase()).filter(Boolean).slice(0, 20),
    nameField: clean(from.nameField ?? usual.nameField, 80),
    texts: Object.fromEntries((Object.keys(DEFAULT_TEXTS) as TextKey[]).map((key) => [key, clean(texts[key], 1000)] as const).filter(([, text]) => text)),
  }
}

/** What a person must correct before the configuration can be saved. Null when it is fine. */
export function configProblem(config: BookingConfig): string | null {
  const between = (value: number, low: number, high: number) => value >= low && value <= high
  for (const [name, path] of Object.entries(config.pages)) {
    if (path && !PAGE_PATH.test(path)) return `The ${name === 'login' ? 'sign-in' : name} page must be an address on this website, such as /booking.`
  }
  for (const day of config.hours) {
    if (day && !(between(day.open, 0, DAY - 1) && day.close > day.open && day.close <= day.open + DAY)) return 'Check your opening hours: a day closes after it opens.'
  }
  const wrongDay = config.closedDays.find((day) => Number.isNaN(dayStart(day, 0)))
  if (wrongDay) return `"${wrongDay}" is not a day. Write closed days like 2027-01-31.`
  if (![config.checkIn, config.checkOut].every((at) => between(at, 0, DAY - 1))) return 'Check the check-in and check-out times.'
  if (config.checkOut > config.checkIn) return 'Check-out must not be later than check-in, or a room could never be booked two nights running.'
  if (!between(config.notice, 0, 30 * DAY)) return 'Bookings can close at most 30 days before the start.'
  if (!between(config.ahead, 1, 730)) return 'Visitors can book from 1 to 730 days ahead.'
  if (!between(config.expiryMinutes, 15, DAY)) return 'The time to pay must be between 15 minutes and 24 hours (1440).'
  if (config.cancelHours !== null && !between(config.cancelHours, 0, 720)) return 'Cancelling can close at most 720 hours before the start.'
  if (!between(config.reminderHours, 0, 168)) return 'A reminder can go out at most 168 hours (a week) before.'
  if (config.noticeAddress && !EMAIL.test(config.noticeAddress)) return 'The address for new bookings is not an email address.'
  const wrong = config.testers.find((email) => !EMAIL.test(email))
  return wrong ? `"${wrong}" is not an email address.` : null
}
