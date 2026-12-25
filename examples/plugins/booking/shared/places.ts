/** The owner's floor: areas with places on them, and how each place is booked. */
import { cleanText as clean } from './clean'

/** An area is a sheet of squares. Its width is fixed, so a place is as wide on every screen. */
export const COLUMNS = 24
export const ROWS = 16
export const MOST_PLACES = 300
const MOST_AREAS = 20

export interface Area { id: string; name: string }
export interface Place {
  id: string
  area: string
  /** A `mark` is only drawn, to find your way: a door, the bar, a stage. */
  kind: 'place' | 'mark'
  name: string
  /** One line for visitors. */
  about: string
  /** In squares, from the top left. */
  x: number
  y: number
  w: number
  h: number
  round: boolean
  /** Visitors can book it. The owner can always fill it. */
  on: boolean
  by: 'time' | 'night'
  /** The most people. 0: nobody is asked how many come. */
  seats: number
  /** Whole rupiah: per night, or per hour or booking. 0: no price is shown. */
  price: number
  per: 'hour' | 'booking'
  /** The shortest and longest booking: minutes by time, nights by night. */
  min: number
  max: number
  /** Minutes between one possible start and the next, and between lengths. */
  step: number
  /** Minutes kept free afterwards, to clean up. */
  gap: number
  /** What is paid when booking. */
  payment: 'none' | 'down' | 'full'
  down: { kind: 'amount' | 'percent'; value: number }
  /** The owner says yes first. Only without a payment. */
  approve: boolean
}
export interface Floor {
  /** Goes up with every save, so two open screens cannot undo each other. */
  revision: number
  areas: Area[]
  places: Place[]
}

export const EMPTY_FLOOR: Floor = { revision: 0, areas: [], places: [] }
export const TIME_RULES = { by: 'time', min: 60, max: 180, step: 30 } as const
export const NIGHT_RULES = { by: 'night', min: 1, max: 14, step: 30 } as const
export const NEW_PLACE: Omit<Place, 'id' | 'area'> = {
  kind: 'place', name: '', about: '', x: 1, y: 1, w: 3, h: 3, round: false, on: true, ...TIME_RULES, seats: 0, price: 0, per: 'hour',
  gap: 0, payment: 'none', down: { kind: 'amount', value: 0 }, approve: false,
}

type Json = Record<string, unknown>
const objectOf = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.map(objectOf) : [])
function whole(value: unknown, low: number, high: number, usual: number): number {
  const number = Math.round(Number(value ?? usual))
  return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : usual
}
const idOf = (value: unknown) => (typeof value === 'string' && /^[\w-]{1,40}$/.test(value) ? value : '')

function readPlace(from: Json): Place {
  const by = from.by === 'night' ? 'night' : 'time'
  const down = objectOf(from.down)
  const w = whole(from.w, 1, COLUMNS, 3)
  const h = whole(from.h, 1, ROWS, 3)
  const most = by === 'night' ? 60 : 1440
  return {
    id: idOf(from.id), area: idOf(from.area), kind: from.kind === 'mark' ? 'mark' : 'place',
    name: clean(from.name, 60), about: clean(from.about, 200),
    x: whole(from.x, 0, COLUMNS - w, 0), y: whole(from.y, 0, ROWS - h, 0), w, h, round: from.round === true,
    on: from.on !== false, by, seats: whole(from.seats, 0, 1000, 0), price: whole(from.price, 0, 999_999_999, 0),
    per: from.per === 'booking' ? 'booking' : 'hour',
    min: whole(from.min, 1, most, by === 'night' ? 1 : 60), max: whole(from.max, 1, most, by === 'night' ? 14 : 180),
    step: whole(from.step, 5, 720, 30), gap: whole(from.gap, 0, 720, 0),
    payment: from.payment === 'down' || from.payment === 'full' ? from.payment : 'none',
    down: { kind: down.kind === 'percent' ? 'percent' : 'amount', value: whole(down.value, 0, 999_999_999, 0) },
    approve: from.approve === true && from.payment !== 'down' && from.payment !== 'full',
  }
}

export function readFloor(input: unknown): Floor {
  const from = objectOf(input)
  return {
    revision: whole(from.revision, 0, Number.MAX_SAFE_INTEGER, 0),
    areas: listOf(from.areas).slice(0, MOST_AREAS).map((area) => ({ id: idOf(area.id), name: clean(area.name, 60) })),
    places: listOf(from.places).slice(0, MOST_PLACES + 1).map(readPlace),
  }
}

/** What the owner must correct before the floor can be saved. Null when it is fine. */
export function floorProblem({ areas, places }: Floor): string | null {
  const ids = [...areas, ...places].map(({ id }) => id)
  if (ids.includes('') || new Set(ids).size !== ids.length) return 'Something on the map has no id of its own. Reload the page and try again.'
  if (areas.some(({ name }) => !name)) return 'Give every area a name.'
  if (places.length > MOST_PLACES) return `The map can hold ${MOST_PLACES} places.`
  for (const place of places) {
    const { name, by, min, max, step, price, payment, down } = place
    if (!areas.some(({ id }) => id === place.area)) return `"${name}" is not in an area.`
    if (!name) return place.kind === 'mark' ? 'Give every sign on the map a name.' : 'Give every place a name.'
    if (place.kind === 'mark') continue
    if (max < min) return `${name}: the longest booking is shorter than the shortest.`
    if (by === 'time' && (max - min) % step !== 0) return `${name}: from the shortest to the longest booking must fit in steps of ${step} minutes.`
    if (payment !== 'none' && price === 0 && !(payment === 'down' && down.kind === 'amount')) return `${name}: enter a price first, or ask for a down payment of a fixed amount.`
    if (payment === 'full' && price < 1000) return `${name}: Midtrans takes payments from Rp1.000.`
    if (payment === 'down' && down.kind === 'amount' && down.value < 1000) return `${name}: the down payment must be at least Rp1.000.`
    if (payment === 'down' && down.kind === 'percent' && (down.value < 1 || down.value > 99)) return `${name}: the down payment must be from 1 to 99 percent.`
  }
  return null
}
