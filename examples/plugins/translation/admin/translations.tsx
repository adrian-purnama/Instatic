import { definePluginAdminApp } from '@instatic-cms/plugin-sdk'
import { Alert, Button, EmptyState, Heading, SearchBar, Select, Switch, Text } from '@instatic-cms/plugin-sdk/host-ui'
import { usePluginRoutes } from '@instatic-cms/plugin-sdk/host-hooks'
import { useEffect, useRef, useState } from 'react'
import { findModel, translateAll, type AiModel } from './ai'
import { ChatbotLink } from './ChatbotLink'
import { isChecked, checkSite } from './checkSite'
import { Info } from './Info'
import { STYLES } from './styles'

interface Language { code: string; enabled: boolean; texts: Record<string, string> }
interface Page { path: string; texts: [text: string, sentence?: string][] }
interface State { base: string; side: 'left' | 'right' | 'off'; languages: Language[]; pages: Page[] }
interface Row { text: string; sentence?: string; pages: string[] }
type Show = 'all' | 'missing' | 'done' | 'unused'

const ROWS_AT_ONCE = 100
const CODES = [
  'ar', 'bn', 'cs', 'da', 'de', 'el', 'en', 'es', 'fa', 'fi', 'fil', 'fr', 'he', 'hi', 'hu', 'id', 'it', 'ja', 'jv', 'km', 'ko',
  'lo', 'ms', 'my', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'su', 'sv', 'ta', 'th', 'tr', 'uk', 'ur', 'vi', 'zh-CN', 'zh-TW',
]

const names = new Intl.DisplayNames(['en'], { type: 'language' })
const nameOf = (code: string) => names.of(code) ?? code
const byName = (a: string, b: string) => nameOf(a).localeCompare(nameOf(b))

/** Every text once, in the order of the pages, with where it is used. */
function rowsOf(pages: Page[]): Row[] {
  const rows = new Map<string, Row>()
  for (const page of pages) {
    const label = page.path === '/' ? 'Home' : page.path === '/404' ? 'Page not found' : page.path
    for (const [text, sentence] of page.texts) {
      const row = rows.get(text) ?? { text, pages: [] }
      row.sentence ??= sentence
      if (!row.pages.includes(label)) row.pages.push(label)
      rows.set(text, row)
    }
  }
  return [...rows.values()]
}

export default definePluginAdminApp(function Translations() {
  const routes = usePluginRoutes()
  const [state, setState] = useState<State | null>(null)
  const [code, setCode] = useState('')
  /** Typed and not saved: per language, base text to translation. */
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({})
  const [page, setPage] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(ROWS_AT_ONCE)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState(false)
  /** Texts that were missing when this view opened: they stay while being filled in. */
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set())
  const started = useRef(false)
  /** Undefined until looked up, null when no AI is connected. */
  const [model, setModel] = useState<AiModel | null>()
  const [translating, setTranslating] = useState<{ code: string; done: number; total: number; stop: AbortController } | null>(null)
  const [translated, setTranslated] = useState('')
  const [settings, setSettings] = useState(false)

  async function call(path: string, body?: unknown): Promise<unknown> {
    const response = await routes.fetch(path, body === undefined ? undefined : {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const answer = (await response.json().catch(() => ({}))) as { error?: string }
    if (!response.ok) throw new Error(answer.error ?? `The site answered ${response.status}.`)
    return answer
  }

  async function refresh(): Promise<State> {
    const next = (await call('state')) as State
    setState(next)
    return next
  }

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError('')
    try {
      await action()
      await refresh()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
      return false
    } finally {
      setBusy(false)
    }
  }

  /** Opening each page once makes the site list its texts, and shows which pages are gone. */
  async function check(known: string[]) {
    setChecking(true)
    try {
      const gone = await checkSite(known)
      if (gone.length > 0) await call('pages/remove', { paths: gone })
      await refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The site could not be checked.')
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    if (started.current) return
    started.current = true
    void run(async () => {
      const first = await refresh()
      setCode(first.languages.find((language) => language.code !== first.base)?.code ?? '')
      if (!isChecked()) void check(first.pages.map((item) => item.path))
    })
  })

  useEffect(() => {
    void findModel().then(setModel)
  }, [])

  const unsaved = Object.values(drafts).reduce((sum, texts) => sum + Object.keys(texts).length, 0)
  useEffect(() => {
    if (unsaved === 0) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  if (!state) {
    return (
      <div className="fedier-tr">
        <style>{STYLES}</style>
        {error ? <Alert tone="danger" title="The translations could not be loaded">{error}</Alert> : <Text variant="muted">Loading translations…</Text>}
      </div>
    )
  }

  const languages = state.languages.filter((language) => language.code !== state.base)
  const language = languages.find((item) => item.code === code) ?? languages[0]
  const draft = (language && drafts[language.code]) ?? {}
  const saved = language?.texts ?? {}
  const own = (texts: Record<string, string>, text: string) => (Object.hasOwn(texts, text) ? texts[text]! : undefined)
  const valueOf = (text: string) => own(draft, text) ?? own(saved, text) ?? ''

  const rows = rowsOf(state.pages)
  const used = new Set(rows.map((row) => row.text))
  const unused: Row[] = Object.keys(saved).filter((text) => !used.has(text)).map((text) => ({ text, pages: [] }))
  const doneIn = (item: Language) => rows.filter((row) => own(item.texts, row.text)).length

  const needle = search.trim().toLowerCase()
  const pageRow = state.pages.find((item) => item.path === page)
  const onPage = pageRow && new Set(state.pages.filter((item) => item.path === page).flatMap((item) => item.texts.map(([text]) => text)))
  const filtered = (show === 'unused' ? unused : rows).filter((row) => {
    if (show === 'missing' && own(saved, row.text) && !pinned.has(row.text)) return false
    if (show === 'done' && !own(saved, row.text)) return false
    if (show !== 'unused' && onPage && !onPage.has(row.text)) return false
    return !needle || row.text.toLowerCase().includes(needle) || valueOf(row.text).toLowerCase().includes(needle)
  })

  function type(text: string, value: string) {
    if (!language) return
    const { [text]: _before, ...rest } = draft
    const next = value === (own(saved, text) ?? '') ? rest : { ...rest, [text]: value }
    setDrafts({ ...drafts, [language.code]: next })
  }

  async function translate(target: Language, missing: Row[]) {
    if (!model || !state) return
    const stop = new AbortController()
    const total = missing.length
    let count = 0
    setError('')
    setTranslated('')
    setTranslating({ code: target.code, done: 0, total, stop })
    try {
      await translateAll({
        model, texts: missing, from: nameOf(state.base), to: nameOf(target.code), signal: stop.signal,
        save: async (changes) => {
          await call('texts', { code: target.code, changes })
          count += changes.length
          setTranslating({ code: target.code, done: count, total, stop })
          await refresh()
        },
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The AI could not translate. Try again.')
    } finally {
      setTranslating(null)
      if (count > 0) setTranslated(`${count} of ${total} texts in ${nameOf(target.code)} saved. Give them a quick read.`)
      await refresh().catch(() => undefined)
    }
  }

  function look(at: Show) {
    setShow(at)
    setLimit(ROWS_AT_ONCE)
    setPinned(new Set())
  }

  async function save() {
    if (show === 'missing') setPinned(new Set([...pinned, ...Object.keys(draft)]))
    await run(async () => {
      for (const [target, texts] of Object.entries(drafts)) {
        const changes = Object.entries(texts)
        if (changes.length > 0) await call('texts', { code: target, changes })
        setDrafts((now) => {
          // Keep what was typed while saving.
          const left = Object.entries(now[target] ?? {}).filter(([text, value]) => texts[text] !== value)
          return { ...now, [target]: Object.fromEntries(left) }
        })
      }
    })
  }

  async function addLanguage(next: string) {
    if (next && (await run(() => call('language', { code: next, enabled: false })))) {
      setCode(next)
      look('all')
    }
  }

  async function removeLanguage() {
    if (!language) return
    if (await run(() => call('language/remove', { code: language.code }))) {
      const { [language.code]: _gone, ...rest } = drafts
      setDrafts(rest)
      setCode('')
      setRemoving(false)
    }
  }

  const baseOptions = [...new Set([state.base, ...CODES])].sort(byName).map((value) => ({ value, label: nameOf(value) }))
  const addOptions = CODES.filter((value) => value !== state.base && !languages.some((item) => item.code === value))
    .sort(byName).map((value) => ({ value, label: nameOf(value) }))
  const paths = [...new Map(state.pages.map((item) => [item.path, item])).values()]
  const done = language ? doneIn(language) : 0
  // What is being typed by hand is left alone.
  const missing = language ? rows.filter((row) => !own(saved, row.text) && own(draft, row.text) === undefined) : []

  return (
    <div className="fedier-tr">
      <style>{STYLES}</style>
      <header>
        <div className="title">
          <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m5 8 6 6M4 14l6-6 2-3M2 5h12M7 2h1M22 22l-5-10-5 10M14 18h6" />
          </svg>
          <Heading level={1}>Translations</Heading>
        </div>
        <Button variant="secondary" aria-expanded={settings} onClick={() => setSettings(!settings)}>Settings</Button>
      </header>

      {settings && (
        <section className="settings" aria-label="Settings">
          <div className="setting">
            <span>Website language <Info about="the website language">The language your pages are written in. Translations start from it.</Info></span>
            <Select
              value={state.base} options={baseOptions} disabled={busy} aria-label="Website language"
              onChange={(base) => void run(() => call('choices', { base, side: state.side }))}
            />
          </div>
          <div className="setting">
            <span>
              Floating button{' '}
              <Info about="the floating button">
                The small language button in the corner of your website. It hides by itself on pages with your own language button. Choose Off
                to never show it.
              </Info>
            </span>
            <Select
              value={state.side} disabled={busy} aria-label="Floating button"
              options={[{ value: 'right', label: 'Bottom right' }, { value: 'left', label: 'Bottom left' }, { value: 'off', label: 'Off' }]}
              onChange={(side) => void run(() => call('choices', { base: state.base, side }))}
            />
          </div>
          <div className="setting">
            <span>
              Your own button{' '}
              <Info about="your own button">
                Give any link or button on your website one of these addresses, and it changes the language. <code>#lang</code> goes to the next
                one. The floating button then disappears on that page.
              </Info>
            </span>
            <span className="codes">
              {[state.base, ...languages.map((item) => item.code)].map((value) => (
                <code key={value} title={nameOf(value)}>#lang-{value.toLowerCase()}</code>
              ))}
              <code title="The next language">#lang</code>
            </span>
          </div>
          <ChatbotLink call={call} />
        </section>
      )}

      {error && <Alert tone="danger" title="That did not work">{error}</Alert>}

      {translated && <Alert tone="success" title="Translated with AI">{translated}</Alert>}

      <nav aria-label="Languages">
        {languages.map((item) => (
          <button
            key={item.code} type="button" aria-current={item === language ? 'true' : undefined}
            onClick={() => { setCode(item.code); setRemoving(false); setLimit(ROWS_AT_ONCE); setPinned(new Set()) }}
          >
            <strong>{nameOf(item.code)}</strong>
            <span>{doneIn(item)} of {rows.length}, {item.enabled ? 'visible' : 'hidden'}</span>
          </button>
        ))}
        <div className="add">
          <Select
            value="" disabled={busy} onChange={(value) => void addLanguage(value)}
            options={[{ value: '', label: '+ Add language' }, ...addOptions]}
          />
        </div>
      </nav>

      {!language ? (
        <EmptyState title="Add your first language" body="Choose it above. Visitors do not see it until you make it visible." />
      ) : (
        <>
          <section className="language" aria-label={nameOf(language.code)}>
            <Switch
              label="Visible to visitors" checked={language.enabled} disabled={busy}
              onChange={(enabled) => void run(() => call('language', { code: language.code, enabled }))}
            />
            {translating ? (
              <div className="ai">
                <Text>{nameOf(translating.code)}: {translating.done} of {translating.total}</Text>
                <progress max={translating.total} value={translating.done} aria-label="Translated" />
                <Button variant="ghost" onClick={() => translating.stop.abort()}>Stop</Button>
              </div>
            ) : missing.length > 0 && model !== undefined && (
              <div className="ai">
                {model ? (
                  <Button variant="primary" disabled={busy || checking} onClick={() => void translate(language, missing)}>
                    Translate {missing.length} with AI
                  </Button>
                ) : <a href="/admin/ai">Connect AI to translate</a>}
                <Info about="translating with AI">
                  {model
                    ? <>Fills in only the empty texts, and saves them at once. Uses {model.modelId}; change it under AI, Defaults.</>
                    : <>Add an AI provider under AI, API. A button here then fills in every empty text.</>}
                </Info>
              </div>
            )}
            <span className="space" />
            {removing ? (
              <div className="confirm">
                <Text>Remove {nameOf(language.code)} and its {Object.keys(saved).length} translations?</Text>
                <Button variant="destructive" disabled={busy} onClick={() => void removeLanguage()}>Remove</Button>
                <Button variant="ghost" onClick={() => setRemoving(false)}>Keep</Button>
              </div>
            ) : (
              <Button variant="ghost" onClick={() => setRemoving(true)}>Remove</Button>
            )}
          </section>

          <section className="filters" aria-label="Filter">
            <Select
              label="Show" value={show} onChange={look}
              options={[
                { value: 'all', label: `All (${rows.length})` },
                { value: 'missing', label: `Missing (${rows.length - done})` },
                { value: 'done', label: `Translated (${done})` },
                { value: 'unused', label: `Unused (${unused.length})` },
              ]}
            />
            <Select
              label="Page" value={page} disabled={show === 'unused'} onChange={(value) => { setPage(value); setLimit(ROWS_AT_ONCE) }}
              options={[
                { value: '', label: 'All pages' },
                ...paths.map((item) => ({ value: item.path, label: item.path === '/' ? 'Home' : item.path === '/404' ? 'Page not found' : item.path })),
              ]}
            />
            <div className="search"><SearchBar placeholder="Search texts" value={search} onChange={(value) => { setSearch(value); setLimit(ROWS_AT_ONCE) }} /></div>
            <span className="check">
            <Button variant="secondary" disabled={checking || busy} onClick={() => void check(paths.map((item) => item.path))}>
              {checking ? 'Checking…' : 'Check pages'}
            </Button>
            <Info about="checking pages">Opens your pages once to find new texts. This also happens by itself when you open this screen.</Info>
            </span>
          </section>

          {show === 'unused' && (
            <Text variant="muted">These texts are no longer on your site. Copy from them, or empty one and save to delete it.</Text>
          )}

          {filtered.length === 0 ? (
            <EmptyState
              title={rows.length === 0 ? (checking ? 'Reading your pages' : 'No texts yet') : 'Nothing here'}
              body={rows.length === 0 ? (checking ? 'This takes a moment.' : 'Publish your site, then check the pages again.') : 'No text matches these filters.'}
            />
          ) : (
            <div className="rows">
              <div className="heads" aria-hidden="true"><span>{nameOf(state.base)}</span><span>{nameOf(language.code)}</span></div>
              {filtered.slice(0, limit).map((row) => {
                const value = valueOf(row.text)
                const changed = own(draft, row.text) !== undefined
                return (
                  <div className="row" key={`${language.code} ${row.text}`}>
                    <div>
                      <p lang={state.base}>{row.text}</p>
                      {row.sentence && <small>Part of: {row.sentence}</small>}
                      {row.pages.length > 0 && (
                        <small title={row.pages.join(', ')}>
                          {row.pages.slice(0, 3).join(', ')}{row.pages.length > 3 && ` and ${row.pages.length - 3} more`}
                        </small>
                      )}
                    </div>
                    <textarea
                      lang={language.code} dir="auto" value={value} maxLength={10_000}
                      rows={Math.min(8, Math.ceil(Math.max(row.text.length, value.length) / 60) || 1)}
                      aria-label={`${nameOf(language.code)} for: ${row.text}`}
                      placeholder={show === 'unused' ? 'Will be deleted' : 'Missing'} data-changed={changed || undefined}
                      onChange={(event) => type(row.text, event.currentTarget.value)}
                    />
                  </div>
                )
              })}
              {filtered.length > limit && (
                <Button variant="secondary" onClick={() => setLimit(limit + ROWS_AT_ONCE)}>
                  Show more ({filtered.length - limit} left)
                </Button>
              )}
            </div>
          )}
        </>
      )}

      {unsaved > 0 && (
        <footer role="status">
          <Text>{unsaved === 1 ? '1 change not saved' : `${unsaved} changes not saved`}</Text>
          <Button variant="ghost" disabled={busy} onClick={() => setDrafts({})}>Discard</Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</Button>
        </footer>
      )}
    </div>
  )
})
