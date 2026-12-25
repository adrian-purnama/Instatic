import { Alert, Button, EmptyState, SearchBar, Select } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useState } from 'react'
import type { BookingNote, BookingStatus } from '../server/booking'
import type { MailKind, MailState } from '../server/bookings'
import { paidBy } from '../shared/methods'
import { period, rupiah } from '../shared/format'
import { minuteOf } from '../shared/rules'
import { messageOf, RUNTIME, type BookingState, type Call, type OwnerBooking } from './api'
import { Actions } from './parts'

const STATUS: Record<BookingStatus, string> = {
  waiting: 'Being paid', asked: 'Wants your yes', confirmed: 'Confirmed', declined: 'Declined', expired: 'Expired', cancelled: 'Cancelled', refunded: 'Refunded', attention: 'Needs you',
}
const VISIT = { '': '', running: 'Is here', ended: 'Finished', noshow: 'Did not come' }
const NOTES: Partial<Record<BookingNote, string>> = {
  wrong_amount: 'Midtrans received another amount than was asked. Confirm the booking if that is fine, or return the money.',
  place_taken: 'The payment came after the time to pay was over, and the place was already given to someone else. Offer another place, or return the money.',
  paid_after_end: 'This was paid after it was cancelled. Confirm it after all, or return the money.',
  partial_refund: 'Part of the money was returned.',
  chargeback: 'The visitor\'s bank took money back. Look at it in Midtrans.',
  refunded_by_owner: 'You marked this as refunded.',
  cancelled_by_visitor: 'The visitor cancelled this.',
}
const MAIL: Record<MailState, string> = { due: 'will be tried again', sent: 'sent or on its way', failed: 'could not be delivered', off: 'not sent' }
const KINDS: Record<MailKind, string> = {
  asked: 'Request received', confirmed: 'Confirmation', declined: 'Declined', cancelled: 'Cancelled', reminder: 'Reminder', ownerNew: 'To you: new booking', ownerCancelled: 'To you: cancelled',
}

export function Bookings({ state, call, changed }: { state: BookingState; call: Call; changed: () => Promise<void> }) {
  const { zone, language } = state.config
  const [page, setPage] = useState<{ bookings: OwnerBooking[]; total: number } | null>(null)
  const [when, setWhen] = useState('coming')
  const [status, setStatus] = useState('')
  const [search, setSearch] = useState('')
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')
  const [at, setAt] = useState(() => Date.now())
  useEffect(() => {
    const tick = setInterval(() => setAt(Date.now()), 30_000)
    return () => clearInterval(tick)
  }, [])
  const query = new URLSearchParams({ when, ...(status ? { status } : {}), ...(search ? { search } : {}) }).toString()

  useEffect(() => {
    let current = true
    const wait = setTimeout(() => {
      call<{ bookings: OwnerBooking[]; total: number }>(`bookings?${query}`).then((next) => { if (current) { setPage(next); setError('') } }, (err) => { if (current) setError(messageOf(err)) })
    }, search ? 250 : 0)
    return () => { current = false; clearTimeout(wait) }
  }, [call, query, search, reload])

  async function more() {
    if (!page) return
    try {
      const next = await call<{ bookings: OwnerBooking[]; total: number }>(`bookings?${query}&offset=${page.bookings.length}`)
      setPage({ bookings: [...page.bookings, ...next.bookings], total: next.total })
    } catch (err) {
      setError(messageOf(err))
    }
  }
  async function done(booking: OwnerBooking) {
    setPage((now) => now && { ...now, bookings: now.bookings.map((item) => (item.ref === booking.ref ? booking : item)) })
    await changed()
  }

  return (
    <>
      <div className="bar">
        <div className="grow"><SearchBar placeholder="Name, phone, email, place or number" value={search} onChange={setSearch} /></div>
        <Select value={when} onChange={setWhen} options={[{ value: 'coming', label: 'Now and later' }, { value: 'all', label: 'All, newest first' }]} />
        <Select value={status} onChange={setStatus} options={[{ value: '', label: 'Every status' }, { value: 'todo', label: 'Waits for you' }, ...Object.entries(STATUS).map(([value, label]) => ({ value, label }))]} />
        <Button variant="secondary" onClick={() => setReload(reload + 1)}>Refresh</Button>
        <a className="link" href={`${RUNTIME}/bookings/export?${query}`} download>Export</a>
      </div>
      {error && <Alert tone="danger" title="That did not work">{error}</Alert>}
      {page && page.bookings.length === 0 && (
        <EmptyState title={status || search ? 'No booking fits' : 'No bookings'} body={status || search ? 'Try another word or status.' : 'New ones show here at once. You can add one yourself under Now.'} />
      )}
      {page && page.bookings.length > 0 && (
        <div className="rows">
          {page.bookings.map((booking) => (
            <details className="order" key={booking.ref}>
              <summary>
                <b>{booking.place}<small>{period(booking.startAt, booking.endAt, zone, language)}</small></b>
                <span>{booking.name || (booking.source === 'owner' ? 'Added by you' : 'No name')}<small>{[booking.phone, booking.people > 0 && `${booking.people} people`].filter(Boolean).join(', ')}</small></span>
                <span className="amount">{booking.total > 0 ? rupiah(booking.total) : ''}</span>
                <span className="pill" data-strong={booking.status === 'attention' || booking.status === 'asked' ? '' : undefined} data-quiet={['expired', 'cancelled', 'declined'].includes(booking.status) ? '' : undefined}>
                  {booking.mode === 'test' ? 'Test: ' : ''}{(booking.status === 'confirmed' && VISIT[booking.visit]) || STATUS[booking.status]}
                </span>
              </summary>
              <div className="inside">
                {booking.notes.map((note) => NOTES[note] && <Alert key={note} tone="warning">{NOTES[note]}</Alert>)}
                <Actions booking={booking} now={minuteOf(at)} call={call} done={done} />
                <dl className="facts">
                  <div><dt>Number</dt><dd>{booking.ref}</dd></div>
                  {booking.area && <div><dt>Area</dt><dd>{booking.area}</dd></div>}
                  {booking.email && <div><dt>Email</dt><dd>{booking.email}{booking.member ? ' (member)' : ''}</dd></div>}
                  {booking.note && <div><dt>Note</dt><dd>{booking.note}</dd></div>}
                  {booking.due > 0 && <div><dt>To pay online</dt><dd>{rupiah(booking.due)}</dd></div>}
                  {booking.paid > 0 && <div><dt>Paid online</dt><dd>{rupiah(booking.paid)}{booking.method && `, ${paidBy(booking.method)}`}</dd></div>}
                  {booking.paid > 0 && booking.total > booking.paid && <div><dt>Still to pay</dt><dd>{rupiah(booking.total - booking.paid)}</dd></div>}
                  {booking.message && <div><dt>Your message</dt><dd>{booking.message}</dd></div>}
                  <div><dt>Booked on</dt><dd>{new Date(booking.placedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</dd></div>
                  {(Object.entries(booking.mail.states) as [MailKind, MailState][]).map(([kind, mail]) => <div key={kind}><dt>Email</dt><dd>{KINDS[kind]}: {MAIL[mail]}</dd></div>)}
                </dl>
                <Erase booking={booking} call={call} done={done} />
              </div>
            </details>
          ))}
        </div>
      )}
      {page && page.bookings.length < page.total && <div className="bar"><Button variant="secondary" onClick={() => void more()}>Show more</Button><span className="note">{page.bookings.length} of {page.total}</span></div>}
    </>
  )
}

/** For someone who asks to be forgotten: the booking stays, and says no more who it was. */
function Erase({ booking, call, done }: { booking: OwnerBooking; call: Call; done: (booking: OwnerBooking) => Promise<void> }) {
  const [error, setError] = useState('')
  const over = !['waiting', 'asked', 'confirmed'].includes(booking.status) || booking.visit === 'ended' || booking.visit === 'noshow'
  if (!over || !(booking.name || booking.email || booking.phone)) return null
  async function erase() {
    if (!confirm('Erase the name, email, phone and notes of this booking? This cannot be undone.')) return
    try {
      await done((await call<{ booking: OwnerBooking }>('bookings/act', { booking: booking.ref, action: 'erase' })).booking)
    } catch (err) {
      setError(messageOf(err))
    }
  }
  return <div className="bar"><Button variant="ghost" size="sm" onClick={() => void erase()}>Erase personal details</Button>{error && <span className="note">{error}</span>}</div>
}
