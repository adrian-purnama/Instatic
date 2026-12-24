/**
 * From the owner's text to a message: `{Column}` becomes what the entry has
 * there. The admin screen shows its example with the same code that sends.
 */
import type { PluginContentField } from '@instatic-cms/plugin-sdk'
import type { Language } from './alert'

/** How many lines an email can carry: a template has room for 30 variables, and two are the subject and the link. */
export const MAIL_LINES = 28
export const TELEGRAM_LIMIT = 4096
const MAX_LINE = 3500
const MAX_SUBJECT = 150

export type Column = Pick<PluginContentField, 'id' | 'label' | 'type'> & { options?: { value: string; label: string }[] }

export interface Entry {
  tableName: string
  columns: Column[]
  cells: Record<string, unknown>
  createdAt: string
  /** Where it is in the admin. Empty when the site has no public address. */
  link: string
}
export interface Style { language: Language; offset: number }

export const EXTRAS = ['all fields', 'table name', 'time added', 'admin link'] as const

const WORDS = {
  en: { yes: 'Yes', no: 'No', files: 'file(s)', items: 'item(s)', months: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec' },
  id: { yes: 'Ya', no: 'Tidak', files: 'berkas', items: 'item', months: 'Jan Feb Mar Apr Mei Jun Jul Agu Sep Okt Nov Des' },
}

const two = (value: number) => String(value).padStart(2, '0')
function dateText(at: Date, language: Language, withTime: boolean) {
  const date = `${at.getUTCDate()} ${WORDS[language].months.split(' ')[at.getUTCMonth()]} ${at.getUTCFullYear()}`
  return withTime ? `${date}, ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}` : date
}
/** A moment as the clock on the owner's wall shows it. */
export const localTime = (iso: string, { language, offset }: Style) => {
  const at = Date.parse(iso)
  return Number.isNaN(at) ? iso : dateText(new Date(at + offset * 60_000), language, true)
}
function calendarText(value: string, withTime: boolean, style: Style) {
  // Without a time zone it is what someone read off a calendar: shown as it was typed.
  if (withTime && /(z|[+-]\d\d:?\d\d)$/i.test(value)) return localTime(value, style)
  const at = Date.parse(withTime ? `${value}Z` : `${value.slice(0, 10)}T00:00Z`)
  return Number.isNaN(at) ? value : dateText(new Date(at), style.language, withTime)
}

const plainText = (html: string) => html
  .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/** A cell as a person reads it. Empty text when there is nothing in it. */
export function cellText(column: Column, value: unknown, style: Style): string {
  if (value === null || value === undefined || value === '') return ''
  const words = WORDS[style.language]
  const chosen = (item: unknown) => column.options?.find((option) => option.value === item)?.label ?? String(item)
  switch (column.type) {
    case 'boolean': return value === true ? words.yes : words.no
    case 'date': return calendarText(String(value), false, style)
    case 'dateTime': return calendarText(String(value), true, style)
    case 'select': return chosen(value)
    case 'multiSelect': return Array.isArray(value) ? value.map(chosen).join(', ') : chosen(value)
    case 'richText': return typeof value === 'string' ? plainText(value).trim() : ''
    // The value is an id nobody recognises: how many there are says more.
    case 'media': case 'relation': case 'repeater': {
      const count = Array.isArray(value) ? value.length : 1
      return count ? `${count} ${column.type === 'media' ? words.files : words.items}` : ''
    }
    default: return typeof value === 'object' ? '' : String(value).trim()
  }
}

/** Whether someone has filled in anything yet. A new row in the admin starts without. */
export const isBlank = (columns: Column[], cells: Record<string, unknown>) =>
  !columns.some((column) => column.type !== 'boolean' && column.id !== 'slug' && cellText(column, cells[column.id], { language: 'en', offset: 0 }) !== '')

/** The columns that can be named in a text, each with a name of its own. */
export function namedColumns(columns: Column[]): { name: string; column: Column }[] {
  const used = new Set<string>()
  return columns.filter((column) => column.type !== 'pageTree').map((column) => {
    const label = column.label.replace(/[{}\n]/g, '').trim()
    const name = label && !used.has(label.toLowerCase()) ? label : column.id
    used.add(name.toLowerCase())
    return { name, column }
  })
}
export const columnMap = (columns: Column[]) => Object.fromEntries(namedColumns(columns).map(({ name, column }) => [name, column.id]))

/** Finds what `{name}` stands for: a column by its name now, by its id, then by the name it had when the alert was saved. */
function finder(columns: Column[], remembered: Record<string, string>) {
  const named = namedColumns(columns)
  const old = Object.entries(remembered)
  return (written: string): Column | null => {
    const name = written.trim().toLowerCase()
    const id = old.find(([label]) => label.toLowerCase() === name)?.[1]
    return (named.find((item) => item.name.toLowerCase() === name) ?? named.find((item) => item.column.id.toLowerCase() === name) ?? named.find((item) => item.column.id === id))?.column ?? null
  }
}
const isExtra = (name: string): name is (typeof EXTRAS)[number] => (EXTRAS as readonly string[]).includes(name)
const FIELD = /\{([^{}\n]+)\}/g

/** The `{names}` in a text that stand for nothing. */
export function unknownNames(text: string, columns: Column[], remembered: Record<string, string> = {}): string[] {
  const find = finder(columns, remembered)
  return [...new Set([...text.matchAll(FIELD)].map((match) => match[1]!).filter((name) => !find(name) && !isExtra(name.trim().toLowerCase())))]
}

/**
 * The owner's text, filled in. A name that only another table of the alert
 * has (`elsewhere`) leaves nothing; one that stands for nothing at all stays
 * as written, so a typo is seen.
 */
export function fillText(text: string, entry: Entry, style: Style, remembered: Record<string, string> = {}, elsewhere: string[] = []): string {
  const others = new Set(elsewhere.map((name) => name.toLowerCase()))
  const find = finder(entry.columns, remembered)
  const extra = {
    'table name': () => entry.tableName,
    'time added': () => localTime(entry.createdAt, style),
    'admin link': () => entry.link,
    'all fields': () => namedColumns(entry.columns).filter(({ column }) => column.id !== 'slug')
      .map(({ name, column }) => [name, cellText(column, entry.cells[column.id], style)] as const)
      .filter(([, value]) => value !== '').map(([name, value]) => `${name}: ${value}`).join('\n'),
  }
  return text.replace(FIELD, (whole, written: string) => {
    const column = find(written)
    if (column) return cellText(column, entry.cells[column.id], style)
    const name = written.trim().toLowerCase()
    if (isExtra(name)) return extra[name]()
    return others.has(name) ? '' : whole
  })
}

/** An entry to show and test a text with, made up from the columns. */
export function sampleEntry(tableName: string, columns: Column[], link: string): Entry {
  const now = new Date().toISOString()
  const sample = ({ label, type, options }: Column): unknown => {
    switch (type) {
      case 'number': return /phone|telp|telepon|wa|hp/i.test(label) ? 6281234567890 : 2
      case 'boolean': return true
      case 'date': return now.slice(0, 10)
      case 'dateTime': return now
      case 'select': return options?.[0]?.value ?? ''
      case 'multiSelect': return (options ?? []).slice(0, 2).map((option) => option.value)
      case 'email': return 'budi@example.com'
      case 'url': return 'https://example.com'
      case 'media': case 'relation': case 'repeater': return ['1']
      default:
        if (/mail|surel/i.test(label)) return 'budi@example.com'
        if (/phone|telp|telepon|whatsapp|\bwa\b|\bhp\b/i.test(label)) return '081234567890'
        if (/name|nama/i.test(label)) return 'Budi'
        return type === 'longText' || type === 'richText' ? 'Halo, saya mau tanya.' : `(${label})`
    }
  }
  return { tableName, columns, cells: Object.fromEntries(columns.map((column) => [column.id, sample(column)])), createdAt: now, link }
}

// -- Telegram.

export const forTelegram = (text: string) => {
  const clean = text.trim()
  return clean.length > TELEGRAM_LIMIT ? `${clean.slice(0, TELEGRAM_LIMIT - 1).replace(/[\ud800-\udbff]$/, '')}…` : clean
}

// -- Email.

const isDigit = (character: string | undefined) => character !== undefined && /\d/.test(character)
/** Puts a space after a `.` or `:` that joins two things, unless both are numbers: `S.Kom` reads as `S. Kom`. */
const loosen = (text: string, mark: '.' | ':') => text.replace(mark === '.' ? /(?<=[^\s.])\.(?=[^\s.])/g : /(?<=\S):(?=\S)/g, (found, at: number, whole: string) =>
  (isDigit(whole[at - 1]) && isDigit(whole[at + 1]) ? found : `${mark} `))
const spelled = (address: string) => address.replace(/\./g, ' (dot) ')

function withoutAddresses(line: string): string {
  let text = line
    .replace(/\b[a-z][a-z0-9+-]*:\/\/(\S*)/gi, (_, rest: string) => spelled(rest))
    .replace(/\bwww\.\S+/gi, spelled)
    .replace(/([^\s@]+)@([^\s@]+)/g, (_, name: string, host: string) => `${spelled(name)} (at) ${spelled(host)}`)
    .replace(/www\./gi, 'www (dot) ')
    .replace(/:\/\//g, ' ')
    .replace(/(?<=\S)@(?=\S)/g, ' (at) ')
    .replace(/:{2,}/g, ':')
    // `1.500.000.000` would be taken for a numeric address.
    .replace(/\d+(?:\.\d+){3,}/g, (number) => number.replace(/\./g, ' '))
    .replace(/(?<=\S)[/\\](?=\S)/g, (slash) => ` ${slash} `)
  text = loosen(loosen(text, '.'), ':')
  return text.replace(/ {2,}/g, ' ').trim()
}

/**
 * A line as an email may carry it. Instatic refuses a value in which a mail
 * program could see an address to click, so `budi@mail.com` is written
 * `budi (at) mail (dot) com`. The rule is `mailValueProblem` in the host's
 * `src/core/mail/templates.ts`; a test holds the two together.
 */
export function mailSafe(line: string): string {
  // eslint-disable-next-line no-control-regex
  const shown = line.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ue000-\ue003]/g, '')
  const safe = withoutAddresses(shown)
  // The host also reads look-alike letters, such as a full-width dot, as the plain ones.
  const folded = safe.replace(/\u2026/g, ' ').normalize('NFKC').replace(/[\u3002\uff0e\uff61]/g, '.')
  return withoutAddresses(folded) === folded.replace(/ {2,}/g, ' ').trim() ? safe : withoutAddresses(folded)
}

export const mailSubject = (text: string) => mailSafe(text.slice(0, MAX_SUBJECT)) || '-'

/** The lines of an email: without empty ones, and what does not fit any more joined to the last. */
export function mailLines(text: string): string[] {
  const lines = text.split('\n').map((line) => mailSafe(line.slice(0, MAX_LINE))).filter(Boolean)
  return lines.length <= MAIL_LINES ? lines : [...lines.slice(0, MAIL_LINES - 1), lines.slice(MAIL_LINES - 1).join(' | ').slice(0, MAX_LINE)]
}
export function mailVariables(text: string): Record<string, string> {
  const lines = mailLines(text)
  return Object.fromEntries(Array.from({ length: MAIL_LINES }, (_, index) => [`line${index + 1}`, lines[index] ?? '']))
}
