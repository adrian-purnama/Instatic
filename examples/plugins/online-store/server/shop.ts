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
import { randomCode } from './bytes'
import type { DeliveryItem, DeliveryStore } from './delivery'
import type { InvoiceStore } from './invoice'
import { sendDueMail, type Recipient } from './mail'
import { lookUpPayment, openPaymentPage, type MidtransKeys } from './midtrans'
import { applyPayment, expireOrder, openAttempt, refundByOwner, sameLines, withNote, type Order, type OrderLine } from './order'
import { NO_MAIL, type OrderStore, type StoredOrder } from './orders'
import { openCatalog, type Product } from './products'
import { createLocks } from './records'

export interface ShopDeps {
  api: ServerPluginApi
  orders: OrderStore
  invoices: InvoiceStore
  delivery: DeliveryStore
  config: () => Promise<StoreConfig>
  keys: () => MidtransKeys
  /** Null when the shop can sell, else why it cannot. */
  closedBecause: () => Promise<string | null>
  /** The key of the current logo, or empty. */
  logo: () => Promise<string>
  now?: () => string
}

export type Refusal = 'closed' | 'empty' | 'unavailable' | 'owned' | 'price_changed' | 'failed'
export type CheckoutResult = { ref: string; url: string } | { refused: Refusal; slugs?: string[] }

export interface Purchase {
  title: string
  path: string
  items: DeliveryItem[]
}

export const MAX_CART = 50
const MAX_ATTEMPTS = 20

export type Shop = ReturnType<typeof createShop>

export function createShop({ api, orders, invoices, delivery, config, keys, closedBecause, logo, now = () => new Date().toISOString() }: ShopDeps) {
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
  const ownedIds = async (memberId: string) => new Set((await openedOrders(memberId)).flatMap((order) => order.lines.map((line) => line.productId)))

  /** Each product asked for, in the same order; null when it cannot be bought now. */
  async function sellable(slugs: string[]): Promise<(Product | null)[]> {
    const opened = await openCatalog(api.cms.content, (await config()).products)
    if ('problem' in opened) return slugs.map(() => null)
    const products = await Promise.all(slugs.map((slug) => opened.catalog.bySlug(slug)))
    const items = await delivery.of(products.flatMap((product) => (product ? [product.id] : [])))
    return products.map((product) => (product && items.get(product.id)?.length ? product : null))
  }

  // -- Buying.

  async function checkout(member: ServerPluginMember, slugs: string[], shownTotal: number): Promise<CheckoutResult> {
    if ((await closedBecause()) || !(await mayBuy(member))) return { refused: 'closed' }
    if (slugs.length === 0) return { refused: 'empty' }
    return withLock(`member ${member.id}`, async () => {
      const products = await sellable(slugs)
      const missing = slugs.filter((_, index) => !products[index])
      if (missing.length > 0) return { refused: 'unavailable', slugs: missing }
      const lines: OrderLine[] = products.map((product) => {
        const { id, slug, title, price } = product!
        return { productId: id, slug, title, price }
      })
      const owned = await ownedIds(member.id)
      const again = lines.filter((line) => owned.has(line.productId))
      if (again.length > 0) return { refused: 'owned', slugs: again.map((line) => line.slug) }
      // The price is always ours. The buyer's copy is only compared, so nobody pays a total they did not see.
      const total = lines.reduce((sum, line) => sum + line.price, 0)
      if (total !== shownTotal) return { refused: 'price_changed' }
      return openPayment(member, lines, total)
    })
  }

  async function openPayment(member: ServerPluginMember, lines: OrderLine[], total: number): Promise<CheckoutResult> {
    const settings = await config()
    const midtrans = keys()
    const publicUrl = await site()
    if (!publicUrl) return { refused: 'closed' }
    const at = now()

    // The same cart again: back to the page that is still open, or a new page for the same order.
    const waiting = (await orders.ofMember(member.id)).find((order) =>
      order.status === 'waiting' && order.mode === midtrans.mode && sameLines(order.lines, lines) && order.attempts.length < MAX_ATTEMPTS,
    )
    const open = waiting && openAttempt(waiting, at)
    if (open) return { ref: waiting.ref, url: open.url }

    const name = member.profile[settings.nameField]
    const attempt = (number: number) => ({
      number, state: 'open' as const, createdAt: at, url: '', method: '',
      expiresAt: new Date(Date.parse(at) + settings.expiryMinutes * 60_000).toISOString(),
    })
    // Written down before Midtrans hears of it, so a payment can never arrive for an order we do not know.
    let order: StoredOrder
    if (waiting) {
      const changed = await orders.change(waiting.ref, (current) => ({ ...current, attempts: [...current.attempts, attempt(current.attempts.length + 1)] }))
      if (!changed) return { refused: 'failed' }
      order = changed.after
    } else {
      const fresh: Omit<StoredOrder, 'ref'> = {
        mode: midtrans.mode, status: 'waiting', memberId: member.id,
        buyerName: typeof name === 'string' ? name.trim().slice(0, 100) : '', buyerEmail: member.email,
        lines, total, attempts: [attempt(1)], placedAt: at, paidAt: '', invoice: '', notes: [], mail: NO_MAIL,
      }
      do order = { ...fresh, ref: randomCode(12) }
      while (!(await orders.add(order)))
    }

    const number = order.attempts.length
    try {
      const url = await openPaymentPage(midtrans, {
        order, attempt: number, expiryMinutes: settings.expiryMinutes,
        returnUrl: `${publicUrl}${settings.pages.order}?order=${order.ref}`,
        noticeUrl: `${publicUrl}/_instatic/plugins/${api.plugin.id}/notify`,
      })
      await orders.change(order.ref, (current) => ({
        ...current, attempts: current.attempts.map((item) => (item.number === number ? { ...item, url } : item)),
      }))
      return { ref: order.ref, url }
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
      return { ...order, ...next, mail: paidNow ? { buyer: 'due', seller: 'due', tries: 0 } : order.mail }
    })
    if (!changed) return null
    return finish(changed.after)
  }

  /** The invoice number and the emails of a paid order: whatever is still missing. A failure here is made up for by the hourly round. */
  async function finish(order: StoredOrder): Promise<StoredOrder> {
    const mailDue = order.mail.buyer === 'due' || order.mail.seller === 'due'
    if (order.status !== 'delivered' || (order.invoice && !mailDue)) return order
    return withLock(`finish ${order.ref}`, async () => {
      let current = (await orders.get(order.ref)) ?? order
      try {
        if (!current.invoice) {
          const invoice = await invoices.issue(current, await config(), await logo())
          current = (await orders.change(order.ref, (item) => ({ ...item, invoice: invoice.number })))?.after ?? current
        }
        if (current.mail.buyer === 'due' || current.mail.seller === 'due') {
          const mail = await sendDueMail(api, current, await config(), await site())
          current = (await orders.change(order.ref, (item) => ({ ...item, mail })))?.after ?? current
        }
      } catch (err) {
        api.plugin.log(`Order ${order.ref} is paid, but not everything after it is done yet:`, err instanceof Error ? err.message : String(err))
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
    const items = await delivery.of([...lines.keys()])
    const opened = await openCatalog(api.cms.content, (await config()).products)
    return Promise.all([...lines.values()].map(async (line) => {
      const product = 'catalog' in opened ? await opened.catalog.bySlug(line.slug) : null
      return { title: line.title, path: product?.id === line.productId ? product.path : '', items: items.get(line.productId) ?? [] }
    }))
  }

  return {
    mayBuy, ownedIds, sellable, checkout, settle, check, catchUp, purchases,
    refundByOwner: (ref: string) => update(ref, refundByOwner),
    async sendAgain(ref: string): Promise<StoredOrder | null> {
      const changed = await orders.change(ref, (order) =>
        order.status === 'delivered' ? { ...order, mail: { buyer: 'due', seller: order.mail.seller === 'sent' ? 'sent' : 'due', tries: 0 } } : order,
      )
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
        await orders.change(ref, (order) => ({ ...order, memberId: '', buyerName: '', buyerEmail: '' }))
      }
    },
  }
}
