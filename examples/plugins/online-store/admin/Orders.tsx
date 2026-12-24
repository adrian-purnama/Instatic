import { Alert, Button, Checkbox, EmptyState, SearchBar, Select, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useState } from 'react'
import type { OrderNote, OrderStatus } from '../server/order'
import type { MailState } from '../server/orders'
import { paidBy, rupiah } from '../shared/format'
import { messageOf, RUNTIME, type Call, type OwnerOrder } from './api'

const STATUS: Record<OrderStatus, string> = {
  waiting: 'Waiting for payment', delivered: 'Paid', expired: 'Not paid in time', cancelled: 'Cancelled', refunded: 'Refunded', attention: 'Needs you',
}
const NOTES: Record<OrderNote, string> = {
  oversold: 'More was paid for than there was in stock. Find another piece, or return the money and mark it as refunded.',
  wrong_amount: 'Midtrans received another amount than this order. Nothing was opened for the buyer. Return the money, then mark it as refunded.',
  paid_twice: 'This order was paid twice. Return one of the payments in Midtrans.',
  bought_twice: 'The buyer already had one of these products from another order. You may want to return this payment.',
  partial_refund: 'Part of the money was returned. The buyer keeps the purchase.',
  chargeback: 'The buyer\'s bank took money back. Look at it in Midtrans.',
  buyer_deleted: 'The buyer deleted their account before paying, so nothing could be opened. Return the money, then mark it as refunded.',
  refunded_by_owner: 'You marked this as refunded.',
}
const MAIL: Record<MailState, string> = { none: 'Not yet', due: 'Will be tried again', sent: 'Sent or on its way', failed: 'Could not be delivered', off: 'Not sent' }
const when = (at: string) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '')

/** The filter's own word for paid orders that wait for the owner. */
const TODO = 'todo'
const statusOf = (order: OwnerOrder) => (order.task === 'open' ? 'To do' : order.task === 'done' ? 'Done' : STATUS[order.status])
/** The answer in the owner's words. */
const answerOf = ({ type, value }: OwnerOrder['answers'][number]) => (type === 'yesno' || type === 'agree' ? (value === 'yes' ? 'Yes' : 'No') : value)

export function Orders({ call, changed }: { call: Call; changed: () => Promise<void> }) {
  const [page, setPage] = useState<{ orders: OwnerOrder[]; total: number } | null>(null)
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState('')
  const [refunding, setRefunding] = useState('')
  const [error, setError] = useState('')
  const query = new URLSearchParams({ ...(status === TODO ? { task: 'open' } : status ? { status } : {}), ...(search ? { search } : {}) }).toString()

  useEffect(() => {
    let current = true
    const wait = setTimeout(() => {
      call<{ orders: OwnerOrder[]; total: number }>(`sales?${query}`).then((next) => { if (current) setPage(next) }, (err) => { if (current) setError(messageOf(err)) })
    }, search ? 250 : 0)
    return () => { current = false; clearTimeout(wait) }
  }, [call, query, search, reload])

  async function more() {
    if (!page) return
    try {
      const next = await call<{ orders: OwnerOrder[]; total: number }>(`sales?${query}&offset=${page.orders.length}`)
      setPage({ orders: [...page.orders, ...next.orders], total: next.total })
    } catch (err) {
      setError(messageOf(err))
    }
  }
  async function act(ref: string, action: string, more: Record<string, unknown> = {}) {
    setBusy(ref)
    setError('')
    try {
      const { order } = await call<{ order: OwnerOrder }>(`sales/${action}`, { order: ref, ...more })
      setPage((now) => now && { ...now, orders: now.orders.map((item) => (item.ref === ref ? order : item)) })
      setRefunding('')
      await changed()
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy('')
    }
  }

  return (
    <>
      <div className="bar">
        <div className="grow"><SearchBar placeholder="Order, invoice, name or email" value={search} onChange={setSearch} /></div>
        <Select value={status} onChange={setStatus} options={[{ value: '', label: 'All orders' }, { value: TODO, label: 'To do' }, ...Object.entries(STATUS).map(([value, label]) => ({ value, label }))]} />
        <Button variant="secondary" onClick={() => setReload(reload + 1)}>Refresh</Button>
        <a className="link" href={`${RUNTIME}/sales/export?${query}`} download>Export</a>
      </div>
      {error && <Alert tone="danger" title="That did not work">{error}</Alert>}
      {page && page.orders.length === 0 && (
        <EmptyState title={query ? 'No order fits' : 'No orders yet'} body={query ? 'Try another word or status.' : 'The first one shows here as soon as someone checks out.'} />
      )}
      {page && page.orders.length > 0 && (
        <div className="rows">
          {page.orders.map((order) => (
            <details className="order" key={order.ref}>
              <summary>
                <b>{order.lines.map((line) => (line.quantity > 1 ? `${line.quantity} × ${line.title}` : line.title)).join(', ')}<small>{order.ref}, {when(order.placedAt)}</small></b>
                <span>{order.buyerName || order.buyerEmail || 'Account deleted'}<small>{order.buyerName ? order.buyerEmail : ''}</small></span>
                <span className="amount">{rupiah(order.total)}</span>
                <span className="pill" data-strong={order.status === 'attention' || order.task === 'open' ? '' : undefined} data-quiet={['expired', 'cancelled'].includes(order.status) ? '' : undefined}>
                  {order.mode === 'test' ? 'Test: ' : ''}{statusOf(order)}
                </span>
              </summary>
              <div className="inside">
                {order.notes.map((note) => <Alert key={note} tone="warning">{NOTES[note]}</Alert>)}
                <ul>
                  {order.lines.map((line, index) => (
                    <li key={index}>
                      {line.quantity > 1 && `${line.quantity} × `}{line.title}: {rupiah(line.price * line.quantity)}
                      {line.warnings.map((warning) => <span className="pill" data-strong="" key={warning}>{warning}</span>)}
                      {line.details.length > 0 && <small>{line.details.map(({ label, value }) => `${label}: ${value}`).join(' · ')}</small>}
                    </li>
                  ))}
                  {order.fees.map((fee, index) => <li key={`fee-${index}`}>{fee.name}: {rupiah(fee.amount)}</li>)}
                </ul>
                {order.answers.length > 0 && (
                  <section className="part" aria-label="Answers">
                    <h3>The buyer answered</h3>
                    <dl className="facts">{order.answers.map((item) => <div key={item.id}><dt>{item.label}</dt><dd>{answerOf(item)}</dd></div>)}</dl>
                  </section>
                )}
                {order.task !== '' && <Task key={order.task} order={order} busy={busy !== ''} save={(more) => act(order.ref, 'task', more)} />}
                <dl className="facts">
                  {order.paidAt && <><dt>Paid</dt><dd>{when(order.paidAt)}{order.method && `, ${paidBy(order.method, 'en')}`}</dd></>}
                  {order.invoice && <><dt>Invoice</dt><dd><a className="link" href={`${RUNTIME}/sales/invoice?order=${order.ref}`} download>{order.invoice}</a></dd></>}
                  {order.paidAt && <><dt>Email to buyer</dt><dd>{MAIL[order.mail.buyer]}</dd><dt>Email to you</dt><dd>{MAIL[order.mail.seller]}</dd></>}
                  {order.mail.news !== 'none' && <><dt>Email with your news</dt><dd>{MAIL[order.mail.news]}</dd></>}
                </dl>
                {refunding === order.ref ? (
                  <Alert tone="warning" title="Did you already return the money?">
                    <p>This does not move money. It closes the purchase for the buyer and marks the order as refunded.</p>
                    <div className="bar">
                      <Button variant="destructive" disabled={busy !== ''} onClick={() => void act(order.ref, 'refunded')}>Yes, mark as refunded</Button>
                      <Button variant="ghost" onClick={() => setRefunding('')}>Cancel</Button>
                    </div>
                  </Alert>
                ) : (
                  <div className="bar">
                    <Button variant="secondary" disabled={busy !== ''} onClick={() => void act(order.ref, 'check')}>Check with Midtrans</Button>
                    {order.status === 'delivered' && <Button variant="secondary" disabled={busy !== ''} onClick={() => void act(order.ref, 'email')}>Send the email again</Button>}
                    {(order.status === 'delivered' || order.status === 'attention') && <Button variant="ghost" onClick={() => setRefunding(order.ref)}>I returned the money</Button>}
                  </div>
                )}
              </div>
            </details>
          ))}
        </div>
      )}
      {page && page.orders.length < page.total && <div className="bar"><Button variant="secondary" onClick={() => void more()}>Show more</Button><span className="note">{page.orders.length} of {page.total}</span></div>}
    </>
  )
}

/** What the owner has to do for a paid order, and what they tell the buyer about it. */
function Task({ order, busy, save }: { order: OwnerOrder; busy: boolean; save: (change: { done: boolean; news: string; email: boolean }) => Promise<void> }) {
  const [news, setNews] = useState(order.news)
  const [email, setEmail] = useState(true)
  const done = order.task === 'done'
  const steps = [...new Set(order.lines.flatMap((line) => (line.task ? [line.task] : [])))]
  return (
    <section className="part" aria-label="To do">
      <h3>{done ? 'You did this' : 'To do'}{steps.length > 0 && `: ${steps.join(', ')}`}</h3>
      <Textarea
        label="Message for the buyer (optional)" rows={2} value={news} onChange={setNews} placeholder="Sent with JNE, tracking number 0123456789"
        description="Shows on their order page."
      />
      <Checkbox label="Email the buyer that there is news" checked={email} onChange={setEmail} />
      <div className="bar">
        <Button variant="primary" disabled={busy || (done && news === order.news)} onClick={() => void save({ done: true, news, email })}>{done ? 'Save the message' : 'Mark as done'}</Button>
        {done && <Button variant="ghost" disabled={busy} onClick={() => void save({ done: false, news, email: false })}>Not done after all</Button>}
      </div>
    </section>
  )
}
