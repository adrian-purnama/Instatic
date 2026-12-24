import { definePluginAdminApp } from '@instatic-cms/plugin-sdk'
import { Alert, Button, Heading, Text } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useState } from 'react'
import type { Check } from '../server/readiness'
import { loadState, messageOf, useStoreApi, type StoreState } from './api'
import { Extras } from './Extras'
import { Orders } from './Orders'
import { Products } from './Products'
import { Settings } from './Settings'
import { STYLES } from './styles'

type Tab = 'orders' | 'products' | 'extras' | 'settings'
const TABS: [Tab, string][] = [['orders', 'Orders'], ['products', 'Products'], ['extras', 'Extras'], ['settings', 'Settings']]

export default definePluginAdminApp(function Store() {
  const call = useStoreApi()
  const [state, setState] = useState<StoreState | null>(null)
  const [tab, setTab] = useState<Tab | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    loadState(call).then(setState, (err) => setError(messageOf(err)))
  }, [call])
  const refresh = async () => setState(await loadState(call))

  if (!state) {
    return (
      <div className="os-store">
        <style>{STYLES}</style>
        {error ? <Alert tone="danger" title="The store could not be loaded">{error}</Alert> : <Text variant="muted">Loading the store…</Text>}
      </div>
    )
  }

  const open = state.checks.filter((check) => !check.ok)
  const closed = open.some((check) => check.needed)
  // A shop that is not set up yet starts at its settings.
  const shown = tab ?? (closed ? 'settings' : 'orders')

  return (
    <div className="os-store">
      <style>{STYLES}</style>
      <header>
        <Heading level={1}>Online Store</Heading>
        <span className="pill" data-strong={closed ? '' : undefined}>{closed ? 'Closed' : state.mode === 'test' ? 'Open for test buyers' : 'Open'}</span>
      </header>
      {open.length > 0 && <Setup checks={open} closed={closed} go={setTab} />}
      <div className="tabs" role="tablist" aria-label="Online Store">
        {TABS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={shown === key} onClick={() => setTab(key)}>{label}{key === 'orders' && state.todo > 0 && <span className="count" aria-label={`${state.todo} to do`}>{state.todo}</span>}</button>)}
      </div>
      {shown === 'orders' && <Orders call={call} changed={refresh} />}
      {shown === 'products' && <Products state={state} call={call} refresh={refresh} />}
      {shown === 'extras' && <Extras state={state} call={call} refresh={refresh} />}
      {shown === 'settings' && <Settings state={state} call={call} refresh={refresh} />}
    </div>
  )
})

function Setup({ checks, closed, go }: { checks: Check[]; closed: boolean; go: (tab: Tab) => void }) {
  return (
    <section className="card" aria-label="Still to do">
      <h2>{closed ? 'Before the store can open' : 'Worth doing'}</h2>
      <ul className="checks">
        {checks.map(({ id, needed, text, where }) => (
          <li key={id}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill={needed ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="8" cy="8" r="6" /></svg>
            <span>{text}</span>
            <span className="go">
              {(where === 'settings' || where === 'products') && <Button variant="ghost" size="sm" onClick={() => go(where)}>Open</Button>}
              {where === 'publish' && <a className="link" href="/admin/site">Open Site</a>}
              {where === 'keys' && <a className="link" href="/admin/plugins">Open Plugins</a>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
