import type { ServerPluginApi, ServerPluginRouteContext } from '@instatic-cms/plugin-sdk'
import { cleanText } from '../shared/clean'
import { configProblem, readConfig, type BookingConfig } from '../shared/config'
import { period } from '../shared/format'
import { floorProblem, readFloor, type Floor } from '../shared/places'
import { DAY, minuteOf } from '../shared/rules'
import { DEFAULT_TEXTS, visitorTexts } from '../shared/texts'
import { isAlive, paidOf, type BookingStatus } from './booking'
import { createBookingStore, type StoredBooking } from './bookings'
import { createDesk, DeskRefusal } from './desk'
import { parseMailReference } from './mail'
import { isSignedByMidtrans, MidtransError, parsePaymentId, publicClientKey, type MidtransKeys } from './midtrans'
import { readiness } from './readiness'
import { changeByKey, parseJson, putByKey } from './records'
import { createSlotStore } from './slots'

const PAGE_SIZE = 50
/** The longest stretch a page can ask about at once. */
const MOST_DAYS = 100
const STATUSES: BookingStatus[] = ['waiting', 'asked', 'confirmed', 'declined', 'expired', 'cancelled', 'refunded', 'attention']

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    __response: true, status, body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', ...headers },
  }
}
const refuse = (status: number, error: string, more: Record<string, unknown> = {}) => answer(status, { error, ...more })
const queryOf = (ctx: ServerPluginRouteContext) => new URL(ctx.req.url).searchParams
/** An address from inside the server's own network is the proxy's, the same for every visitor. */
const isInternal = (ip: string) => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|f[cd]|fe80)/i.test(ip)

export async function activate(api: ServerPluginApi, now: () => number = Date.now): Promise<void> {
  // The host calls this with the plugin's api alone; tests bring their own clock.
  const time = typeof now === 'function' ? now : Date.now
  const minute = () => minuteOf(time())
  const records = api.cms.storage.collection('config')
  const bookings = createBookingStore(api.cms.storage.collection('bookings'))
  const slots = createSlotStore(api.cms.storage.collection('slots'), minute)

  // -- Settings.

  const config = async (): Promise<BookingConfig> => readConfig(parseJson((await records.getByKey('booking'))?.data.value, {}))
  const floor = async (): Promise<Floor> => readFloor(parseJson((await records.getByKey('floor'))?.data.value, {}))
  function keys(): MidtransKeys {
    const stored = api.cms.settings.getAll()
    const text = (id: string) => String(stored[id] ?? '').trim()
    const mode = stored.mode === 'live' ? 'live' : 'test'
    const serverKey = text('serverKey')
    const signatureKey = text('signatureKey') || serverKey
    return { mode, serverKey, signatureKey, clientKey: publicClientKey(text('clientKey'), mode, [serverKey, signatureKey]) }
  }
  const checks = async () => readiness(await config(), await floor(), keys(), await api.cms.site.publicUrl())
  const closedBecause = async () => (await checks()).find((check) => check.needed && !check.ok)?.text ?? null

  const desk = createDesk({ api, bookings, slots, config, floor, keys, closedBecause, now: time })

  async function slowDown(key: string, limit: number, windowMs: number) {
    const slot = await api.cms.rateLimit.take(key, limit, windowMs)
    return slot.ok ? null : answer(429, { error: 'tooMany' }, { 'retry-after': String(Math.ceil(slot.retryAfterMs / 1000)) })
  }

  // -- The site: anyone.

  await api.cms.routes.public.get('/info', async ({ member }) => {
    const [settings, { areas, places }, closed] = await Promise.all([config(), floor(), closedBecause()])
    const { mode, clientKey, serverKey } = keys()
    // Without a key nobody can pay, so those places stay on the map but cannot be picked.
    const shown = places.filter(({ kind, on }) => kind === 'mark' || on).map((place) => (place.payment !== 'none' && !serverKey ? { ...place, on: false } : place))
    const name = member?.profile[settings.nameField]
    return answer(200, {
      open: closed === null, test: mode === 'test' && serverKey !== '' && shown.some(({ kind, payment }) => kind === 'place' && payment !== 'none'), clientKey,
      signedIn: member !== null, guests: settings.guests, language: settings.language, now: minute(),
      calendar: {
        zone: settings.zone, hours: settings.hours, closedDays: settings.closedDays, checkIn: settings.checkIn, checkOut: settings.checkOut,
        notice: settings.notice, ahead: settings.ahead,
      },
      phone: settings.phone, note: settings.note, pages: settings.pages, texts: visitorTexts(settings),
      areas: areas.filter(({ id }) => shown.some(({ area, kind }) => area === id && kind === 'place')), places: shown,
      // Their own, to fill in for them.
      me: member ? { name: typeof name === 'string' ? name : '', email: member.email } : null,
    })
  }, { summary: 'What the booking page needs: places, opening hours, prices and words.', input: 'None.' })

  await api.cms.routes.public.get('/busy', async (ctx) => {
    const query = queryOf(ctx)
    const [from, to] = [Number(query.get('from')), Number(query.get('to'))]
    if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from || to - from > MOST_DAYS * DAY) return refuse(400, 'failed')
    // When, never who.
    const busy = [...(await slots.between(from, to))].map(([place, blocks]) => [place, blocks.map(({ start, end }) => [start, end])] as const)
    return answer(200, { now: minute(), busy: Object.fromEntries(busy.filter(([, blocks]) => blocks.length > 0)) })
  }, { summary: 'When each place is taken.', input: 'Query: from and to, in whole minutes since 1970, at most 100 days apart.' })

  await api.cms.routes.public.post('/book', async ({ body, member, ip, ipKey }) => {
    // A box people do not see. Whoever fills it in is told that all is well.
    if (body.website) return refuse(409, 'taken')
    const visitor = member ? `member ${member.id}` : ip && ipKey && !isInternal(ip) ? `visitor ${ipKey}` : ''
    // Every booking sends an email: nobody's inbox is to be filled with them.
    const inbox = !member && typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 200) : ''
    const slow = (visitor ? await slowDown(`book ${visitor}`, 10, 600_000) : null) ?? (member ? null : await slowDown('book guests', 60, 600_000)) ?? (inbox ? await slowDown(`book for ${inbox}`, 10, 3_600_000) : null)
    if (slow) return slow
    const result = await desk.book(body, member)
    if ('ref' in result) return answer(200, result)
    return refuse(result.refused === 'failed' ? 502 : 409, result.refused, { fields: result.fields ?? [] })
  }, { summary: 'Books a place.', input: 'JSON: place, start, end, people, name, email, phone, note, total, due.' })

  await api.cms.routes.public.post('/notify', async ({ body }) => {
    if (!(await isSignedByMidtrans(body, keys().signatureKey))) return refuse(403, 'Not signed by Midtrans.')
    const ref = parsePaymentId(body.order_id)
    // Signed, but not ours: Midtrans' own test notice, or the Online Store on the same account.
    if (!ref) return { ok: true }
    try {
      await desk.settle(ref)
      return { ok: true }
    } catch (err) {
      api.plugin.log(`The notice about booking ${ref} could not be checked:`, err instanceof Error ? err.message : String(err))
      // Midtrans sends it again.
      return refuse(503, 'Try again later.')
    }
  }, { summary: 'Payment notices from Midtrans.', input: 'The JSON Midtrans sends.' })

  // -- One booking, for whoever made it: the member, or whoever has its key.

  async function forVisitor(booking: StoredBooking) {
    const settings = await config()
    const { ref, status, placeId, place, area, by, startAt, endAt, people, name, total, due, visit, message, payment } = booking
    const paid = paidOf(booking)
    const payable = status === 'waiting' && booking.mode === keys().mode && payment?.state === 'open' && Date.parse(payment.expiresAt) > time()
    return {
      ref, status, placeId, place, area, by, start: startAt, end: endAt, people, name, total, due, paid, rest: Math.max(0, total - (paid || due)), visit, message,
      payUrl: payable ? payment.url : '', payToken: payable ? payment.token : '', holdUntil: status === 'waiting' ? (payment?.expiresAt ?? '') : '',
      canCancel: desk.canCancel(booking, settings), when: period(startAt, endAt, settings.zone, settings.language),
    }
  }
  async function ownBooking({ body, member }: Pick<ServerPluginRouteContext, 'body' | 'member'>): Promise<StoredBooking | null> {
    const booking = typeof body.ref === 'string' && body.ref.length <= 40 ? await bookings.get(body.ref) : null
    return booking && desk.isOwn(booking, member, body.key) ? booking : null
  }

  await api.cms.routes.public.post('/booking', async (ctx) => {
    const booking = await ownBooking(ctx)
    if (!booking) return refuse(404, 'notFound')
    let shown = booking
    // Back from paying, perhaps before the notice: ask Midtrans now.
    if (ctx.body.check === true && booking.status === 'waiting' && !(await slowDown(`check ${booking.ref}`, 30, 300_000))) {
      shown = (await desk.check(booking.ref).catch(() => null)) ?? booking
    }
    return answer(200, { now: time(), booking: await forVisitor(shown) })
  }, { summary: 'One booking, for whoever made it.', input: 'JSON: ref, key (or a signed-in member), check.' })

  await api.cms.routes.public.post('/cancel', async (ctx) => {
    const booking = await ownBooking(ctx)
    if (!booking) return refuse(404, 'notFound')
    const slow = await slowDown(`check ${booking.ref}`, 30, 300_000)
    if (slow) return slow
    const cancelled = await desk.cancelByVisitor(booking.ref).catch(() => null)
    return cancelled?.status === 'cancelled' ? answer(200, { now: time(), booking: await forVisitor(cancelled) }) : refuse(409, 'failed')
  }, { summary: 'Cancels a booking, for whoever made it.', input: 'JSON: ref, key (or a signed-in member).' })

  await api.cms.routes.member.get('/mine', async ({ member }) =>
    answer(200, { now: time(), bookings: await Promise.all((await bookings.ofMember(member!.id)).slice(0, 100).map(forVisitor)) }))

  // -- The owner's screen. Bookings name visitors, so they need more than looking at plugins.

  const forOwner = (booking: StoredBooking) => {
    const { key: _key, memberId, payment, ...rest } = booking
    return {
      ...rest, member: memberId !== '', paid: paidOf(booking), method: payment?.method ?? '', paidOnline: payment?.state ?? '', payUntil: payment?.expiresAt ?? '',
    }
  }

  await api.cms.routes.get('/state', 'plugins.configure', async () => {
    const [settings, map, status, site, waiting] = await Promise.all([
      config(), floor(), checks(), api.cms.site.publicUrl(), bookings.page({ todo: true }, 1, 0),
    ])
    const { mode, serverKey, signatureKey, clientKey } = keys()
    const entered = String(api.cms.settings.getAll().clientKey ?? '').trim() !== ''
    return answer(200, {
      config: settings, floor: map, todo: waiting.total, mode, popup: clientKey !== '', hasKey: serverKey !== '', hasSignatureKey: signatureKey !== serverKey,
      checks: [
        ...status,
        ...(entered && !clientKey ? [{ id: 'clientKey', needed: false, where: 'keys', ok: false, text: 'The Midtrans Client Key is not used: it is not a client key, or it belongs to test payments while real ones are on. If you entered a secret key there, take it out.' }] : []),
      ],
      noticeUrl: `${site ?? ''}/_instatic/plugins/${api.plugin.id}/notify`,
      texts: Object.entries(DEFAULT_TEXTS).map(([key, [label, id, en]]) => ({ key, label, standard: settings.language === 'en' ? en : id })),
    })
  })

  await api.cms.routes.post('/config', 'plugins.configure', async ({ body }) => {
    const next = readConfig(body.config)
    const problem = configProblem(next)
    if (problem) return refuse(400, problem)
    await putByKey(records, { key: 'booking', value: JSON.stringify(next) })
    return { ok: true }
  })

  await api.cms.routes.post('/floor', 'plugins.configure', async ({ body }) => {
    const next = readFloor(body.floor)
    const problem = floorProblem(next)
    if (problem) return refuse(400, problem)
    // A place with visitors to come cannot just disappear.
    const busy = await slots.between(minute(), minute() + 3 * 366 * DAY)
    const gone = (await floor()).places.find(({ id }) => (busy.get(id)?.length ?? 0) > 0 && !next.places.some((place) => place.id === id && place.kind === 'place'))
    if (gone) return refuse(409, `${gone.name} still has bookings. Switch it off for visitors instead, or cancel those first.`)
    await records.createIfAbsent({ key: 'floor', value: '{}' })
    const codec = { read: ({ data }: { data: Record<string, unknown> }) => String(data.value), write: (value: string) => ({ key: 'floor', value }) }
    const changed = await changeByKey(records, 'floor', codec, (value) =>
      (readFloor(parseJson(value, {})).revision === next.revision ? JSON.stringify({ ...next, revision: next.revision + 1 }) : value))
    if (!changed || changed.after === changed.before) return refuse(409, 'The map was changed in another window. Reload the page to see it.')
    return { ok: true, revision: next.revision + 1 }
  })

  /** What the live map shows: who is there, who comes next, and until when. */
  await api.cms.routes.get('/live', 'plugins.configure', async () => {
    const found = await bookings.during(minute() - DAY, minute() + DAY)
    const [shown, running] = [found.filter((item) => isAlive(item) && (item.visit === 'running' || item.endAt > minute())), await bookings.running()]
    const all = [...shown, ...running.filter(({ ref }) => !shown.some((item) => item.ref === ref))].sort((a, b) => a.startAt - b.startAt)
    return answer(200, { now: time(), bookings: all.map(forOwner) })
  })

  const filterOf = (query: URLSearchParams) => ({
    status: STATUSES.find((status) => status === query.get('status')),
    todo: query.get('status') === 'todo',
    // What waits for the owner is shown whenever it was for.
    after: query.get('when') === 'coming' && query.get('status') !== 'todo' ? minute() : undefined,
    search: (query.get('search') ?? '').slice(0, 100),
  })
  await api.cms.routes.get('/bookings', 'plugins.configure', async (ctx) => {
    const query = queryOf(ctx)
    const page = await bookings.page(filterOf(query), PAGE_SIZE, Math.max(0, Math.floor(Number(query.get('offset')) || 0)))
    return answer(200, { bookings: page.bookings.map(forOwner), total: page.total })
  })

  await api.cms.routes.get('/bookings/export', 'plugins.configure', async (ctx) => {
    // A cell that starts like a formula is made plain text, so a visitor's name cannot run in the owner's spreadsheet.
    const cell = (value: string | number) => {
      const text = String(value)
      return `"${(typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`
    }
    const { zone, language } = await config()
    const lines = [
      ['Booking', 'Status', 'Visit', 'Area', 'Place', 'When', 'People', 'Name', 'Email', 'Phone', 'Note', 'Price (IDR)', 'Paid online (IDR)', 'Test or live', 'Booked on'],
      ...(await bookings.matching(filterOf(queryOf(ctx)))).map((item) => [
        item.ref, item.status, item.visit, item.area, item.place, period(item.startAt, item.endAt, zone, language), item.people, item.name, item.email, item.phone, item.note,
        item.total, paidOf(item), item.mode, item.placedAt,
      ]),
    ]
    return {
      __response: true, status: 200, body: `\uFEFF${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`,
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="bookings.csv"', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' },
    }
  })

  async function asOwner(work: () => Promise<StoredBooking | null>) {
    try {
      const booking = await work()
      return booking ? answer(200, { booking: forOwner(booking) }) : refuse(404, 'This booking does not exist.')
    } catch (err) {
      if (err instanceof DeskRefusal) return refuse(409, err.message)
      if (!(err instanceof MidtransError)) throw err
      return refuse(502, err.status === 401 ? 'Midtrans did not accept your Server Key.' : 'Midtrans did not answer. Try again in a moment.')
    }
  }
  await api.cms.routes.post('/bookings/add', 'plugins.configure', ({ body }) => asOwner(() => desk.add(body)))
  await api.cms.routes.post('/bookings/act', 'plugins.configure', ({ body }) => asOwner(() => desk.act(cleanText(body.booking, 40), cleanText(body.action, 20), body)))

  // -- In the background.

  await api.cms.schedule.register({ id: 'catch-up', cadence: { interval: 'every', minutes: 5 }, overlap: 'skip', maxDurationMs: 60_000, handler: () => desk.round() })
  await api.cms.schedule.register({
    id: 'deleted-members', cadence: { interval: 'hourly' }, overlap: 'skip', maxDurationMs: 60_000,
    // Members who left while the plugin was not listening.
    async handler() {
      let cursor = ((await records.getByKey('deleted-members'))?.data.value as string | undefined) || null
      for (;;) {
        const page = await api.cms.members.deletedSince(cursor, { limit: 200 })
        for (const id of page.ids) await desk.forget(id)
        cursor = page.nextCursor
        await putByKey(records, { key: 'deleted-members', value: cursor ?? '' })
        if (page.ids.length < 200) return
      }
    },
  })
  await api.cms.hooks.on('member.deleted', ({ memberId }) => desk.forget(memberId))
  await api.cms.hooks.on('mail.failed', async ({ reference }) => {
    const mail = parseMailReference(reference)
    if (mail) await desk.mailFailed(mail.ref, mail.kind)
  })
  await api.cms.members.exportProvider(async (memberId) => ({
    title: 'Bookings',
    data: await Promise.all((await bookings.ofMember(memberId)).map(async (booking) => ({ ...(await forVisitor(booking)), email: booking.email, phone: booking.phone, note: booking.note }))),
  }))
}
