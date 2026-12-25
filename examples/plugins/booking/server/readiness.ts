/** What still stands between the owner and the first booking, in the words of the setup list. */
import type { BookingConfig } from '../shared/config'
import type { Floor } from '../shared/places'
import type { MidtransKeys } from './midtrans'

export interface Check {
  id: string
  ok: boolean
  /** Nobody can book until this is right. */
  needed: boolean
  text: string
  where: 'settings' | 'places' | 'keys' | 'site' | 'publish'
}

export function readiness(config: BookingConfig, { places }: Floor, keys: MidtransKeys, site: string | null): Check[] {
  const open = places.filter(({ kind, on }) => kind === 'place' && on)
  const paid = open.some(({ payment }) => payment !== 'none')
  const wrongKey = keys.mode === 'live' && keys.serverKey.startsWith('SB-')
  return [
    { id: 'places', needed: true, where: 'places', ok: open.length > 0, text: 'Put your first place on the map.' },
    { id: 'page', needed: true, where: 'settings', ok: config.pages.booking !== '', text: 'Choose the page that shows one booking.' },
    { id: 'login', needed: true, where: 'settings', ok: config.guests || config.pages.login !== '', text: 'Choose your sign-in page, or let guests book.' },
    { id: 'address', needed: true, where: 'site', ok: site !== null, text: 'The website needs its public address, so emails and Midtrans can link back.' },
    ...(paid ? [{
      id: 'keys', needed: false, where: 'keys' as const, ok: keys.serverKey !== '' && !wrongKey,
      text: wrongKey ? 'Real payments are on, but this is a Midtrans test key.' : 'Enter your Midtrans Server Key. Until then, places with a payment cannot be booked.',
    }] : []),
    ...(paid && keys.mode === 'test' ? [{ id: 'testers', needed: false, where: 'settings' as const, ok: config.testers.length > 0, text: 'Test mode: enter who may make test payments.' }] : []),
    { id: 'notice', needed: false, where: 'settings', ok: config.noticeAddress !== '', text: 'Enter where to email you about a new booking.' },
  ]
}
