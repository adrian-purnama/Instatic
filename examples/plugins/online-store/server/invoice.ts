/**
 * Invoices: numbered without gaps per year, and kept as they were issued.
 * Changing the shop's address or a product's name later does not change an
 * invoice a buyer already has. This is a proof of payment, not a tax invoice.
 */
import type { StoreConfig } from '../shared/config'
import { jakartaYear } from '../shared/format'
import type { Language } from '../shared/texts'
import type { Order, PaymentMode } from './order'
import { createLocks, parseJson, type Collection } from './records'

export interface Invoice {
  number: string
  orderRef: string
  mode: PaymentMode
  issuedAt: string
  language: Language
  seller: { name: string; address: string; contact: string; footer: string }
  /** The picture's own key, or empty. */
  logo: string
  buyer: { name: string; email: string }
  /** `price` is of one piece. Invoices from before version 1.2 have no quantity: it was always one. */
  lines: { title: string; price: number; quantity?: number }[]
  total: number
  method: string
}

export type InvoiceStore = ReturnType<typeof createInvoiceStore>

export function createInvoiceStore(collection: Collection) {
  const withLock = createLocks()
  const read = (data: Record<string, unknown> | undefined) => parseJson<Invoice | null>(data?.document, null)
  const ofOrder = async (ref: string) => read((await collection.list({ filter: { orderRef: ref }, limit: 1 })).records[0]?.data)

  return {
    ofOrder,
    /** The order's invoice, issued now if it has none. Asking twice gives the same one. */
    issue: (order: Order, config: StoreConfig, logo: string): Promise<Invoice> =>
      withLock('number', async () => {
        const existing = await ofOrder(order.ref)
        if (existing) return existing
        const year = jakartaYear(order.paidAt)
        // Test purchases count on their own, so they leave no holes in the real numbers.
        const series = `${order.mode}-${year}`
        let next = (await collection.list({ filter: { series }, limit: 1 })).totalCount + 1
        for (;; next++) {
          const number = `${order.mode === 'test' ? 'TEST-' : ''}${config.seller.invoicePrefix}-${year}-${String(next).padStart(4, '0')}`
          const { name, address, contact, footer } = config.seller
          const invoice: Invoice = {
            number, orderRef: order.ref, mode: order.mode, issuedAt: order.paidAt, language: config.language,
            seller: { name, address, contact, footer }, logo,
            buyer: { name: order.buyerName, email: order.buyerEmail },
            lines: [...order.lines.map(({ title, price, quantity }) => ({ title, price, quantity })), ...order.fees.map(({ name, amount }) => ({ title: name, price: amount }))],
            total: order.total,
            method: order.attempts.find((attempt) => attempt.state === 'paid')?.method ?? '',
          }
          const { created } = await collection.createIfAbsent({
            key: `${series}-${next}`, series, number, orderRef: order.ref, document: JSON.stringify(invoice),
          })
          if (created) return invoice
        }
      }),
  }
}
