import { definePluginAdminApp } from '@instatic-cms/plugin-sdk'
import { Alert, Button, Heading, Text } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useState } from 'react'
import type { Check } from '../server/readiness'
import { loadState, messageOf, useBookingApi, type BookingState } from './api'
import { Bookings } from './Bookings'
import { Now } from './Now'
import { Places } from './Places'
import { Settings } from './Settings'
import { STYLES } from './styles'

type Tab = 'now' | 'bookings' | 'places' | 'settings'
const TABS: [Tab, string][] = [['now', 'Now'], ['bookings', 'Bookings'], ['places', 'Places'], ['settings', 'Settings']]

export default definePluginAdminApp(function BookingApp() {
  const call = useBookingApi()
  const [state, setState] = useState<BookingState | null>(null)
  const [tab, setTab] = useState<Tab | null>(null)
  const [error, setError] = useState('')
  /** Unsaved work on the tab that is open. */
  const [unsaved, setUnsaved] = useState(false)

  useEffect(() => {
    loadState(call).then(setState, (err) => setError(messageOf(err)))
  }, [call])
  useEffect(() => {
    if (!unsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])
  const refresh = async () => setState(await loadState(call))
  function go(next: Tab) {
    if (unsaved && next !== tab && !confirm('Leave without saving your changes?')) return
    setUnsaved(false)
    setTab(next)
  }

  if (!state) {
    return (
      <div className="os-booking">
        <style>{STYLES}</style>
        {error ? <Alert tone="danger" title="Booking could not be loaded">{error}</Alert> : <Text variant="muted">Loading…</Text>}
      </div>
    )
  }

  const open = state.checks.filter((check) => !check.ok)
  const closed = open.some((check) => check.needed)
  // A plugin that is not set up yet starts at the map.
  const shown = tab ?? (state.floor.places.length === 0 ? 'places' : closed ? 'settings' : 'now')

  return (
    <div className="os-booking">
      <style>{STYLES}</style>
      <header>
        <Heading level={1}>Booking</Heading>
        <span className="pill" data-strong={closed ? '' : undefined}>{closed ? 'Closed for visitors' : 'Open for visitors'}</span>
      </header>
      {open.length > 0 && <Setup checks={open} closed={closed} go={go} />}
      <div className="tabs" role="tablist" aria-label="Booking">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={shown === key} onClick={() => go(key)}>
            {label}{key === 'bookings' && state.todo > 0 && <span className="count" aria-label={`${state.todo} waiting for you`}>{state.todo}</span>}
          </button>
        ))}
      </div>
      {shown === 'now' && <Now state={state} call={call} changed={refresh} />}
      {shown === 'bookings' && <Bookings state={state} call={call} changed={refresh} />}
      {shown === 'places' && <Places state={state} call={call} refresh={refresh} setUnsaved={setUnsaved} />}
      {shown === 'settings' && <Settings state={state} call={call} refresh={refresh} setUnsaved={setUnsaved} />}
    </div>
  )
})

function Setup({ checks, closed, go }: { checks: Check[]; closed: boolean; go: (tab: Tab) => void }) {
  return (
    <section className="card" aria-label="Still to do">
      <h2>{closed ? 'Before visitors can book' : 'Worth doing'}</h2>
      <ul className="checks">
        {checks.map(({ id, needed, text, where }) => (
          <li key={id}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill={needed ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><circle cx="8" cy="8" r="6" /></svg>
            <span>{text}</span>
            <span className="go">
              {(where === 'settings' || where === 'places') && <Button variant="ghost" size="sm" onClick={() => go(where)}>Open</Button>}
              {where === 'publish' && <a className="link" href="/admin/site">Open Site</a>}
              {where === 'keys' && <a className="link" href="/admin/plugins">Open Plugins</a>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
