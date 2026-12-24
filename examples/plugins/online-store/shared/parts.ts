/**
 * The parts a product can be built from. None is required and none implies
 * another: a parcel without an address, a download that asks for a phone
 * number and a service with a fee are all just the parts their owner picked.
 *
 * Questions, tags and fees are made once, for the whole shop, and picked per
 * product by id. An id that no longer exists is skipped, never an error.
 */
import { cleanText } from './clean'

export type QuestionType = 'text' | 'long' | 'phone' | 'email' | 'number' | 'date' | 'choice' | 'yesno' | 'agree'
export const QUESTION_TYPES: Record<QuestionType, string> = {
  text: 'Short text', long: 'Long text', phone: 'Phone number', email: 'Email address', number: 'Number', date: 'Date',
  choice: 'Pick one from a list', yesno: 'Yes or no', agree: 'A box to tick',
}

export interface Question {
  id: string
  label: string
  type: QuestionType
  help: string
  required: boolean
  /** Asked with every order. Otherwise only when a product in it asks. */
  always: boolean
  /** What to pick from, for `choice`. */
  choices: string[]
}
export interface Tag {
  id: string
  name: string
  /** Visitors may see it on the product's page. */
  visible: boolean
  /** Shown as a warning on the order, for whoever packs or prepares it. */
  warn: boolean
}
export interface Fee {
  id: string
  name: string
  amount: number
  per: 'order' | 'piece'
}
export interface Detail {
  label: string
  value: string
  /** For the owner only, never sent to the site. */
  hidden: boolean
}

export interface Parts {
  /** One account may buy it more than once. */
  again: boolean
  /** How many fit in one order. Null: always one. */
  quantity: { min: number; max: number | null } | null
  questions: string[]
  fees: string[]
  tags: string[]
  details: Detail[]
  /** What the owner does after the payment, in their own words. Null: nothing. */
  task: string | null
}
export const NO_PARTS: Parts = { again: false, quantity: null, questions: [], fees: [], tags: [], details: [], task: null }

export const MOST_PIECES = 999
export const MOST_STOCK = 1_000_000
const ID = /^[a-z0-9]{1,24}$/

type Json = Record<string, unknown>
const listOf = (value: unknown, most: number) => (Array.isArray(value) ? value : []).filter((item): item is Json => Boolean(item) && typeof item === 'object').slice(0, most)
const idsOf = (value: unknown) => [...new Set((Array.isArray(value) ? value : []).filter((id): id is string => typeof id === 'string' && ID.test(id)))].slice(0, 50)
/** Entries with an id of their own; a second one with the same id is dropped. */
function withIds<T extends { id: string }>(value: unknown, read: (item: Json, id: string) => T): T[] {
  const seen = new Set<string>()
  return listOf(value, 50).flatMap((item) => {
    const id = String(item.id ?? '')
    if (!ID.test(id) || seen.has(id)) return []
    seen.add(id)
    return [read(item, id)]
  })
}

export const readQuestions = (value: unknown) => withIds<Question>(value, (item, id) => ({
  id, label: cleanText(item.label, 200), help: cleanText(item.help, 300),
  type: Object.hasOwn(QUESTION_TYPES, String(item.type)) ? (item.type as QuestionType) : 'text',
  required: item.required === true, always: item.always === true,
  choices: [...new Set((Array.isArray(item.choices) ? item.choices : []).map((choice) => cleanText(choice, 100)).filter(Boolean))].slice(0, 100),
}))
export const readTags = (value: unknown) => withIds<Tag>(value, (item, id) => ({ id, name: cleanText(item.name, 60), visible: item.visible === true, warn: item.warn === true }))
export const readFees = (value: unknown) => withIds<Fee>(value, (item, id) => ({ id, name: cleanText(item.name, 50), amount: Number(item.amount), per: item.per === 'piece' ? 'piece' : 'order' }))

/** What a person must correct in the shop's own lists. Null when they are fine. */
export function listsProblem({ questions, tags, fees }: { questions: Question[]; tags: Tag[]; fees: Fee[] }): string | null {
  if (questions.some(({ label }) => !label)) return 'Every question needs its text.'
  const bare = questions.find(({ type, choices }) => type === 'choice' && choices.length === 0)
  if (bare) return `"${bare.label}" has nothing to pick from.`
  if (tags.some(({ name }) => !name)) return 'Every tag needs a name.'
  if (fees.some(({ name }) => !name)) return 'Every fee needs a name.'
  const wrong = fees.find(({ amount }) => !Number.isInteger(amount) || amount < 1 || amount > 1e9)
  return wrong ? `The amount of "${wrong.name}" must be a whole number of rupiah, above zero.` : null
}

/** A product's parts as they will be kept, or what is wrong with them. */
export function readParts(value: unknown): { parts: Parts } | { problem: string } {
  const from = (value && typeof value === 'object' ? value : {}) as Json
  const limits = from.quantity && typeof from.quantity === 'object' ? (from.quantity as Json) : null
  const quantity = limits && { min: Number(limits.min ?? 1), max: limits.max === null || limits.max === undefined ? null : Number(limits.max) }
  const fits = (count: number) => Number.isInteger(count) && count >= 1 && count <= MOST_PIECES
  if (quantity && !(fits(quantity.min) && (quantity.max === null || fits(quantity.max)))) return { problem: `The lowest and highest number must be whole numbers from 1 to ${MOST_PIECES}.` }
  if (quantity && quantity.max !== null && quantity.max < quantity.min) return { problem: 'The highest number in one order is below the lowest.' }
  const details = listOf(from.details, 30).map((item) => ({ label: cleanText(item.label, 60), value: cleanText(item.value, 300), hidden: item.hidden === true })).filter(({ label, value: text }) => label || text)
  if (details.some(({ label, value: text }) => !label || !text)) return { problem: 'Every detail needs both a name and a value.' }
  return {
    parts: {
      again: from.again === true, quantity, details,
      questions: idsOf(from.questions), fees: idsOf(from.fees), tags: idsOf(from.tags),
      task: typeof from.task === 'string' ? cleanText(from.task, 200) : null,
    },
  }
}

// -- The sum of an order.

export interface OrderFee {
  name: string
  amount: number
}
/** Each fee once: per order whatever is in it, per piece for the pieces that carry it. */
export function feesOf(lines: { fees: string[]; quantity: number }[], fees: Fee[]): OrderFee[] {
  return fees.flatMap(({ id, name, amount, per }) => {
    const pieces = lines.filter((line) => line.fees.includes(id)).reduce((sum, line) => sum + line.quantity, 0)
    return pieces === 0 ? [] : [{ name, amount: per === 'piece' ? amount * pieces : amount }]
  })
}

// -- What a buyer answered.

export interface Answer {
  id: string
  /** The question as it was asked. */
  label: string
  /** How to read the value: a yes/no question keeps `yes` or `no`. */
  type: QuestionType
  value: string
}

/** The questions an order has to put, in the shop's order. */
export const questionsFor = (products: { questions: string[] }[], questions: Question[]) =>
  questions.filter((question) => question.always || products.some((product) => product.questions.includes(question.id)))

const FORMS: Partial<Record<QuestionType, RegExp>> = {
  phone: /^\+?[\d\s().-]{6,25}$/,
  email: /^[^\s@<>",;:\\]+@[^\s@<>",;:\\]+\.[^\s@<>",;:\\]+$/,
  number: /^-?\d{1,15}([.,]\d{1,6})?$/,
  date: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
  yesno: /^(yes|no)$/,
  agree: /^yes$/,
}
/** The answers to keep, or the ids of the questions whose answer is missing or does not fit. */
export function readAnswers(given: unknown, asked: Question[]): { answers: Answer[] } | { wrong: string[] } {
  const from = (given && typeof given === 'object' ? given : {}) as Json
  const wrong: string[] = []
  const answers = asked.flatMap(({ id, label, type, required, choices }) => {
    const raw = Object.hasOwn(from, id) ? from[id] : ''
    const value = cleanText(raw, type === 'long' ? 2000 : 300)
    const fits = type === 'choice' ? choices.includes(value) : (FORMS[type]?.test(value) ?? true)
    if (value ? !fits : required) wrong.push(id)
    return value ? [{ id, label, type, value }] : []
  })
  return wrong.length > 0 ? { wrong } : { answers }
}
