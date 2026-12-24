/** What an alert is, and what of it is accepted. */

export type Channel = 'email' | 'telegram'
export const CHANNELS: Channel[] = ['email', 'telegram']
export type Language = 'en' | 'id'

export interface AlertTable {
  /** The table's address name. */
  slug: string
  /** Column name to column id, as they were when the alert was saved: a renamed column is still found. */
  columns: Record<string, string>
}

export interface Alert {
  id: string
  on: boolean
  tables: AlertTable[]
  email: { on: boolean; to: string[]; subject: string; text: string }
  telegram: { on: boolean; text: string }
}

export interface Config {
  language: Language
  /** Minutes ahead of UTC, for {time added}. */
  offset: number
  chat: { id: string; name: string } | null
}

export const MAX_TEXT = 3000
export const MAX_ADDRESSES = 5
export const MAX_TABLES = 20

/** What only the alert's other tables have. Named in a text, it stays empty for this one. */
export const elsewhere = (alert: Alert, slug: string) =>
  alert.tables.filter((table) => table.slug !== slug).flatMap(({ columns }) => Object.entries(columns).flat())

const DEFAULTS: Record<Language, { subject: string; email: string; telegram: string }> = {
  en: { subject: 'New entry in {table name}', email: '{all fields}', telegram: 'New entry in {table name}\n\n{all fields}' },
  id: { subject: 'Data baru di {table name}', email: '{all fields}', telegram: 'Data baru di {table name}\n\n{all fields}' },
}

export function newAlert(language: Language, id: string): Alert {
  const { subject, email, telegram } = DEFAULTS[language]
  return { id, on: true, tables: [], email: { on: false, to: [], subject, text: email }, telegram: { on: false, text: telegram } }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const part = (value: unknown) => (isObject(value) ? value : {})
/** Text without the control characters a database or an email would refuse. Line breaks stay. */
const text = (value: unknown, max: number) =>
  // eslint-disable-next-line no-control-regex
  typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim().slice(0, max) : ''

/** Anything, read as an alert: what is not understood is left out. */
export function readAlert(value: unknown): Alert {
  const given = part(value)
  const email = part(given.email)
  const telegram = part(given.telegram)
  const tables = new Map<string, AlertTable>()
  for (const item of Array.isArray(given.tables) ? given.tables : []) {
    const { slug, columns } = part(item)
    const name = text(slug, 80)
    if (name) tables.set(name, { slug: name, columns: Object.fromEntries(Object.entries(part(columns)).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) })
  }
  const to = Array.isArray(email.to) ? email.to.map((address) => text(address, 320)).filter(Boolean) : []
  return {
    id: text(given.id, 40), on: given.on === true, tables: [...tables.values()],
    email: { on: email.on === true, to: [...new Set(to)], subject: text(email.subject, 200).replace(/\s+/g, ' '), text: text(email.text, MAX_TEXT) },
    telegram: { on: telegram.on === true, text: text(telegram.text, MAX_TEXT) },
  }
}

/** Why an alert cannot be used as it is, in words for the owner, or null. */
export function alertProblem(alert: Alert, telegramReady: boolean): string | null {
  const { email, telegram } = alert
  if (!/^[a-z0-9]{6,40}$/.test(alert.id)) return 'This alert has no valid id. Reload the page and try again.'
  if (alert.tables.length === 0) return 'Choose a table.'
  if (alert.tables.length > MAX_TABLES) return `One alert can have ${MAX_TABLES} tables at most.`
  if (!email.on && !telegram.on) return 'Tick Email, Telegram or both.'
  if (email.on) {
    if (email.to.length === 0) return 'Enter the email address the alert goes to.'
    if (email.to.length > MAX_ADDRESSES) return `Enter at most ${MAX_ADDRESSES} email addresses.`
    const wrong = email.to.find((address) => !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address))
    if (wrong) return `“${wrong}” is not an email address.`
    if (!email.subject) return 'Write a subject for the email.'
    if (!email.text) return 'Write a message for the email.'
  }
  if (telegram.on) {
    if (!telegramReady) return 'Connect Telegram first, under Settings.'
    if (!telegram.text) return 'Write a message for Telegram.'
  }
  return null
}

export function readConfig(value: unknown): Config {
  const given = part(value)
  const chat = part(given.chat)
  const offset = Number(given.offset)
  return {
    language: given.language === 'id' ? 'id' : 'en',
    offset: given.offset !== undefined && Number.isInteger(offset) && Math.abs(offset) <= 14 * 60 ? offset : 7 * 60,
    chat: /^(-?\d{1,20}|@\w{4,40})$/.test(String(chat.id ?? '')) ? { id: String(chat.id), name: text(chat.name, 120) || String(chat.id) } : null,
  }
}
