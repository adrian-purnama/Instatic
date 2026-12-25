/** Pieces more than one tab uses: a box for a day or a time, area buttons, and what can be done with a booking. */
import { Alert, Button, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { useState } from 'react'
import { clock } from '../shared/format'
import type { Area } from '../shared/places'
import { messageOf, type Call, type OwnerBooking } from './api'

/** The admin's own Input has no days and times. */
export function Field({ label, type, value, onChange, description, min }: {
  label?: string; type: 'date' | 'time'; value: string; onChange: (value: string) => void; description?: string; min?: string
}) {
  return (
    <label className="field">
      {label && <span>{label}</span>}
      <input type={type} value={value} min={min} aria-label={label} onChange={(event) => onChange(event.currentTarget.value)} />
      {description && <small>{description}</small>}
    </label>
  )
}
/** "19:30" and minutes after midnight. */
export const toMinutes = (time: string) => { const [hours, minutes] = time.split(':').map(Number); return (hours ?? 0) * 60 + (minutes ?? 0) }
export const toTime = (minutes: number) => clock(minutes)

export function AreaTabs({ areas, current, choose, children }: { areas: Area[]; current: string; choose: (id: string) => void; children?: React.ReactNode }) {
  return (
    <div className="areas" role="group" aria-label="Areas">
      {(areas.length > 1 || children) && areas.map(({ id, name }) => (
        <button key={id} type="button" className="area" aria-pressed={id === current} onClick={() => choose(id)}>{name || 'Unnamed'}</button>
      ))}
      {children}
    </div>
  )
}

type Act = [action: string, label: string, more?: Record<string, unknown>]
/** What can be done with a booking now, most likely first. */
function actionsFor(booking: OwnerBooking, now: number): Act[] {
  const { status, visit, startAt, endAt, by, paidOnline } = booking
  const acts: Act[] = []
  if (status === 'asked') acts.push(['approve', 'Accept'], ['decline', 'Decline'])
  if (status === 'attention' && endAt > now) acts.push(['approve', 'Confirm it'])
  if (status === 'confirmed' && visit === '' && endAt > now) acts.push(['start', startAt > now + 60 ? 'They are here early' : 'They are here'])
  if (status === 'confirmed' && visit === 'running') acts.push(['end', 'End now'])
  if (status === 'confirmed' && by === 'time' && (visit === 'running' || (visit === '' && endAt > now))) acts.push(['extend', '+30 min', { minutes: 30 }], ['extend', '+1 hour', { minutes: 60 }])
  if (status === 'confirmed' && visit === '' && startAt <= now) acts.push(['noshow', 'Did not come'])
  if (visit === '' && (status === 'waiting' || status === 'attention' || (status === 'confirmed' && endAt > now))) acts.push(['cancel', 'Cancel'])
  if (paidOnline !== '' && paidOnline !== 'refunded') acts.push(['check', 'Check with Midtrans'])
  if (paidOnline === 'paid') acts.push(['refunded', 'I returned the money'])
  return acts
}
const ASKS: Record<string, { title: string; text: string; yes: string; words?: boolean }> = {
  decline: { title: 'Decline this request?', text: 'The visitor gets an email.', yes: 'Decline', words: true },
  cancel: { title: 'Cancel this booking?', text: 'The place opens up, and the visitor gets an email. A payment is not returned by itself: do that in Midtrans.', yes: 'Cancel the booking', words: true },
  refunded: { title: 'Did you already return the money?', text: 'This does not move money. It closes the booking and opens the place.', yes: 'Yes, mark as refunded' },
  noshow: { title: 'Did nobody come?', text: 'The rest of the time opens up for others.', yes: 'Yes, open the place' },
}

export function Actions({ booking, now, call, done, primaryOnly = false }: { booking: OwnerBooking; now: number; call: Call; done: (booking: OwnerBooking) => Promise<void> | void; primaryOnly?: boolean }) {
  const [asking, setAsking] = useState('')
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function act(action: string, more: Record<string, unknown> = {}) {
    setBusy(true)
    setError('')
    try {
      const answer = await call<{ booking: OwnerBooking }>('bookings/act', { booking: booking.ref, action, ...more })
      setAsking('')
      setWords('')
      await done(answer.booking)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }
  const ask = ASKS[asking]
  const acts = actionsFor(booking, now).filter(([action]) => !primaryOnly || (action !== 'check' && action !== 'refunded'))
  return (
    <>
      {error && <Alert tone="danger" title="That did not work">{error}</Alert>}
      {ask ? (
        <Alert tone="warning" title={ask.title}>
          <p>{ask.text}</p>
          {ask.words && <Textarea label="Message to the visitor (optional)" rows={2} value={words} onChange={setWords} description="Shows on their booking page." />}
          <div className="bar">
            <Button variant="destructive" disabled={busy} onClick={() => void act(asking, { message: words })}>{ask.yes}</Button>
            <Button variant="ghost" onClick={() => setAsking('')}>Back</Button>
          </div>
        </Alert>
      ) : acts.length > 0 && (
        <div className="bar">
          {acts.map(([action, label, more], index) => (
            <Button key={label} size="sm" variant={index === 0 && action !== 'check' ? 'primary' : 'secondary'} disabled={busy} onClick={() => (ASKS[action] ? setAsking(action) : void act(action, more))}>{label}</Button>
          ))}
        </div>
      )}
    </>
  )
}
