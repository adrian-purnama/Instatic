/**
 * Midtrans: open a payment page (Snap), ask what became of it, and tell
 * whether a notice is theirs. The only module that knows their words.
 *
 *   https://docs.midtrans.com/reference/backend-integration
 *   https://docs.midtrans.com/reference/get-transaction-status
 *   https://docs.midtrans.com/docs/https-notification-webhooks
 */
import { hashHex, sameText, toBase64 } from './bytes'
import type { Order, Payment, PaymentMode } from './order'

export interface MidtransKeys {
  mode: PaymentMode
  serverKey: string
  /** Signs notices. The same as the Server Key until it is regenerated in Midtrans. */
  signatureKey: string
  /** Opens the payment window on the shop's own pages. Public. Empty: buyers go to the Midtrans page. */
  clientKey: string
}

/**
 * The Client Key when it is safe to show visitors, else empty. The keys look
 * alike and stand side by side at Midtrans, and a secret one pasted here would
 * be printed on every page: only a key that calls itself a client key passes.
 */
export function publicClientKey(value: string, mode: PaymentMode, secrets: string[]): string {
  const ok = /^[\w-]{1,100}$/.test(value) && /client/i.test(value) && !/server/i.test(value) && !secrets.includes(value)
  return ok && !(mode === 'live' && value.startsWith('SB-')) ? value : ''
}

const HOSTS: Record<PaymentMode, { page: string; api: string }> = {
  test: { page: 'app.sandbox.midtrans.com', api: 'api.sandbox.midtrans.com' },
  live: { page: 'app.midtrans.com', api: 'api.midtrans.com' },
}
/** Midtrans waits 15 s for the answer to a notice, and one handler asks once. */
const TIMEOUT_MS = 8_000

/** Midtrans could not be asked, or said no. `status` is 0 when it did not answer. */
export class MidtransError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'MidtransError'
    this.status = status
  }
}

type Json = Record<string, unknown>

async function call(url: string, serverKey: string, init: { method: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; body: Json }> {
  let response: Response
  try {
    response = await fetch(url, {
      method: init.method,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Basic ${toBase64(new TextEncoder().encode(`${serverKey}:`))}`,
        ...init.headers,
      },
      body: init.body,
      timeout: TIMEOUT_MS,
    })
  } catch (err) {
    throw new MidtransError(0, err instanceof Error ? err.message : 'Midtrans did not answer')
  }
  const body = (await response.json().catch(() => null)) as Json | null
  return { status: response.status, body: body && typeof body === 'object' ? body : {} }
}

/** Midtrans' number for an attempt, and back. */
export const paymentId = (ref: string, attempt: number) => `${ref}-${attempt}`
export function parsePaymentId(id: unknown): { ref: string; attempt: number } | null {
  const match = typeof id === 'string' ? /^([2-9A-HJ-NP-Z]{12})-([1-9]\d{0,2})$/.exec(id) : null
  return match ? { ref: match[1]!, attempt: Number(match[2]) } : null
}

export interface PageRequest {
  order: Pick<Order, 'ref' | 'lines' | 'fees' | 'total' | 'buyerName' | 'buyerEmail'>
  attempt: number
  expiryMinutes: number
  /** Where Midtrans sends the buyer afterwards. */
  returnUrl: string
  /** Where Midtrans tells us what happened. */
  noticeUrl: string
}

/** Opens a payment page. Returns its address, and the token that opens it in a window instead (empty when Midtrans gave none). */
export async function openPaymentPage(keys: MidtransKeys, request: PageRequest): Promise<{ url: string; token: string }> {
  const { order, expiryMinutes } = request
  const { status, body } = await call(`https://${HOSTS[keys.mode].page}/snap/v1/transactions`, keys.serverKey, {
    method: 'POST',
    // This page only: the owner's Midtrans account keeps its own notification address.
    headers: { 'x-override-notification': request.noticeUrl },
    body: JSON.stringify({
      transaction_details: { order_id: paymentId(order.ref, request.attempt), gross_amount: order.total },
      item_details: [
        ...order.lines.map((line) => ({ id: line.productId.slice(0, 50), name: line.title.slice(0, 50), price: line.price, quantity: line.quantity })),
        ...order.fees.map((fee, index) => ({ id: `fee-${index + 1}`, name: fee.name, price: fee.amount, quantity: 1 })),
      ],
      customer_details: { first_name: (order.buyerName || order.buyerEmail).slice(0, 255), email: order.buyerEmail },
      expiry: { unit: 'minutes', duration: expiryMinutes },
      page_expiry: { unit: 'minutes', duration: expiryMinutes },
      callbacks: { finish: request.returnUrl },
    }),
  })
  const url = typeof body.redirect_url === 'string' ? body.redirect_url : ''
  if (status !== 201 || !url.startsWith(`https://${HOSTS[keys.mode].page}/`)) {
    const reasons = Array.isArray(body.error_messages) ? body.error_messages.join('; ') : ''
    throw new MidtransError(status, `Midtrans refused the payment page (${status}) ${reasons}`.trim().slice(0, 300))
  }
  return { url, token: typeof body.token === 'string' && /^[\w-]{1,200}$/.test(body.token) ? body.token : '' }
}

/** What Midtrans knows about an attempt. Null: nothing yet, the buyer has not picked a way to pay. */
export async function lookUpPayment(keys: MidtransKeys, ref: string, attempt: number): Promise<Payment | null> {
  const id = paymentId(ref, attempt)
  const { status, body } = await call(`https://${HOSTS[keys.mode].api}/v2/${id}/status`, keys.serverKey, { method: 'GET' })
  if (status === 404 || String(body.status_code) === '404') return null
  // Midtrans repeats its own result as `status_code`: 200 paid, 201 pending, 202 refused, 407 expired.
  if (status >= 400 && status !== 407) throw new MidtransError(status, `Midtrans answered ${status}`)
  if (body.order_id !== id) throw new MidtransError(status, 'Midtrans answered about another payment')
  const payment = readPayment(body)
  if (!payment) throw new MidtransError(status, `Midtrans answered with an unknown status "${String(body.transaction_status).slice(0, 40)}"`)
  return payment
}

/** Midtrans' words for a payment in ours. Null for a word we do not know. */
export function readPayment(body: Json): Payment | null {
  const state = stateOf(body)
  if (!state) return null
  return { state, amount: wholeRupiah(body), method: typeof body.payment_type === 'string' ? body.payment_type.slice(0, 40) : '' }
}

function stateOf(body: Json): Payment['state'] | null {
  switch (body.transaction_status) {
    case 'settlement':
      return 'paid'
    case 'capture':
      // A card payment Midtrans finds suspicious is held until the owner accepts it there.
      return body.fraud_status === undefined || body.fraud_status === 'accept' ? 'paid' : 'pending'
    case 'pending':
    case 'authorize':
      return 'pending'
    case 'deny':
    case 'failure':
      return 'failed'
    case 'cancel':
      return 'cancelled'
    case 'expire':
      return 'expired'
    case 'refund':
      return 'refunded'
    case 'partial_refund':
      return 'partly_refunded'
    case 'chargeback':
      return 'charged_back'
    case 'partial_chargeback':
      return 'partly_charged_back'
    default:
      return null
  }
}

/** "150000.00" to 150000. Null for another currency, a fraction or no amount. */
function wholeRupiah(body: Json): number | null {
  if (body.currency !== undefined && body.currency !== 'IDR') return null
  const match = /^(\d{1,12})(\.0+)?$/.exec(String(body.gross_amount ?? ''))
  return match ? Number(match[1]) : null
}

/** Whether Midtrans signed this notice with the owner's key. */
export async function isSignedByMidtrans(body: Json, signatureKey: string): Promise<boolean> {
  const { order_id: id, status_code: code, gross_amount: amount, signature_key: signature } = body
  if (!signatureKey || [id, code, amount, signature].some((part) => typeof part !== 'string')) return false
  return sameText(await hashHex('SHA-512', `${id}${code}${amount}${signatureKey}`), (signature as string).toLowerCase())
}
