import { usePluginRoutes } from '@instatic-cms/plugin-sdk/host-hooks'
import type { Alert, Config } from '../shared/alert'
import type { Column } from '../shared/message'

export interface Table { slug: string; name: string; columns: Column[] }
export interface State {
  config: Config
  hasToken: boolean
  alerts: Alert[]
  tables: Table[]
  /** By `alert id.channel`. */
  results: Record<string, { sentAt: string; problem: string } | undefined>
  site: string | null
}

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong. Try again.')

type Routes = ReturnType<typeof usePluginRoutes>

/** Asks the plugin's own server. Rejects with its words when it refuses. */
function createCall(routes: Routes) {
  return async function call<T = unknown>(path: string, body?: unknown): Promise<T> {
    const response = await routes.fetch(path, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const answer = (await response.json().catch(() => ({}))) as T & { error?: string }
    if (!response.ok) throw new Error(answer.error ?? `The site answered ${response.status}.`)
    return answer
  }
}
export type Call = ReturnType<typeof createCall>

/** One function per set of routes, so an effect that names it runs once. */
const calls = new WeakMap<Routes, Call>()
export function useCall(): Call {
  const routes = usePluginRoutes()
  const known = calls.get(routes)
  if (known) return known
  const call = createCall(routes)
  calls.set(routes, call)
  return call
}
