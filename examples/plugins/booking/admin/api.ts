import { usePluginRoutes } from '@instatic-cms/plugin-sdk/host-hooks'
import type { Booking } from '../server/booking'
import type { MailLog } from '../server/bookings'
import type { Check } from '../server/readiness'
import type { BookingConfig } from '../shared/config'
import type { Floor } from '../shared/places'
import type { TextKey } from '../shared/texts'

export interface BookingState {
  config: BookingConfig
  floor: Floor
  checks: Check[]
  /** Bookings that wait for the owner. */
  todo: number
  mode: 'test' | 'live'
  /** Visitors pay in a window on the site's own page. */
  popup: boolean
  hasKey: boolean
  hasSignatureKey: boolean
  noticeUrl: string
  texts: { key: TextKey; label: string; standard: string }[]
}
export interface OwnerBooking extends Omit<Booking, 'key' | 'memberId' | 'payment'> {
  member: boolean
  paid: number
  method: string
  /** Empty: nothing was to be paid online. */
  paidOnline: '' | 'open' | 'paid' | 'refunded' | 'closed'
  payUntil: string
  mail: MailLog
}

export const RUNTIME = '/admin/api/cms/plugins/oursolution.booking/runtime'
export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.')

type Routes = ReturnType<typeof usePluginRoutes>

/** Asks the plugin's own server. Rejects with its words when it refuses. */
function createCall(routes: Routes) {
  return async function call<T>(path: string, body?: unknown): Promise<T> {
    const response = await routes.fetch(path, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const answer = (await response.json().catch(() => ({}))) as T & { error?: string }
    if (!response.ok) throw new Error(answer.error ?? `The site answered ${response.status}.`)
    return answer
  }
}
export type Call = ReturnType<typeof createCall>

/** One thing only the browser can see: pages published before the plugin was installed do not load its script. */
export async function loadState(call: Call): Promise<BookingState> {
  const state = await call<BookingState>('state')
  const path = state.config.pages.book || state.config.pages.booking
  if (!path) return state
  const page = await fetch(path, { credentials: 'omit', cache: 'no-store' }).then((answer) => answer.text(), () => null)
  const ok = page === null || page.includes('/plugins/oursolution.booking/')
  return { ...state, checks: [...state.checks, { id: 'published', needed: false, where: 'publish', ok, text: 'Publish the site once, so its pages load Booking. Until then nothing shows there.' }] }
}

/** One function per set of routes, so an effect that names it runs once. */
const calls = new WeakMap<Routes, Call>()
export function useBookingApi(): Call {
  const routes = usePluginRoutes()
  const known = calls.get(routes)
  if (known) return known
  const call = createCall(routes)
  calls.set(routes, call)
  return call
}
