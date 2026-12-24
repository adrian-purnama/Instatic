/** Everything the owner sets in the plugin's own screen. Payment keys are not here: they are encrypted plugin settings. */
import { cleanText as clean } from './clean'
import { listsProblem, readFees, readQuestions, readTags, type Fee, type Question, type Tag } from './parts'
import { DEFAULT_TEXTS, type Language, type TextKey } from './texts'

export interface StoreConfig {
  /** The language of buyer texts, invoices and emails. */
  language: Language
  /** The table that holds the products, and which of its columns the store reads. Column ids, never their labels. */
  products: {
    table: string
    title: string
    price: string
    /** A yes/no column that says whether a product is for sale. Empty: every published product is. */
    forSale: string
  }
  /** What a product is called in a sentence: "course", "e-book", "ticket". */
  noun: string
  /** Pages of this website. */
  pages: { login: string; checkout: string; order: string; purchases: string }
  seller: { name: string; address: string; contact: string; invoicePrefix: string; footer: string }
  /** How long a buyer has to pay. */
  expiryMinutes: number
  /** Who hears about a new sale. Empty: nobody. */
  noticeAddress: string
  /** Who can buy in test mode, where nobody really pays. Everyone else finds the shop closed. */
  testBuyers: string[]
  /** The member profile field that holds the buyer's name. Empty: the email address is used. */
  nameField: string
  /** The owner's own wording; a missing key keeps the default. */
  texts: Partial<Record<TextKey, string>>
  /** Made once, picked per product. */
  questions: Question[]
  tags: Tag[]
  fees: Fee[]
}

export const DEFAULT_CONFIG: StoreConfig = {
  language: 'id',
  products: { table: '', title: '', price: '', forSale: '' },
  noun: '',
  pages: { login: '', checkout: '', order: '', purchases: '' },
  seller: { name: '', address: '', contact: '', invoicePrefix: 'INV', footer: '' },
  expiryMinutes: 24 * 60,
  noticeAddress: '',
  testBuyers: [],
  nameField: 'name',
  texts: {},
  questions: [],
  tags: [],
  fees: [],
}

const LIMITS = { line: 200, block: 1000 }
const EMAIL = /^[^\s@<>",;:\\]+@[^\s@<>",;:\\]+\.[^\s@<>",;:\\]+$/
/** A page of this site: one leading slash, no other site, no query. */
export const PAGE_PATH = /^\/(?![/\\])[^\s?#\\]*$/

type Json = Record<string, unknown>
const objectOf = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})

/** Reads a stored or submitted configuration: unknown keys are dropped, missing ones get their default. */
export function readConfig(input: unknown): StoreConfig {
  const from = objectOf(input)
  const products = objectOf(from.products)
  const pages = objectOf(from.pages)
  const seller = objectOf(from.seller)
  const texts = objectOf(from.texts)
  const minutes = Number(from.expiryMinutes ?? DEFAULT_CONFIG.expiryMinutes)
  return {
    language: from.language === 'en' ? 'en' : 'id',
    products: {
      table: clean(products.table, 80), title: clean(products.title, LIMITS.line),
      price: clean(products.price, LIMITS.line), forSale: clean(products.forSale, LIMITS.line),
    },
    noun: clean(from.noun, 40),
    pages: {
      login: clean(pages.login, LIMITS.line), checkout: clean(pages.checkout, LIMITS.line),
      order: clean(pages.order, LIMITS.line), purchases: clean(pages.purchases, LIMITS.line),
    },
    seller: {
      name: clean(seller.name, 100), address: clean(seller.address, 300), contact: clean(seller.contact, LIMITS.line),
      invoicePrefix: clean(seller.invoicePrefix ?? DEFAULT_CONFIG.seller.invoicePrefix, 20), footer: clean(seller.footer, 500),
    },
    expiryMinutes: Number.isFinite(minutes) ? Math.round(minutes) : DEFAULT_CONFIG.expiryMinutes,
    noticeAddress: clean(from.noticeAddress, LIMITS.line),
    testBuyers: (Array.isArray(from.testBuyers) ? from.testBuyers : []).map((email) => clean(email, LIMITS.line).toLowerCase()).filter(Boolean).slice(0, 20),
    nameField: clean(from.nameField ?? DEFAULT_CONFIG.nameField, 80),
    texts: Object.fromEntries(
      (Object.keys(DEFAULT_TEXTS) as TextKey[]).map((key) => [key, clean(texts[key], LIMITS.block)] as const).filter(([, text]) => text),
    ),
    questions: readQuestions(from.questions),
    tags: readTags(from.tags),
    fees: readFees(from.fees),
  }
}

/** What a person must correct before the configuration can be saved. Null when it is fine. */
export function configProblem(config: StoreConfig): string | null {
  const pages: [string, string][] = [
    ['sign-in', config.pages.login], ['checkout', config.pages.checkout], ['order', config.pages.order], ['purchases', config.pages.purchases],
  ]
  for (const [name, path] of pages) {
    if (path && !PAGE_PATH.test(path)) return `The ${name} page must be an address on this website, such as /${name}.`
  }
  if (!/^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$/.test(config.seller.invoicePrefix)) return 'The start of the invoice number may hold letters, digits and single dashes.'
  if (config.expiryMinutes < 20 || config.expiryMinutes > 7 * 24 * 60) return 'The time to pay must be between 20 minutes and 7 days.'
  if (config.noticeAddress && !EMAIL.test(config.noticeAddress)) return 'The address for new sales is not an email address.'
  const wrong = config.testBuyers.find((email) => !EMAIL.test(email))
  if (wrong) return `"${wrong}" is not an email address.`
  return listsProblem(config)
}
