/**
 * Booking on the published site. The page is marked with `data-booking-*`
 * attributes and this script fills them in; an empty box gets the standard
 * pieces first. The attributes are listed in the plugin's README.
 *
 * Nothing here decides anything: the page works out what is free and what it
 * costs to show it, and the server does the same again when someone books.
 */
import { clockAt, duration, period, rupiah, timer } from '../shared/format'
import { BOOK_MARKUP, MINE_MARKUP, VIEW_MARKUP } from '../shared/markup'
import { COLUMNS, type Area, type Place } from '../shared/places'
import { addDays, dayOf, dueOf, lengthsOf, nightsPeriod, overlaps, periodProblem, priceOf, startsOn, type Calendar } from '../shared/rules'
import type { Language, TextKey } from '../shared/texts'

interface Info {
  open: boolean
  test: boolean
  /** Midtrans' public key. Empty: visitors pay on the Midtrans page. */
  clientKey: string
  signedIn: boolean
  guests: boolean
  language: Language
  now: number
  calendar: Calendar
  phone: 'no' | 'optional' | 'required'
  note: boolean
  pages: { book: string; booking: string; login: string }
  texts: Record<TextKey, string>
  areas: Area[]
  places: Place[]
  me: { name: string; email: string } | null
}
interface BookingInfo {
  ref: string; status: 'waiting' | 'asked' | 'confirmed' | 'declined' | 'expired' | 'cancelled' | 'refunded' | 'attention'; placeId: string; place: string; area: string
  start: number; end: number; when: string; people: number; name: string; total: number; due: number; paid: number; rest: number
  visit: '' | 'running' | 'ended' | 'noshow'; message: string; payUrl: string; payToken: string; holdUntil: string; canCancel: boolean
}
interface Known { ref: string; key: string }
type Busy = Record<string, [number, number][]>
/** The part of Midtrans' script this uses: https://docs.midtrans.com/reference/snap-js */
interface Snap { pay: (token: string, options: { language: Language; onSuccess: () => void; onPending: () => void; onError: () => void; onClose: () => void }) => void }

const API = '/_instatic/plugins/oursolution.booking'
const KEYS = 'oursolution-booking-keys'
const PAYMENT_PAGE = /^https:\/\/app(\.sandbox)?\.midtrans\.com\//

const all = <E extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document) => [...root.querySelectorAll<E>(selector)]

async function ask<T>(path: string, body?: unknown): Promise<{ status: number; data: T & { error?: string; fields?: string[] } }> {
  const response = await fetch(API + path, body === undefined ? { headers: { accept: 'application/json' } } : {
    method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: response.status, data: await response.json().catch(() => ({})) }
}

// -- The keys of the bookings made in this browser, newest first.

function readKeys(): Known[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEYS) ?? '[]')
    return Array.isArray(stored) ? stored.filter((item) => typeof item?.ref === 'string' && typeof item?.key === 'string') : []
  } catch {
    return []
  }
}
function remember(known: Known) {
  try {
    localStorage.setItem(KEYS, JSON.stringify([known, ...readKeys().filter(({ ref }) => ref !== known.ref)].slice(0, 20)))
  } catch {
    // Private mode: the link in the email still opens it.
  }
}
const keyOf = (ref: string) => readKeys().find((known) => known.ref === ref)?.key ?? ''

// -- Midtrans' payment window.

let snapScript: Promise<Snap | null> | undefined
/** Null when it did not load: a blocker, no connection, or a page from before the plugin was updated. */
function loadSnap(info: Info, sandbox: boolean): Promise<Snap | null> {
  snapScript ??= new Promise((done) => {
    const script = document.createElement('script')
    script.src = `https://app${sandbox ? '.sandbox' : ''}.midtrans.com/snap/snap.js`
    script.dataset.clientKey = info.clientKey
    script.onload = () => done((window as { snap?: Snap }).snap ?? null)
    script.onerror = () => done(null)
    setTimeout(() => done(null), 8000)
    document.head.append(script)
  })
  return snapScript
}
/**
 * Lets the visitor pay in a window on this page, or on Midtrans' own page when
 * the window cannot be used. What the window reports only decides where to go
 * next: whether it is paid is for the server to find out.
 */
async function openPayment(info: Info, { ref, url, token }: { ref: string; url: string; token: string }): Promise<'closed' | 'left'> {
  const snap = info.clientKey && token ? await loadSnap(info, url.includes('//app.sandbox.')) : null
  if (!snap) {
    location.assign(url)
    return 'left'
  }
  return new Promise((done) => {
    const end = (how: 'closed' | 'left', to = '') => {
      clearTimeout(watch)
      if (to) go(to)
      done(how)
    }
    // Loaded, but its frame never came up: nobody should be left looking at a page where nothing happens.
    const watch = setTimeout(() => { if (document.getElementById('snap-midtrans')?.style.display === 'none') end('left', url) }, 15_000)
    const toBooking = () => end('left', `${info.pages.booking}?booking=${ref}`)
    try {
      snap.pay(token, { language: info.language, onSuccess: toBooking, onPending: toBooking, onError: toBooking, onClose: () => end('closed') })
    } catch {
      end('left', url)
    }
  })
}
/** The page itself may be the one to go to: then it has to load again. */
function go(to: string) {
  const target = new URL(to, location.href)
  if (target.origin === location.origin && target.pathname === location.pathname && target.search === location.search) location.reload()
  else location.assign(to)
}

// -- Putting words on the page.

/** Hides what has nothing to say, with its row in a list of facts. */
function show(element: HTMLElement, text: string) {
  element.textContent = text
  ;(element.closest<HTMLElement>('dl > div') ?? element).hidden = text === ''
}
function fill(root: HTMLElement, words: Record<string, string>) {
  for (const element of all('[data-booking-field]', root)) {
    const value = words[element.dataset.bookingField!]
    if (value !== undefined) show(element, value)
  }
}
function when(root: HTMLElement, states: string[]) {
  for (const element of all('[data-booking-when]', root)) element.hidden = !element.dataset.bookingWhen!.split(/\s+/).some((state) => states.includes(state))
}
function say(root: HTMLElement, text: string) {
  for (const element of all('[data-booking-message]', root)) show(element, text)
}
function prepare(root: HTMLElement, markup: string, texts: Info['texts']) {
  if (!root.firstElementChild) root.innerHTML = markup
  for (const element of all('[data-booking-text]', root)) element.textContent = texts[element.dataset.bookingText as TextKey] ?? element.textContent
}
/** The example of a repeated piece, taken off the page. */
function example(root: HTMLElement, selector: string): { row: HTMLElement; parent: HTMLElement } | null {
  const [row, ...extra] = all(selector, root)
  if (!row) return null
  const parent = row.parentElement!
  ;[row, ...extra].forEach((item) => item.remove())
  return { row, parent }
}

// -- Booking a place.

type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

function startBooking(root: HTMLElement, info: Info) {
  const { texts, calendar, language } = info
  const { zone } = calendar
  prepare(root, BOOK_MARKUP, texts)
  /** A box about one place, such as a room's own page, needs no map. */
  const only = root.dataset.booking ?? ''
  const bookable = info.places.filter(({ kind, id, name }) => kind === 'place' && (!only || id === only || name === only))
  const has = (by: Place['by']) => bookable.some((place) => place.by === by)
  const input = (name: string) => root.querySelector<Input>(`[data-booking-input="${name}"]`)
  const valueOf = (name: string) => input(name)?.value.trim() ?? ''
  /** Shows or hides a box together with the label around it. */
  const toggle = (name: string, shown: boolean) => { const field = input(name); if (field) (field.closest<HTMLElement>('label') ?? field).hidden = !shown }

  let now = info.now
  const loadedAt = Date.now()
  const today = () => dayOf(now + Math.floor((Date.now() - loadedAt) / 60_000), zone)
  let by: Place['by'] = has('time') ? 'time' : 'night'
  const areas = info.areas.filter(({ id }) => bookable.some(({ area }) => area === id))
  /** The areas with something to book by the hour, or by the night. */
  const fitting = () => areas.filter(({ id }) => bookable.some((place) => place.area === id && place.by === by))
  let area = fitting()[0]?.id ?? ''
  let chosen = only ? (bookable[0]?.id ?? '') : ''
  let busy: Busy = {}
  let asked = ''
  /** This visitor's own unpaid booking: it does not stand in their way when they come back to choose again. */
  let own: BookingInfo | null = null

  when(root, info.test ? ['test'] : [])
  if (!info.open || bookable.length === 0) {
    all('[data-booking-fields],[data-booking-map],[data-booking-legend],[data-booking-form]', root).forEach((element) => { element.hidden = true })
    say(root, texts.closed)
    return
  }

  // -- What was picked.

  const set = (name: string, change: (field: Input) => void) => { const field = input(name); if (field) change(field) }
  function options(name: string, entries: [string, string][], empty: string) {
    set(name, (field) => {
      if (!(field instanceof HTMLSelectElement)) return
      const before = field.value
      field.replaceChildren(...(entries.length ? entries : [['', empty] as [string, string]]).map(([value, label]) => new Option(label, value)))
      if (entries.some(([value]) => value === before)) field.value = before
      field.disabled = entries.length === 0
    })
  }
  const timed = () => bookable.filter((place) => place.by === 'time' && (!chosen || !only || place.id === chosen))
  function drawTimes() {
    if (by !== 'time') return
    const day = valueOf('date')
    const earliest = now + calendar.notice
    const starts = [...new Set(timed().flatMap((place) => startsOn(place, day, calendar)))].filter((start) => start >= earliest).sort((a, b) => a - b)
    options('start', starts.map((start) => [String(start), `${clockAt(start, zone)}${dayOf(start, zone) === day ? '' : ` ${texts.nextDay}`}`]), texts.noTimes)
    const lengths = [...new Set(timed().flatMap(lengthsOf))].sort((a, b) => a - b)
    options('length', lengths.map((length) => [String(length), duration(length, language)]), '')
    toggle('length', lengths.length > 1)
  }
  function wanted(): { start: number; end: number } | null {
    if (by === 'time') {
      const [start, length] = [Number(valueOf('start')), Number(valueOf('length'))]
      return start > 0 && length > 0 ? { start, end: start + length } : null
    }
    const { start, end } = nightsPeriod(valueOf('from'), valueOf('to'), calendar)
    return end > start ? { start, end } : null
  }
  const asksPeople = () => bookable.some((place) => place.by === by && place.seats > 0)
  type State = 'free' | 'taken' | 'unfit'
  function stateOf(place: Place): State {
    const time = wanted()
    const people = Number(valueOf('people')) || 1
    if (!time || !place.on || place.by !== by || (place.seats > 0 && people > place.seats) || periodProblem(place, time.start, time.end, calendar, now)) return 'unfit'
    const block = { start: time.start, end: time.end + (by === 'time' ? place.gap : 0) }
    return (busy[place.id] ?? []).some(([start, end]) => !(own?.placeId === place.id && own.start === start) && overlaps({ start, end }, block)) ? 'taken' : 'free'
  }

  // -- The map.

  const areaExample = example(root, '[data-booking-area]')
  for (const button of all('[data-booking-kind]', root)) {
    button.addEventListener('click', () => {
      by = button.dataset.bookingKind as Place['by']
      if (!only) chosen = ''
      if (!fitting().some(({ id }) => id === area)) area = fitting()[0]?.id ?? ''
      changed()
    })
  }
  if (areaExample) {
    areaExample.parent.append(...areas.map(({ id, name }) => {
      const button = areaExample.row.cloneNode(true) as HTMLElement
      button.textContent = name
      button.dataset.bookingArea = id
      button.addEventListener('click', () => { area = id; draw() })
      return button
    }))
  }
  const maps = only ? [] : all('[data-booking-map]', root)
  if (only) all('[data-booking-map],[data-booking-legend]', root).forEach((element) => { element.hidden = true })
  const tiles = new Map<string, HTMLButtonElement>()
  function drawMap() {
    for (const map of maps) {
      if (map.dataset.bookingShown !== area) {
        const here = info.places.filter((place) => place.area === area)
        // Only as high as what stands on it.
        const rows = Math.max(...here.map(({ y, h }) => y + h)) + 1
        map.dataset.bookingShown = area
        map.style.aspectRatio = `${COLUMNS} / ${rows}`
        map.setAttribute('aria-label', texts.pick)
        map.replaceChildren(...here.map((place) => {
          const tile = document.createElement(place.kind === 'mark' ? 'span' : 'button')
          Object.assign(tile.style, {
            left: `${(place.x / COLUMNS) * 100}%`, top: `${(place.y / rows) * 100}%`, width: `calc(${(place.w / COLUMNS) * 100}% - 2px)`, height: `calc(${(place.h / rows) * 100}% - 2px)`,
          })
          tile.textContent = place.name
          tile.toggleAttribute('data-booking-round', place.round)
          if (tile instanceof HTMLButtonElement) {
            tile.type = 'button'
            tile.dataset.bookingPlace = place.id
            tiles.set(place.id, tile)
            tile.addEventListener('click', () => {
              if (stateOf(place) !== 'free') return
              chosen = chosen === place.id ? '' : place.id
              say(root, '')
              draw()
            })
          } else tile.dataset.bookingMark = ''
          return tile
        }))
      }
    }
    for (const place of bookable) {
      const tile = tiles.get(place.id)
      if (!tile) continue
      const state = stateOf(place)
      tile.dataset.bookingState = state
      tile.setAttribute('aria-pressed', String(place.id === chosen))
      tile.setAttribute('aria-disabled', String(state !== 'free'))
      tile.setAttribute('aria-label', `${place.name}, ${place.id === chosen ? texts.chosen : texts[state]}`)
      tile.title = [place.name, place.about].filter(Boolean).join(': ')
    }
  }

  /** What the picked place costs, as the page shows it. */
  function sum(): { place: Place; start: number; end: number; total: number; due: number } | null {
    const place = bookable.find(({ id }) => id === chosen)
    const time = wanted()
    if (!place || !time) return null
    const total = priceOf(place, time.start, time.end, zone)
    return { place, ...time, total, due: dueOf(place, total) }
  }
  function draw() {
    for (const button of all('[data-booking-kind]', root)) button.setAttribute('aria-pressed', String(button.dataset.bookingKind === by))
    const shown = fitting()
    if (areaExample) areaExample.parent.hidden = shown.length < 2 || only !== ''
    for (const button of all('[data-booking-area]', root)) {
      button.hidden = !shown.some(({ id }) => id === button.dataset.bookingArea)
      button.setAttribute('aria-pressed', String(button.dataset.bookingArea === area))
    }
    const picked = bookable.find(({ id }) => id === chosen)
    const state = picked && stateOf(picked)
    if (picked && !only && state !== 'free') chosen = ''
    drawMap()
    const choice = sum()
    for (const box of all('[data-booking-choice]', root)) {
      box.hidden = !choice
      if (!choice) continue
      const { place, start, end, total, due } = choice
      box.dataset.bookingState = state
      fill(box, {
        place: place.name, about: place.about, seats: place.seats > 0 ? texts.seats.replace('{count}', String(place.seats)) : '',
        when: `${period(start, end, zone, language)}${only && state !== 'free' ? ` · ${texts[state!]}` : ''}`,
        total: total > 0 ? rupiah(total) : '', due: due > 0 ? rupiah(due) : '', rest: due > 0 && total > due ? rupiah(total - due) : '',
      })
    }
    for (const button of all('[data-booking-submit]', root)) button.textContent = choice?.due ? texts.bookPay : choice?.place.approve ? texts.ask : texts.book
  }

  /** Asks when the places are taken, for the days around what was picked. Only the newest answer counts. */
  async function refresh() {
    const time = wanted()
    if (!time) return
    const from = time.start - 1440
    const question = `/busy?from=${from}&to=${Math.min(time.end + 1440, from + 100 * 1440)}`
    asked = question
    const { data } = await ask<{ now?: number; busy?: Busy }>(question).catch(() => ({ data: {} as { now?: number; busy?: Busy } }))
    if (asked !== question || !data.busy) return
    busy = data.busy
    now = data.now ?? now
    draw()
  }
  function changed() {
    toggle('date', by === 'time')
    toggle('start', by === 'time')
    toggle('length', by === 'time')
    toggle('from', by === 'night')
    toggle('to', by === 'night')
    toggle('people', asksPeople())
    set('to', (field) => {
      const from = valueOf('from')
      if (!from) return
      const least = Math.min(...bookable.filter((place) => place.by === 'night').map(({ min }) => min))
      const first = addDays(from, Number.isFinite(least) ? least : 1)
      ;(field as HTMLInputElement).min = first
      if (field.value < first) field.value = first
    })
    drawTimes()
    draw()
    void refresh()
  }

  const [first, last] = [today(), addDays(today(), calendar.ahead)]
  for (const name of ['date', 'from', 'to']) set(name, (field) => Object.assign(field, { min: first, ...(name === 'to' ? {} : { max: last }), value: name === 'to' ? addDays(first, 1) : first }))
  // Late in the evening there may be nothing left today: begin at the first day with a time.
  if (has('time')) {
    for (let day = first, tries = 0; tries <= Math.min(calendar.ahead, 31); day = addDays(day, 1), tries++) {
      if (!timed().some((place) => startsOn(place, day, calendar).some((start) => start >= now + calendar.notice))) continue
      set('date', (field) => { field.value = day })
      break
    }
  }
  set('people', (field) => { field.value ||= String(Math.min(2, Math.max(1, ...bookable.map(({ seats }) => seats)))) })
  for (const box of all('[data-booking-kinds]', root)) box.hidden = !(has('time') && has('night'))
  for (const name of ['date', 'start', 'length', 'from', 'to', 'people']) input(name)?.addEventListener('change', changed)

  // -- Who books.

  const needsLogin = !info.signedIn && !info.guests
  for (const link of all('[data-booking-login]', root)) {
    link.hidden = !needsLogin
    link.setAttribute('href', `${info.pages.login}?next=${encodeURIComponent(location.pathname + location.search)}`)
  }
  for (const form of all('[data-booking-form]', root)) form.hidden = needsLogin
  toggle('email', info.me === null)
  toggle('phone', info.phone !== 'no')
  toggle('note', info.note)
  if (info.phone === 'optional') for (const label of all('[data-booking-text="phone"]', root)) label.textContent = `${texts.phone} ${texts.optional}`
  set('name', (field) => { field.value ||= info.me?.name ?? '' })
  // Programs fill in every box they find; people never see this one.
  const trap = Object.assign(document.createElement('input'), { name: 'website', tabIndex: -1, autocomplete: 'off' })
  trap.setAttribute('aria-hidden', 'true')
  Object.assign(trap.style, { position: 'absolute', left: '-9999px', width: '1px', height: '1px' })
  root.querySelector('[data-booking-form]')?.append(trap)

  const mark = (names: string[]) => {
    for (const name of ['name', 'email', 'phone', 'people']) input(name)?.setAttribute('aria-invalid', String(names.includes(name)))
    input(names[0] ?? '')?.focus()
  }
  const REFUSED: Record<string, TextKey> = {
    closed: 'closed', signIn: 'login', unavailable: 'time', details: 'details', time: 'time', taken: 'justTaken', priceChanged: 'priceChanged', tooMany: 'tooMany',
  }
  let working = false
  async function submit() {
    if (working) return
    const choice = sum()
    if (!choice) return say(root, texts.pickFirst)
    const state = stateOf(choice.place)
    if (state !== 'free') return say(root, state === 'taken' ? texts.justTaken : texts.time)
    const missing = [
      !valueOf('name') && 'name', !info.me && !/^\S+@\S+\.\S+$/.test(valueOf('email')) && 'email', info.phone === 'required' && valueOf('phone').replace(/\D/g, '').length < 6 && 'phone',
    ].filter((name): name is string => name !== false)
    mark(missing)
    if (missing.length > 0) return say(root, texts.details)
    working = true
    const buttons = all<HTMLButtonElement>('[data-booking-submit]', root)
    buttons.forEach((button) => { button.disabled = true })
    say(root, texts.busy)
    try {
      const { place, start, end, total, due } = choice
      const { data } = await ask<Partial<Known & { url: string; token: string }>>('/book', {
        place: place.id, start, end, total, due, people: Number(valueOf('people')) || 1, name: valueOf('name'), email: valueOf('email'), phone: valueOf('phone'),
        note: valueOf('note'), website: trap.value, replaces: readKeys()[0],
      })
      if (data.ref && data.key) {
        remember({ ref: data.ref, key: data.key })
        const page = `${info.pages.booking}?booking=${data.ref}`
        if (!data.url) return go(page)
        if (PAYMENT_PAGE.test(data.url)) {
          if ((await openPayment(info, { ref: data.ref, url: data.url, token: data.token ?? '' })) === 'closed') go(page)
          return
        }
      }
      if (data.error === 'details') mark(data.fields ?? [])
      say(root, texts[REFUSED[data.error ?? ''] ?? 'failed'])
      if (data.error === 'priceChanged' || data.error === 'unavailable') setTimeout(() => location.reload(), 2500)
      else void refresh()
    } catch {
      say(root, texts.failed)
    } finally {
      working = false
      buttons.forEach((button) => { button.disabled = false })
    }
  }
  for (const form of all('[data-booking-form]', root)) form.addEventListener('submit', (event) => { event.preventDefault(); void submit() })
  root.querySelector('[data-booking-form]')?.setAttribute('novalidate', '')

  const [latest] = readKeys()
  if (latest) {
    void ask<{ booking?: BookingInfo }>('/booking', latest).then(({ data }) => {
      own = data.booking?.status === 'waiting' ? data.booking : null
      if (own) draw()
    }, () => undefined)
  }
  changed()
  setInterval(() => { if (!document.hidden) void refresh() }, 30_000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh() })
}

// -- One booking.

const statusText = (booking: BookingInfo, texts: Info['texts']) => (booking.status === 'confirmed' && booking.visit ? texts[booking.visit] : texts[booking.status])

async function startView(root: HTMLElement, info: Info) {
  const { texts } = info
  prepare(root, VIEW_MARKUP, texts)
  const ref = new URLSearchParams(location.search).get('booking') ?? readKeys()[0]?.ref ?? ''
  const fromLink = location.hash.slice(1)
  if (/^[2-9A-HJ-NP-Z]{24}$/.test(fromLink) && ref) {
    remember({ ref, key: fromLink })
    // Out of sight, so nobody shares it along with the address.
    history.replaceState(null, '', location.pathname + location.search)
  }
  const mine = { ref, key: keyOf(ref) }
  let booking: BookingInfo | null = null
  /** The server's clock less this device's. */
  let ahead = 0

  function tick() {
    if (!booking) return
    const at = Date.now() + ahead
    const until = booking.holdUntil ? Date.parse(booking.holdUntil) : booking.visit === 'running' ? booking.end * 60_000 : 0
    for (const box of all('[data-booking-timer]', root)) {
      box.hidden = until === 0
      const over = until > 0 && until <= at
      fill(box, { timerLabel: booking.holdUntil ? texts.payWithin : over ? texts.timeUp : texts.timeLeft, timer: over && !booking.holdUntil ? `+${timer(at - until)}` : timer(until - at) })
    }
  }
  function draw(next: BookingInfo, now: number) {
    booking = next
    ahead = now - Date.now()
    const { total, due, rest, people, payUrl, canCancel, paid } = next
    for (const box of all('[data-booking-details]', root)) {
      box.hidden = false
      box.dataset.bookingStatus = next.visit || next.status
    }
    fill(root, {
      ref: next.ref, status: statusText(next, texts), place: next.place, area: next.area, when: next.when, name: next.name, people: people > 0 ? String(people) : '', message: next.message,
      total: total > 0 ? rupiah(total) : '', due: paid > 0 && booking.status !== 'refunded' ? `${rupiah(paid)} ✓` : due > 0 && booking.status === 'waiting' ? rupiah(due) : '',
      rest: due > 0 && rest > 0 && (booking.status === 'waiting' || booking.status === 'confirmed') ? rupiah(rest) : '',
    })
    when(root, [next.visit || next.status])
    for (const link of all('[data-booking-pay]', root)) {
      link.hidden = !PAYMENT_PAGE.test(payUrl)
      if (!link.hidden) link.setAttribute('href', payUrl)
    }
    for (const button of all('[data-booking-cancel]', root)) button.hidden = !canCancel
    tick()
  }
  for (const link of all('[data-booking-pay]', root)) {
    link.addEventListener('click', (event) => {
      if (!booking?.payToken || !info.clientKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      event.preventDefault()
      void openPayment(info, { ref: booking.ref, url: booking.payUrl, token: booking.payToken }).then((how) => { if (how === 'closed') say(root, texts.notFinished) })
    })
  }
  for (const button of all<HTMLButtonElement>('[data-booking-cancel]', root)) {
    button.addEventListener('click', async () => {
      if (!confirm(texts.cancelSure)) return
      button.disabled = true
      const { data } = await ask<{ booking?: BookingInfo; now?: number }>('/cancel', mine).catch(() => ({ data: {} as { booking?: BookingInfo; now?: number } }))
      button.disabled = false
      if (data.booking) draw(data.booking, data.now ?? Date.now())
      say(root, data.booking ? '' : texts.failed)
    })
  }

  setInterval(tick, 1000)
  /** The notice of a payment usually comes within seconds. After two minutes the page looks less often. */
  for (let tries = 0; ; tries++) {
    const { status, data } = await ask<{ booking?: BookingInfo; now?: number }>('/booking', { ...mine, check: tries % 3 === 0 }).catch(() => ({ status: 0, data: {} as { booking?: BookingInfo; now?: number } }))
    if (status === 404) return say(root, texts.notFound)
    if (data.booking) draw(data.booking, data.now ?? Date.now())
    const over = data.booking && !(['waiting', 'asked'].includes(data.booking.status) || (data.booking.status === 'confirmed' && !['ended', 'noshow'].includes(data.booking.visit)))
    if (over) return
    do await new Promise((done) => setTimeout(done, booking?.status === 'waiting' && tries < 30 ? 4000 : 30_000))
    while (document.hidden)
  }
}

// -- A member's bookings.

async function startMine(root: HTMLElement, info: Info) {
  prepare(root, MINE_MARKUP, info.texts)
  const pattern = example(root, '[data-booking-row]')
  const { data } = info.signedIn ? await ask<{ bookings?: BookingInfo[] }>('/mine') : { data: { bookings: [] as BookingInfo[] } }
  const bookings = data.bookings ?? []
  when(root, bookings.length === 0 ? ['none'] : [])
  pattern?.parent.append(...bookings.map((booking) => {
    const row = pattern.row.cloneNode(true) as HTMLElement
    row.dataset.bookingStatus = booking.visit || booking.status
    fill(row, { ref: booking.ref, place: booking.place, area: booking.area, when: booking.when, status: statusText(booking, info.texts), total: booking.total > 0 ? rupiah(booking.total) : '' })
    for (const link of all('[data-booking-open]', row)) link.setAttribute('href', `${info.pages.booking}?booking=${booking.ref}`)
    return row
  }))
}

async function start() {
  const [books, views, lists] = ['[data-booking]', '[data-booking-view]', '[data-booking-mine]'].map((selector) => all(selector)) as [HTMLElement[], HTMLElement[], HTMLElement[]]
  if (books.length + views.length + lists.length === 0) return
  const { status, data: info } = await ask<Info>('/info')
  if (status !== 200) return
  // Back from the payment page: the browser may show this page as it was.
  window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload() })
  books.forEach((root) => startBooking(root, info))
  await Promise.all([...views.map((root) => startView(root, info)), ...lists.map((root) => startMine(root, info))])
}
const begin = () => { start().catch((err) => console.error('[Booking]', err)) }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin)
else begin()
