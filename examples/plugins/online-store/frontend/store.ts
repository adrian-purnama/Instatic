/**
 * The store on the published site. It has no look of its own: the page is
 * marked with `data-store-*` attributes and this script fills it in. A list is
 * one example row made on the page, repeated for every entry, so classes and
 * styles stay the site's. The attributes are listed in the plugin's README.
 *
 * Nothing here decides anything about money: prices shown come from the
 * server, and the server looks them up again when the buyer pays.
 */
import { longDate, rupiah } from '../shared/format'
import type { QuestionType } from '../shared/parts'
import type { Language, TextKey } from '../shared/texts'

interface ShopInfo {
  open: boolean
  test: boolean
  /** Midtrans' public key. Empty: buyers pay on the Midtrans page. */
  clientKey: string
  signedIn: boolean
  language: Language
  pages: { login: string; checkout: string; order: string; purchases: string }
  texts: Record<TextKey, string>
}
interface ProductInfo {
  slug: string; state: 'ready' | 'owned' | 'soldout' | 'unavailable'; title?: string; price?: number; path?: string
  /** How many fit in one order. */
  min?: number; max?: number
  /** Null: nobody counts them. */
  left?: number | null
  tags?: string[]; details?: { label: string; value: string }[]
}
interface Question { id: string; label: string; type: QuestionType; help: string; required: boolean; choices: string[] }
interface Fee { name: string; amount: number }
interface Quote { fees: Fee[]; total: number; questions: Question[]; answers: Record<string, string> }
interface OrderInfo {
  ref: string; status: 'waiting' | 'delivered' | 'expired' | 'cancelled' | 'refunded' | 'attention'; test: boolean; placedAt: string; total: number
  invoice: string; lines: { title: string; price: number; quantity: number }[]; fees: Fee[]; answers: { label: string; type: QuestionType; value: string }[]
  task: '' | 'open' | 'done'; news: string; opens: boolean; payUrl: string; payToken: string
}
interface PurchaseInfo { title: string; path: string; items: { kind: 'link' | 'text'; label: string; value: string }[] }
/** No quantity: the fewest there may be. */
interface CartEntry { slug: string; image: string; quantity: number | null }
interface Payment { ref: string; url: string; token: string }
/** The part of Midtrans' script this uses: https://docs.midtrans.com/reference/snap-js */
interface Snap { pay: (token: string, options: { language: Language; onSuccess: () => void; onPending: () => void; onError: () => void; onClose: () => void }) => void }

const API = '/_instatic/plugins/oursolution.store'
const CART_KEY = 'oursolution-store-cart'
const PAYING_KEY = 'oursolution-store-paying'
const PAYMENT_PAGE = /^https:\/\/app(\.sandbox)?\.midtrans\.com\//

const all = (selector: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(selector)]
const has = (selector: string) => document.querySelector(selector) !== null

async function ask<T>(path: string, body?: unknown): Promise<{ status: number; data: T & { error?: string; slugs?: string[]; questions?: string[] } }> {
  const response = await fetch(API + path, body === undefined ? { headers: { accept: 'application/json' } } : {
    method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: response.status, data: await response.json().catch(() => ({})) }
}

// -- The cart: addresses and numbers only, kept in this browser.

function readCart(): CartEntry[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(CART_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((entry) => typeof entry?.slug === 'string').map(({ slug, image, quantity }) => ({ slug, image: String(image ?? ''), quantity: Number.isInteger(quantity) ? quantity : null })) : []
  } catch {
    return []
  }
}
let cart = readCart()
function saveCart(next: CartEntry[]) {
  cart = next
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(next))
  } catch {
    // Private mode: the cart lasts as long as the page.
  }
}

/** What the buyer went off to pay, so that exactly that leaves the cart once it is paid. */
function readPaying(): { ref: string; slugs: string[] } | null {
  try {
    const stored = JSON.parse(localStorage.getItem(PAYING_KEY) ?? 'null')
    return typeof stored?.ref === 'string' && Array.isArray(stored.slugs) ? stored : null
  } catch {
    return null
  }
}
function savePaying(paying: { ref: string; slugs: string[] } | null) {
  try {
    if (paying) localStorage.setItem(PAYING_KEY, JSON.stringify(paying))
    else localStorage.removeItem(PAYING_KEY)
  } catch {
    // Private mode: a product that can be bought again stays in the cart.
  }
}
function leaveCart(order: Pick<OrderInfo, 'ref' | 'status'>) {
  const paying = readPaying()
  if (paying?.ref !== order.ref || order.status === 'waiting') return
  if (order.status === 'delivered') saveCart(readCart().filter(({ slug }) => !paying.slugs.includes(slug)))
  savePaying(null)
}

// -- Midtrans' payment window.

let snapScript: Promise<Snap | null> | undefined
/** Null when it did not load: a blocker, no connection, or a page from before the store was updated. */
function loadSnap(shop: ShopInfo): Promise<Snap | null> {
  snapScript ??= new Promise((done) => {
    const script = document.createElement('script')
    script.src = `https://app${shop.test ? '.sandbox' : ''}.midtrans.com/snap/snap.js`
    script.dataset.clientKey = shop.clientKey
    script.onload = () => done((window as { snap?: Snap }).snap ?? null)
    script.onerror = () => done(null)
    setTimeout(() => done(null), 8000)
    document.head.append(script)
  })
  return snapScript
}

/**
 * Lets the buyer pay in a window on this page, or on Midtrans' own page when
 * the window cannot be used. What the window reports only decides where to go
 * next: whether it is paid is for the server to find out.
 */
async function openPayment(shop: ShopInfo, { ref, url, token }: Payment): Promise<'closed' | 'left'> {
  const snap = shop.clientKey && token ? await loadSnap(shop) : null
  if (!snap) {
    location.assign(url)
    return 'left'
  }
  return new Promise((done) => {
    const end = (how: 'closed' | 'left', to = '') => {
      clearTimeout(timer)
      if (to) location.assign(to)
      done(how)
    }
    // Loaded, but its frame never came up: nobody should be left looking at a page where nothing happens.
    const timer = setTimeout(() => { if (document.getElementById('snap-midtrans')?.style.display === 'none') end('left', url) }, 15_000)
    const toOrder = () => end('left', `${shop.pages.order}?order=${ref}`)
    try {
      snap.pay(token, { language: shop.language, onSuccess: toOrder, onPending: toOrder, onError: toOrder, onClose: () => end('closed') })
    } catch {
      end('left', url)
    }
  })
}

// -- Putting words and rows on the page.

/** What is true now, for `data-store-when`. */
const states = new Set<string>()
function become(on: string[], off: string[]) {
  off.forEach((state) => states.delete(state))
  on.forEach((state) => states.add(state))
  for (const element of all('[data-store-when]')) {
    element.hidden = !element.dataset.storeWhen!.split(/\s+/).some((state) => states.has(state))
  }
}

let quiet: ReturnType<typeof setTimeout> | undefined
function say(text: string, stay = false) {
  for (const element of all('[data-store-message]')) {
    element.textContent = text
    element.hidden = text === ''
  }
  clearTimeout(quiet)
  if (text && !stay) quiet = setTimeout(() => say(''), 5000)
}

/** Words for `data-store-field`, addresses for `data-store-link`. A link without an address is hidden. */
function fill(root: HTMLElement, words: Record<string, string>, links: Record<string, string> = {}) {
  for (const element of all('[data-store-field]', root)) {
    const value = words[element.dataset.storeField!]
    if (value !== undefined) element.textContent = value
  }
  for (const element of all('a[data-store-link]', root)) {
    const value = links[element.dataset.storeLink!]
    if (value === undefined) continue
    element.hidden = value === ''
    if (value) element.setAttribute('href', value)
    else element.removeAttribute('href')
  }
}

/** Hides what has nothing to say. */
function show(element: HTMLElement, text: string) {
  element.textContent = text
  element.hidden = text === ''
}

const patterns = new WeakMap<Element, { row: HTMLElement; place: Comment; shown: HTMLElement[] }>()
/** Repeats the example row inside `root` for each entry, where the example stood. The example itself leaves the page the first time. */
function repeat<T>(root: HTMLElement, selector: string, entries: T[], draw: (row: HTMLElement, entry: T) => void) {
  let pattern = patterns.get(root)
  if (!pattern) {
    const [row, ...extra] = all(selector, root)
    if (!row) return
    pattern = { row, place: document.createComment(''), shown: [] }
    patterns.set(root, pattern)
    row.replaceWith(pattern.place)
    extra.forEach((other) => other.remove())
  }
  const { row, place, shown } = pattern
  shown.forEach((old) => old.remove())
  pattern.shown = entries.map((entry) => {
    const copy = row.cloneNode(true) as HTMLElement
    copy.hidden = false
    draw(copy, entry)
    return copy
  })
  place.before(...pattern.shown)
}
/** A list of its own, such as the fees: gone from the page while it is empty. */
function fillList<T>(box: HTMLElement, rowSelector: string, entries: T[], draw: (row: HTMLElement, entry: T) => void) {
  box.hidden = entries.length === 0
  repeat(box, rowSelector, entries, draw)
}

// -- Questions, each drawn on the page's own example or on a plain one.

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
const INPUT_TYPES: Partial<Record<QuestionType, string>> = { phone: 'tel', email: 'email', date: 'date', agree: 'checkbox' }

function createControl({ type, choices }: Question, texts: Record<TextKey, string>): Control {
  if (type === 'long') return Object.assign(document.createElement('textarea'), { rows: 3, maxLength: 2000 })
  if (type === 'choice' || type === 'yesno') {
    const select = document.createElement('select')
    const options = type === 'yesno' ? [['yes', texts.yes], ['no', texts.no]] : choices.map((choice) => [choice, choice])
    select.append(...[['', texts.choose], ...options].map(([value, label]) => new Option(label, value)))
    return select
  }
  const input = Object.assign(document.createElement('input'), { type: INPUT_TYPES[type] ?? 'text' })
  if (type !== 'agree' && type !== 'date') input.maxLength = 300
  if (type === 'number') input.inputMode = 'decimal'
  if (type === 'phone') input.autocomplete = 'tel'
  if (type === 'email') input.autocomplete = 'email'
  return input
}
const isTick = (control: Control): control is HTMLInputElement => control instanceof HTMLInputElement && control.type === 'checkbox'
const valueOf = (control: Control) => (isTick(control) ? (control.checked ? 'yes' : '') : control.value.trim())

/** For a page made before the shop asked anything: the questions stand above the pay button, without a design of their own. */
function plainQuestions(button: HTMLElement): HTMLElement {
  const box = document.createElement('div')
  box.dataset.storeQuestions = ''
  Object.assign(box.style, { display: 'grid', gap: '14px', width: '100%', marginBottom: '14px', textAlign: 'start' })
  box.innerHTML = '<div data-store-question><label data-store-field="label"></label><input data-store-control><small data-store-field="help"></small></div>'
  Object.assign((box.firstElementChild as HTMLElement).style, { display: 'grid', gap: '6px' })
  Object.assign(box.querySelector<HTMLElement>('[data-store-control]')!.style, { boxSizing: 'border-box', width: '100%', minHeight: '44px', padding: '8px 10px', font: 'inherit' })
  button.before(box)
  return box
}

function createQuestions(texts: Record<TextKey, string>) {
  const controls = new Map<string, Control>()
  let drawn = ''
  const mark = (id: string, wrong: boolean) => {
    const control = controls.get(id)
    control?.setAttribute('aria-invalid', String(wrong))
    control?.closest('[data-store-question]')?.toggleAttribute('data-store-invalid', wrong)
  }
  return {
    draw(questions: Question[], known: Record<string, string>) {
      const wanted = JSON.stringify(questions)
      if (wanted === drawn) return
      drawn = wanted
      const typed = Object.fromEntries([...controls].map(([id, control]) => [id, valueOf(control)]))
      controls.clear()
      const [button] = all('[data-store-checkout]')
      if (questions.length > 0 && !has('[data-store-questions]') && button) plainQuestions(button)
      const drawQuestion = (row: HTMLElement, question: Question) => {
        const { id, label, help, type, required } = question
        row.dataset.storeType = type
        const control = createControl(question, texts)
        const example = row.querySelector<HTMLElement>('[data-store-control]')
        const title = row.querySelector('[data-store-field="label"]')
        fill(row, { label: required ? `${label} ${texts.required}` : label })
        if (isTick(control)) {
          // A box to tick stands in front of its words, and does not look like a text box.
          Object.assign(control.style, { width: '20px', height: '20px', margin: '0', marginInlineEnd: '10px', verticalAlign: 'middle' })
          example?.remove()
          ;(title ?? row).prepend(control)
        } else {
          control.className = example?.className ?? ''
          control.style.cssText = example?.style.cssText ?? ''
          if (example) example.replaceWith(control)
          else row.append(control)
        }
        control.dataset.storeControl = ''
        control.id = `store-question-${id}`
        control.name = control.id
        control.required = required
        if (title instanceof HTMLLabelElement) title.htmlFor = control.id
        else control.setAttribute('aria-label', label)
        for (const note of all('[data-store-field="help"]', row)) {
          show(note, help)
          note.id = `${control.id}-help`
          if (help) control.setAttribute('aria-describedby', note.id)
        }
        const value = typed[id] ?? known[id] ?? ''
        if (isTick(control)) control.checked = value === 'yes'
        else control.value = value
        control.addEventListener('input', () => mark(id, false))
        controls.set(id, control)
      }
      all('[data-store-questions]').forEach((box) => fillList(box, '[data-store-question]', questions, drawQuestion))
    },
    answers: () => Object.fromEntries([...controls].map(([id, control]) => [id, valueOf(control)])),
    /** What the browser itself can see is missing or wrong. */
    unfinished: () => [...controls].filter(([, control]) => !control.checkValidity()).map(([id]) => id),
    point(ids: string[]) {
      for (const id of controls.keys()) mark(id, ids.includes(id))
      controls.get(ids.find((id) => controls.has(id)) ?? '')?.focus()
    },
  }
}

// -- The shop.

async function start() {
  const { data: shop } = await ask<ShopInfo>('/shop')
  const { texts, pages } = shop
  const known = new Map<string, ProductInfo>()
  const here = location.pathname + location.search
  const signInUrl = (next: string) => `${pages.login}?next=${encodeURIComponent(next)}`

  become([shop.open ? 'open' : 'closed', shop.signedIn ? 'signed-in' : 'signed-out', ...(shop.test ? ['test'] : [])], [])
  for (const element of all('[data-store-text]')) element.textContent = texts[element.dataset.storeText as TextKey] ?? element.textContent
  for (const element of all('a[data-store-login]')) element.setAttribute('href', signInUrl(here))

  /** Current names, prices and whether each can be bought, 50 at a time. */
  async function look(slugs: string[]) {
    const missing = [...new Set(slugs)].filter((slug) => slug && !known.has(slug))
    const parts = Array.from({ length: Math.ceil(missing.length / 50) }, (_, index) => missing.slice(index * 50, index * 50 + 50))
    for (const { data } of await Promise.all(parts.map((part) => ask<{ products?: ProductInfo[] }>(`/products?slugs=${part.map(encodeURIComponent).join(',')}`)))) {
      data.products?.forEach((product) => known.set(product.slug, product))
    }
  }

  const questions = createQuestions(texts)
  const limits = (product: ProductInfo | undefined) => { const min = product?.min ?? 1; return { min, max: Math.max(min, product?.max ?? min) } }
  /** As many as asked for, within what one order may hold. */
  function piecesOf(slug: string, wanted: number | null): number {
    const { min, max } = limits(known.get(slug))
    return Math.min(max, Math.max(min, wanted ?? min))
  }
  /** Sets up a box for how many. Where there is nothing to choose it is hidden, with the label around it. */
  function setQuantity(input: HTMLInputElement, slug: string, pieces: number) {
    const { min, max } = limits(known.get(slug))
    Object.assign(input, { type: 'number', min: String(min), max: String(max), step: '1', inputMode: 'numeric', value: String(pieces) })
    if (!input.labels?.length) input.setAttribute('aria-label', texts.quantity)
    ;(input.closest('label') ?? input).hidden = max === min
  }
  /** A list row for how many of what. A page without a place for the number has it behind the name. */
  function fillLine(row: HTMLElement, { title, price, quantity }: { title: string; price: number; quantity: number }, links: Record<string, string> = {}) {
    const told = quantity === 1 || row.querySelector('[data-store-field="quantity"]') || all('[data-store-quantity]', row).some((input) => !(input.closest('label') ?? input).hidden)
    fill(row, { title: told ? title : `${title} (${quantity}×)`, price: rupiah(price * quantity), each: rupiah(price), quantity: String(quantity) }, links)
  }
  /** Fees in their own list, or, on a page without one, as rows below the products. */
  function drawFees(fees: Fee[], ofOrder = false): Fee[] {
    const boxes = all('[data-store-fees]').filter((box) => Boolean(box.closest('[data-store-order]')) === ofOrder)
    boxes.forEach((box) => fillList(box, '[data-store-fee]', fees, (row, fee) => fill(row, { name: fee.name, amount: rupiah(fee.amount) })))
    return boxes.length === 0 ? fees : []
  }
  function fillFee(row: HTMLElement, fee: Fee) {
    row.dataset.storeFee = ''
    // They keep their place, so the name and the amount stand under those of the products.
    for (const extra of all('img, [data-store-remove]', row)) Object.assign(extra.style, { visibility: 'hidden', height: '0', minHeight: '0' })
    for (const extra of all('[data-store-quantity], [data-store-field="quantity"], [data-store-field="each"]', row)) (extra.closest('label') ?? extra).hidden = true
    fill(row, { title: fee.name, price: rupiah(fee.amount) })
    for (const link of all('a[data-store-link]', row)) link.removeAttribute('href')
  }

  const askQuote = (): Promise<Quote> =>
    ask<Quote>(`/quote?items=${cart.map(({ slug, quantity }) => `${encodeURIComponent(slug)}:${piecesOf(slug, quantity)}`).join(',')}`).then(({ data }) => data)
  const needsQuote = has('[data-store-cart], [data-store-total], [data-store-checkout], [data-store-fees]')
  /** The sum the page shows. Only the newest answer counts. */
  let quote: Promise<Quote> | null = null
  let fees: Fee[] = []
  function drawTotals() {
    if (!needsQuote || cart.length === 0) {
      quote = null
      return
    }
    const asked = askQuote()
    quote = asked
    asked.then((sum) => {
      if (quote !== asked || !Array.isArray(sum.fees)) return
      fees = sum.fees
      drawRows()
      for (const element of all('[data-store-total]')) element.textContent = rupiah(sum.total)
      if (shop.signedIn) questions.draw(sum.questions, sum.answers)
    }, () => undefined)
  }

  function drawRows() {
    const entries = cart.flatMap((entry) => { const product = known.get(entry.slug); return product ? [{ ...entry, product }] : [] })
    // Rows are made anew: whoever was changing a number goes on in the new one.
    const typing = document.activeElement?.closest<HTMLElement>('[data-store-cart] [data-store-slug]')?.dataset.storeSlug
    const onNumber = document.activeElement?.matches('[data-store-quantity]')
    const feeRows = drawFees(fees)
    for (const root of all('[data-store-cart]')) {
      repeat(root, '[data-store-row]', [...entries, ...feeRows], (row, entry) => {
        if (!('product' in entry)) return fillFee(row, entry)
        const { slug, image, product } = entry
        const pieces = piecesOf(slug, entry.quantity)
        row.dataset.storeSlug = slug
        for (const input of all('input[data-store-quantity]', row) as HTMLInputElement[]) {
          setQuantity(input, slug, pieces)
          input.addEventListener('change', () => {
            saveCart(cart.map((item) => (item.slug === slug ? { ...item, quantity: piecesOf(slug, Math.round(Number(input.value)) || null) } : item)))
            drawCart()
          })
        }
        fillLine(row, { title: product.title ?? slug, price: product.price ?? 0, quantity: pieces }, { product: product.path ?? '' })
        for (const picture of all('img[data-store-image]', row) as HTMLImageElement[]) {
          picture.hidden = image === ''
          if (image) picture.src = image
        }
        for (const button of all('[data-store-remove]', row)) {
          button.setAttribute('aria-label', `${button.textContent?.trim() ?? ''} ${product.title ?? slug}`.trim())
          button.addEventListener('click', () => {
            saveCart(cart.filter((item) => item.slug !== slug))
            drawCart()
            drawButtons()
            say(texts.removed)
          })
        }
      })
      if (typing && onNumber) all('[data-store-slug]', root).find((row) => row.dataset.storeSlug === typing)?.querySelector<HTMLElement>('[data-store-quantity]')?.focus()
    }
  }

  /** Draws the cart from what is known, then asks for the fees and the sum. */
  function drawCart() {
    const pieces = cart.reduce((sum, { slug, quantity }) => sum + piecesOf(slug, quantity), 0)
    become([cart.length ? 'filled' : 'empty'], [cart.length ? 'empty' : 'filled'])
    for (const element of all('[data-store-count]')) {
      element.textContent = String(pieces)
      element.hidden = cart.length === 0
    }
    for (const element of all('[data-store-total]')) {
      if (!quote) element.textContent = rupiah(cart.reduce((sum, { slug, quantity }) => sum + (known.get(slug)?.price ?? 0) * piecesOf(slug, quantity), 0))
    }
    if (cart.length === 0) fees = []
    drawRows()
    drawTotals()
  }

  /** What a product's own page can show about it. */
  const productBoxes = all('[data-store-product]')
  const quantityInputs = (all('input[data-store-quantity]') as HTMLInputElement[]).flatMap((input) => {
    const slug = input.dataset.storeQuantity || input.closest<HTMLElement>('[data-store-product]')?.dataset.storeProduct
    return slug && !input.closest('[data-store-cart]') ? [{ input, slug }] : []
  })
  function drawProducts() {
    for (const box of productBoxes) {
      const product = known.get(box.dataset.storeProduct!)
      if (!product) continue
      box.dataset.storeState = product.state
      if (product.title) fill(box, { title: product.title, price: rupiah(product.price ?? 0) })
      for (const element of all('[data-store-field="left"]', box)) {
        const { state, left } = product
        show(element, state === 'soldout' ? texts.soldOut : state === 'ready' && typeof left === 'number' ? texts.left.replace('{count}', String(left)) : '')
      }
      for (const tags of all('[data-store-tags]', box)) fillList(tags, '[data-store-tag]', product.tags ?? [], (row, tag) => { row.textContent = tag })
      for (const details of all('[data-store-details]', box)) fillList(details, '[data-store-detail]', product.details ?? [], (row, detail) => fill(row, { ...detail }))
    }
    for (const { input, slug } of quantityInputs) setQuantity(input, slug, piecesOf(slug, cart.find((entry) => entry.slug === slug)?.quantity ?? null))
  }

  const isGone = (state: ProductInfo['state'] | undefined) => state === 'unavailable' || state === 'soldout'
  const addButtons = all('[data-store-add]')
  const buyButtons = all('[data-store-buy]').map((button) => ({ button, label: button.textContent ?? '' }))
  function drawButtons() {
    const draw = (button: HTMLElement, slug: string, usual: string) => {
      const state = known.get(slug)?.state ?? 'ready'
      button.dataset.storeState = state
      const text = state === 'owned' ? texts.owned : state === 'unavailable' ? texts.unavailable : state === 'soldout' ? texts.soldOut : usual
      if (button.textContent !== text) button.textContent = text
      button.toggleAttribute('disabled', isGone(state))
    }
    addButtons.forEach((button) => {
      const slug = button.dataset.storeAdd!
      draw(button, slug, cart.some((entry) => entry.slug === slug) ? texts.inCart : texts.add)
    })
    buyButtons.forEach(({ button, label }) => draw(button, button.dataset.storeBuy!, label))
  }
  function put(button: HTMLElement, slug: string) {
    const chosen = quantityInputs.find((item) => item.slug === slug)?.input.value
    const quantity = chosen === undefined ? null : piecesOf(slug, Math.round(Number(chosen)) || null)
    if (!cart.some((entry) => entry.slug === slug)) saveCart([...cart, { slug, image: button.dataset.storeImage ?? '', quantity }])
    else if (quantity !== null) saveCart(cart.map((entry) => (entry.slug === slug ? { ...entry, quantity } : entry)))
  }
  const cartPage = (button: HTMLElement) => button.dataset.storeCartPage || pages.checkout
  addButtons.forEach((button) => button.addEventListener('click', () => {
    const slug = button.dataset.storeAdd!
    const state = known.get(slug)?.state
    if (state === 'owned') return location.assign(pages.purchases)
    if (isGone(state)) return
    if (cart.some((entry) => entry.slug === slug)) return location.assign(cartPage(button))
    put(button, slug)
    drawCart()
    drawButtons()
    say(texts.added)
  }))
  buyButtons.forEach(({ button }) => button.addEventListener('click', () => {
    const slug = button.dataset.storeBuy!
    const state = known.get(slug)?.state
    if (state === 'owned') return location.assign(pages.purchases)
    if (isGone(state)) return
    put(button, slug)
    location.assign(pages.checkout)
  }))

  /** Reads the cart's products again and takes out what cannot be bought, saying why. */
  async function refreshCart(silent = false) {
    cart = readCart()
    cart.forEach(({ slug }) => known.delete(slug))
    await look(cart.map(({ slug }) => slug))
    const stateOf = ({ slug }: CartEntry) => known.get(slug)?.state
    const owned = cart.some((entry) => stateOf(entry) === 'owned')
    const unavailable = cart.some((entry) => isGone(stateOf(entry)))
    if (owned || unavailable) {
      saveCart(cart.filter((entry) => stateOf(entry) !== 'owned' && !isGone(stateOf(entry))))
      if (!silent) say(unavailable ? texts.someUnavailable : texts.alreadyOwned, true)
    }
    const fitting = cart.map((entry) => (entry.quantity === null ? entry : { ...entry, quantity: piecesOf(entry.slug, entry.quantity) }))
    if (fitting.some(({ quantity }, index) => quantity !== cart[index]!.quantity)) {
      saveCart(fitting)
      if (!silent) say(texts.notEnough, true)
    }
    drawCart()
    drawButtons()
  }

  // Paid since, in a window or on a page that is gone: what was bought leaves the cart.
  const paying = shop.signedIn ? readPaying() : null
  if (paying) {
    const { status, data } = await ask<{ order?: OrderInfo }>(`/order?order=${encodeURIComponent(paying.ref)}`)
    if (data.order) leaveCart(data.order)
    else if (status === 404) savePaying(null)
  }
  await Promise.all([
    refreshCart(!has('[data-store-cart]')),
    look([
      ...addButtons.map((button) => button.dataset.storeAdd!), ...buyButtons.map(({ button }) => button.dataset.storeBuy!),
      ...productBoxes.map((box) => box.dataset.storeProduct!), ...quantityInputs.map(({ slug }) => slug),
    ]),
  ])
  drawButtons()
  drawProducts()
  window.addEventListener('storage', (event) => { if (event.key === CART_KEY) void refreshCart(true) })
  // Back from the payment page: the browser may show this page as it was, with the button still off.
  window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload() })

  const REFUSED: Record<string, TextKey> = {
    closed: 'closed', empty: 'empty', unavailable: 'someUnavailable', owned: 'alreadyOwned', quantity: 'notEnough', answers: 'answers', price_changed: 'priceChanged', tooMany: 'tooMany',
  }
  for (const button of all('[data-store-checkout]')) {
    button.addEventListener('click', async (event) => {
      event.preventDefault()
      if (!shop.signedIn) return location.assign(signInUrl(pages.checkout))
      if (!shop.open) return say(texts.closed, true)
      const unfinished = questions.unfinished()
      if (unfinished.length > 0) {
        questions.point(unfinished)
        return say(texts.answers, true)
      }
      button.setAttribute('disabled', '')
      button.setAttribute('aria-busy', 'true')
      say(texts.opening, true)
      try {
        const slugs = cart.map(({ slug }) => slug)
        const { data } = await ask<Partial<Payment>>('/checkout', {
          items: cart.map(({ slug, quantity }) => ({ slug, quantity: piecesOf(slug, quantity) })), answers: questions.answers(), total: (await quote)?.total ?? 0,
        })
        if (data.ref && data.url && PAYMENT_PAGE.test(data.url)) {
          savePaying({ ref: data.ref, slugs })
          if ((await openPayment(shop, { ref: data.ref, url: data.url, token: data.token ?? '' })) === 'left') return
          say(texts.notFinished, true)
        } else {
          await refreshCart(true)
          if (data.error === 'unavailable' || data.error === 'owned') {
            saveCart(cart.filter(({ slug }) => !data.slugs?.includes(slug)))
            drawCart()
          }
          say(texts[REFUSED[data.error ?? ''] ?? 'failed'], true)
          if (data.error === 'answers') {
            // A question the owner added while this page was open is drawn first.
            await quote
            questions.point(data.questions ?? [])
          }
        }
      } catch {
        say(texts.failed, true)
      }
      button.removeAttribute('disabled')
      button.removeAttribute('aria-busy')
    })
  }

  // -- What the buyer has.

  const invoiceUrl = (order: OrderInfo) => (order.invoice ? `${API}/invoice?order=${order.ref}` : '')
  const taskOf = (order: OrderInfo) => (order.task === 'open' ? texts.preparing : order.task === 'done' ? texts.done : '')
  const wordsOf = (order: OrderInfo) => ({
    ref: order.ref, status: texts[order.status], total: rupiah(order.total), date: longDate(order.placedAt, shop.language),
    invoice: order.invoice, titles: order.lines.map((line) => (line.quantity > 1 ? `${line.title} (${line.quantity}×)` : line.title)).join(', '),
  })
  /** Payments behind the links on this page, by address. */
  const payments = new Map<string, Payment>()
  const linksOf = (order: OrderInfo) => {
    const pay = PAYMENT_PAGE.test(order.payUrl) ? order.payUrl : ''
    if (pay) payments.set(pay, { ref: order.ref, url: pay, token: order.payToken })
    return { invoice: invoiceUrl(order), pay, order: `${pages.order}?order=${order.ref}`, purchases: order.status === 'delivered' && order.opens ? pages.purchases : '' }
  }
  /** What an order says about itself: hidden while it says nothing. A page without a place for the progress has it behind the status. */
  function fillOrder(root: HTMLElement, order: OrderInfo) {
    const [words, task] = [wordsOf(order), taskOf(order)]
    root.dataset.storeStatus = order.status
    root.dataset.storeTask = order.task
    const places = all('[data-store-field="task"]', root)
    fill(root, { ...words, status: task && places.length === 0 ? `${words.status} · ${task}` : words.status }, linksOf(order))
    places.forEach((element) => show(element, task))
    for (const element of all('[data-store-field="news"]', root)) show(element, order.news)
  }
  document.addEventListener('click', (event) => {
    const link = (event.target as Element).closest?.<HTMLAnchorElement>('a[data-store-link="pay"]')
    const payment = link && payments.get(link.href)
    // A click that asks for a new tab keeps what the browser does with it.
    if (!link || !payment?.token || !shop.clientKey || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (link.ariaBusy === 'true') return
    link.ariaBusy = 'true'
    void openPayment(shop, payment).then((how) => {
      if (how === 'left') return
      link.ariaBusy = null
      say(texts.notFinished, true)
    })
  })

  async function drawPurchases() {
    const { data } = await ask<{ purchases?: PurchaseInfo[] }>('/purchases')
    const purchases = data.purchases ?? []
    become([purchases.length ? 'has-purchases' : 'no-purchases'], ['has-purchases', 'no-purchases'])
    for (const root of all('[data-store-purchases]')) {
      repeat(root, '[data-store-row]', purchases, (row, purchase) => {
        fill(row, { title: purchase.title }, { product: purchase.path })
        repeat(row, '[data-store-item]', purchase.items, (item, { kind, label, value }) => {
          fill(item, { label, text: kind === 'text' ? value : '' }, { open: kind === 'link' && /^(https?:\/\/|\/(?![/\\]))/i.test(value) ? value : '' })
          for (const text of all('[data-store-field="text"]', item)) text.hidden = kind !== 'text'
          // A link says its own name; a text has it above.
          for (const link of all('a[data-store-link="open"]', item)) if (kind === 'link' && !link.querySelector('[data-store-field]')) link.textContent = label
        })
      })
    }
  }

  async function drawOrders() {
    const { data } = await ask<{ orders?: OrderInfo[] }>('/orders')
    const orders = data.orders ?? []
    become([orders.length ? 'has-orders' : 'no-orders'], ['has-orders', 'no-orders'])
    for (const root of all('[data-store-orders]')) repeat(root, '[data-store-row]', orders, fillOrder)
  }

  const ORDER_STATES = ['waiting', 'delivered', 'expired', 'cancelled', 'refunded', 'attention', 'not-found', 'preparing', 'done', 'opens'].map((state) => `order-${state}`)
  function drawOrder(order: OrderInfo) {
    become([`order-${order.status}`, ...(order.task ? [order.task === 'open' ? 'order-preparing' : 'order-done'] : []), ...(order.status === 'delivered' && order.opens ? ['order-opens'] : [])], ORDER_STATES)
    const feeRows = drawFees(order.fees, true)
    for (const root of all('[data-store-order]')) {
      fillOrder(root, order)
      repeat(root, '[data-store-row]', [...order.lines, ...feeRows], (row, line) => ('quantity' in line ? fillLine(row, line) : fillFee(row, line)))
    }
    for (const box of all('[data-store-answers]')) {
      fillList(box, '[data-store-answer]', order.answers, (row, { label, type, value }) =>
        fill(row, { label, value: type === 'yesno' || type === 'agree' ? texts[value === 'no' ? 'no' : 'yes'] : value }))
    }
    if (order.news && !has('[data-store-order] [data-store-field="news"]')) say(order.news, true)
  }
  async function followOrder() {
    const ref = new URLSearchParams(location.search).get('order') ?? ''
    // The notice usually comes within seconds; the page asks for two minutes, then the hourly check takes over.
    for (let tries = 0; tries < 30; tries++) {
      const { status, data } = tries % 3 === 0
        ? await ask<{ order?: OrderInfo }>('/order/check', { order: ref })
        : await ask<{ order?: OrderInfo }>(`/order?order=${encodeURIComponent(ref)}`)
      if (status === 404) {
        become(['order-not-found'], ORDER_STATES)
        return say(texts.notFound, true)
      }
      if (data.order) {
        drawOrder(data.order)
        if (data.order.status !== 'waiting') {
          leaveCart(data.order)
          return refreshCart(true)
        }
      }
      await new Promise((done) => setTimeout(done, 4000))
    }
  }

  if (shop.signedIn) {
    await Promise.all([
      has('[data-store-purchases]') ? drawPurchases() : null,
      has('[data-store-orders]') ? drawOrders() : null,
      has('[data-store-order]') ? followOrder() : null,
    ])
  }
}

const USED = ['add', 'buy', 'product', 'quantity', 'count', 'cart', 'total', 'checkout', 'when', 'text', 'login', 'purchases', 'orders', 'order'].map((name) => `[data-store-${name}]`).join()
function begin() {
  if (has(USED)) start().catch((err) => console.error('[Online Store]', err))
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin)
else begin()
