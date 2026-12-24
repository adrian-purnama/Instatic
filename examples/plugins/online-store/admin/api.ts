import { usePluginRoutes } from '@instatic-cms/plugin-sdk/host-hooks'
import type { StoreConfig } from '../shared/config'
import type { TextKey } from '../shared/texts'
import type { OrderNote, OrderStatus, PaymentMode, TaskState } from '../server/order'
import type { MailLog } from '../server/orders'
import type { Check } from '../server/readiness'
import type { Setup } from '../server/setups'
import type { Answer, Detail, OrderFee } from '../shared/parts'

export interface Product extends Setup { id: string; title: string; path: string; price: number | null; ready: boolean; stock: { left: number; held: number } | null }
export interface StoreState {
  config: StoreConfig
  tables: { slug: string; name: string; columns: { id: string; label: string; type: string }[] }[]
  products: Product[]
  checks: Check[]
  /** Paid orders that wait for the owner. */
  todo: number
  mode: PaymentMode
  /** Buyers pay in a window on the site's own page. */
  popup: boolean
  hasKey: boolean
  hasSignatureKey: boolean
  noticeUrl: string
  logo: { width: number; height: number } | null
  texts: { key: TextKey; label: string; standard: string }[]
}
export interface OwnerOrder {
  ref: string; mode: PaymentMode; status: OrderStatus; placedAt: string; paidAt: string; buyerName: string; buyerEmail: string; total: number
  invoice: string; notes: OrderNote[]; mail: MailLog; method: string
  lines: { title: string; price: number; quantity: number; warnings: string[]; details: Detail[]; task: string | null }[]
  fees: OrderFee[]; answers: Answer[]; task: TaskState; news: string
}

export const RUNTIME = '/admin/api/cms/plugins/oursolution.store/runtime'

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

/**
 * What the store knows about itself, plus one thing only the browser can see:
 * pages published before the plugin was installed do not load its script.
 */
export async function loadState(call: Call): Promise<StoreState> {
  const state = await call<StoreState>('state')
  if (!state.config.pages.checkout) return state
  const page = await fetch(state.config.pages.checkout, { credentials: 'omit', cache: 'no-store' }).then((answer) => answer.text(), () => null)
  const ok = page === null || page.includes('/plugins/oursolution.store/')
  return { ...state, checks: [...state.checks, { id: 'published', needed: false, where: 'publish', ok, text: 'Publish the site once, so its pages load the store. Until then its buttons do nothing.' }] }
}

/** One function per set of routes, so an effect that names it runs once. */
const calls = new WeakMap<Routes, Call>()
export function useStoreApi(): Call {
  const routes = usePluginRoutes()
  const known = calls.get(routes)
  if (known) return known
  const call = createCall(routes)
  calls.set(routes, call)
  return call
}
