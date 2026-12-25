/** The emails about a booking. Whether one arrives never decides whether the booking counts. */
import type { ServerPluginApi } from '@instatic-cms/plugin-sdk'
import type { BookingConfig } from '../shared/config'
import { period, rupiah } from '../shared/format'
import { MAIL_KINDS, type MailKind, type MailLog, type MailState, type StoredBooking } from './bookings'

/** Five minutes apart: a day of trying before the owner is told it failed. */
const MAX_TRIES = 288
const TEMPLATES: Record<MailKind, string> = {
  asked: 'asked', confirmed: 'confirmed', declined: 'declined', cancelled: 'cancelled', reminder: 'reminder', ownerNew: 'new-booking', ownerCancelled: 'visitor-cancelled',
}

/** Written as a mail's reference, and read back when its outcome is reported. */
export function parseMailReference(reference: unknown): { ref: string; kind: MailKind } | null {
  const [ref, name] = String(reference ?? '').split('.')
  const kind = MAIL_KINDS.find((item) => item === name)
  return ref && kind ? { ref, kind } : null
}
/** An email's text may not hold what looks like an address, and a place can be called "VIP/2" or "R.1". */
export const mailText = (text: string, instead: string) => text.replace(/[^\p{L}\p{N} ,()+&#'-]/gu, ' ').replace(/ +/g, ' ').trim() || instead

export async function sendDueMail(api: ServerPluginApi, booking: StoredBooking, config: BookingConfig, site: string | null): Promise<MailLog> {
  const { mail, ref } = booking
  if (!site) return { ...mail, tries: mail.tries + 1 }
  const states = { ...mail.states }
  const facts = {
    booking: ref, place: mailText(booking.place, ref), when: period(booking.startAt, booking.endAt, config.zone, config.language), total: rupiah(booking.total),
  }
  // Behind the #, so the key is never sent to a server or written in its logs.
  const bookingLink = `${site}${config.pages.booking}?booking=${ref}#${booking.key}`
  for (const kind of MAIL_KINDS) {
    if (states[kind] !== 'due') continue
    const toOwner = kind === 'ownerNew' || kind === 'ownerCancelled'
    const to = toOwner ? config.noticeAddress && { address: config.noticeAddress } : booking.memberId ? { member: booking.memberId } : booking.email && { address: booking.email }
    let state: MailState = 'off'
    if (to) {
      try {
        const answer = await api.cms.mail.send({
          template: `${TEMPLATES[kind]}-${config.language}`, to, reference: `${ref}.${kind}`,
          variables: { ...facts, ...(toOwner ? { adminLink: `${site}/admin` } : { bookingLink }) },
        })
        state = answer === 'disabled' ? 'off' : 'sent'
      } catch (err) {
        // The message can name an address: only its first words are written down.
        api.plugin.log(`The ${kind} email of booking ${ref} was not sent:`, err instanceof Error ? err.message.split(':')[0]!.slice(0, 80) : 'unknown error')
        state = mail.tries + 1 >= MAX_TRIES ? 'failed' : 'due'
      }
    }
    states[kind] = state
  }
  return { states, tries: mail.tries + 1 }
}
