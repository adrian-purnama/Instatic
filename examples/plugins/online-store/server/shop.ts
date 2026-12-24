/**
 * What the shop does: sell, find out what was paid, hand over, and put right
 * what was missed. Routes and the hourly round are thin callers of this.
 *
 * Money is matched in one place, `settle`: whatever prompted it (a notice, the
 * buyer looking at their order, the hourly round, the owner), Midtrans is
 * asked and its answer goes through `applyPayment`.
 */
import type { ServerPluginApi, ServerPluginMember } from '@instatic-cms/plugin-sdk'
import type { StoreConfig } from '../shared/config'
import { feesOf, MOST_PIECES, questionsFor, readAnswers, type Answer, type OrderFee, type Question } from '../shared/parts'
import { randomCode } from './bytes'
import type { InvoiceStore } from './invoice'
import { sendDueMail, type Recipient } from './mail'
import { lookUpPayment, openPaymentPage, type MidtransKeys } from './midtrans'
import { applyPayment, expireOrder, openAttempt, refundByOwner, sameLines, stockGoal, taskAfter, withNote, type Order, type OrderLine } from './order'
import { isMailDue, isUnfinished, NO_MAIL, type OrderStore, type StoredOrder } from './orders'
import { openCatalog, type Product } from './products'
import { createLocks } from './records'
import { isReady, type DeliveryItem, type Setup, type SetupStore } from './setups'
import type { StockStore } from './stock'

export interface ShopDeps {
  api: ServerPluginApi
  orders: OrderStore
  invoices: InvoiceStore
  setups: SetupStore
  stock: StockStore
  config: () => Promise<StoreConfig>
  keys: () => MidtransKeys
  /** Null when the shop can sell, else why it cannot. */
  closedBecause: () => Promise<string | null>
  /** The key of the current logo, or empty. */
  logo: () => Promise<string>
  now?: () => string
}

export type Refusal = 'closed' | 'empty' | 'unavailable' | 'owned' | 'quantity' | 'answers' | 'price_changed' | 'failed'
/** `token` opens the same payment as `url`, in a window on the shop's own page. */
export type CheckoutResult = { ref: string; url: string; token: string } | { refused: Refusal; slugs?: string[]; questions?: string[] }

/** What the buyer wants. No quantity: the fewest there may be. */
export interface CartItem {
  slug: string
  quantity: number | null
}
/** A product as it can be bought now. */
export interface Offer {
  product: Product
  setup: Setup
  /** Null: nobody counts it. */
  left: number | null
  /** How many fit in one order. When `max` is below `min`, it is sold out. */
  min: number
  max: number
}
export interface Quote {
  fees: OrderFee[]
  total: number
  questions: Question[]
  /** What this buyer answered before, by question. */
  answers: Record<string, string>
}

export interface Purchase {
  title: string
  path: string
  items: DeliveryItem[]
}

export const MAX_CART = 50
const MAX_ATTEMPTS = 20

export type Shop = ReturnType<typeof createShop>

export function createShop({ api, orders, invoices, setups, stock, config, keys, closedBecause, logo, now = () => new Date().toISOString() }: ShopDeps) {
  const withLock = createLocks()
  const site = async () => (await api.cms.site.publicUrl())?.replace(/\/+$/, '') ?? null

  /** Everyone when payments are real; in test mode, where nobody pays, only the owner's test buyers. */
  async function mayBuy(member: ServerPluginMember | null): Promise<boolean> {
    if (keys().mode === 'live') return true
    return member !== null && (await config()).testBuyers.includes(member.email.toLowerCase())
  }

  /** The orders that give this member something now. A test purchase opens nothing once payments are real. */
  async function openedOrders(memberId: string): Promise<StoredOrder[]> {
    const { mode } = keys()
    return (await orders.ofMember(memberId)).filter((order) => order.status === 'delivered' && order.mode === mode)
  }
  /** What this member has and cannot buy a second time. */
  async function ownedIds(memberId: string): Promise<Set<string>> {
    const ids = (await openedOrders(memberId)).flatMap((order) => order.lines.map((line) => line.productId))
    const found = await setups.of(ids)
    return new Set(ids.filter((id) => !found.get(id)?.parts.again))
  }

  const waitingRefs = async (member: ServerPluginMember | null) =>
    new Set(member ? (await orders.ofMember(member.id)).filter((order) => order.status === 'waiting').map((order) => order.ref) : [])

  /** Each product asked for, in the same order; null when it cannot be bought at all. */
  async function offers(slugs: string[], member: ServerPluginMember | null): Promise<(Offer | null)[]> {
    const opened = await openCatalog(api.cms.content, (await config()).products)
    if ('problem' in opened) return slugs.map(() => null)
    const products = await Promise.all(slugs.map((slug) => opened.catalog.bySlug(slug)))
    const ids = products.flatMap((product) => (product ? [product.id] : []))
    const [found, counted] = await Promise.all([setups.of(ids), waitingRefs(member).then((own) => stock.left(ids, own))])
    return products.map((product) => {
      const setup = product && found.get(product.id)
      if (!setup || !isReady(setup)) return null
      const { quantity } = setup.parts
      const left = counted.get(product.id) ?? null
      return { product, setup, left, min: quantity?.min ?? 1, max: Math.min(quantity ? (quantity.max ?? MOST_PIECES) : 1, left ?? MOST_PIECES) }
    })
  }

  // -- Buying.

  function sumOf(lines: { offer: Offer; quantity: number }[], settings: StoreConfig) {
    const fees = feesOf(lines.map(({ offer, quantity }) => ({ fees: offer.setup.parts.fees, quantity })), settings.fees)
    const total = lines.reduce((sum, { offer, quantity }) => sum + offer.product.price * quantity, 0) + fees.reduce((sum, fee) => sum + fee.amount, 0)
    return { fees, total, questions: questionsFor(lines.map(({ offer }) => offer.setup.parts), settings.questions) }
  }

  /** What a cart comes to and what has to be answered. Products that cannot be bought are left out. */
  async function quote(items: CartItem[], member: ServerPluginMember | null): Promise<Quote> {
    const [settings, found] = await Promise.all([config(), offers(items.map(({ slug }) => slug), member)])
    const sum = sumOf(found.flatMap((offer, index) => (offer ? [{ offer, quantity: items[index]!.quantity ?? offer.min }] : [])), settings)
    const answers: Record<string, string> = {}
    if (member && sum.questions.length > 0) {
      // Newest first. A box to tick is ticked anew every time.
      const known = (await orders.ofMember(member.id)).flatMap((order) => order.answers)
      for (const { id, type } of sum.questions) {
        const before = type === 'agree' ? undefined : known.find((answer) => answer.id === id)
        if (before) answers[id] = before.value
      }
    }
    return { ...sum, answers }
  }

  async function checkout(member: ServerPluginMember, items: CartItem[], given: unknown, shownTotal: number): Promise<CheckoutResult> {
    if ((await closedBecause()) || !(await mayBuy(member))) return { refused: 'closed' }
    if (items.length === 0) return { refused: 'empty' }
    return withLock(`member ${member.id}`, async () => {
      const slugs = items.map(({ slug }) => slug)
      const found = await offers(slugs, member)
      const missing = slugs.filter((_, index) => !found[index])
      if (missing.length > 0) return { refused: 'unavailable', slugs: missing }
      const wanted = items.map(({ quantity }, index) => ({ offer: found[index]!, quantity: quantity ?? found[index]!.min }))
      const owned = await ownedIds(member.id)
      const again = wanted.filter(({ offer }) => owned.has(offer.product.id))
      if (again.length > 0) return { refused: 'owned', slugs: again.map(({ offer }) => offer.product.slug) }
      const wrong = wanted.filter(({ offer, quantity }) => quantity < offer.min || quantity > offer.max)
      if (wrong.length > 0) return { refused: 'quantity', slugs: wrong.map(({ offer }) => offer.product.slug) }
      const settings = await config()
      const { fees, total, questions } = sumOf(wanted, settings)
      const answered = readAnswers(given, questions)
      if ('wrong' in answered) return { refused: 'answers', questions: answered.wrong }
      // The price is always ours. The buyer's copy is only compared, so nobody pays a total they did not see.
      if (total !== shownTotal) return { refused: 'price_changed' }
      const lines = wanted.map(({ offer: { product, setup, left }, quantity }): OrderLine => ({
        productId: product.id, slug: product.slug, title: product.title, price: product.price, quantity, counted: left !== null,
        warnings: settings.tags.filter((tag) => tag.warn && setup.parts.tags.includes(tag.id)).map((tag) => tag.name),
        details: setup.parts.details, task: setup.parts.task, opens: setup.items.length > 0,
      }))
      return openPayment(member, { lines, fees, total, answers: answered.answers })
    })
  }

  /** Keeps the counted pieces of an order for its buyer. The first product there is not enough of, or null. */
  async function holdStock(order: StoredOrder, own: Set<string>): Promise<OrderLine | null> {
    for (const line of order.lines) if (line.counted && !(await stock.hold(line.productId, order.ref, line.quantity, own))) return line
    return null
  }

  async function openPayment(member: ServerPluginMember, cart: { lines: OrderLine[]; fees: OrderFee[]; total: number; answers: Answer[] }): Promise<CheckoutResult> {
    const settings = await config()
    const midtrans = keys()
    const publicUrl = await site()
    if (!publicUrl) return { refused: 'closed' }
    const at = now()

    // The same cart again: back to the page that is still open, or a new page for the same order.
    const unpaid = (await orders.ofMember(member.id)).filter((order) => order.status === 'waiting')
    const own = new Set(unpaid.map((order) => order.ref))
    const waiting = unpaid.find((order) =>
      order.mode === midtrans.mode && order.total === cart.total && sameLines(order.lines, cart.lines) && order.attempts.length < MAX_ATTEMPTS,
    )
    const open = waiting && openAttempt(waiting, at)

    const name = member.profile[settings.nameField]
    const attempt = (number: number) => ({
      number, state: 'open' as const, createdAt: at, url: '', method: '',
      expiresAt: new Date(Date.parse(at) + settings.expiryMinutes * 60_000).toISOString(),
    })
    // Written down before Midtrans hears of it, so a payment can never arrive for an order we do not know.
    let order: StoredOrder
    if (waiting) {
      const changed = await orders.change(waiting.ref, (current) => ({
        ...current, answers: cart.answers, attempts: open ? current.attempts : [...current.attempts, attempt(current.attempts.length + 1)],
      }))
      if (!changed) return { refused: 'failed' }
      order = changed.after
    } else {
      const fresh: Omit<StoredOrder, 'ref'> = {
        mode: midtrans.mode, status: 'waiting', memberId: member.id,
        buyerName: typeof name === 'string' ? name.trim().slice(0, 100) : '', buyerEmail: member.email,
        ...cart, attempts: [attempt(1)], placedAt: at, paidAt: '', invoice: '', notes: [], mail: NO_MAIL,
        stock: cart.lines.some((line) => line.counted) ? 'held' : '', task: '', news: '',
      }
      do order = { ...fresh, ref: randomCode(12) }
      while (!(await orders.add(order)))
    }

    // Someone else was faster: this order ends here, and what it already held goes back.
    const short = await holdStock(order, own)
    if (short) {
      await update(order.ref, (current) => ({ ...current, status: 'cancelled', attempts: current.attempts.map((item) => ({ ...item, state: 'closed' })) }))
      return { refused: 'quantity', slugs: [short.slug] }
    }
    if (open) return { ref: order.ref, url: open.url, token: open.token ?? '' }

    const number = order.attempts.length
    try {
      const { url, token } = await openPaymentPage(midtrans, {
        order, attempt: number, expiryMinutes: settings.expiryMinutes,
        returnUrl: `${publicUrl}${settings.pages.order}?order=${order.ref}`,
        noticeUrl: `${publicUrl}/_instatic/plugins/${api.plugin.id}/notify`,
      })
      await orders.change(order.ref, (current) => ({
        ...current, attempts: current.attempts.map((item) => (item.number === number ? { ...item, url, token } : item)),
      }))
      return { ref: order.ref, url, token }
    } catch (err) {
      api.plugin.log(`The payment page of order ${order.ref} could not be opened:`, err instanceof Error ? err.message : String(err))
      return { refused: 'failed' }
    }
  }

  // -- Finding out what was paid.

  /**
   * Asks Midtrans about one attempt and acts on the answer. Safe to repeat at
   * any time. False when there is no such order. Rejects when Midtrans could
   * not be asked, so the caller tries again later.
   */
  async function settle(ref: string, attempt: number): Promise<boolean> {
    const known = await orders.get(ref)
    if (!known?.attempts.some((item) => item.number === attempt)) return false
    const midtrans = keys()
    // The other mode's keys cannot ask about it. The order stays as it is until the mode is back.
    if (midtrans.mode !== known.mode) return true
    const payment = await lookUpPayment(midtrans, ref, attempt)
    if (!payment) return true
    // The same product in two orders, paid side by side: both count, and the owner sees it.
    const owned = payment.state === 'paid' && known.memberId ? await ownedIds(known.memberId) : new Set<string>()
    await update(ref, (order) => {
      const next = applyPayment(order, attempt, payment, now())
      const twice = order.status !== 'delivered' && next.status === 'delivered' && next.lines.some((line) => owned.has(line.productId))
      return twice ? withNote(next, 'bought_twice') : next
    })
    return true
  }

  /** Changes an order by a rule, and hands it over when that made it paid. */
  async function update(ref: string, rule: (order: Order) => Order): Promise<StoredOrder | null> {
    const changed = await orders.change(ref, (order) => {
      const next = rule(order)
      if (next === order) return order
      const paidNow = next.status === 'delivered' && order.status !== 'delivered'
      return { ...order, ...next, task: taskAfter(order, next), mail: paidNow ? { ...NO_MAIL, buyer: 'due', seller: 'due' } : order.mail }
    })
    if (!changed) return null
    return finish(changed.after)
  }

  /** Takes the counted pieces off the stock once they are paid, or puts them back when they will not be. */
  async function moveStock(order: StoredOrder): Promise<StoredOrder> {
    const goal = stockGoal(order)
    if (goal === order.stock) return order
    let short = false
    for (const { counted, productId, quantity } of order.lines) {
      if (!counted) continue
      if (goal === 'free') await stock.letGo(productId, order.ref)
      else if (!(await stock.sell(productId, order.ref, quantity))) short = true
    }
    const changed = await orders.change(order.ref, (item) => ({ ...item, stock: goal, notes: short ? withNote(item, 'oversold').notes : item.notes }))
    return changed?.after ?? order
  }

  /** The stock, the invoice number and the emails of an order: whatever is still to be done. A failure here is made up for by the hourly round. */
  async function finish(order: StoredOrder): Promise<StoredOrder> {
    if (!isUnfinished(order)) return order
    return withLock(`finish ${order.ref}`, async () => {
      let current = (await orders.get(order.ref)) ?? order
      try {
        current = await moveStock(current)
        if (current.status !== 'delivered') return current
        if (!current.invoice) {
          const invoice = await invoices.issue(current, await config(), await logo())
          current = (await orders.change(order.ref, (item) => ({ ...item, invoice: invoice.number })))?.after ?? current
        }
        if (isMailDue(current.mail)) {
          const mail = await sendDueMail(api, current, await config(), await site())
          current = (await orders.change(order.ref, (item) => ({ ...item, mail })))?.after ?? current
        }
      } catch (err) {
        api.plugin.log(`Not everything is done yet for order ${order.ref}:`, err instanceof Error ? err.message : String(err))
      }
      return current
    })
  }

  /** Asks about an order's payments: the open ones, or with `all` also those already settled (a refund we did not hear of). */
  async function check(ref: string, { all = false } = {}): Promise<StoredOrder | null> {
    const order = await orders.get(ref)
    if (!order) return null
    for (const attempt of order.attempts) if (all || attempt.state === 'open') await settle(ref, attempt.number)
    if (order.mode === keys().mode) await update(ref, (current) => expireOrder(current, now()))
    return orders.get(ref)
  }

  /** The hourly round: payments whose notice never came, and invoices or emails that did not work out. */
  async function catchUp(budgetMs = 45_000): Promise<void> {
    const until = Date.now() + budgetMs
    for (const order of await orders.unfinished()) if (Date.now() < until) await finish(order)
    // Longest waiting first, so a long list cannot keep the same ones out every hour.
    const waiting = (await orders.waiting()).sort((a, b) => (a.placedAt < b.placedAt ? -1 : 1))
    for (const order of waiting) {
      if (Date.now() >= until) break
      try {
        await check(order.ref)
      } catch (err) {
        api.plugin.log(`Order ${order.ref} could not be checked with Midtrans:`, err instanceof Error ? err.message : String(err))
      }
    }
  }

  // -- What a buyer has.

  async function purchases(memberId: string): Promise<Purchase[]> {
    const lines = new Map((await openedOrders(memberId)).flatMap((order) => order.lines.map((line) => [line.productId, line] as const)))
    const found = await setups.of([...lines.keys()])
    const opened = await openCatalog(api.cms.content, (await config()).products)
    const open = [...lines.values()].filter((line) => line.opens || found.get(line.productId)?.items.length)
    return Promise.all(open.map(async (line) => {
      const product = 'catalog' in opened ? await opened.catalog.bySlug(line.slug) : null
      return { title: line.title, path: product?.id === line.productId ? product.path : '', items: found.get(line.productId)?.items ?? [] }
    }))
  }

  return {
    mayBuy, ownedIds, offers, quote, checkout, settle, check, catchUp, purchases,
    refundByOwner: (ref: string) => update(ref, refundByOwner),
    async sendAgain(ref: string): Promise<StoredOrder | null> {
      const changed = await orders.change(ref, (order) =>
        order.status === 'delivered' ? { ...order, mail: { ...order.mail, buyer: 'due', seller: order.mail.seller === 'sent' ? 'sent' : 'due', tries: 0 } } : order,
      )
      return changed && finish(changed.after)
    },
    /** The owner did what the order asked for (or not yet, after all), with a word for the buyer. */
    async setTask(ref: string, { done, news, email }: { done: boolean; news: string; email: boolean }): Promise<StoredOrder | null> {
      const changed = await orders.change(ref, (order) => (order.status !== 'delivered' || order.task === '' ? order : {
        ...order, task: done ? 'done' : 'open', news, mail: email ? { ...order.mail, news: 'due', tries: 0 } : order.mail,
      }))
      return changed && finish(changed.after)
    },
    /** The mail service took the email, but the address did not. */
    async mailFailed(ref: string, recipient: Recipient): Promise<void> {
      await orders.change(ref, (order) => (order.mail[recipient] === 'sent' ? { ...order, mail: { ...order.mail, [recipient]: 'failed' } } : order))
    },
    /**
     * The member deleted their account. The order keeps what was sold and for
     * how much; who bought it stays only on the invoice, which the shop must keep.
     */
    async forget(memberId: string): Promise<void> {
      for (const { ref } of await orders.ofMember(memberId)) {
        await orders.change(ref, (order) => ({ ...order, memberId: '', buyerName: '', buyerEmail: '', answers: [], news: '' }))
      }
    },
  }
}
