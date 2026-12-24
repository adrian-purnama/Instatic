import { Alert as Notice, Button, Input, Select } from '@instatic-cms/plugin-sdk/host-ui'
import { useState } from 'react'
import type { Config } from '../shared/alert'
import { localTime } from '../shared/message'
import { messageOf, type Call, type State } from './api'

const ZONES: [number, string][] = [[420, 'WIB (UTC+7)'], [480, 'WITA (UTC+8)'], [540, 'WIT (UTC+9)']]
const zoneName = (minutes: number) => `UTC${minutes < 0 ? '−' : '+'}${Math.floor(Math.abs(minutes) / 60)}${minutes % 60 ? `:${String(Math.abs(minutes % 60)).padStart(2, '0')}` : ''}`

export function Settings({ state, call, refresh }: { state: State; call: Call; refresh: () => Promise<State> }) {
  const { config, hasToken } = state
  const [token, setToken] = useState('')
  const [chats, setChats] = useState<{ id: string; name: string }[] | null>(null)
  const [chatId, setChatId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setError('')
    setDone('')
    try {
      const said = await action()
      await refresh()
      setDone(said)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }
  const saveToken = () => run(async () => {
    const { bot } = await call<{ bot: string }>('telegram/token', { token })
    setToken('')
    setChats(null)
    return `Your bot @${bot} is saved. Now send it a message in Telegram.`
  })
  const findChats = () => run(async () => {
    const found = (await call<{ chats: { id: string; name: string }[] }>('telegram/chats', {})).chats
    setChats(found)
    return ''
  })
  const connectTo = (id: string, name: string) => run(async () => {
    await call('telegram/chat', { id, name })
    setChats(null)
    setChatId('')
    return `Connected to ${name || id}. A message is on its way there.`
  })
  const disconnect = () => {
    if (window.confirm('Disconnect Telegram? The bot token is removed, and alerts are no longer sent there.')) {
      void run(async () => { await call('telegram/disconnect', {}); setChats(null); return 'Telegram is disconnected.' })
    }
  }
  const saveConfig = (part: Partial<Config>) => run(async () => { await call('config', { ...config, ...part }); return 'Saved.' })

  const here = -new Date().getTimezoneOffset()
  const zones = [...ZONES, ...[here, config.offset].filter((minutes, index, all) => !ZONES.some(([known]) => known === minutes) && all.indexOf(minutes) === index).map((minutes): [number, string] => [minutes, zoneName(minutes)])]

  return (
    <>
      {error && <Notice tone="danger" title="That did not work">{error}</Notice>}
      {done && <Notice tone="success">{done}</Notice>}

      <section className="card">
        <h2>Telegram</h2>
        {hasToken && config.chat ? (
          <>
            <p>Connected. Alerts go to <b>{config.chat.name}</b>.</p>
            <div className="bar">
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => void findChats()}>Choose another chat</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={disconnect}>Disconnect</Button>
            </div>
          </>
        ) : (
          <ol>
            <li>
              In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a>, send <b>/newbot</b> and follow its questions. It gives you a token.
              <div className="bar">
                <div className="grow"><Input label="Bot token" type="password" value={token} placeholder={hasToken ? 'Saved. Enter a new one to replace it' : '123456789:AAE…'} onChange={setToken} /></div>
                <Button variant={hasToken ? 'secondary' : 'primary'} size="sm" disabled={busy || !token.trim()} onClick={() => void saveToken()}>Save token</Button>
              </div>
            </li>
            <li>Open your new bot in Telegram and press <b>Start</b>. For a group: add the bot to it and send <b>/start</b> there.</li>
            <li>
              Find the chat and choose it.
              <div className="bar"><Button variant={hasToken ? 'primary' : 'secondary'} size="sm" disabled={busy || !hasToken} onClick={() => void findChats()}>Find my chat</Button></div>
            </li>
          </ol>
        )}
        {chats && (
          <>
            {chats.length === 0 && <Notice tone="info">The bot has not heard from anyone yet. Send it a message in Telegram, then try again.</Notice>}
            {chats.length > 0 && <div className="bar">{chats.map(({ id, name }) => <Button key={id} variant="secondary" size="sm" disabled={busy} onClick={() => void connectTo(id, name)}>{name}</Button>)}</div>}
            <div className="bar">
              <div className="grow"><Input label="Or type a chat ID" value={chatId} placeholder="123456789" onChange={setChatId} /></div>
              <Button variant="ghost" size="sm" disabled={busy || !chatId.trim()} onClick={() => void connectTo(chatId.trim(), '')}>Use this</Button>
            </div>
          </>
        )}
        <p>The token is stored encrypted, and this page never shows it again.</p>
      </section>

      <section className="card">
        <h2>Email</h2>
        <p>Emails go out through your site’s own connection, under <a href="/admin/email">Email</a>. Each alert has its own addresses.{!state.site && ' Your site has no public address yet: emails need it for their link.'}</p>
      </section>

      <section className="card">
        <h2>Language and time</h2>
        <div className="two">
          <Select
            label="Language" value={config.language} disabled={busy} onChange={(language) => void saveConfig({ language })}
            options={[{ value: 'id', label: 'Indonesian' }, { value: 'en', label: 'English' }]} description="Of the words Form Alerts adds: yes and no, months, the link in an email."
          />
          <Select
            label="Time zone" value={String(config.offset)} disabled={busy} onChange={(minutes) => void saveConfig({ offset: Number(minutes) })}
            options={zones.map(([minutes, label]) => ({ value: String(minutes), label }))} description={`It is now ${localTime(new Date().toISOString(), config)}.`}
          />
        </div>
      </section>
    </>
  )
}
