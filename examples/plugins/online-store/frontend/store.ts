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
import type { Language, TextKey } from '../shared/texts'

interface ShopInfo {
  open: boolean
  test: boolean
  signedIn: boolean
  language: Language
  pages: { login: string; checkout: string; order: string; purchases: string }
  texts: Record<TextKey, string>
}
interface ProductInfo { slug: string; state: 'ready' | 'owned' | 'unavailable'; title?: string; price?: number; path?: string }
interface OrderInfo {
  ref: string; status: 'waiting' | 'delivered' | 'expired' | 'cancelled' | 'refunded' | 'attention'; test: boolean; placedAt: string; total: number
  invoice: string; lines: { title: string; price: number }[]; payUrl: string
}
interface PurchaseInfo { title: string; path: string; items: { kind: 'link' | 'text'; label: string; value: string }[] }
interface CartEntry { slug: string; image: string }

const API = '/_instatic/plugins/oursolution.store'
const CART_KEY = 'oursolution-store-cart'
const PAYMENT_PAGE = /^https:\/\/app(\.sandbox)?\.midtrans\.com\//

const all = (selector: string, root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>(selector)]
const has = (selector: string) => document.querySelector(selector) !== null

async function ask<T>(path: string, body?: unknown): Promise<{ status: number; data: T & { error?: string; slugs?: string[] } }> {
  const response = await fetch(API + path, body === undefined ? { headers: { accept: 'application/json' } } : {
    method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: response.status, data: await response.json().catch(() => ({})) }
}

// -- The cart: addresses only, kept in this browser.

function readCart(): CartEntry[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(CART_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((entry) => typeof entry?.slug === 'string').map(({ slug, image }) => ({ slug, image: String(image ?? '') })) : []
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

  function drawCart() {
    const entries = cart.flatMap((entry) => { const product = known.get(entry.slug); return product ? [{ ...entry, product }] : [] })
    const total = entries.reduce((sum, { product }) => sum + (product.price ?? 0), 0)
    become([cart.length ? 'filled' : 'empty'], [cart.length ? 'empty' : 'filled'])
    for (const element of all('[data-store-count]')) {
      element.textContent = String(cart.length)
      element.hidden = cart.length === 0
    }
    for (const element of all('[data-store-total]')) element.textContent = rupiah(total)
    for (const root of all('[data-store-cart]')) {
      repeat(root, '[data-store-row]', entries, (row, { slug, image, product }) => {
        fill(row, { title: product.title ?? slug, price: rupiah(product.price ?? 0) }, { product: product.path ?? '' })
        for (const picture of all('img[data-store-image]', row) as HTMLImageElement[]) {
          picture.hidden = image === ''
          if (image) picture.src = image
        }
        for (const button of all('[data-store-remove]', row)) {
          button.setAttribute('aria-label', `${button.textContent?.trim() ?? ''} ${product.title ?? slug}`.trim())
          button.addEventListener('click', () => {
            saveCart(cart.filter((entry) => entry.slug !== slug))
            drawCart()
            drawButtons()
            say(texts.removed)
          })
        }
      })
    }
    return total
  }

  const addButtons = all('[data-store-add]')
  const buyButtons = all('[data-store-buy]').map((button) => ({ button, label: button.textContent ?? '' }))
  function drawButtons() {
    const draw = (button: HTMLElement, slug: string, usual: string) => {
      const state = known.get(slug)?.state ?? 'ready'
      button.dataset.storeState = state
      const text = state === 'owned' ? texts.owned : state === 'unavailable' ? texts.unavailable : usual
      if (button.textContent !== text) button.textContent = text
      button.toggleAttribute('disabled', state === 'unavailable')
    }
    addButtons.forEach((button) => {
      const slug = button.dataset.storeAdd!
      draw(button, slug, cart.some((entry) => entry.slug === slug) ? texts.inCart : texts.add)
    })
    buyButtons.forEach(({ button, label }) => draw(button, button.dataset.storeBuy!, label))
  }
  function put(button: HTMLElement, slug: string) {
    if (!cart.some((entry) => entry.slug === slug)) saveCart([...cart, { slug, image: button.dataset.storeImage ?? '' }])
  }
  const cartPage = (button: HTMLElement) => button.dataset.storeCartPage || pages.checkout
  addButtons.forEach((button) => button.addEventListener('click', () => {
    const slug = button.dataset.storeAdd!
    const state = known.get(slug)?.state
    if (state === 'owned') return location.assign(pages.purchases)
    if (state === 'unavailable') return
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
    if (state === 'unavailable') return
    put(button, slug)
    location.assign(pages.checkout)
  }))

  /** Reads the cart's products again and takes out what cannot be bought, saying why. */
  async function refreshCart(silent = false) {
    cart = readCart()
    cart.forEach(({ slug }) => known.delete(slug))
    await look(cart.map(({ slug }) => slug))
    const gone = (state: ProductInfo['state']) => cart.some(({ slug }) => known.get(slug)?.state === state)
    const [owned, unavailable] = [gone('owned'), gone('unavailable')]
    if (owned || unavailable) {
      saveCart(cart.filter(({ slug }) => { const state = known.get(slug)?.state; return state !== 'owned' && state !== 'unavailable' }))
      if (!silent) say(unavailable ? texts.someUnavailable : texts.alreadyOwned, true)
    }
    drawCart()
    drawButtons()
  }

  await Promise.all([
    refreshCart(!has('[data-store-cart]')),
    look([...addButtons.map((button) => button.dataset.storeAdd!), ...buyButtons.map(({ button }) => button.dataset.storeBuy!)]),
  ])
  drawButtons()
  addEventListener('storage', (event) => { if (event.key === CART_KEY) void refreshCart(true) })
  // Back from the payment page: the browser may show this page as it was, with the button still off.
  addEventListener('pageshow', (event) => { if (event.persisted) location.reload() })

  const REFUSED: Record<string, TextKey> = {
    closed: 'closed', empty: 'empty', unavailable: 'someUnavailable', owned: 'alreadyOwned', price_changed: 'priceChanged', tooMany: 'tooMany',
  }
  for (const button of all('[data-store-checkout]')) {
    button.addEventListener('click', async (event) => {
      event.preventDefault()
      if (!shop.signedIn) return location.assign(signInUrl(pages.checkout))
      if (!shop.open) return say(texts.closed, true)
      button.setAttribute('disabled', '')
      button.setAttribute('aria-busy', 'true')
      say(texts.opening, true)
      try {
        const { data } = await ask<{ url?: string }>('/checkout', { slugs: cart.map(({ slug }) => slug), total: drawCart() })
        if (data.url && PAYMENT_PAGE.test(data.url)) return location.assign(data.url)
        await refreshCart(true)
        if (data.error === 'unavailable' || data.error === 'owned') {
          saveCart(cart.filter(({ slug }) => !data.slugs?.includes(slug)))
          drawCart()
        }
        say(texts[REFUSED[data.error ?? ''] ?? 'failed'], true)
      } catch {
        say(texts.failed, true)
      }
      button.removeAttribute('disabled')
      button.removeAttribute('aria-busy')
    })
  }

  // -- What the buyer has.

  const invoiceUrl = (order: OrderInfo) => (order.invoice ? `${API}/invoice?order=${order.ref}` : '')
  const wordsOf = (order: OrderInfo) => ({
    ref: order.ref, status: texts[order.status], total: rupiah(order.total), date: longDate(order.placedAt, shop.language),
    invoice: order.invoice, titles: order.lines.map((line) => line.title).join(', '),
  })
  const linksOf = (order: OrderInfo) => ({
    invoice: invoiceUrl(order), pay: PAYMENT_PAGE.test(order.payUrl) ? order.payUrl : '', order: `${pages.order}?order=${order.ref}`,
    purchases: order.status === 'delivered' ? pages.purchases : '',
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
    for (const root of all('[data-store-orders]')) repeat(root, '[data-store-row]', orders, (row, order) => { row.dataset.storeStatus = order.status; fill(row, wordsOf(order), linksOf(order)) })
  }

  const ORDER_STATES = ['waiting', 'delivered', 'expired', 'cancelled', 'refunded', 'attention', 'not-found'].map((state) => `order-${state}`)
  function drawOrder(order: OrderInfo) {
    become([`order-${order.status}`], ORDER_STATES)
    for (const root of all('[data-store-order]')) {
      root.dataset.storeStatus = order.status
      fill(root, wordsOf(order), linksOf(order))
      repeat(root, '[data-store-row]', order.lines, (row, line) => fill(row, { title: line.title, price: rupiah(line.price) }))
    }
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
        if (data.order.status !== 'waiting') return refreshCart(true)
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

const USED = ['add', 'buy', 'count', 'cart', 'total', 'checkout', 'when', 'text', 'login', 'purchases', 'orders', 'order'].map((name) => `[data-store-${name}]`).join()
function begin() {
  if (has(USED)) start().catch((err) => console.error('[Online Store]', err))
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin)
else begin()
