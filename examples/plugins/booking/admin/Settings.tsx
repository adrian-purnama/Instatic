import { Alert, Button, Checkbox, Input, Select, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useRef, useState } from 'react'
import { ZONES, type Asked, type BookingConfig } from '../shared/config'
import { DAY } from '../shared/rules'
import { messageOf, type BookingState, type Call } from './api'
import { Field, toMinutes, toTime } from './parts'

type PageKey = keyof BookingConfig['pages']
const PAGES: [PageKey, string, string][] = [
  ['book', 'Page to book on', 'Has the map.'],
  ['booking', 'Page of one booking', 'Where visitors land after booking, and from their email.'],
  ['login', 'Sign-in page', 'Only needed when guests cannot book.'],
]
/** Monday first, as people here read a week. The numbers count from Sunday. */
const DAYS: [number, string][] = [[1, 'Monday'], [2, 'Tuesday'], [3, 'Wednesday'], [4, 'Thursday'], [5, 'Friday'], [6, 'Saturday'], [0, 'Sunday']]

/** The site's own pages, to pick from. Empty when this person may not list them: then the address is typed. */
async function listPages(): Promise<string[]> {
  const response = await fetch('/admin/api/cms/data/tables/pages/rows', { headers: { accept: 'application/json' } })
  if (!response.ok) return []
  const { rows } = (await response.json()) as { rows?: { slug?: string; cells?: { slug?: unknown; templateEnabled?: unknown } }[] }
  return (rows ?? []).filter((row) => row.cells?.templateEnabled !== true).map((row) => String(row.cells?.slug ?? row.slug ?? '')).filter(Boolean)
    .map((slug) => (slug === 'index' ? '/' : `/${slug.replace(/^\/+/, '')}`)).sort()
}

export function Settings({ state, call, refresh, setUnsaved }: { state: BookingState; call: Call; refresh: () => Promise<void>; setUnsaved: (unsaved: boolean) => void }) {
  const [config, setConfig] = useState(state.config)
  const [saved, setSaved] = useState(state.config)
  const [lists, setLists] = useState({ closedDays: state.config.closedDays.join('\n'), testers: state.config.testers.join('\n') })
  const [pages, setPages] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    listPages().then(setPages, () => undefined)
  }, [])

  const split = (text: string) => text.split(/[\s,;]+/).filter(Boolean)
  const next: BookingConfig = { ...config, closedDays: split(lists.closedDays), testers: split(lists.testers) }
  const changed = JSON.stringify(next) !== JSON.stringify(saved)
  useEffect(() => setUnsaved(changed), [changed, setUnsaved])
  const set = (part: Partial<BookingConfig>) => setConfig({ ...config, ...part })
  const setDay = (day: number, opening: BookingConfig['hours'][number]) => set({ hours: config.hours.map((item, index) => (index === day ? opening : item)) })

  const places = state.floor.places.filter(({ kind }) => kind === 'place')
  const paid = places.some(({ payment }) => payment !== 'none')
  const nights = places.some(({ by }) => by === 'night')
  const times = nights ? places.some(({ by }) => by === 'time') : true

  async function save() {
    setBusy(true)
    setError('')
    setDone(false)
    try {
      await call('config', { config: next })
      setSaved(next)
      setConfig(next)
      setDone(true)
      await refresh()
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {error && <Alert tone="danger" title="Not saved">{error}</Alert>}
      {done && !changed && <Alert tone="success">Saved. It applies at once.</Alert>}

      <section className="card">
        <h2>{times ? 'Opening hours' : 'Check-in and check-out'}</h2>
        {times && (
          <div className="days">
            {DAYS.map(([day, name]) => {
              const opening = config.hours[day] ?? null
              const change = (open: number, close: number) => setDay(day, { open, close: close > open ? close : close + DAY })
              return (
                <div className="day" key={day}>
                  <Checkbox label={name} checked={opening !== null} onChange={(on) => setDay(day, on ? { open: 540, close: 1260 } : null)} />
                  {opening ? (
                    <>
                      <Field type="time" value={toTime(opening.open)} onChange={(time) => change(toMinutes(time), opening.close % DAY)} />
                      <span>to</span>
                      <Field type="time" value={toTime(opening.close)} onChange={(time) => change(opening.open, toMinutes(time))} />
                      <small>{opening.close > DAY ? 'the next day' : opening.close === DAY ? 'midnight' : ''}</small>
                    </>
                  ) : <small>Closed</small>}
                </div>
              )
            })}
          </div>
        )}
        {nights && (
          <div className="two">
            <Field label="Check-in from" type="time" value={toTime(config.checkIn)} onChange={(time) => set({ checkIn: toMinutes(time) })} />
            <Field label="Check-out until" type="time" value={toTime(config.checkOut)} onChange={(time) => set({ checkOut: toMinutes(time) })} />
          </div>
        )}
        <div className="two">
          <Textarea label="Closed days" rows={2} value={lists.closedDays} placeholder="2027-01-01" onChange={(closedDays) => setLists({ ...lists, closedDays })} description="One per line." />
          <Select label="Time zone" value={String(config.zone)} options={ZONES.map(({ hours, name }) => ({ value: String(hours), label: name }))} onChange={(zone) => set({ zone: Number(zone) })} />
        </div>
      </section>

      <section className="card">
        <h2>Booking</h2>
        <Checkbox label="Visitors can book without an account" checked={config.guests} onChange={(guests) => set({ guests })} />
        <div className="two">
          <Input label="Book at least" type="number" unit="minutes before" value={String(config.notice)} onChange={(notice) => set({ notice: Number(notice) || 0 })} />
          <Input label="Book at most" type="number" unit="days ahead" value={String(config.ahead)} onChange={(ahead) => set({ ahead: Number(ahead) || 0 })} />
          <Select<Asked> label="Phone number" value={config.phone} onChange={(phone) => set({ phone })} options={[{ value: 'required', label: 'Must be filled in' }, { value: 'optional', label: 'May be left empty' }, { value: 'no', label: 'Do not ask' }]} />
          <Select label="Visitors can cancel" value={config.cancelHours === null ? '' : String(config.cancelHours)} onChange={(hours) => set({ cancelHours: hours === '' ? null : Number(hours) })}
            options={[{ value: '', label: 'No, only I can' }, ...[...new Set([0, 1, 3, 6, 12, 24, 48, 72, ...(config.cancelHours === null ? [] : [config.cancelHours])])].sort((a, b) => a - b).map((hours) => ({ value: String(hours), label: hours === 0 ? 'Until it begins' : `Until ${hours} hour${hours === 1 ? '' : 's'} before` }))]}
            description="A payment is not returned by itself." />
        </div>
        <Checkbox label="Visitors can leave a note" checked={config.note} onChange={(note) => set({ note })} />
      </section>

      <section className="card">
        <h2>Pages</h2>
        <div className="two">
          {PAGES.map(([key, label, description]) => {
            const value = config.pages[key]
            const change = (path: string) => set({ pages: { ...config.pages, [key]: path } })
            return pages.length > 0
              ? <Select key={key} label={label} description={description} value={value} onChange={change} options={[{ value: '', label: 'Choose a page' }, ...[...new Set([...pages, ...(value ? [value] : [])])].map((path) => ({ value: path, label: path }))]} />
              : <Input key={key} label={label} description={description} value={value} placeholder="/page" onChange={change} />
          })}
        </div>
        <p>Put <code>{'<div data-booking></div>'}</code> on the first page and <code>{'<div data-booking-view></div>'}</code> on the second. Then publish.</p>
      </section>

      <section className="card">
        <h2>Payments</h2>
        {!paid ? <p>None of your places asks for a payment, so you need nothing here. You choose it per place, under Places.</p> : (
          <>
            <p>
              Visitors pay into your own Midtrans account. Payments are now in <b>{state.mode === 'live' ? 'live mode: real money' : 'test mode: no real money'}</b>.{' '}
              {state.hasKey ? 'A Server Key is saved.' : 'No Server Key is saved yet.'} {state.popup && 'They pay in a window on your own page.'}
            </p>
            <p>The mode and the keys are in <a className="link" href="/admin/plugins">Plugins</a>, under OurSolution Booking, Settings.</p>
            <div className="two">
              <Input label="Time to pay" type="number" unit="minutes" value={String(config.expiryMinutes)} onChange={(value) => set({ expiryMinutes: Number(value) || 0 })} description="The place is held this long, from 15 minutes." />
              {state.mode === 'test' && <Textarea label="Who can make test payments" rows={2} value={lists.testers} onChange={(testers) => setLists({ ...lists, testers })} placeholder="you@example.com" description="Email addresses, one per line." />}
            </div>
          </>
        )}
      </section>

      <section className="card">
        <h2>Emails</h2>
        <div className="two">
          <Input label="Tell me about new bookings at" value={config.noticeAddress} placeholder="you@example.com" onChange={(noticeAddress) => set({ noticeAddress })} />
          <Select label="Remind visitors" value={String(config.reminderHours)} onChange={(hours) => set({ reminderHours: Number(hours) })}
            options={[...new Set([0, 1, 3, 6, 12, 24, 48, config.reminderHours])].sort((a, b) => a - b).map((hours) => ({ value: String(hours), label: hours === 0 ? 'No' : `${hours} hour${hours === 1 ? '' : 's'} before` }))} />
        </div>
        <p>The wording is under Email, Templates.</p>
      </section>

      <section className="card">
        <h2>Language and texts</h2>
        <div className="two">
          <Select label="Language for visitors" value={config.language} options={[{ value: 'id', label: 'Indonesian' }, { value: 'en', label: 'English' }]} onChange={(language) => set({ language })} />
          <Input label="Member field with the name" value={config.nameField} onChange={(nameField) => set({ nameField })} description="Fills in the name of who is signed in." />
        </div>
        <details className="texts">
          <summary>Change single texts</summary>
          <div className="two">
            {state.texts.map(({ key, label, standard }) => (
              <Input key={key} label={label} value={config.texts[key] ?? ''} placeholder={config.language === state.config.language ? standard : ''} onChange={(text) => set({ texts: { ...config.texts, [key]: text } })} />
            ))}
          </div>
        </details>
      </section>

      {changed && (
        <footer>
          <span>Unsaved changes</span>
          <Button variant="ghost" disabled={busy} onClick={() => { setConfig(saved); setLists({ closedDays: saved.closedDays.join('\n'), testers: saved.testers.join('\n') }); setError('') }}>Undo</Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>Save</Button>
        </footer>
      )}
    </>
  )
}
