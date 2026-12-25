/** The live map: who is there, how long they still have, and who comes next. */
import { Alert, Button, EmptyState, Input, Select } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useState } from 'react'
import { clockAt, duration, period, rupiah, timer } from '../shared/format'
import { COLUMNS, type Place } from '../shared/places'
import { dayOf, dayStart, minuteOf } from '../shared/rules'
import { messageOf, type BookingState, type Call, type OwnerBooking } from './api'
import { Actions, AreaTabs, Field, toMinutes } from './parts'

/** Colours of the live map, and what they mean. */
const STATES = { free: ['#15803d', 'Free'], soon: ['#a16207', 'Booked soon'], paying: ['#6d28d9', 'Being paid'], busy: ['#1d4ed8', 'In use'], late: ['#b91c1c', 'Time is up'] } as const
type TileState = keyof typeof STATES
/** From this long before, a place shows who comes next. */
const SOON = 120

interface Status { state: TileState; line: string; current?: OwnerBooking; coming: OwnerBooking[] }
function statusOf(place: Place, bookings: OwnerBooking[], at: number, zone: number): Status {
  const own = bookings.filter(({ placeId }) => placeId === place.id)
  const minute = minuteOf(at)
  const running = own.find(({ visit }) => visit === 'running')
  const coming = own.filter((booking) => booking !== running)
  if (running) {
    const left = running.endAt * 60_000 - at
    return { state: left > 0 ? 'busy' : 'late', line: left > 0 ? timer(left) : `+${timer(-left)}`, current: running, coming }
  }
  const [next] = coming
  if (!next || next.startAt > minute + SOON) return { state: 'free', line: next ? `from ${clockAt(next.startAt, zone)}` : '', coming }
  if (next.status === 'waiting') return { state: 'paying', line: next.payUntil ? timer(Date.parse(next.payUntil) - at) : '', current: next, coming: coming.slice(1) }
  return { state: 'soon', line: next.startAt > minute ? clockAt(next.startAt, zone) : `since ${clockAt(next.startAt, zone)}`, current: next, coming: coming.slice(1) }
}

export function Now({ state, call, changed }: { state: BookingState; call: Call; changed: () => Promise<void> }) {
  const { floor, config } = state
  const [bookings, setBookings] = useState<OwnerBooking[] | null>(null)
  /** The site's clock less this computer's: a wrong clock here must not shorten anyone's visit. */
  const [ahead, setAhead] = useState(0)
  const [at, setAt] = useState(() => Date.now())
  const [area, setArea] = useState(floor.areas.find(({ id }) => floor.places.some((place) => place.area === id))?.id ?? '')
  const [picked, setPicked] = useState('')
  const [reload, setReload] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    let current = true
    const load = () => call<{ now: number; bookings: OwnerBooking[] }>('live').then((live) => {
      if (!current) return
      setAhead(live.now - Date.now())
      setBookings(live.bookings)
      setError('')
    }, (err) => { if (current) setError(messageOf(err)) })
    void load()
    const again = setInterval(() => { if (!document.hidden) void load() }, 15_000)
    return () => { current = false; clearInterval(again) }
  }, [call, reload])
  useEffect(() => {
    const tick = setInterval(() => setAt(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [])

  const here = floor.places.filter((place) => place.area === area)
  if (!floor.places.some(({ kind }) => kind === 'place')) return <EmptyState title="Your map is empty" body="Draw your tables, rooms or courts under Places first." />
  const now = at + ahead
  const rows = Math.max(...here.map(({ y, h }) => y + h), 5) + 1
  const place = here.find(({ id, kind }) => id === picked && kind === 'place')
  const refresh = async () => { setReload((count) => count + 1); await changed() }

  return (
    <>
      {error && <Alert tone="danger" title="The map is not up to date">{error}</Alert>}
      <AreaTabs areas={floor.areas} current={area} choose={(id) => { setArea(id); setPicked('') }} />
      <div className="split">
        <div style={{ display: 'grid', gap: 12 }}>
          <div className="roll">
            <div className="floor" style={{ aspectRatio: `${COLUMNS} / ${rows}` }}>
              {here.map((item) => {
                const style = { left: `${(item.x / COLUMNS) * 100}%`, top: `${(item.y / rows) * 100}%`, width: `calc(${(item.w / COLUMNS) * 100}% - 3px)`, height: `calc(${(item.h / rows) * 100}% - 3px)` }
                if (item.kind === 'mark') return <span key={item.id} className="tile" data-state="mark" data-round={item.round ? '' : undefined} style={style}>{item.name}</span>
                const status = statusOf(item, bookings ?? [], now, config.zone)
                return (
                  <button key={item.id} type="button" className="tile" data-state={status.state} data-round={item.round ? '' : undefined} style={style} aria-pressed={item.id === picked}
                    aria-label={`${item.name}, ${STATES[status.state][1]}`} onClick={() => setPicked(item.id === picked ? '' : item.id)}>
                    {item.name}{status.line && <small>{status.line}</small>}
                  </button>
                )
              })}
            </div>
          </div>
          <div className="legend">{Object.values(STATES).map(([color, words]) => <span key={words} style={{ '--dot': color } as React.CSSProperties}>{words}</span>)}</div>
        </div>
        <div className="side">
          {place
            ? <PlacePanel key={place.id} place={place} status={statusOf(place, bookings ?? [], now, config.zone)} now={now} state={state} call={call} refresh={refresh} />
            : <section className="card"><p>Click a place to see who is there, start a visit or add a booking.</p></section>}
        </div>
      </div>
    </>
  )
}

const LENGTHS = [30, 60, 90, 120, 180, 240, 300]

function PlacePanel({ place, status, now, state, call, refresh }: { place: Place; status: Status; now: number; state: BookingState; call: Call; refresh: () => Promise<void> }) {
  const { config: { zone, language } } = state
  const [adding, setAdding] = useState<'' | 'now' | 'later'>('')
  const { current, coming } = status
  const running = current?.visit === 'running'
  const left = current ? current.endAt * 60_000 - now : 0
  return (
    <section className="card" aria-label={place.name}>
      <div className="head"><h2>{place.name}</h2><span className="pill">{STATES[status.state][1]}</span></div>
      {current && (
        <>
          {running && <div className="clock" role="timer" data-late={left <= 0 ? '' : undefined}>{left > 0 ? timer(left) : `+${timer(-left)}`}</div>}
          <Facts booking={current} zone={zone} language={language} />
          <Actions booking={current} now={minuteOf(now)} call={call} done={refresh} primaryOnly />
        </>
      )}
      {adding ? (
        <AddForm now={now} place={place} begin={adding === 'now'} state={state} call={call} close={() => setAdding('')} done={refresh} />
      ) : (
        <div className="bar">
          {!running && place.by === 'time' && <Button variant={current ? 'secondary' : 'primary'} size="sm" onClick={() => setAdding('now')}>Start now</Button>}
          <Button variant="secondary" size="sm" onClick={() => setAdding('later')}>Add a booking</Button>
        </div>
      )}
      {coming.length > 0 && (
        <div className="part">
          <h3>Coming</h3>
          <ul className="entries">
            {coming.slice(0, 6).map((booking) => <li key={booking.ref}><span><b>{booking.name || 'No name'}</b><small>{period(booking.startAt, booking.endAt, zone, language)}{booking.status === 'waiting' ? ', being paid' : ''}</small></span></li>)}
          </ul>
        </div>
      )}
    </section>
  )
}

function Facts({ booking, zone, language }: { booking: OwnerBooking; zone: number; language: 'id' | 'en' }) {
  const rest = booking.total - booking.paid
  const facts: [string, string][] = [
    ['Name', booking.name], ['When', period(booking.startAt, booking.endAt, zone, language)], ['People', booking.people ? String(booking.people) : ''], ['Phone', booking.phone], ['Note', booking.note],
    ['Price', booking.total ? rupiah(booking.total) : ''], ['Paid online', booking.paid ? rupiah(booking.paid) : ''], ['Still to pay', booking.paid && rest > 0 ? rupiah(rest) : ''],
  ]
  return <dl className="facts">{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

/** A visit that starts now, or a booking someone made by phone. */
function AddForm({ place, begin, now, state, call, close, done }: { place: Place; begin: boolean; now: number; state: BookingState; call: Call; close: () => void; done: () => Promise<void> }) {
  const { zone, checkIn, checkOut, language } = state.config
  const byNight = place.by === 'night'
  const [draft, setDraft] = useState({ name: '', phone: '', email: '', note: '', people: '', day: dayOf(minuteOf(now), zone), time: '19:00', minutes: String(place.by === 'time' ? place.min : 60), until: dayOf(minuteOf(now) + 1440, zone) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (part: Partial<typeof draft>) => setDraft({ ...draft, ...part })
  async function save() {
    setBusy(true)
    setError('')
    const start = dayStart(draft.day, zone) + (byNight ? checkIn : toMinutes(draft.time))
    const end = byNight ? dayStart(draft.until, zone) + checkOut : start + Number(draft.minutes)
    try {
      await call('bookings/add', { place: place.id, begin, minutes: Number(draft.minutes), start, end, name: draft.name, phone: draft.phone, email: draft.email, note: draft.note, people: Number(draft.people) || 0 })
      await done()
      close()
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }
  const lengths = [...new Set([...LENGTHS, place.min, place.max])].filter((length) => length <= 1440).sort((a, b) => a - b)
  return (
    <div className="form">
      <h3>{begin ? 'Start a visit now' : 'Add a booking'}</h3>
      {!begin && <Field label={byNight ? 'Check-in' : 'Day'} type="date" min={dayOf(minuteOf(now), zone)} value={draft.day} onChange={(day) => set({ day })} />}
      {!begin && byNight && <Field label="Check-out" type="date" min={draft.day} value={draft.until} onChange={(until) => set({ until })} />}
      {!byNight && (
        <div className={begin ? undefined : 'pair'}>
          {!begin && <Field label="Start" type="time" value={draft.time} onChange={(time) => set({ time })} />}
          <Select label="How long" value={draft.minutes} onChange={(minutes) => set({ minutes })} options={lengths.map((length) => ({ value: String(length), label: duration(length, 'en') }))} />
        </div>
      )}
      <Input label="Name (optional)" value={draft.name} onChange={(name) => set({ name })} />
      {!begin && (
        <>
          <div className="pair">
            <Input label="Phone (optional)" value={draft.phone} onChange={(phone) => set({ phone })} />
            <Input label="People (optional)" type="number" value={draft.people} onChange={(people) => set({ people })} />
          </div>
          <Input label="Email (optional)" type="email" value={draft.email} onChange={(email) => set({ email })} description={`They get a confirmation${language === 'id' ? ' in Indonesian' : ''}.`} />
          <Input label="Note (optional)" value={draft.note} onChange={(note) => set({ note })} />
        </>
      )}
      {error && <Alert tone="danger" title="Not saved">{error}</Alert>}
      <div className="bar">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void save()}>{begin ? 'Start the timer' : 'Save the booking'}</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={close}>Back</Button>
      </div>
    </div>
  )
}
