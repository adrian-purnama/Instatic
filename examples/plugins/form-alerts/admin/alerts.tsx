import { definePluginAdminApp } from '@instatic-cms/plugin-sdk'
import { Alert as Notice, Button, Heading, Text } from '@instatic-cms/plugin-sdk/host-ui'
import { useEffect, useState } from 'react'
import { CHANNELS, newAlert, type Alert } from '../shared/alert'
import { localTime } from '../shared/message'
import { AlertForm } from './AlertForm'
import { messageOf, useCall, type State } from './api'
import { Settings } from './Settings'
import { STYLES } from './styles'

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => (byte % 36).toString(36)).join('')
const CHANNEL_NAMES = { email: 'Email', telegram: 'Telegram' }

export default definePluginAdminApp(function FormAlerts() {
  const call = useCall()
  const [state, setState] = useState<State | null>(null)
  const [tab, setTab] = useState<'alerts' | 'settings'>('alerts')
  const [editing, setEditing] = useState<Alert | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    call<State>('state').then(setState, (err) => setError(messageOf(err)))
  }, [call])
  async function refresh(): Promise<State> {
    const next = await call<State>('state')
    setState(next)
    return next
  }
  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try {
      await action()
      await refresh()
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  if (!state) {
    return (
      <div className="fa">
        <style>{STYLES}</style>
        {error ? <Notice tone="danger" title="Form Alerts could not be loaded">{error}</Notice> : <Text variant="muted">Loading…</Text>}
      </div>
    )
  }

  const start = () => {
    const alert = newAlert(state.config.language, newId())
    // The addresses of the last alert are most likely wanted again.
    setEditing({ ...alert, email: { ...alert.email, to: state.alerts.at(-1)?.email.to ?? [] } })
  }
  const remove = (alert: Alert, name: string) => {
    if (window.confirm(`Delete the alert for ${name}? Your entries stay.`)) void run(() => call('alert/delete', { id: alert.id }))
  }

  return (
    <div className="fa">
      <style>{STYLES}</style>
      <header>
        <Heading level={1}>Form Alerts</Heading>
        {tab === 'alerts' && !editing && state.alerts.length > 0 && <Button variant="primary" onClick={start}>New alert</Button>}
      </header>
      <div className="tabs" role="tablist" aria-label="Form Alerts">
        <button type="button" role="tab" aria-selected={tab === 'alerts'} onClick={() => setTab('alerts')}>Alerts</button>
        <button type="button" role="tab" aria-selected={tab === 'settings'} onClick={() => setTab('settings')}>Settings</button>
      </div>
      {error && <Notice tone="danger" title="That did not work">{error}</Notice>}

      {/* Hidden, not removed: a half-written alert survives a look at the settings. */}
      <div className="stack" hidden={tab !== 'alerts'}>
        {editing ? (
          <AlertForm
            key={editing.id} start={editing} isNew={!state.alerts.some((alert) => alert.id === editing.id)} state={state} call={call} refresh={refresh}
            close={() => setEditing(null)} openSettings={() => setTab('settings')}
          />
        ) : state.alerts.length === 0 ? (
          <section className="card">
            <h2>No alerts yet</h2>
            <p>Choose a table, such as the one your contact form fills, and get a message for every new entry.</p>
            <div className="bar"><Button variant="primary" onClick={start}>New alert</Button></div>
          </section>
        ) : (
          <ul className="rows">
            {state.alerts.map((alert) => {
              const names = alert.tables.map(({ slug }) => state.tables.find((item) => item.slug === slug)?.name)
              const gone = alert.tables.filter((_, index) => names[index] === undefined).map(({ slug }) => slug)
              const name = names.map((known, index) => known ?? alert.tables[index]!.slug).join(', ')
              const used = CHANNELS.filter((channel) => alert[channel].on)
              const goesTo = used.map((channel) => (channel === 'email' ? `Email to ${alert.email.to.join(', ')}` : `Telegram${state.config.chat ? ` to ${state.config.chat.name}` : ''}`))
              return (
                <li key={alert.id}>
                  <div>
                    <b>{name}</b>
                    {!alert.on && <span className="pill">Off</span>}
                    <small>{goesTo.join(' · ')}</small>
                    {gone.length > 0 && <small className="problem">{gone.join(', ')} is gone or can no longer be read. Edit the alert and remove it, or add it again.</small>}
                    {used.map((channel) => {
                      const last = state.results[`${alert.id}.${channel}`]
                      if (last?.problem) return <small key={channel} className="problem"><b>{CHANNEL_NAMES[channel]}:</b> {last.problem}</small>
                      return last?.sentAt ? <small key={channel}>{CHANNEL_NAMES[channel]}: last sent {localTime(last.sentAt, state.config)}</small> : null
                    })}
                  </div>
                  <div className="bar">
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => call('alert/on', { id: alert.id, on: !alert.on }))}>{alert.on ? 'Turn off' : 'Turn on'}</Button>
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => setEditing(alert)}>Edit</Button>
                    <Button variant="ghost" size="sm" disabled={busy} ariaLabel={`Delete the alert for ${name}`} onClick={() => remove(alert, name)}>Delete</Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <div className="stack" hidden={tab !== 'settings'}>
        <Settings state={state} call={call} refresh={refresh} />
      </div>
    </div>
  )
})
