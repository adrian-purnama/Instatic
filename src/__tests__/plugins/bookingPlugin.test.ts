/** The Booking example plugin: who gets a place, what is paid for it, and what happens when things go wrong. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createVenue, member, SITE, type BookingHarness } from '../helpers/bookingHarness'
import plugin from '../../../examples/plugins/booking/instatic-plugin.config'
import { DEFAULT_CONFIG, configProblem, readConfig } from '../../../examples/plugins/booking/shared/config'
import { duration, period, timer } from '../../../examples/plugins/booking/shared/format'
import { floorProblem, readFloor } from '../../../examples/plugins/booking/shared/places'
import { dayOf, dayStart, dueOf, lengthsOf, nightsPeriod, periodProblem, priceOf, startsOn, type Calendar } from '../../../examples/plugins/booking/shared/rules'
import { mailText } from '../../../examples/plugins/booking/server/mail'

type Row = Record<string, unknown>
/** Wednesday 6 January 2027, 10:00 in Jakarta. */
const NOW = '2027-01-06T03:00:00Z'
const DAY = '2027-01-08'
const at = (time: string, day = DAY) => { const [h, m] = time.split(':').map(Number); return dayStart(day, 7) + h! * 60 + m! }

const place = (id: string, more: Row = {}) => ({ id, area: 'hall', kind: 'place', name: `Table ${id}`, w: 3, h: 3, by: 'time', min: 60, max: 180, step: 30, seats: 4, price: 50_000, per: 'hour', ...more })
const FLOOR = {
  areas: [{ id: 'hall', name: 'Hall' }, { id: 'stay', name: 'Rooms' }],
  places: [
    place('free1'),
    place('dp', { payment: 'down', down: { kind: 'amount', value: 20_000 } }),
    place('half', { payment: 'down', down: { kind: 'percent', value: 50 } }),
    place('ask', { approve: true }),
    place('gap', { gap: 30 }),
    place('off', { on: false }),
    place('room', { area: 'stay', by: 'night', min: 1, max: 5, price: 400_000, payment: 'full', seats: 2 }),
    { id: 'door', area: 'hall', kind: 'mark', name: 'Door' },
  ],
}
const CONFIG = {
  ...DEFAULT_CONFIG, language: 'en', hours: Array.from({ length: 7 }, () => ({ open: 600, close: 1500 })), pages: { book: '/book', booking: '/my-booking', login: '/sign-in' },
  noticeAddress: 'owner@example.test', closedDays: ['2027-01-20'],
}
const PRICES: Record<string, [total: number, due: number]> = { free1: [50_000, 0], dp: [50_000, 20_000], half: [50_000, 25_000], ask: [50_000, 0], gap: [50_000, 0], off: [50_000, 0] }

let venue: BookingHarness
async function configure(change: Row = {}, floor: Row = FLOOR) {
  expect((await venue.call('admin', 'POST', '/config', { config: { ...CONFIG, ...change } })).json).toEqual({ ok: true })
  const { json } = await venue.call('admin', 'GET', '/state')
  expect((await venue.call('admin', 'POST', '/floor', { floor: { ...floor, revision: (json.floor as { revision: number }).revision } })).status).toBe(200)
}
function request(id: string, time = '19:00', more: Row = {}): Row {
  const [total, due] = PRICES[id] ?? [0, 0]
  return { place: id, start: at(time), end: at(time) + 60, total, due, people: 2, name: 'Ana', email: 'ana@example.test', phone: '0812 3456 789', ...more }
}
const book = (id: string, time?: string, more?: Row, who: ReturnType<typeof member> | null = null) => venue.call('public', 'POST', '/book', request(id, time, more), who)
async function booked(id: string, time?: string, more?: Row, who?: ReturnType<typeof member>) {
  const { status, json } = await book(id, time, more, who)
  expect([status, json.error]).toEqual([200, undefined])
  return json as { ref: string; key: string; url: string; token: string }
}
const view = async ({ ref, key }: { ref: string; key: string }, more: Row = {}) => (await venue.call('public', 'POST', '/booking', { ref, key, ...more })).json.booking as Row
const owner = async (ref: string) => ((await venue.call('admin', 'GET', `/bookings?search=${ref}`)).json.bookings as Row[])[0]!
const act = (ref: string, action: string, more: Row = {}) => venue.call('admin', 'POST', '/bookings/act', { booking: ref, action, ...more })
const pays = (ref: string, answer: Row = {}) => { venue.midtrans.payments.set(`${ref}-1`, { transaction_status: 'settlement', ...answer }); return venue.notice(`${ref}-1`) }
const mails = (template: string) => venue.sent.filter((mail) => mail.template === `${template}-en`)

beforeEach(async () => {
  venue = await createVenue(NOW)
  await configure()
})
afterEach(() => venue.close())

describe('one place, one visitor at a time', () => {
  it('gives it to exactly one of many who ask at once', async () => {
    const answers = await Promise.all(Array.from({ length: 12 }, (_, index) => book('free1', '19:00', { email: `v${index}@example.test` })))
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1)
    expect(new Set(answers.filter(({ status }) => status !== 200).map(({ json }) => json.error))).toEqual(new Set(['taken']))
  })

  it('also when two servers share the database', async () => {
    const other = await createVenue(NOW, venue.collections)
    const answers = await Promise.all([0, 1, 2, 3].flatMap((index) => [
      book('free1', '19:00', { email: `a${index}@example.test` }), other.call('public', 'POST', '/book', request('free1', '19:30', { email: `b${index}@example.test` })),
    ]))
    other.close()
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1)
  })

  it('refuses any overlap, and allows one right after the other', async () => {
    await booked('free1', '19:00')
    for (const time of ['18:30', '19:00', '19:30']) expect((await book('free1', time)).json.error).toBe('taken')
    await booked('free1', '18:00')
    await booked('free1', '20:00')
    const other = { email: 'b@example.test' }
    await booked('gap', '19:00', other)
    expect((await book('gap', '20:00', other)).json.error).toBe('taken')
    await booked('gap', '20:30', other)
  })

  it('knows a booking past midnight on both days', async () => {
    await booked('free1', '23:30')
    expect((await book('free1', '24:00')).json.error).toBe('taken')
    const { json } = await venue.call('public', 'GET', `/busy?from=${at('00:00', '2027-01-09')}&to=${at('12:00', '2027-01-09')}`)
    expect(json.busy).toEqual({ free1: [[at('23:30'), at('24:30')]] })
  })

  it('tells visitors when a place is taken, never by whom', async () => {
    await booked('free1')
    const { text } = await venue.call('public', 'GET', `/busy?from=${at('00:00')}&to=${at('24:00')}`)
    const info = await venue.call('public', 'GET', '/info')
    for (const word of ['Ana', 'ana@', '0812', 'BK-']) expect(text + info.text).not.toContain(word)
    expect((info.json.places as Row[]).map(({ id }) => id)).not.toContain('off')
  })
})

describe('what can be booked', () => {
  const error = async (id: string, more: Row, time = '19:00') => (await book(id, time, more)).json.error

  it('only an open place, at an open hour, for a length it allows', async () => {
    expect(await error('off', {})).toBe('unavailable')
    expect(await error('door', {})).toBe('unavailable')
    expect(await error('nothing', {})).toBe('unavailable')
    expect(await error('free1', {}, '09:00')).toBe('time')
    expect(await error('free1', {}, '19:10')).toBe('time')
    expect(await error('free1', { end: at('19:30') })).toBe('time')
    expect(await error('free1', { end: at('23:00') })).toBe('time')
    expect(await error('free1', { start: at('10:30', '2027-01-06'), end: at('11:30', '2027-01-06') })).toBe('time')
    expect(await error('free1', { start: at('19:00', '2027-01-20'), end: at('20:00', '2027-01-20') })).toBe('time')
    expect(await error('free1', { start: at('19:00', '2027-06-20'), end: at('20:00', '2027-06-20') })).toBe('time')
    expect(await error('free1', { start: 'soon' })).toBe('time')
  })

  it('names what is not filled in', async () => {
    const { json } = await book('free1', '19:00', { name: ' ', email: 'nobody', phone: '12', people: 9 })
    expect([json.error, json.fields]).toEqual(['details', ['name', 'email', 'phone', 'people']])
  })

  it('at the price the visitor saw', async () => {
    expect(await error('free1', { total: 1 })).toBe('priceChanged')
    expect(await error('dp', { due: 0 })).toBe('priceChanged')
    expect(venue.midtrans.pages).toHaveLength(0)
  })

  it('without an account only when the owner allows it', async () => {
    await configure({ guests: false })
    expect(await error('free1', {})).toBe('signIn')
    await booked('free1', '19:00', { name: '' }, member('budi'))
    expect((await venue.call('member', 'GET', '/mine', {}, member('budi'))).json.bookings).toMatchObject([{ place: 'Table free1', name: 'Member budi' }])
  })

  it('a few at a time for one guest, and not for programs', async () => {
    for (const time of ['11:00', '12:00', '13:00', '14:00']) await booked('free1', time)
    expect(await error('free1', {}, '15:00')).toBe('tooMany')
    expect((await book('free1', '15:00', { email: 'x@example.test', website: 'spam' })).status).toBe(409)
    venue.limits.refuse = 'book guests'
    expect((await book('free1', '15:00', { email: 'y@example.test' })).status).toBe(429)
  })
})

describe('without a payment', () => {
  it('is confirmed at once, and both sides hear of it', async () => {
    const mine = await booked('free1')
    expect(mine.url).toBe('')
    expect(await view(mine)).toMatchObject({ status: 'confirmed', total: 50_000, due: 0, when: '8 January 2027, 19:00 - 20:00' })
    expect(mails('confirmed')[0]).toMatchObject({ to: { address: 'ana@example.test' }, variables: { bookingLink: `${SITE}/my-booking?booking=${mine.ref}#${mine.key}` } })
    expect(mails('new-booking')).toHaveLength(1)
  })

  it('waits for the owner when the place asks for it, and holds the place meanwhile', async () => {
    const mine = await booked('ask')
    expect((await view(mine)).status).toBe('asked')
    expect((await book('ask')).json.error).toBe('taken')
    expect((await act(mine.ref, 'approve', { message: 'See you!' })).status).toBe(200)
    expect(await view(mine)).toMatchObject({ status: 'confirmed', message: 'See you!' })
    expect([mails('asked').length, mails('confirmed').length, mails('new-booking').length]).toEqual([1, 1, 1])
    const second = await booked('ask', '21:00')
    await act(second.ref, 'decline')
    expect((await view(second)).status).toBe('declined')
    await booked('ask', '21:00')
  })

  it('ends a request nobody answered', async () => {
    const mine = await booked('ask')
    venue.pass(4 * 1440)
    await venue.round()
    expect((await view(mine)).status).toBe('expired')
    expect(mails('declined')).toHaveLength(1)
  })
})

describe('with a down payment', () => {
  it('holds the place, and confirms once Midtrans says it is paid', async () => {
    const mine = await booked('dp')
    expect(mine.url).toStartWith('https://app.midtrans.com/')
    expect(venue.midtrans.pages[0]).toMatchObject({ id: `${mine.ref}-1`, amount: 20_000, notice: `${SITE}/_instatic/plugins/oursolution.booking/notify` })
    expect(JSON.stringify(venue.midtrans.pages[0]!.body)).not.toContain(mine.key)
    expect(await view(mine)).toMatchObject({ status: 'waiting', payUrl: mine.url, paid: 0 })
    expect((await book('dp', '19:00', { email: 'late@example.test' })).json.error).toBe('taken')
    await pays(mine.ref)
    expect(await view(mine)).toMatchObject({ status: 'confirmed', paid: 20_000, rest: 30_000, payUrl: '', holdUntil: '' })
    expect(venue.sent).toHaveLength(2)
  })

  it('counts the same payment once, however often it is reported', async () => {
    const mine = await booked('half')
    venue.midtrans.payments.set(`${mine.ref}-1`, { transaction_status: 'settlement' })
    await Promise.all([pays(mine.ref), pays(mine.ref), view(mine, { check: true }), venue.round()])
    await pays(mine.ref)
    expect(await owner(mine.ref)).toMatchObject({ status: 'confirmed', paid: 25_000, notes: [] })
    expect(venue.sent).toHaveLength(2)
  })

  it('believes neither an unsigned notice nor a signed one Midtrans does not confirm', async () => {
    const mine = await booked('dp')
    expect((await venue.notice(`${mine.ref}-1`, { signature_key: 'x' })).status).toBe(403)
    expect((await venue.notice(`${mine.ref}-1`)).status).toBe(200)
    expect((await view(mine)).status).toBe('waiting')
    expect((await venue.notice('K7F2M9QX4T8B-1')).json).toEqual({ ok: true })
  })

  it('opens the place again when the time to pay is over', async () => {
    const mine = await booked('dp')
    venue.pass(36)
    // Even before the round has come by.
    const other = await booked('dp', '19:00', { email: 'late@example.test' })
    await venue.round()
    expect((await view(mine)).status).toBe('expired')
    expect((await view(other)).status).toBe('waiting')
  })

  it('still confirms a late payment when the place is free, else the owner decides', async () => {
    const lucky = await booked('dp', '15:00')
    const unlucky = await booked('dp', '19:00', { email: 'b@example.test' })
    venue.pass(40)
    await venue.round()
    const other = await booked('dp', '19:00', { email: 'c@example.test' })
    await pays(other.ref)
    await pays(lucky.ref)
    await pays(unlucky.ref)
    expect((await view(lucky)).status).toBe('confirmed')
    expect((await view(other)).status).toBe('confirmed')
    expect(await owner(unlucky.ref)).toMatchObject({ status: 'attention', notes: ['place_taken'], paid: 20_000 })
    expect((await act(unlucky.ref, 'approve')).status).toBe(409)
    await act(unlucky.ref, 'refunded')
    expect((await view(unlucky)).status).toBe('refunded')
    // The one who has the place keeps it.
    expect((await book('dp', '19:00', { email: 'd@example.test' })).json.error).toBe('taken')
  })

  it('asks the owner about another amount or currency, and keeps the place', async () => {
    const mine = await booked('dp')
    await pays(mine.ref, { gross_amount: '1.00' })
    expect(await owner(mine.ref)).toMatchObject({ status: 'attention', notes: ['wrong_amount'], paid: 1 })
    expect((await book('dp', '19:00', { email: 'b@example.test' })).json.error).toBe('taken')
    const other = await booked('dp', '21:00', { email: 'c@example.test' })
    await pays(other.ref, { currency: 'USD' })
    expect((await owner(other.ref)).status).toBe('attention')
    expect((await act(mine.ref, 'approve')).status).toBe(200)
    expect((await view(mine)).status).toBe('confirmed')
  })

  it('gives the place back when it is cancelled while the payment comes in', async () => {
    const mine = await booked('dp')
    venue.midtrans.payments.set(`${mine.ref}-1`, { transaction_status: 'settlement' })
    venue.midtrans.during = () => act(mine.ref, 'cancel')
    await venue.notice(`${mine.ref}-1`)
    expect(await owner(mine.ref)).toMatchObject({ status: 'attention', notes: ['paid_after_end'] })
    await booked('dp', '19:00', { email: 'b@example.test' })
  })

  it('lets a visitor go back and choose again', async () => {
    const first = await booked('dp', '19:00')
    const again = await booked('dp', '19:00', { replaces: first })
    expect([again.ref, venue.midtrans.pages.length]).toEqual([first.ref, 1])
    const other = await booked('dp', '19:30', { replaces: first })
    expect(other.ref).not.toBe(first.ref)
    expect((await view(first)).status).toBe('cancelled')
    // Nobody else's booking can be pushed aside by naming it.
    expect((await book('dp', '19:30', { email: 'b@example.test', replaces: { ref: other.ref, key: 'guess' } })).json.error).toBe('taken')
  })

  it('does not give a place twice to someone who chose again after paying', async () => {
    const first = await booked('dp', '19:00')
    venue.midtrans.payments.set(`${first.ref}-1`, { transaction_status: 'settlement' })
    await Promise.all([venue.notice(`${first.ref}-1`), book('dp', '19:30', { replaces: first })])
    const { json } = await venue.call('admin', 'GET', '/bookings')
    expect((json.bookings as Row[]).filter(({ status }) => status === 'confirmed' || status === 'waiting')).toHaveLength(1)
    expect((await owner(first.ref)).paid).toBe(20_000)
  })

  it('opens the place at once when Midtrans does not open a page', async () => {
    venue.midtrans.down = true
    expect((await book('dp')).status).toBe(502)
    venue.midtrans.down = false
    await booked('dp')
  })

  it('gives the place back after a refund in Midtrans', async () => {
    const mine = await booked('dp')
    await pays(mine.ref)
    await pays(mine.ref, { transaction_status: 'refund' })
    expect((await view(mine)).status).toBe('refunded')
    await booked('dp', '19:00', { email: 'b@example.test' })
  })

  it('takes test payments only from testers, and never mixes the two modes', async () => {
    venue.settings.mode = 'test'
    expect((await book('dp')).json.error).toBe('closed')
    await configure({ testers: ['ana@example.test'] })
    const mine = await booked('dp')
    venue.settings.mode = 'live'
    await pays(mine.ref)
    expect((await view(mine)).status).toBe('waiting')
    venue.settings.serverKey = ''
    expect((await book('dp', '21:00')).json.error).toBe('closed')
    await booked('free1')
    const places = (await venue.call('public', 'GET', '/info')).json.places as Row[]
    expect(places.filter(({ on, kind }) => !on && kind === 'place').map(({ id }) => id)).toEqual(['dp', 'half', 'room'])
  })
})

describe('by night', () => {
  const nights = (from: string, to: string, more: Row = {}) => ({ ...nightsPeriod(from, to, CONFIG as Calendar), people: 2, ...more })
  const stay = (from: string, to: string, count: number, more: Row = {}) => book('room', '19:00', nights(from, to, { total: 400_000 * count, due: 400_000 * count, ...more }))

  it('charges every night, and one guest can arrive the day another leaves', async () => {
    expect((await stay('2027-01-08', '2027-01-10', 2)).status).toBe(200)
    expect(venue.midtrans.pages[0]!.amount).toBe(800_000)
    expect((await stay('2027-01-09', '2027-01-11', 2, { email: 'b@example.test' })).json.error).toBe('taken')
    expect((await stay('2027-01-10', '2027-01-11', 1, { email: 'b@example.test' })).status).toBe(200)
    expect((await stay('2027-01-07', '2027-01-08', 1, { email: 'c@example.test' })).status).toBe(200)
  })

  it('refuses too many nights, a closed night, and hours of the visitor\'s own making', async () => {
    expect((await stay('2027-01-08', '2027-01-14', 6)).json.error).toBe('time')
    expect((await stay('2027-01-19', '2027-01-21', 2)).json.error).toBe('time')
    expect((await stay('2027-01-08', '2027-01-09', 1, { end: at('18:00', '2027-01-09') })).json.error).toBe('time')
    expect((await stay('2027-01-05', '2027-01-07', 2)).json.error).toBe('time')
    // Leaving on the morning of a closed day is fine.
    expect((await stay('2027-01-19', '2027-01-20', 1)).status).toBe(200)
  })
})

describe('the visit and its timer', () => {
  const walkIn = async (id = 'free1', minutes = 60) => (await venue.call('admin', 'POST', '/bookings/add', { place: id, begin: true, minutes, name: 'Walk-in' }))
  const live = async () => (await venue.call('admin', 'GET', '/live')).json.bookings as Row[]
  const now = () => Math.floor(venue.clock.now / 60_000)

  it('starts for someone at the door, and can be extended and ended', async () => {
    const { json } = await walkIn()
    const { ref, endAt } = json.booking as { ref: string; endAt: number }
    expect(endAt).toBe(now() + 60)
    expect((await walkIn()).status).toBe(409)
    expect(((await act(ref, 'extend', { minutes: 30 })).json.booking as Row)).toMatchObject({ endAt: endAt + 30, total: 75_000 })
    venue.pass(20)
    expect(await live()).toMatchObject([{ ref, visit: 'running' }])
    await act(ref, 'end')
    expect(await live()).toEqual([])
    expect((await walkIn()).status).toBe(200)
  })

  it('cannot be extended into the next booking', async () => {
    await configure({ notice: 0 })
    const next = { start: at('12:00', '2027-01-06'), end: at('13:00', '2027-01-06') }
    await booked('free1', '19:00', next)
    const { json } = await walkIn('free1', 60)
    const { ref } = json.booking as { ref: string }
    expect((await act(ref, 'extend', { minutes: 60 })).status).toBe(200)
    expect((await act(ref, 'extend', { minutes: 30 })).status).toBe(409)
    // Two taps at once: each counts, or is refused. Never more time than the place was given for.
    const { json: other } = await walkIn('gap', 60)
    await Promise.all([act((other.booking as Row).ref as string, 'extend', { minutes: 30 }), act((other.booking as Row).ref as string, 'extend', { minutes: 30 })])
    expect(((await owner((other.booking as Row).ref as string)).endAt)).toBe(now() + 120)
  })

  it('keeps the place for someone who came early, also after more time', async () => {
    const mine = await booked('free1')
    venue.clock.now = at('18:00') * 60_000
    await act(mine.ref, 'start')
    await act(mine.ref, 'extend', { minutes: 30 })
    const { json } = await venue.call('public', 'GET', `/busy?from=${at('00:00')}&to=${at('24:00')}`)
    expect(json.busy).toEqual({ free1: [[at('18:00'), at('20:30')]] })
  })

  it('leaves no place closed when the visitor cancels while the owner is busy with it', async () => {
    const second = await createVenue(NOW, venue.collections)
    const slots = venue.collections.get('slots')!
    const { update } = slots
    for (const action of ['approve', 'extend', 'start']) {
      const mine = await booked('ask', '19:00', { email: `${action}@example.test` })
      if (action !== 'approve') await act(mine.ref, 'approve')
      // On the other server, right before this one writes the place down.
      slots.update = async (...args) => {
        slots.update = update
        expect((await second.call('public', 'POST', '/cancel', mine)).status).toBe(200)
        return update(...args)
      }
      await act(mine.ref, action, { minutes: 30 })
      expect((await owner(mine.ref)).status).toBe('cancelled')
      const { json } = await venue.call('public', 'GET', `/busy?from=${at('00:00', '2027-01-06')}&to=${at('24:00')}`)
      expect([action, json.busy]).toEqual([action, {}])
    }
    second.close()
  })

  it('shows the visitor their time, also past the end, until someone ends it', async () => {
    const mine = await booked('free1')
    venue.clock.now = at('19:10') * 60_000
    expect((await act(mine.ref, 'start')).status).toBe(200)
    expect(await view(mine)).toMatchObject({ visit: 'running', end: at('20:00'), canCancel: false })
    venue.pass(70)
    expect(await live()).toMatchObject([{ ref: mine.ref }])
    venue.pass(13 * 60)
    await venue.round()
    expect((await view(mine)).visit).toBe('ended')
    expect(await live()).toEqual([])
  })

  it('opens the place when nobody came', async () => {
    const mine = await booked('free1')
    expect((await act(mine.ref, 'noshow')).status).toBe(409)
    venue.clock.now = at('19:20') * 60_000
    await act(mine.ref, 'noshow')
    expect((await walkIn()).status).toBe(200)
  })

  it('refuses an owner\'s booking on a taken place', async () => {
    await booked('free1')
    const add = (start: string, end: string) => venue.call('admin', 'POST', '/bookings/add', { place: 'free1', start: at(start), end: at(end) })
    expect((await add('19:30', '21:00')).status).toBe(409)
    expect((await add('20:00', '20:00')).status).toBe(409)
    expect((await add('20:00', '21:15')).status).toBe(200)
  })
})

describe('the visitor\'s own booking', () => {
  it('opens only with its key or for its own member', async () => {
    const mine = await booked('free1', '19:00', {}, member('budi'))
    const open = async (body: Row, who: ReturnType<typeof member> | null = null) => (await venue.call('public', 'POST', '/booking', body, who)).status
    expect(await open({ ref: mine.ref })).toBe(404)
    expect(await open({ ref: mine.ref, key: 'A'.repeat(24) })).toBe(404)
    expect(await open({ ref: mine.ref }, member('other'))).toBe(404)
    expect(await open({ ref: mine.ref }, member('budi'))).toBe(200)
    expect(await open({ ref: mine.ref, key: mine.key })).toBe(200)
    expect((await venue.call('public', 'POST', '/cancel', { ref: mine.ref, key: '' })).status).toBe(404)
    expect((await venue.call('admin', 'GET', '/bookings')).text).not.toContain(mine.key)
  })

  it('can be cancelled in time, and then the place is free', async () => {
    const mine = await booked('free1')
    expect((await venue.call('public', 'POST', '/cancel', mine)).status).toBe(200)
    expect(mails('visitor-cancelled')).toHaveLength(1)
    const later = await booked('free1')
    venue.pass(2 * 1440)
    expect((await view(later)).canCancel).toBe(false)
    expect((await venue.call('public', 'POST', '/cancel', later)).status).toBe(409)
  })

  it('is not cancelled when it was paid a moment ago and the owner does not allow it', async () => {
    await configure({ cancelHours: null })
    const mine = await booked('dp')
    venue.midtrans.payments.set(`${mine.ref}-1`, { transaction_status: 'settlement' })
    expect((await venue.call('public', 'POST', '/cancel', mine)).status).toBe(409)
    expect((await view(mine)).status).toBe('confirmed')
  })

  it('forgets a member who left, and gives their place back', async () => {
    const mine = await booked('free1', '19:00', { note: 'window' }, member('budi'))
    expect(JSON.stringify(await venue.exportOf('budi'))).toContain('window')
    await venue.emit('member.deleted', { memberId: 'budi' })
    expect(await owner(mine.ref)).toMatchObject({ status: 'cancelled', name: '', email: '', phone: '', note: '' })
    await booked('free1')
  })

  it('can be erased by the owner once it is over', async () => {
    const mine = await booked('free1')
    expect((await act(mine.ref, 'erase')).status).toBe(409)
    venue.pass(3 * 1440)
    expect((await act(mine.ref, 'erase')).json.booking).toMatchObject({ name: '', email: '', phone: '' })
    expect(await view(mine)).toBeUndefined()
  })
})

describe('emails', () => {
  it('are tried again, and do not hold up the booking', async () => {
    venue.site.mailDown = true
    const mine = await booked('free1')
    expect((await view(mine)).status).toBe('confirmed')
    expect(venue.logs.join()).not.toContain('ana@example.test')
    venue.site.mailDown = false
    await venue.round()
    expect(venue.sent).toHaveLength(2)
    await venue.round()
    expect(venue.sent).toHaveLength(2)
    await venue.emit('mail.failed', { reference: `${mine.ref}.confirmed` })
    expect((await owner(mine.ref)).mail).toMatchObject({ states: { confirmed: 'failed', ownerNew: 'sent' } })
  })

  it('remind once, and not someone who booked just now', async () => {
    await configure({ reminderHours: 24 })
    await booked('free1')
    await venue.round()
    expect(mails('reminder')).toHaveLength(0)
    venue.pass(1.5 * 1440)
    await booked('free1', '21:00', { email: 'b@example.test' })
    await venue.round()
    await venue.round()
    expect(mails('reminder')).toHaveLength(1)
  })

  it('can name any place', () => {
    expect(mailText('VIP/2 www.x.id (R.1)', 'x')).toBe('VIP 2 www x id (R 1)')
    expect(mailText('…', 'BK-1')).toBe('BK-1')
  })
})

describe('the owner\'s screens', () => {
  it('keep a map that was changed elsewhere, and places with bookings', async () => {
    const { json } = await venue.call('admin', 'GET', '/state')
    const floor = json.floor as { revision: number; places: Row[] }
    await booked('free1')
    const without = { ...floor, places: floor.places.filter(({ id }) => id !== 'free1') }
    expect((await venue.call('admin', 'POST', '/floor', { floor: without })).status).toBe(409)
    expect((await venue.call('admin', 'POST', '/floor', { floor })).json).toEqual({ ok: true, revision: floor.revision + 1 })
    expect((await venue.call('admin', 'POST', '/floor', { floor })).status).toBe(409)
  })

  it('say what is missing, and stay closed until then', async () => {
    venue.site.url = null
    expect((await book('free1')).json.error).toBe('closed')
    venue.site.url = SITE
    await configure({ pages: { book: '', booking: '', login: '' } })
    expect((await venue.call('public', 'GET', '/info')).json.open).toBe(false)
  })

  it('export a list no spreadsheet runs', async () => {
    await booked('free1', '19:00', { name: '=HYPERLINK("x")' })
    expect((await venue.call('admin', 'GET', '/bookings/export?when=coming')).text).toContain('"\'=HYPERLINK(""x"")"')
  })

  it('list what waits for the owner', async () => {
    const mine = await booked('ask')
    await booked('free1')
    const { json } = await venue.call('admin', 'GET', '/bookings?status=todo')
    expect((json.bookings as Row[]).map(({ ref }) => ref)).toEqual([mine.ref])
    expect((await venue.call('admin', 'GET', '/state')).json.todo).toBe(1)
  })
})

describe('the rules themselves', () => {
  const floorOf = (more: Row) => floorProblem(readFloor({ areas: [{ id: 'a', name: 'A' }], places: [place('p', { area: 'a', ...more })] }))

  it('refuse a map that cannot work', () => {
    expect(floorOf({})).toBeNull()
    expect(floorOf({ max: 100 })).toContain('steps of 30')
    expect(floorOf({ min: 200 })).toContain('shorter')
    expect(floorOf({ payment: 'full', price: 0 })).toContain('price first')
    expect(floorOf({ payment: 'down', price: 0, down: { kind: 'amount', value: 20_000 } })).toBeNull()
    expect(floorOf({ payment: 'down', down: { kind: 'percent', value: 100 } })).toContain('1 to 99')
    expect(floorOf({ area: 'gone' })).toContain('not in an area')
  })

  it('refuse settings that cannot work', () => {
    const problem = (change: Row) => configProblem(readConfig({ ...CONFIG, ...change }))
    expect(problem({})).toBeNull()
    expect(problem({ closedDays: ['2027-02-30'] })).toContain('2027-02-30')
    expect(problem({ checkIn: 600, checkOut: 720 })).toContain('Check-out')
    expect(problem({ expiryMinutes: 5 })).toContain('15 minutes')
    expect(problem({ pages: { booking: 'https://evil.example' } })).toContain('address on this website')
    expect(problem({ hours: Array.from({ length: 7 }, () => ({ open: 600, close: 500 })) })).toContain('opening hours')
  })

  it('count days in the site\'s own time zone', () => {
    const calendar = { ...CONFIG, zone: 9 } as Calendar
    expect(dayOf(Date.parse('2027-01-06T16:00:00Z') / 60_000, 9)).toBe('2027-01-07')
    const free = readFloor(FLOOR).places[0]!
    const starts = startsOn(free, DAY, calendar)
    expect(new Date(starts[0]! * 60_000).toISOString()).toBe('2027-01-08T01:00:00.000Z')
    // Every start the page offers is one the server takes.
    for (const start of starts) for (const length of lengthsOf(free)) {
      const past = start + length > dayStart(DAY, 9) + 1500
      expect(periodProblem(free, start, start + length, calendar, Date.parse(NOW) / 60_000)).toBe(past ? 'closed' : null)
    }
  })

  it('work out prices, and write times', () => {
    expect(priceOf({ by: 'time', per: 'hour', price: 50_000 }, 0, 90, 7)).toBe(75_000)
    expect(priceOf({ by: 'time', per: 'booking', price: 50_000 }, 0, 90, 7)).toBe(50_000)
    expect(dueOf({ payment: 'down', down: { kind: 'amount', value: 90_000 } }, 50_000)).toBe(50_000)
    expect(dueOf({ payment: 'down', down: { kind: 'percent', value: 33 } }, 50_000)).toBe(16_500)
    expect([timer(872_000), timer(3_730_000), timer(-5)]).toEqual(['14:32', '1:02:10', '00:00'])
    expect(duration(90, 'id')).toBe('1 jam 30 menit')
    expect(period(at('14:00'), at('12:00', '2027-01-10'), 7, 'en')).toBe('8 January 2027, 14:00 - 10 January 2027, 12:00')
    expect(period(at('23:00'), at('25:00'), 7, 'id')).toBe('8 Januari 2027, 23:00 - 01:00')
  })
})

describe('The Booking script on a page', () => {
  it('is a module, so another plugin cannot replace its functions', () => {
    const scripts = plugin.manifest.frontend!.assets!.filter((asset) => asset.kind === 'script')
    expect(scripts.map((asset) => [asset.src, asset.strategy])).toEqual([['frontend/booking.js', 'module']])
  })
})
