import { Alert as Notice, Button, Checkbox, Input, Select, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { usePluginTableGrants, type PluginTableGrant } from '@instatic-cms/plugin-sdk/host-hooks'
import { useEffect, useRef, useState, type FocusEvent } from 'react'
import { elsewhere, type Alert } from '../shared/alert'
import { columnMap, EXTRAS, fillText, forTelegram, mailLines, mailSubject, namedColumns, sampleEntry, unknownNames } from '../shared/message'
import { messageOf, type Call, type State } from './api'

type TextName = 'subject' | 'email' | 'telegram'
const EXTRA_HELP: Record<(typeof EXTRAS)[number], string> = {
  'all fields': 'Every column that is filled in, one per line',
  'table name': 'The name of the table',
  'time added': 'When the entry came in',
  'admin link': 'The address of the entry in your admin',
}

export function AlertForm({ start, isNew, state, call, refresh, close, openSettings }: {
  start: Alert; isNew: boolean; state: State; call: Call; refresh: () => Promise<State>; close: () => void; openSettings: () => void
}) {
  const grants = usePluginTableGrants()
  const [alert, setAlert] = useState(start)
  const [to, setTo] = useState(start.email.to.join(', '))
  const [offered, setOffered] = useState<PluginTableGrant[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [exampleOf, setExampleOf] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  /** Where a clicked column goes: the text the cursor was last in. */
  const place = useRef<{ name: TextName; field: HTMLInputElement | HTMLTextAreaElement } | null>(null)

  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    grants.list().then(setOffered, (err) => setError(messageOf(err)))
  })

  const tables = alert.tables.flatMap(({ slug, columns: remembered }) => {
    const table = state.tables.find((item) => item.slug === slug)
    return table ? [{ ...table, remembered }] : []
  })
  /** Whose made-up entry the examples show. */
  const example = tables.find((item) => item.slug === exampleOf) ?? tables[0]
  /** Every column once, with the tables that have it. */
  const columns = new Map<string, { name: string; in: string[] }>()
  for (const table of tables) {
    for (const { name } of namedColumns(table.columns)) {
      const known = columns.get(name.toLowerCase())
      if (known) known.in.push(table.name)
      else columns.set(name.toLowerCase(), { name, in: [table.name] })
    }
  }
  const current = { ...alert, email: { ...alert.email, to: to.split(/[\s,;]+/).filter(Boolean) } }
  const telegramReady = state.hasToken && state.config.chat !== null

  const setEmail = (part: Partial<Alert['email']>) => setAlert((now) => ({ ...now, email: { ...now.email, ...part } }))
  const setTelegram = (part: Partial<Alert['telegram']>) => setAlert((now) => ({ ...now, telegram: { ...now.telegram, ...part } }))
  const texts: Record<TextName, { value: string; set: (text: string) => void }> = {
    subject: { value: alert.email.subject, set: (subject) => setEmail({ subject }) },
    email: { value: alert.email.text, set: (text) => setEmail({ text }) },
    telegram: { value: alert.telegram.text, set: (text) => setTelegram({ text }) },
  }

  async function run(action: () => Promise<string | void>) {
    setBusy(true)
    setError('')
    setDone('')
    try {
      setDone((await action()) ?? '')
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  /** Lets the plugin read the table, next to the ones other alerts need. */
  const addTable = (id: string) => run(async () => {
    const picked = offered?.find((item) => item.id === id)
    if (!picked) return
    const needed = [...state.alerts.filter((item) => item.id !== alert.id), alert].flatMap((item) => item.tables.map(({ slug }) => slug))
    if (!picked.granted) {
      const after = await grants.replace((offered ?? []).filter((item) => item.id === id || (item.granted && needed.includes(item.slug))).map((item) => item.id))
      if (!after) return
      setOffered(after)
    }
    const { tables: readable } = await refresh()
    // Remembered from now on, so the example knows which columns only another table has.
    const columns = columnMap(readable.find((item) => item.slug === picked.slug)?.columns ?? [])
    setAlert((now) => ({ ...now, tables: [...now.tables.filter(({ slug }) => slug !== picked.slug), { slug: picked.slug, columns }] }))
  })

  const removeTable = (slug: string) => setAlert((now) => ({ ...now, tables: now.tables.filter((item) => item.slug !== slug) }))

  function insert(name: string) {
    const target = place.current?.field.isConnected ? place.current : null
    const into: TextName = target?.name ?? (alert.email.on ? 'email' : 'telegram')
    const { value, set } = texts[into]
    const [from, until] = target ? [target.field.selectionStart ?? value.length, target.field.selectionEnd ?? value.length] : [value.length, value.length]
    const added = `{${name}}`
    set(value.slice(0, from) + added + value.slice(until))
    if (!target) return
    // After the new text is in the field, which is when this click is dealt with.
    setTimeout(() => {
      target.field.focus()
      target.field.setSelectionRange(from + added.length, from + added.length)
    })
  }
  /** Every text sits in an element that names it. */
  function remember({ target, currentTarget }: FocusEvent<HTMLElement>) {
    const name = currentTarget.dataset.text as TextName
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) place.current = { name, field: target }
  }

  // One that cannot be read any more may be added again.
  const addable = (offered ?? []).filter(({ slug }) => !tables.some((table) => table.slug === slug))
  const link = state.site ? `${state.site}/admin/data?table=${example?.slug ?? ''}` : ''
  const sample = sampleEntry(example?.name ?? '', example?.columns ?? [], link)
  const filled = (text: string) => fillText(text, sample, state.config, example?.remembered, elsewhere(alert, example?.slug ?? ''))
  const unknown = tables.length > 0
    ? [...new Set([...(alert.email.on ? [alert.email.subject, alert.email.text] : []), ...(alert.telegram.on ? [alert.telegram.text] : [])].flatMap((text) =>
        tables.map((table) => unknownNames(text, table.columns, table.remembered)).reduce((all, some) => all.filter((name) => some.includes(name)))))]
    : []

  const save = () => run(async () => {
    await call('alert', { alert: current })
    await refresh()
    close()
  })
  const test = () => run(async () => {
    const { sent } = await call<{ sent: string[] }>('alert/test', { alert: current, table: example?.slug })
    return `Test sent to ${sent.join(' and ')}, with made-up values${tables.length > 1 ? ` for ${example?.name}` : ''}.`
  })

  return (
    <section className="card" aria-label={isNew ? 'New alert' : 'Edit alert'}>
      <h2>{isNew ? 'New alert' : 'Edit alert'}</h2>
      {offered?.length === 0 && <Notice tone="info">There is no table to choose. Make one under Data first, or ask someone who may read your tables.</Notice>}
      {alert.tables.length > 0 && (
        <div>
          <p>When one of these gets a new entry:</p>
          <ul className="picked">
            {alert.tables.map(({ slug }) => {
              const name = state.tables.find((item) => item.slug === slug)?.name
              return (
                <li key={slug}>
                  <span>{name ?? `${slug} (cannot be read)`}</span>
                  <button type="button" disabled={busy} aria-label={`Remove ${name ?? slug}`} onClick={() => removeTable(slug)}>×</button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {(!offered || addable.length > 0) && (
        <Select
          label={alert.tables.length > 0 ? 'Add another table' : 'When this table gets a new entry'} value="" disabled={busy || !offered} onChange={(id) => void addTable(id)}
          options={[{ value: '', label: 'Choose a table' }, ...addable.map(({ id, name }) => ({ value: id, label: name }))]}
          description="Form Alerts may only read the tables you choose, and never changes them. You may be asked for your password."
        />
      )}

      {example && (
        <>
          <div>
            <p>Click a column to put it in your message:</p>
            <div className="fields" onMouseDown={(event) => event.preventDefault()}>
              {[...columns.values()].map(({ name, in: owners }) => <button key={name} type="button" title={owners.length < tables.length ? `Only in ${owners.join(', ')}. Empty for the others` : undefined} onClick={() => insert(name)}>{`{${name}}`}</button>)}
              {EXTRAS.map((name) => <button key={`extra ${name}`} type="button" title={EXTRA_HELP[name]} onClick={() => insert(name)}>{`{${name}}`}</button>)}
            </div>
          </div>
          {tables.length > 1 && (
            <Select label="Show the example for" value={example.slug} onChange={setExampleOf} options={tables.map(({ slug, name }) => ({ value: slug, label: name }))} description="A column that a table does not have stays empty in its messages." />
          )}

          <div className="channel">
            <Checkbox label="Email" checked={alert.email.on} onChange={(on) => setEmail({ on })} />
            {alert.email.on && (
              <div className="two">
                <div className="write">
                  <Input label="Send to" value={to} placeholder="you@example.com" onChange={setTo} description="More than one: put a comma between them." />
                  <div data-text="subject" onFocusCapture={remember}><Input label="Subject" value={alert.email.subject} onChange={(subject) => setEmail({ subject })} /></div>
                  <div data-text="email" onFocusCapture={remember}><Textarea label="Message" rows={6} value={alert.email.text} onChange={(text) => setEmail({ text })} /></div>
                </div>
                <div className="example">
                  <span>Example</span>
                  <div>
                    <strong>{mailSubject(filled(alert.email.subject))}</strong>
                    {mailLines(filled(alert.email.text)).join('\n')}
                    <br /><u>{state.config.language === 'id' ? 'Buka datanya' : 'Open the entry'}</u>
                  </div>
                  <p>Emails show addresses as “budi (at) example (dot) com”, for safety. The link opens the entry as it was typed.</p>
                </div>
              </div>
            )}
          </div>

          <div className="channel">
            <Checkbox label="Telegram" checked={alert.telegram.on} onChange={(on) => setTelegram({ on })} />
            {alert.telegram.on && !telegramReady && (
              <div className="bar"><p>Telegram is not connected yet.</p><Button variant="secondary" size="sm" onClick={openSettings}>Connect Telegram</Button></div>
            )}
            {alert.telegram.on && (
              <div className="two">
                <div className="write" data-text="telegram" onFocusCapture={remember}><Textarea label="Message" rows={6} value={alert.telegram.text} onChange={(text) => setTelegram({ text })} /></div>
                <div className="example"><span>Example</span><div>{forTelegram(filled(alert.telegram.text))}</div></div>
              </div>
            )}
          </div>
        </>
      )}

      {unknown.length > 0 && <Notice tone="warning">{unknown.map((name) => `{${name}}`).join(', ')} is not a column of {tables.map(({ name }) => name).join(' or ')}. Click one above instead.</Notice>}
      {error && <Notice tone="danger" title="That did not work">{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}
      <div className="bar">
        <Button variant="primary" disabled={busy || !example} onClick={() => void save()}>Save</Button>
        <Button variant="secondary" disabled={busy || !example} onClick={() => void test()}>Send a test</Button>
        <Button variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
      </div>
    </section>
  )
}
