/** The emails of a sale: to the buyer and to the shop when it is paid, and to the buyer when the owner has news. Sending them never decides whether a sale counts. */
import type { ServerPluginApi } from '@instatic-cms/plugin-sdk'
import type { StoreConfig } from '../shared/config'
import { rupiah } from '../shared/format'
import type { MailLog, MailState, StoredOrder } from './orders'

/** An hour apart: two days of trying before the owner is told it failed. */
const MAX_TRIES = 48

/** Which of the emails: `news` goes to the buyer too. */
export type Recipient = 'buyer' | 'seller' | 'news'

/** Written as a mail's reference, and read back when its outcome is reported. */
export const mailReference = (ref: string, recipient: Recipient) => `${ref}.${recipient}`
export function parseMailReference(reference: unknown): { ref: string; recipient: Recipient } | null {
  const [ref, recipient] = String(reference ?? '').split('.')
  return ref && (recipient === 'buyer' || recipient === 'seller' || recipient === 'news') ? { ref, recipient } : null
}

export async function sendDueMail(
  api: ServerPluginApi, order: StoredOrder, config: StoreConfig, site: string | null,
): Promise<MailLog> {
  const { mail } = order
  const { language } = config

  async function attempt(recipient: Recipient, send: (() => Promise<string>) | null): Promise<MailState> {
    if (mail[recipient] !== 'due') return mail[recipient]
    if (!send) return 'off'
    try {
      return (await send()) === 'disabled' ? 'off' : 'sent'
    } catch (err) {
      // No address in the log: the message can name one.
      api.plugin.log(`The ${recipient} email of order ${order.ref} was not sent:`, err instanceof Error ? err.message.slice(0, 200) : 'unknown error')
      return mail.tries + 1 >= MAX_TRIES ? 'failed' : 'due'
    }
  }

  if (!site) return { ...mail, tries: mail.tries + 1 }
  const orderLink = `${site}${config.pages.order}?order=${order.ref}`
  const facts = { order: order.ref, invoice: order.invoice || order.ref, total: rupiah(order.total) }
  const buyer = await attempt('buyer', order.memberId ? () => api.cms.mail.send({
    template: `order-paid-${language}`,
    to: { member: order.memberId },
    variables: {
      ...facts,
      orderLink,
      // An order with nothing to open is followed on its own page.
      purchasesLink: order.lines.some((line) => line.opens) ? `${site}${config.pages.purchases}` : orderLink,
    },
    reference: mailReference(order.ref, 'buyer'),
  }) : null)
  const seller = await attempt('seller', config.noticeAddress ? () => api.cms.mail.send({
    template: `new-sale-${language}`,
    to: { address: config.noticeAddress },
    variables: { ...facts, adminLink: `${site}/admin` },
    reference: mailReference(order.ref, 'seller'),
  }) : null)
  // The news itself stays on the order page: an email may not carry an address someone typed.
  const news = await attempt('news', order.memberId ? () => api.cms.mail.send({
    template: `order-news-${language}`,
    to: { member: order.memberId },
    variables: { order: order.ref, orderLink },
    reference: mailReference(order.ref, 'news'),
  }) : null)
  return { buyer, seller, news, tries: mail.tries + 1 }
}
