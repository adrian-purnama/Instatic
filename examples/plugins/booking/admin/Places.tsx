/**
 * The map editor. Places are dragged to where they stand, on a sheet of
 * squares, and everything about one is set beside it. The whole map is saved
 * at once, so a half-made change never reaches visitors.
 */
import { Alert, Button, Checkbox, Input, Select, Switch } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useRef, useState } from 'react'
import { duration, rupiah } from '../shared/format'
import { COLUMNS, NEW_PLACE, NIGHT_RULES, ROWS, TIME_RULES, type Floor, type Place } from '../shared/places'
import { dueOf } from '../shared/rules'
import { messageOf, type BookingState, type Call } from './api'
import { AreaTabs } from './parts'

const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12)
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
/** "Table 4" becomes "Table 5", so a row of tables is a few clicks. */
function nextName(name: string, taken: string[]): string {
  const [, word, number] = /^(.*?)(\d+)$/.exec(name) ?? [undefined, `${name} `, '1']
  for (let count = Number(number) + 1; ; count++) if (!taken.includes(`${word}${count}`)) return `${word}${count}`
}
const touch = (a: Place, b: Place) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
/** The first empty spot, looking from a place to the right and down. */
function freeSpot(size: Pick<Place, 'w' | 'h'>, here: Place[], from = { x: 1, y: 1 }): { x: number; y: number } {
  for (let step = 0; step < COLUMNS * ROWS; step++) {
    const at = from.y * COLUMNS + from.x + step
    const spot = { x: at % COLUMNS, y: Math.floor(at / COLUMNS) % ROWS }
    if (spot.x + size.w > COLUMNS || spot.y + size.h > ROWS) continue
    if (!here.some((place) => touch({ ...place, ...spot, ...size }, { ...place, x: place.x - 0.5, w: place.w + 1, y: place.y - 0.5, h: place.h + 1 }))) return spot
  }
  return { x: 0, y: 0 }
}

export function Places({ state, call, refresh, setUnsaved }: { state: BookingState; call: Call; refresh: () => Promise<void>; setUnsaved: (unsaved: boolean) => void }) {
  const [saved, setSaved] = useState(state.floor)
  const [floor, setFloor] = useState(state.floor)
  const [area, setArea] = useState(state.floor.areas[0]?.id ?? '')
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const changed = floor !== saved && JSON.stringify(floor) !== JSON.stringify(saved)
  useEffect(() => setUnsaved(changed), [changed, setUnsaved])

  const here = floor.places.filter((place) => place.area === area)
  const place = here.find(({ id }) => id === picked)
  const change = (next: Partial<Floor>) => { setFloor((now) => ({ ...now, ...next })); setDone('') }
  const setPlace = (id: string, part: Partial<Place>) => { setFloor((now) => ({ ...now, places: now.places.map((item) => (item.id === id ? { ...item, ...part } : item)) })); setDone('') }

  function addArea() {
    const id = newId()
    change({ areas: [...floor.areas, { id, name: floor.areas.length === 0 ? 'Main' : `Area ${floor.areas.length + 1}` }] })
    setArea(id)
    setPicked('')
  }
  function add(kind: Place['kind']) {
    const id = newId()
    // The first place makes the first area by itself.
    const areas = floor.areas.length ? floor.areas : [{ id: newId(), name: 'Main' }]
    const home = floor.areas.length ? area : areas[0]!.id
    const last = [...here].reverse().find((item) => item.kind === kind)
    const size = kind === 'mark' ? { w: 4, h: 2 } : { w: last?.w ?? 3, h: last?.h ?? 3 }
    const names = floor.places.map(({ name }) => name)
    const fresh: Place = kind === 'mark' ? { ...NEW_PLACE, kind, name: 'Door', ...size } as Place
      // Like the one before it: ten tables rarely differ.
      : last ? { ...last, name: nextName(last.name, names) } : { ...NEW_PLACE, name: names.includes('Table 1') ? nextName('Table 1', names) : 'Table 1' } as Place
    change({ areas, places: [...floor.places, { ...fresh, id, area: home, ...freeSpot(size, here, last) }] })
    setArea(home)
    setPicked(id)
  }
  function duplicate(from: Place) {
    const id = newId()
    change({ places: [...floor.places, { ...from, id, name: nextName(from.name, floor.places.map(({ name }) => name)), ...freeSpot(from, here, from) }] })
    setPicked(id)
  }
  const remove = (id: string) => { change({ places: floor.places.filter((item) => item.id !== id) }); setPicked('') }
  function removeArea() {
    if (here.length > 0 && !confirm(`Remove this area and the ${here.length} things in it?`)) return
    const areas = floor.areas.filter(({ id }) => id !== area)
    change({ areas, places: floor.places.filter((item) => item.area !== area) })
    setArea(areas[0]?.id ?? '')
    setPicked('')
  }
  /** Everything but its name, words and spot on the map. */
  function copyToArea({ on, by, seats, price, per, min, max, step, gap, payment, down, approve }: Place) {
    const rules = { on, by, seats, price, per, min, max, step, gap, payment, down, approve }
    change({ places: floor.places.map((item) => (item.area === area && item.kind === 'place' ? { ...item, ...rules } : item)) })
    setDone(`All places in this area now have these choices. Save to use them.`)
  }

  async function save() {
    setBusy(true)
    setError('')
    try {
      const { revision } = await call<{ revision: number }>('floor', { floor })
      const next = { ...floor, revision }
      setSaved(next)
      setFloor(next)
      setDone('Saved. Visitors see it at once.')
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
      {done && <Alert tone="success">{done}</Alert>}
      <AreaTabs areas={floor.areas} current={area} choose={(id) => { setArea(id); setPicked('') }}>
        <Button variant="ghost" size="sm" onClick={addArea}>Add an area</Button>
      </AreaTabs>
      <div className="split">
        <div style={{ display: 'grid', gap: 12 }}>
          <div className="bar">
            <Button variant="primary" size="sm" onClick={() => add('place')}>Add a place</Button>
            <Button variant="secondary" size="sm" onClick={() => add('mark')}>Add a sign</Button>
            <span className="note">Drag to move, pull the corner to resize. Arrow keys work too.</span>
          </div>
          <Sheet places={here} picked={picked} pick={setPicked} move={setPlace} />
        </div>
        <div className="side">
          {place ? (
            <PlaceForm key={place.id} place={place} set={(part) => setPlace(place.id, part)} duplicate={() => duplicate(place)} remove={() => remove(place.id)} copyToArea={here.filter(({ kind }) => kind === 'place').length > 1 ? () => copyToArea(place) : null} />
          ) : area ? (
            <section className="card">
              <h2>This area</h2>
              <Input label="Name" value={floor.areas.find(({ id }) => id === area)?.name ?? ''} placeholder="Indoor, terrace, second floor…" onChange={(name) => change({ areas: floor.areas.map((item) => (item.id === area ? { ...item, name } : item)) })} />
              <p>{here.length === 0 ? 'Add your first place, then click it to say how it is booked.' : 'Click a place to say how it is booked.'}</p>
              <div className="bar"><Button variant="ghost" size="sm" onClick={removeArea}>Remove this area</Button></div>
            </section>
          ) : (
            <section className="card"><h2>Draw your place</h2><p>Add your first table, room or court. A place is anything one visitor can have for themselves.</p></section>
          )}
        </div>
      </div>
      {changed && (
        <footer>
          <span>Unsaved changes</span>
          <Button variant="ghost" disabled={busy} onClick={() => { setFloor(saved); setPicked(''); setError(''); if (!saved.areas.some(({ id }) => id === area)) setArea(saved.areas[0]?.id ?? '') }}>Undo</Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>Save the map</Button>
        </footer>
      )}
    </>
  )
}

interface Drag { id: string; mode: 'move' | 'size'; fromX: number; fromY: number; start: Place }

function Sheet({ places, picked, pick, move }: { places: Place[]; picked: string; pick: (id: string) => void; move: (id: string, part: Partial<Place>) => void }) {
  const sheet = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  function begin(event: React.PointerEvent, place: Place, mode: Drag['mode']) {
    if (event.button !== 0) return
    event.stopPropagation()
    sheet.current?.setPointerCapture(event.pointerId)
    drag.current = { id: place.id, mode, fromX: event.clientX, fromY: event.clientY, start: place }
    pick(place.id)
  }
  function follow(event: React.PointerEvent) {
    const now = drag.current
    const size = sheet.current?.getBoundingClientRect()
    if (!now || !size) return
    const { start } = now
    const dx = Math.round(((event.clientX - now.fromX) / size.width) * COLUMNS)
    const dy = Math.round(((event.clientY - now.fromY) / size.height) * ROWS)
    move(now.id, now.mode === 'move'
      ? { x: clamp(start.x + dx, 0, COLUMNS - start.w), y: clamp(start.y + dy, 0, ROWS - start.h) }
      : { w: clamp(start.w + dx, 1, COLUMNS - start.x), h: clamp(start.h + dy, 1, ROWS - start.y) })
  }
  /** Arrow keys move, with Shift they resize. */
  function press(event: React.KeyboardEvent, place: Place) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!step) return
    event.preventDefault()
    const [dx, dy] = step as [number, number]
    move(place.id, event.shiftKey
      ? { w: clamp(place.w + dx, 1, COLUMNS - place.x), h: clamp(place.h + dy, 1, ROWS - place.y) }
      : { x: clamp(place.x + dx, 0, COLUMNS - place.w), y: clamp(place.y + dy, 0, ROWS - place.h) })
  }

  return (
    <div
      ref={sheet} className="floor grid" style={{ aspectRatio: `${COLUMNS} / ${ROWS}`, backgroundSize: `calc(100% / ${COLUMNS}) calc(100% / ${ROWS})` }}
      onPointerDown={() => pick('')} onPointerMove={follow} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
    >
      {places.map((place) => (
        <button
          key={place.id} type="button" className="tile" data-state={place.kind === 'mark' ? 'mark' : place.on ? 'free' : 'off'} data-round={place.round ? '' : undefined} aria-pressed={place.id === picked}
          style={{ left: `${(place.x / COLUMNS) * 100}%`, top: `${(place.y / ROWS) * 100}%`, width: `${(place.w / COLUMNS) * 100}%`, height: `${(place.h / ROWS) * 100}%` }}
          onPointerDown={(event) => begin(event, place, 'move')} onFocus={() => pick(place.id)} onKeyDown={(event) => press(event, place)}
        >
          {place.name || 'No name'}
          {place.id === picked && <span className="corner" aria-hidden="true" onPointerDown={(event) => begin(event, place, 'size')} />}
        </button>
      ))}
    </div>
  )
}

const number = (value: number) => (value ? String(value) : '')
const LENGTHS = [15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480, 600, 720, 1440]

function PlaceForm({ place, set, duplicate, remove, copyToArea }: {
  place: Place; set: (part: Partial<Place>) => void; duplicate: () => void; remove: () => void; copyToArea: (() => void) | null
}) {
  const { kind, by, price, per, payment, down, min, max, step, gap } = place
  const lengths = (value: number) => [...new Set([...LENGTHS, value])].sort((a, b) => a - b).map((length) => ({ value: String(length), label: duration(length, 'en') }))
  const buttons = (
    <div className="bar">
      <Button variant="secondary" size="sm" onClick={duplicate}>Duplicate</Button>
      <Button variant="ghost" size="sm" onClick={remove}>Remove</Button>
    </div>
  )
  if (kind === 'mark') {
    return (
      <section className="card" aria-label="Sign">
        <h2>Sign</h2>
        <Input label="What it says" value={place.name} placeholder="Door, bar, stage, window…" onChange={(name) => set({ name })} />
        <p>Only drawn on the map, to help people find their way.</p>
        {buttons}
      </section>
    )
  }
  // An example with the shortest booking, so the owner sees what a visitor will pay.
  const least = by === 'night' || per === 'booking' ? price * (by === 'night' ? min : 1) : Math.round((price * min) / 60)
  const due = dueOf(place, least)
  return (
    <section className="card" aria-label="Place">
      <Input label="Name" value={place.name} placeholder="Table 4, Court 2, Garden room…" onChange={(name) => set({ name })} />
      <Input label="One line about it (optional)" value={place.about} placeholder="By the window, with a sea view" onChange={(about) => set({ about })} />
      <div className="pair">
        <Input label="Most people" type="number" value={number(place.seats)} placeholder="Do not ask" onChange={(seats) => set({ seats: Number(seats) || 0 })} />
        <Select label="Shape" value={place.round ? 'round' : 'square'} onChange={(shape) => set({ round: shape === 'round' })} options={[{ value: 'square', label: 'Square' }, { value: 'round', label: 'Round' }]} />
      </div>
      <Switch label="Visitors can book it" checked={place.on} onChange={(on) => set({ on })} />

      <div className="part">
        <Select label="Booked" value={by} onChange={(next) => set(next === 'night' ? NIGHT_RULES : TIME_RULES)} options={[{ value: 'time', label: 'By time' }, { value: 'night', label: 'By night' }]} />
        {by === 'time' ? (
          <>
            <div className="pair">
              <Select label="Shortest" value={String(min)} options={lengths(min)} onChange={(value) => set({ min: Number(value), max: Math.max(max, Number(value)) })} />
              <Select label="Longest" value={String(max)} options={lengths(max)} onChange={(value) => set({ max: Number(value), min: Math.min(min, Number(value)) })} />
            </div>
            <div className="pair">
              <Select label="Start every" value={String(step)} options={[15, 30, 60, ...([15, 30, 60].includes(step) ? [] : [step])].map((length) => ({ value: String(length), label: duration(length, 'en') }))} onChange={(value) => set({ step: Number(value) })} />
              <Input label="Clean-up after" type="number" unit="min" value={number(gap)} placeholder="0" onChange={(value) => set({ gap: Number(value) || 0 })} />
            </div>
          </>
        ) : (
          <div className="pair">
            <Input label="Fewest nights" type="number" value={number(min)} onChange={(value) => set({ min: Number(value) || 0 })} />
            <Input label="Most nights" type="number" value={number(max)} onChange={(value) => set({ max: Number(value) || 0 })} />
          </div>
        )}
      </div>

      <div className="part">
        <div className={by === 'time' ? 'pair' : undefined}>
          <Input label={by === 'night' ? 'Price per night' : 'Price'} type="number" prefix="Rp" value={number(price)} placeholder="None" onChange={(value) => set({ price: Number(value) || 0 })} />
          {by === 'time' && <Select label="Charged" value={per} onChange={(next) => set({ per: next })} options={[{ value: 'hour', label: 'Per hour' }, { value: 'booking', label: 'Per booking' }]} />}
        </div>
        <Select
          label="Paid when booking" value={payment} onChange={(next) => set({ payment: next, ...(next === 'none' ? {} : { approve: false }) })}
          options={[{ value: 'none', label: 'Nothing' }, { value: 'down', label: 'A down payment' }, { value: 'full', label: 'The full price' }]}
        />
        {payment === 'down' && (
          <div className="pair">
            <Select label="Down payment" value={down.kind} onChange={(next) => set({ down: { kind: next, value: next === 'percent' ? 50 : 50_000 } })} options={[{ value: 'amount', label: 'Fixed amount' }, { value: 'percent', label: 'Part of the price' }]} />
            <Input label={down.kind === 'percent' ? 'Percent' : 'Amount'} type="number" {...(down.kind === 'percent' ? { unit: '%' } : { prefix: 'Rp' })} value={number(down.value)} onChange={(value) => set({ down: { ...down, value: Number(value) || 0 } })} />
          </div>
        )}
        {payment !== 'none' && due > 0 && <p>{by === 'time' ? duration(min, 'en') : `${min} night${min === 1 ? '' : 's'}`}: {rupiah(due)} now{least > due ? `, ${rupiah(least - due)} on arrival` : ''}.</p>}
        {payment === 'none' && <Checkbox label="I say yes to each booking first" checked={place.approve} onChange={(approve) => set({ approve })} />}
      </div>
      <div className="part">
        {buttons}
        {copyToArea && <Button variant="ghost" size="sm" onClick={copyToArea}>Use these choices for the whole area</Button>}
      </div>
    </section>
  )
}
