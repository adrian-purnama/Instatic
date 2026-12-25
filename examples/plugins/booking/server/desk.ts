/**
 * What the front desk does: take bookings, find out what was paid, run the
 * visits, and put right what was missed. Routes and the round are thin callers.
 *
 * Two rules hold everywhere. A place is only ever given by `slots.put`, so
 * nothing is confirmed that was not free. And money is matched in one place,
 * `settle`: whatever prompted it, Midtrans is asked and its answer decides.
 */
import type { ServerPluginApi, ServerPluginMember } from '@instatic-cms/plugin-sdk'
import { cleanText } from '../shared/clean'
import { EMAIL, type BookingConfig } from '../shared/config'
import type { Floor, Place } from '../shared/places'
import { dueOf, minuteOf, periodProblem, priceOf } from '../shared/rules'
import { applyPayment, claimsPlace, expire, isAlive, slotGoal, withNote, type Booking } from './booking'
import { isMailDue, isUnfinished, NO_MAIL, type BookingStore, type MailKind, type MailLog, type StoredBooking } from './bookings'
import { randomCode, sameText } from './bytes'
import { sendDueMail } from './mail'
import { lookUpPayment, openPaymentPage, type MidtransKeys } from './midtrans'
import { createLocks } from './records'
import type { SlotStore } from './slots'

export interface DeskDeps {
  api: ServerPluginApi
  bookings: BookingStore
  slots: SlotStore
  config: () => Promise<BookingConfig>
  floor: () => Promise<Floor>
  keys: () => MidtransKeys
  /** Null when visitors can book, else why not. */
  closedBecause: () => Promise<string | null>
  /** The clock, in milliseconds. */
  now: () => number
}

export type Refusal = 'closed' | 'signIn' | 'unavailable' | 'details' | 'time' | 'taken' | 'priceChanged' | 'tooMany' | 'failed'
/** `url` and `token` are empty when nothing is paid now. */
export type BookResult = { ref: string; key: string; url: string; token: string } | { refused: Refusal; fields?: string[] }
/** The owner's own word for why something cannot be done. */
export class DeskRefusal extends Error {}

/** A payment can arrive in the last second its page is open. */
const GRACE = 5
/** Open bookings one email address can have at a time, so nobody fills the calendar alone. */
const MOST_OPEN = { guest: 4, member: 20 }
/** Longer than the round takes to come by, for a booking whose place was not made firm at once. */
const UNTIL_ROUND = 10
/** A visit nobody ended is closed after this long. */
const FORGOTTEN = 12 * 60

type Json = Record<string, unknown>
export type Desk = ReturnType<typeof createDesk>

export function createDesk({ api, bookings, slots, config, floor, keys, closedBecause, now }: DeskDeps) {
  const withLock = createLocks()
  const minute = () => minuteOf(now())
  const iso = () => new Date(now()).toISOString()
  const site = async () => (await api.cms.site.publicUrl())?.replace(/\/+$/, '') ?? null
  /** Someone who came early has the place from then on. */
  const beginOf = ({ startAt, startedAt }: Booking) => (startedAt ? Math.min(startAt, minuteOf(startedAt)) : startAt)
  const blockOf = (booking: Booking, until = 0) => ({ ref: booking.ref, start: beginOf(booking), end: booking.endAt + booking.gap, until })

  const mayPay = async (email: string) => keys().mode === 'live' || (await config()).testers.includes(email.toLowerCase())
  const isOwn = (booking: StoredBooking, member: ServerPluginMember | null, key: unknown) =>
    (member !== null && booking.memberId === member.id) || (typeof key === 'string' && booking.key !== '' && sameText(booking.key, key))

  // -- Changing a booking.

  /**
   * The place as the booking has it now. For when a place was taken or made
   * longer, but the booking changed before it could be written down: the two
   * may not drift apart, or a place stays closed that nobody booked.
   */
  async function putRight({ ref, placeId }: Booking): Promise<void> {
    const current = await bookings.get(ref)
    if (current && current.slot === 'firm' && slotGoal(current) === 'firm' && current.visit !== 'ended') await slots.put(placeId, blockOf(current))
    else if (current?.slot !== 'held') await slots.free(placeId, ref)
  }

  function mailsAfter(before: StoredBooking | null, after: StoredBooking): MailKind[] {
    const was = before?.status
    if (after.status === was) return []
    const byVisitor = after.notes.includes('cancelled_by_visitor')
    switch (after.status) {
      case 'asked': return ['asked', 'ownerNew']
      case 'confirmed': return was === 'asked' || was === 'attention' || after.source === 'owner' ? ['confirmed'] : ['confirmed', 'ownerNew']
      case 'declined': return ['declined']
      case 'expired': return was === 'asked' ? ['declined'] : []
      case 'attention': return ['ownerNew']
      case 'cancelled': return was === 'waiting' ? [] : [byVisitor ? 'ownerCancelled' : 'cancelled']
      default: return []
    }
  }
  const withMails = (log: MailLog, kinds: MailKind[]): MailLog =>
    (kinds.length === 0 ? log : { states: { ...log.states, ...Object.fromEntries(kinds.map((kind) => [kind, 'due' as const])) }, tries: 0 })

  /** Changes a booking by a rule, and does what follows from it. */
  async function update(ref: string, rule: (booking: StoredBooking) => StoredBooking): Promise<StoredBooking | null> {
    const changed = await bookings.change(ref, (booking) => {
      const next = rule(booking)
      return next === booking ? booking : { ...next, mail: withMails(next.mail, mailsAfter(booking, next)) }
    })
    return changed && finish(changed.after)
  }

  /** The place and the emails: whatever is still to be done. A failure here is made up for by the round. */
  async function finish(booking: StoredBooking): Promise<StoredBooking> {
    if (!isUnfinished(booking)) return booking
    return withLock(`finish ${booking.ref}`, async () => {
      let current = (await bookings.get(booking.ref)) ?? booking
      try {
        const goal = slotGoal(current)
        if (goal !== current.slot) {
          let slot = goal
          if (goal === 'firm') slot = (await slots.put(current.placeId, blockOf(current))) ? 'firm' : 'lost'
          else if (goal === 'free') await slots.free(current.placeId, current.ref)
          current = (await bookings.change(current.ref, (item) => {
            // Something else happened meanwhile: the next round looks again.
            if (slotGoal(item) !== goal) return item
            if (slot !== 'lost') return { ...item, slot }
            const lost = withNote({ ...item, slot, status: 'attention' as const }, 'place_taken')
            return { ...lost, mail: withMails(item.mail, ['ownerNew']) }
          }))?.after ?? current
          if (slot === 'firm' && current.slot !== 'firm') await putRight(current)
        }
        if (isMailDue(current.mail)) {
          const sent = await sendDueMail(api, current, await config(), await site())
          // Only what was tried here: another email can have come due since.
          const tried = Object.entries(sent.states).filter(([kind]) => current.mail.states[kind as MailKind] === 'due')
          current = (await bookings.change(current.ref, (item) => ({ ...item, mail: { states: { ...item.mail.states, ...Object.fromEntries(tried) }, tries: sent.tries } })))?.after ?? current
        }
      } catch (err) {
        api.plugin.log(`Not everything is done yet for booking ${booking.ref}:`, err instanceof Error ? err.message : String(err))
      }
      return current
    })
  }

  // -- Booking.

  /** Name, email and the rest as the visitor typed them, or which are missing or wrong. */
  function readDetails(body: Json, member: ServerPluginMember | null, settings: BookingConfig, place: Place) {
    const people = Number(body.people)
    const known = member?.profile[settings.nameField]
    const details = {
      name: cleanText(body.name, 100) || (typeof known === 'string' ? cleanText(known, 100) : ''),
      email: member ? member.email : cleanText(body.email, 200).toLowerCase(),
      phone: settings.phone === 'no' ? '' : cleanText(body.phone, 40),
      note: settings.note ? cleanText(body.note, 500) : '',
      people: place.seats > 0 ? people : 0,
    }
    const digits = details.phone.replace(/\D/g, '').length
    const wrong = [
      !details.name && 'name',
      !EMAIL.test(details.email) && 'email',
      (details.phone ? digits < 6 || digits > 16 : settings.phone === 'required') && 'phone',
      place.seats > 0 && !(Number.isInteger(people) && people >= 1 && people <= place.seats) && 'people',
    ].filter((field): field is string => field !== false)
    return { details, wrong }
  }

  function newBooking(place: Place, area: string, start: number, end: number, zone: number) {
    const total = priceOf(place, start, end, zone)
    return {
      ref: `BK-${randomCode(8)}`, key: randomCode(24), placeId: place.id, place: place.name, area, by: place.by,
      startAt: start, endAt: end, gap: place.by === 'time' ? place.gap : 0, total, hourly: place.by === 'time' && place.per === 'hour' ? place.price : 0,
      placedAt: iso(), visit: '' as const, startedAt: '', endedAt: '', slot: 'held' as const, message: '', notes: [], mail: NO_MAIL,
    }
  }
  /** Writes a booking down once it has its place. False when someone else has it. */
  async function take(booking: StoredBooking, until: number, own = ''): Promise<StoredBooking | null> {
    if (!(await slots.put(booking.placeId, blockOf(booking, until), own))) return null
    if (await bookings.add(booking)) return booking
    throw new Error('two bookings drew the same number')
  }

  async function book(body: Json, member: ServerPluginMember | null): Promise<BookResult> {
    const [settings, { places, areas }] = await Promise.all([config(), floor()])
    if (await closedBecause()) return { refused: 'closed' }
    if (!member && !settings.guests) return { refused: 'signIn' }
    const place = places.find(({ id, kind, on }) => id === body.place && kind === 'place' && on)
    if (!place) return { refused: 'unavailable' }
    const { details, wrong } = readDetails(body, member, settings, place)
    if (wrong.length > 0) return { refused: 'details', fields: wrong }
    const [start, end] = [Number(body.start), Number(body.end)]
    if (periodProblem(place, start, end, settings, minute())) return { refused: 'time' }

    const fresh = newBooking(place, areas.find(({ id }) => id === place.area)?.name ?? '', start, end, settings.zone)
    const due = dueOf(place, fresh.total)
    const midtrans = keys()
    const publicUrl = await site()
    if (due > 0 && (!midtrans.serverKey || !publicUrl || !(await mayPay(details.email)))) return { refused: 'closed' }
    // The price is always ours. The visitor's copy is only compared, so nobody pays a sum they did not see.
    if (Number(body.total) !== fresh.total || Number(body.due) !== due) return { refused: 'priceChanged' }

    return withLock(`email ${details.email}`, async (): Promise<BookResult> => {
      // The unpaid booking this visitor came from, when they went back and chose again.
      const replaces = body.replaces && typeof body.replaces === 'object' ? (body.replaces as Json) : {}
      const found = typeof replaces.ref === 'string' ? await bookings.get(replaces.ref.slice(0, 40)) : null
      const earlier = found && found.status === 'waiting' && found.payment?.state === 'open' && isOwn(found, member, replaces.key) ? found : null
      if (earlier && due === earlier.due && earlier.placeId === place.id && earlier.startAt === start && earlier.endAt === end
        && earlier.mode === midtrans.mode && earlier.payment!.url && Date.parse(earlier.payment!.expiresAt) > now() + 2 * 60_000) {
        await bookings.change(earlier.ref, (item) => ({ ...item, ...details, memberId: member?.id ?? item.memberId }))
        return { ref: earlier.ref, key: earlier.key, url: earlier.payment!.url, token: earlier.payment!.token }
      }
      const open = (await bookings.ofEmail(details.email, minute())).filter((item) => isAlive(item) && item.ref !== earlier?.ref)
      if (open.length >= (member ? MOST_OPEN.member : MOST_OPEN.guest)) return { refused: 'tooMany' }

      const expiresAt = new Date(now() + settings.expiryMinutes * 60_000).toISOString()
      // Written down before Midtrans hears of it, so a payment can never arrive for a booking we do not know.
      const booking = await take({
        ...fresh, ...details, due, source: 'site', memberId: member?.id ?? '', mode: due > 0 ? midtrans.mode : '',
        status: due > 0 ? 'waiting' : place.approve ? 'asked' : 'confirmed',
        payment: due > 0 ? { state: 'open', expiresAt, url: '', token: '', method: '', amount: 0 } : null,
        mail: due > 0 ? NO_MAIL : withMails(NO_MAIL, place.approve ? ['asked', 'ownerNew'] : ['confirmed', 'ownerNew']),
      }, minute() + (due > 0 ? settings.expiryMinutes + GRACE : UNTIL_ROUND), earlier?.ref)
      if (!booking) return { refused: 'taken' }
      if (earlier) await update(earlier.ref, (item) => (item.status === 'waiting' ? withNote({ ...item, status: 'cancelled' as const }, 'cancelled_by_visitor') : item))
      if (due === 0) {
        const done = await finish(booking)
        return done.status === 'attention' ? { refused: 'taken' } : { ref: booking.ref, key: booking.key, url: '', token: '' }
      }
      try {
        const page = await openPaymentPage(midtrans, {
          ref: booking.ref, title: place.name, amount: due, name: details.name, email: details.email, expiryMinutes: settings.expiryMinutes,
          returnUrl: `${publicUrl}${settings.pages.booking}?booking=${booking.ref}`,
          noticeUrl: `${publicUrl}/_instatic/plugins/${api.plugin.id}/notify`,
        })
        await bookings.change(booking.ref, (item) => ({ ...item, payment: item.payment && { ...item.payment, ...page } }))
        return { ref: booking.ref, key: booking.key, ...page }
      } catch (err) {
        api.plugin.log(`The payment page of booking ${booking.ref} could not be opened:`, err instanceof Error ? err.message : String(err))
        // Nobody can pay for it, so the place opens at once.
        await update(booking.ref, (item) => (item.status === 'waiting' ? { ...item, status: 'cancelled', payment: item.payment && { ...item.payment, state: 'closed' } } : item))
        return { refused: 'failed' }
      }
    })
  }

  // -- Finding out what was paid.

  /**
   * Asks Midtrans about a booking and acts on the answer. Safe to repeat at any
   * time. Rejects when Midtrans could not be asked, so the caller tries again.
   */
  async function settle(ref: string): Promise<void> {
    const known = await bookings.get(ref)
    const midtrans = keys()
    // The other mode's keys cannot ask about it. It stays as it is until the mode is back.
    if (!known?.payment || known.mode !== midtrans.mode) return
    const answer = await lookUpPayment(midtrans, ref)
    if (!answer) return
    // The place first: a paid booking is only confirmed once it has it.
    const claims = claimsPlace(known, applyPayment(known, answer))
    const got = claims && known.endAt > minute() && (await slots.put(known.placeId, blockOf(known)))
    const after = await update(ref, (booking) => {
      const next = applyPayment(booking, answer)
      if (!claimsPlace(booking, next)) return next
      return got ? { ...next, slot: 'firm' } : { ...withNote(next, 'place_taken'), status: 'attention', slot: 'lost' }
    })
    // Cancelled in between: the place just taken goes back.
    if (got && after?.slot !== 'firm') await putRight(known)
  }

  /** Looks at a booking again: its payment, and whether its time to pay or to be answered has passed. */
  async function check(ref: string): Promise<StoredBooking | null> {
    await settle(ref)
    return update(ref, (booking) => (booking.mode && booking.mode !== keys().mode ? booking : expire(booking, minute())))
  }

  // -- The visitor's own booking.

  const canCancel = (booking: Booking, { cancelHours }: BookingConfig) =>
    booking.visit === '' && (booking.status === 'waiting' || booking.status === 'asked'
      || (booking.status === 'confirmed' && cancelHours !== null && booking.startAt - minute() >= cancelHours * 60 && booking.startAt > minute()))

  /** Null when it can no longer be cancelled. */
  async function cancelByVisitor(ref: string): Promise<StoredBooking | null> {
    // Perhaps it was paid a moment ago: then the rule for paid ones counts.
    const [current, settings] = await Promise.all([check(ref), config()])
    if (!current || !canCancel(current, settings)) return null
    return update(ref, (booking) => (canCancel(booking, settings) ? withNote({ ...booking, status: 'cancelled' as const }, 'cancelled_by_visitor') : booking))
  }

  // -- The owner's desk.

  /** A booking the owner writes in: a phone call, or someone at the door. Opening hours do not bind them, other bookings do. */
  async function add(body: Json): Promise<StoredBooking> {
    const [settings, { places, areas }] = await Promise.all([config(), floor()])
    const place = places.find(({ id, kind }) => id === body.place && kind === 'place')
    if (!place) throw new DeskRefusal('Choose a place.')
    const starts = body.begin === true
    const start = starts ? minute() : Number(body.start)
    const end = starts ? start + Number(body.minutes) : Number(body.end)
    if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start || end - start > 366 * 1440) throw new DeskRefusal('Check the start and the end.')
    if (end <= minute()) throw new DeskRefusal('That time is over already.')
    const email = cleanText(body.email, 200).toLowerCase()
    if (email && !EMAIL.test(email)) throw new DeskRefusal('That is not an email address.')
    const people = Number(body.people)
    const booking = await take({
      ...newBooking(place, areas.find(({ id }) => id === place.area)?.name ?? '', start, end, settings.zone),
      name: cleanText(body.name, 100), email, phone: cleanText(body.phone, 40), note: cleanText(body.note, 500), people: Number.isInteger(people) && people > 0 ? people : 0,
      due: 0, source: 'owner', memberId: '', mode: '', status: 'confirmed', payment: null,
      ...(starts ? { visit: 'running' as const, startedAt: iso() } : { mail: withMails(NO_MAIL, email ? ['confirmed'] : []) }),
    }, minute() + UNTIL_ROUND)
    if (!booking) throw new DeskRefusal(`${place.name} is not free for all of that time.`)
    return finish(booking)
  }

  const need = (ok: boolean, words: string) => { if (!ok) throw new DeskRefusal(words) }

  const ACTIONS: Record<string, (booking: StoredBooking, body: Json) => Promise<StoredBooking | null>> = {
    async approve(booking, body) {
      need(booking.status === 'asked' || booking.status === 'attention', 'This booking does not wait for you.')
      need(booking.endAt > minute(), 'That time is over already.')
      need(await slots.put(booking.placeId, blockOf(booking)), `${booking.place} was given to someone else for that time.`)
      const after = await update(booking.ref, (item) => (item.status === booking.status ? { ...item, status: 'confirmed', slot: 'firm', message: cleanText(body.message, 1000) } : item))
      if (after?.status !== 'confirmed') await putRight(booking)
      return after
    },
    decline: (booking, body) => update(booking.ref, (item) => (item.status === 'asked' ? { ...item, status: 'declined', message: cleanText(body.message, 1000) } : item)),
    cancel: (booking, body) => update(booking.ref, (item) =>
      (isAlive(item) || item.status === 'attention') && item.visit === '' ? { ...item, status: 'cancelled', message: cleanText(body.message, 1000) } : item),
    /** Moves no money: the owner did that in Midtrans or by bank transfer. */
    refunded: (booking) => update(booking.ref, (item) => (item.payment?.state !== 'paid' ? item : {
      ...withNote(item, 'refunded_by_owner'), status: 'refunded', payment: { ...item.payment, state: 'refunded' },
    })),
    check: (booking) => check(booking.ref),
    async start(booking) {
      const at = minute()
      need(booking.status === 'confirmed' && booking.visit === '', 'This visit cannot start.')
      need(booking.endAt > at, 'That time is over already.')
      const early = { ...booking, startAt: Math.min(booking.startAt, at) }
      need(await slots.put(booking.placeId, blockOf(early)), `${booking.place} is still taken.`)
      const after = await update(booking.ref, (item) => (item.status === 'confirmed' && item.visit === '' ? { ...item, visit: 'running', startedAt: iso() } : item))
      if (after?.visit !== 'running') await putRight(booking)
      return after
    },
    async extend(booking, body) {
      const minutes = Number(body.minutes)
      need(Number.isInteger(minutes) && minutes >= 5 && minutes <= 1440, 'Extend by 5 minutes to 24 hours.')
      need(booking.status === 'confirmed' && booking.by === 'time' && booking.visit !== 'ended' && booking.visit !== 'noshow', 'This booking cannot be extended.')
      const longer = { ...booking, endAt: booking.endAt + minutes }
      need(await slots.put(booking.placeId, blockOf(longer)), `${booking.place} is booked by someone else right after this.`)
      // From the version that was looked at: two taps are two extensions, never a longer visit than the place was given for.
      const after = await update(booking.ref, (item) => (item.endAt === booking.endAt && item.visit === booking.visit && item.status === booking.status
        ? { ...item, endAt: longer.endAt, total: item.total + Math.round((item.hourly * minutes) / 60) } : item))
      if (after?.endAt !== longer.endAt) await putRight(booking)
      need(after?.endAt === longer.endAt, 'This booking just changed. Try again.')
      return after
    },
    end: (booking) => endVisit(booking, minute()),
    async noshow(booking) {
      need(booking.status === 'confirmed' && booking.visit === '' && booking.startAt <= minute(), 'It has not begun yet.')
      return update(booking.ref, (item) => (item.visit === '' ? { ...item, visit: 'noshow' } : item))
    },
    async erase(booking) {
      need(!isAlive(booking) || booking.endAt < minute(), 'This booking is still to come. Cancel it first.')
      return update(booking.ref, erased)
    },
  }
  const erased = (booking: StoredBooking): StoredBooking => ({ ...booking, memberId: '', name: '', email: '', phone: '', note: '', message: '', key: '' })

  /** Ends a visit, and opens the rest of its time for others. */
  async function endVisit(booking: StoredBooking, at: number): Promise<StoredBooking | null> {
    need(booking.visit === 'running', 'This visit is not going on.')
    const start = beginOf(booking)
    if (at < booking.endAt) await slots.put(booking.placeId, { ref: booking.ref, start, end: Math.max(start + 1, at + booking.gap), until: 0 })
    return update(booking.ref, (item) => (item.visit === 'running' ? { ...item, visit: 'ended', endedAt: new Date(at * 60_000).toISOString() } : item))
  }

  async function act(ref: string, action: string, body: Json): Promise<StoredBooking | null> {
    const booking = await bookings.get(ref)
    if (!booking) return null
    if (!Object.hasOwn(ACTIONS, action)) throw new DeskRefusal('That cannot be done.')
    return withLock(`act ${ref}`, async () => ACTIONS[action]!((await bookings.get(ref)) ?? booking, body))
  }

  // -- In the background.

  /** Payments whose notice never came, bookings whose time ran out, reminders, and emails that did not work out. */
  async function round(budgetMs = 45_000): Promise<void> {
    const until = Date.now() + budgetMs
    async function each(list: StoredBooking[], work: (booking: StoredBooking) => Promise<unknown>) {
      for (const booking of list) {
        if (Date.now() >= until) return
        await work(booking).catch((err) => api.plugin.log(`Booking ${booking.ref} could not be looked at:`, err instanceof Error ? err.message : String(err)))
      }
    }
    await each(await bookings.unfinished(), finish)
    // Longest waiting first, so a long list cannot keep the same ones out.
    const waiting = (await bookings.ofStatus('waiting')).sort((a, b) => (a.placedAt < b.placedAt ? -1 : 1))
    await each(waiting, ({ ref }) => check(ref))
    await each((await bookings.ofStatus('asked')).filter(({ startAt }) => startAt <= minute()), ({ ref }) => check(ref))
    await each((await bookings.running()).filter(({ endAt }) => endAt + FORGOTTEN < minute()), (booking) => endVisit(booking, booking.endAt))
    const { reminderHours } = await config()
    if (reminderHours === 0) return
    const ahead = minute() + reminderHours * 60
    const soon = (await bookings.during(minute(), ahead)).filter(({ status, startAt, visit, placedAt, mail }) =>
      // Someone who booked just now does not need reminding.
      status === 'confirmed' && visit === '' && startAt > minute() && !mail.states.reminder && minuteOf(placedAt) < startAt - reminderHours * 60)
    await each(soon, ({ ref }) => update(ref, (item) => (item.status === 'confirmed' && !item.mail.states.reminder ? { ...item, mail: withMails(item.mail, ['reminder']) } : item)))
  }

  return {
    book, settle, check, add, act, round, isOwn, canCancel, cancelByVisitor,
    async mailFailed(ref: string, kind: MailKind): Promise<void> {
      await bookings.change(ref, (item) => (item.mail.states[kind] === 'sent' ? { ...item, mail: { ...item.mail, states: { ...item.mail.states, [kind]: 'failed' } } } : item))
    },
    /** The member deleted their account: what is still to come is cancelled, and nothing says any more who it was. */
    async forget(memberId: string): Promise<void> {
      for (const { ref } of await bookings.ofMember(memberId)) {
        await update(ref, (item) => erased(isAlive(item) && item.visit === '' && item.endAt > minute() ? withNote({ ...item, status: 'cancelled' as const }, 'cancelled_by_visitor') : item))
      }
    },
  }
}
