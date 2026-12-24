import type { PluginRecord, ServerPluginApi, ServerPluginRouteContext } from '@instatic-cms/plugin-sdk'
import { LANGUAGE_CODE, pickLanguage } from '../shared/language'
import { answerAssistant, type AssistantSite, type SiteText } from './assistant'
import { extractTexts, type PageText } from './extract'

const MAX_TRANSLATION = 10_000
/** What the site's 404 page is called; visitors see it at any missing address. */
const NOT_FOUND = '/404'

interface Language {
  code: string
  enabled: boolean
  /** Base text to translation. */
  texts: Record<string, string>
}
type Side = 'left' | 'right' | 'off'
const sideOf = (value: unknown): Side => (value === 'left' || value === 'off' ? value : 'right')
interface Choices {
  /** Null until chosen: then the language the pages say they are in. */
  base: string | null
  /** The corner of our own language button, or none at all. */
  side: Side
}
interface Overview extends Omit<Choices, 'base'> {
  base: string
  languages: Language[]
}

// A record keeps text, numbers and yes/no only, so lists travel as JSON.
type PageContent = [title: string, lang: string, texts: PageText[]]
const contentOf = (record: PluginRecord) => JSON.parse(String(record.data.content)) as PageContent
const languageOf = ({ data }: PluginRecord): Language => ({
  code: String(data.code),
  enabled: data.enabled === true,
  texts: JSON.parse(String(data.texts ?? '{}')) as Record<string, string>,
})
const storedLanguage = (language: Language) => ({ ...language, texts: JSON.stringify(language.texts) })

function refuse(status: number, error: string) {
  return { __response: true, status, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error }) }
}

export async function activate(api: ServerPluginApi): Promise<void> {
  const pages = api.cms.storage.collection('pages')
  const languages = api.cms.storage.collection('languages')
  const config = api.cms.storage.collection('config')

  async function listAll(collection: typeof pages) {
    const all = []
    for (;;) {
      const { records, totalCount } = await collection.list({ limit: 1000, offset: all.length })
      all.push(...records)
      if (records.length === 0 || all.length >= totalCount) return all
    }
  }

  // -- Reading. Kept in memory: every visit asks for it, only this plugin writes it.

  let remembered: Promise<Overview> | null = null
  function overview(): Promise<Overview> {
    remembered ??= readOverview().catch((err) => {
      remembered = null
      throw err
    })
    return remembered
  }
  async function readOverview(): Promise<Overview> {
    const stored = (await config.getByKey('choices'))?.data as Partial<Choices> | undefined
    const home = stored?.base ? null : await pages.getByKey('/')
    const pageLanguage = home ? contentOf(home)[1] : ''
    return {
      base: stored?.base || (LANGUAGE_CODE.test(pageLanguage) ? pageLanguage : 'en'),
      side: sideOf(stored?.side),
      languages: (await listAll(languages))
        .map(languageOf)
        .sort((a, b) => (a.code < b.code ? -1 : 1)),
    }
  }

  // -- Collecting the texts of each finished page.

  /** What is stored per page, to skip the ones that did not change. */
  const seen = new Map<string, string>()

  async function remember(path: string, html: string): Promise<void> {
    const { title, lang, texts, variant } = extractTexts(html)
    const key = (variant ? `${path} ${variant}` : path).slice(0, 500)
    const content = JSON.stringify([title, lang, texts] satisfies PageContent)
    if (seen.get(key) === content) return
    const { record } = await pages.createIfAbsent({ key, path, content })
    if (record.data.content !== content) await pages.update(record.id, { key, path, content })
    seen.set(key, content)
    if (path === '/') remembered = null
  }

  // Awaited, so a refused registration fails the install instead of passing silently.
  await api.cms.hooks.filter('publish.html', async (html: string, { path }) => {
    try {
      await remember(path, html)
    } catch (err) {
      // A page must go out even when its texts cannot be kept.
      api.plugin.log(`Could not list the texts of ${path}:`, err instanceof Error ? err.message : String(err))
    }
    return html
  })

  // -- Visitors.

  await api.cms.routes.public.get('/page', async ({ req }: ServerPluginRouteContext) => {
    const query = new URL(req.url).searchParams
    const { base, side, languages: all } = await overview()
    const visible = all.filter((language) => language.enabled && language.code !== base)
    const offered = [base, ...visible.map((language) => language.code)]
    const lang = pickLanguage(offered, base, {
      chosen: query.get('chosen'),
      browser: (query.get('browser') ?? '').split(',').slice(0, 20),
      country: req.headers.get('cf-ipcountry'),
    })
    const translations = visible.find((language) => language.code === lang)?.texts
    const texts: [string, string][] = []
    if (translations) {
      const path = (query.get('path') ?? '/').slice(0, 500)
      let { records } = await pages.list({ filter: { path }, limit: 100 })
      if (records.length === 0) records = (await pages.list({ filter: { path: NOT_FOUND }, limit: 100 })).records
      const found = new Set(records.flatMap((record) => contentOf(record)[2].map(([text]) => text)))
      for (const text of found) if (Object.hasOwn(translations, text)) texts.push([text, translations[text]!])
    }
    return {
      __response: true,
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({ base, lang, side, languages: offered, texts }),
    }
  })

  // -- The Translations screen.

  await api.cms.routes.get('/state', 'plugins.read', async () => ({
    ...(await overview()),
    pages: (await listAll(pages))
      .map((record) => ({ path: String(record.data.path), texts: contentOf(record)[2] }))
      .sort((a, b) => (a.path < b.path ? -1 : 1)),
  }))

  /** Read, change and write back one language; again when someone else saved in between. */
  async function changeLanguage(code: string, change: (language: Language) => Language): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      const record = await languages.getByKey(code)
      if (!record) return false
      try {
        await languages.update(record.id, storedLanguage(change(languageOf(record))), { ifVersion: record.version })
        remembered = null
        return true
      } catch (err) {
        if (attempt >= 5 || !(err instanceof Error && err.message.startsWith('storage_conflict:'))) throw err
      }
    }
  }

  async function setLanguage(code: string, enabled: boolean): Promise<void> {
    const { created } = await languages.createIfAbsent(storedLanguage({ code, enabled, texts: {} }))
    if (created) remembered = null
    else await changeLanguage(code, (language) => ({ ...language, enabled }))
  }

  /** An empty translation deletes. False when the language is gone. */
  function saveTexts(code: string, changes: [text: string, translation: string][]): Promise<boolean> {
    return changeLanguage(code, (language) => {
      const texts = new Map(Object.entries(language.texts))
      for (const [text, translation] of changes) {
        if (translation.trim()) texts.set(text, translation.trim())
        else texts.delete(text)
      }
      return { ...language, texts: Object.fromEntries(texts) }
    })
  }

  await api.cms.routes.post('/texts', 'plugins.configure', async ({ body }: ServerPluginRouteContext) => {
    const changes = Array.isArray(body.changes) ? (body.changes as unknown[]) : null
    const valid = changes?.every(
      (change): change is [string, string] =>
        Array.isArray(change) && change.length === 2 && change.every((part) => typeof part === 'string') &&
        change[1].length <= MAX_TRANSLATION,
    )
    if (!changes || !valid) return refuse(400, `Each translation is a text of at most ${MAX_TRANSLATION} characters.`)
    const found = await saveTexts(String(body.code), changes as [string, string][])
    return found ? { ok: true } : refuse(404, 'This language was removed.')
  })

  await api.cms.routes.post('/language', 'plugins.configure', async ({ body }: ServerPluginRouteContext) => {
    const code = String(body.code ?? '')
    if (!LANGUAGE_CODE.test(code)) return refuse(400, 'This is not a language code.')
    await setLanguage(code, body.enabled === true)
    return { ok: true }
  })

  await api.cms.routes.post('/language/remove', 'plugins.configure', async ({ body }: ServerPluginRouteContext) => {
    const record = await languages.getByKey(String(body.code ?? ''))
    if (record) await languages.delete(record.id)
    remembered = null
    return { ok: true }
  })

  await api.cms.routes.post('/choices', 'plugins.configure', async ({ body }: ServerPluginRouteContext) => {
    if (typeof body.base !== 'string' || !LANGUAGE_CODE.test(body.base)) return refuse(400, 'Choose a base language.')
    const data = { key: 'choices', base: body.base, side: sideOf(body.side) }
    const { record, created } = await config.createIfAbsent(data)
    if (!created) await config.update(record.id, data)
    remembered = null
    return { ok: true }
  })

  // -- The owner's own chatbot. The secret in its address is the only key, and opens only translations.

  const secretOf = async () => String((await config.getByKey('assistant'))?.data.secret ?? '')

  await api.cms.routes.get('/assistant', 'plugins.configure', async () => ({ secret: await secretOf() }))

  /** The screen makes the secret, since the sandbox has no strong random numbers. Empty turns the link off. */
  await api.cms.routes.post('/assistant', 'plugins.configure', async ({ body }: ServerPluginRouteContext) => {
    const secret = String(body.secret ?? '')
    if (secret && !/^[0-9a-f]{64}$/.test(secret)) return refuse(400, 'This is not a usable secret.')
    const data = { key: 'assistant', secret }
    const { record, created } = await config.createIfAbsent(data)
    if (!created) await config.update(record.id, data)
    return { ok: true }
  })

  const site: AssistantSite = {
    async read() {
      const { base, languages: all } = await overview()
      const texts = new Map<string, SiteText>()
      for (const record of await listAll(pages)) {
        for (const [text, sentence] of contentOf(record)[2]) {
          if (!texts.get(text)?.sentence) texts.set(text, { text, ...(sentence && { sentence }) })
        }
      }
      return { base, languages: all, texts: [...texts.values()] }
    },
    setLanguage,
    save: saveTexts,
  }

  await api.cms.routes.public.post('/mcp', async ({ req }: ServerPluginRouteContext) => {
    const secret = await secretOf()
    if (!secret || new URL(req.url).searchParams.get('key') !== secret) return refuse(404, 'This link does not work any more.')
    const { status, body } = await answerAssistant(site, api.plugin.version, await req.json().catch(() => null))
    return {
      __response: true,
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: body === undefined ? '' : JSON.stringify(body),
    }
  })
  // Chatbots ask for a stream first; this answer tells them there is none.
  await api.cms.routes.public.get('/mcp', () => refuse(405, 'Send a POST request.'))

  /** Pages the screen found to be gone. Their translations stay, as unused. */
  await api.cms.routes.post('/pages/remove', 'plugins.configure', async ({ body }: ServerPluginRouteContext) => {
    for (const path of Array.isArray(body.paths) ? body.paths : []) {
      const { records } = await pages.list({ filter: { path: String(path) }, limit: 1000 })
      for (const record of records) {
        await pages.delete(record.id)
        seen.delete(String(record.data.key))
      }
    }
    return { ok: true }
  })
}
