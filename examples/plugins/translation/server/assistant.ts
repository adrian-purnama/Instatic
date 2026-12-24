/**
 * A small MCP server, so the owner's own chatbot can translate the site. It
 * speaks the stateless form of the protocol: one JSON message in, one out.
 *
 * Kept cheap for the chatbot: texts travel as short ids, a save names only the
 * id and the translation, and answers with the next texts, so nothing is sent twice.
 */

import { LANGUAGE_CODE } from '../shared/language'

export interface SiteText {
  text: string
  sentence?: string
}
export interface AssistantLanguage {
  code: string
  enabled: boolean
  texts: Record<string, string>
}
/** What the plugin lets a chatbot do. */
export interface AssistantSite {
  read(): Promise<{ base: string; languages: AssistantLanguage[]; texts: SiteText[] }>
  /** Adds the language when it is new. */
  setLanguage(code: string, enabled: boolean): Promise<void>
  save(code: string, changes: [text: string, translation: string][]): Promise<boolean>
}
export interface Reply {
  status: number
  body?: unknown
}

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const BATCH_TEXTS = 100
const BATCH_CHARACTERS = 8000
const MAX_TRANSLATION = 10_000

const LANGUAGE = { type: 'string', description: 'Language code, such as en, ja or pt-BR.' }
const TOOLS = [
  {
    name: 'translation_status',
    description: 'The language the website is written in, the languages added, and how many texts each still misses. Call this first.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'set_language',
    description:
      'Add a language, or show or hide one. A new language stays hidden from visitors. Set visible to true only when the user asks for it.',
    inputSchema: {
      type: 'object',
      properties: { language: LANGUAGE, visible: { type: 'boolean' } },
      required: ['language'],
    },
  },
  {
    name: 'get_texts',
    description:
      'The next texts without a translation, as [id, text] or [id, text, sentence it is part of]. With search: the texts containing those words, translated or not, as [id, text, translation], to correct them.',
    inputSchema: {
      type: 'object',
      properties: { language: LANGUAGE, search: { type: 'string' } },
      required: ['language'],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'save_translations',
    description:
      'Save translations by id, replacing earlier ones. Live at once when the language is visible. Answers with the next texts to translate: go on until left is 0.',
    inputSchema: {
      type: 'object',
      properties: {
        language: LANGUAGE,
        translations: { type: 'object', additionalProperties: { type: 'string' }, description: 'Text id to translation.' },
      },
      required: ['language', 'translations'],
    },
  },
]
const INSTRUCTIONS =
  'Translates the texts of one website. Translate naturally for visitors, not word for word. Keep brand names, numbers, prices and symbols. A text that is part of a sentence must fit in it. Plain text only.'

/** The same text always gets the same id, also after pages changed. */
function withIds(texts: SiteText[]): Map<string, SiteText> {
  const ids = new Map<string, SiteText>()
  for (const item of [...texts].sort((a, b) => (a.text < b.text ? -1 : 1))) {
    let hash = 0x811c9dc5
    for (let i = 0; i < item.text.length; i++) hash = Math.imul(hash ^ item.text.charCodeAt(i), 0x01000193) >>> 0
    let id = hash.toString(36)
    while (ids.has(id)) id += 'x'
    ids.set(id, item)
  }
  return ids
}

/** `pt-br` and `PT-BR` are `pt-BR`. */
function canonical(value: unknown): string {
  const [language = '', ...rest] = String(value ?? '').trim().split('-')
  return [language.toLowerCase(), ...rest.map((part) => (part.length === 2 ? part.toUpperCase() : part))].join('-')
}

class Refusal extends Error {}

async function callTool(site: AssistantSite, name: unknown, input: Record<string, unknown>): Promise<unknown> {
  const { base, languages, texts } = await site.read()
  const others = languages.filter((language) => language.code !== base)
  const missingIn = (translations: Record<string, string>) => texts.filter(({ text }) => !Object.hasOwn(translations, text))

  if (name === 'translation_status') {
    return {
      base,
      texts: texts.length,
      languages: others.map(({ code, enabled, texts: done }) => ({ language: code, visible: enabled, missing: missingIn(done).length })),
    }
  }

  const code = canonical(input.language)
  if (!LANGUAGE_CODE.test(code)) throw new Refusal('This is not a language code. Use one such as en, ja or pt-BR.')
  if (code === base) throw new Refusal(`The website itself is written in ${base}.`)
  const language = others.find((item) => item.code.toLowerCase() === code.toLowerCase())

  if (name === 'set_language') {
    const visible = typeof input.visible === 'boolean' ? input.visible : (language?.enabled ?? false)
    await site.setLanguage(language?.code ?? code, visible)
    return { language: language?.code ?? code, visible, missing: missingIn(language?.texts ?? {}).length }
  }

  if (!language) throw new Refusal(`${code} is not added yet. Add it with set_language first.`)
  const ids = withIds(texts)

  const next = (translations: Record<string, string>) => {
    const batch: string[][] = []
    let left = 0
    let characters = 0
    for (const [id, { text, sentence }] of ids) {
      if (Object.hasOwn(translations, text)) continue
      left++
      characters += text.length + (sentence?.length ?? 0)
      if (batch.length === 0 || (batch.length < BATCH_TEXTS && characters <= BATCH_CHARACTERS)) {
        batch.push(sentence ? [id, text, sentence] : [id, text])
      }
    }
    return { left, texts: batch }
  }

  if (name === 'get_texts') {
    const search = String(input.search ?? '').trim().toLowerCase()
    if (!search) return next(language.texts)
    const translationOf = (text: string) => (Object.hasOwn(language.texts, text) ? language.texts[text]! : '')
    const found = [...ids].filter(([, { text }]) => `${text}\n${translationOf(text)}`.toLowerCase().includes(search))
    return { found: found.length, texts: found.slice(0, BATCH_TEXTS).map(([id, { text }]) => [id, text, translationOf(text)]) }
  }

  if (name === 'save_translations') {
    const given = input.translations
    if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new Refusal('translations must be an object of id to translation.')
    const changes: [string, string][] = []
    const refused: string[] = []
    for (const [id, translation] of Object.entries(given)) {
      const item = ids.get(id)
      if (item && typeof translation === 'string' && translation.trim() && translation.length <= MAX_TRANSLATION) {
        changes.push([item.text, translation.trim()])
      } else refused.push(id)
    }
    if (changes.length > 0 && !(await site.save(language.code, changes))) throw new Refusal('This language was removed.')
    return {
      saved: changes.length,
      ...(refused.length > 0 && { refused }),
      ...next({ ...language.texts, ...Object.fromEntries(changes) }),
    }
  }

  throw new Refusal('There is no such tool.')
}

export async function answerAssistant(site: AssistantSite, version: string, message: unknown): Promise<Reply> {
  const { id, method, params } = (typeof message === 'object' && message !== null ? message : {}) as {
    id?: string | number
    method?: unknown
    params?: Record<string, unknown>
  }
  if (typeof method !== 'string') {
    return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Send one JSON-RPC message.' } } }
  }
  // A notification gets no answer.
  if (id === undefined || id === null) return { status: 202 }
  const result = (value: unknown): Reply => ({ status: 200, body: { jsonrpc: '2.0', id, result: value } })

  if (method === 'initialize') {
    const asked = String(params?.protocolVersion)
    return result({
      protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'website-translations', version },
      instructions: INSTRUCTIONS,
    })
  }
  if (method === 'ping') return result({})
  if (method === 'tools/list') return result({ tools: TOOLS })
  if (method === 'tools/call') {
    try {
      const answer = await callTool(site, params?.name, (params?.arguments ?? {}) as Record<string, unknown>)
      return result({ content: [{ type: 'text', text: JSON.stringify(answer) }] })
    } catch (err) {
      if (!(err instanceof Refusal)) throw err
      return result({ content: [{ type: 'text', text: err.message }], isError: true })
    }
  }
  return { status: 200, body: { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown method ${method}` } } }
}
