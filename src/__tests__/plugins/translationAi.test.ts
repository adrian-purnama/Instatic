import { describe, expect, it } from 'bun:test'
import { batchesOf, promptFor, readAnswer } from '../../../examples/plugins/translation/admin/ai'
import { answerAssistant, type AssistantLanguage } from '../../../examples/plugins/translation/server/assistant'

function siteWith(texts: string[], languages: AssistantLanguage[] = []) {
  return {
    languages,
    read: async () => ({ base: 'id', languages, texts: texts.map((text) => ({ text })) }),
    async setLanguage(code: string, enabled: boolean) {
      const known = languages.find((language) => language.code === code)
      if (known) known.enabled = enabled
      else languages.push({ code, enabled, texts: {} })
    },
    async save(code: string, changes: [string, string][]) {
      const known = languages.find((language) => language.code === code)
      if (known) known.texts = { ...known.texts, ...Object.fromEntries(changes) }
      return known !== undefined
    },
  }
}
type Site = ReturnType<typeof siteWith>

async function tool(site: Site, name: string, input: unknown = {}) {
  const reply = await answerAssistant(site, '1', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } })
  const { result } = reply.body as { result: { content: { text: string }[]; isError?: boolean } }
  return result.isError ? { error: result.content[0]!.text } : JSON.parse(result.content[0]!.text)
}

describe('translating from a chatbot', () => {
  it('adds a language hidden, and translates until nothing is left', async () => {
    const all = Array.from({ length: 130 }, (_, i) => `Teks ${i}`)
    const site = siteWith(all)
    expect(await tool(site, 'set_language', { language: 'PT-br' })).toEqual({ language: 'pt-BR', visible: false, missing: 130 })
    let answer = await tool(site, 'get_texts', { language: 'pt-br' })
    expect([answer.left, answer.texts.length]).toEqual([130, 100])
    while (answer.left > 0) {
      const translations = Object.fromEntries(answer.texts.map(([id, text]: string[]) => [id, `${text} pt`]))
      answer = await tool(site, 'save_translations', { language: 'pt-BR', translations })
    }
    expect(site.languages[0]!.texts).toEqual(Object.fromEntries(all.map((text) => [text, `${text} pt`])))
    expect(await tool(site, 'translation_status')).toEqual({
      base: 'id', texts: 130, languages: [{ language: 'pt-BR', visible: false, missing: 0 }],
    })
  })

  it('finds a translated text to correct it, and keeps a shown language shown', async () => {
    const site = siteWith(['Cerita', 'Menu'], [{ code: 'en', enabled: true, texts: { Cerita: 'Story' } }])
    const { texts } = await tool(site, 'get_texts', { language: 'en', search: 'story' })
    expect(texts).toEqual([[expect.any(String), 'Cerita', 'Story']])
    expect(await tool(site, 'save_translations', { language: 'en', translations: { [texts[0][0]]: 'About', nope: 'x' } }))
      .toMatchObject({ saved: 1, refused: ['nope'], left: 1 })
    expect(await tool(site, 'set_language', { language: 'en' })).toMatchObject({ visible: true })
    expect(site.languages[0]!.texts).toEqual({ Cerita: 'About' })
  })

  it('explains what is wrong', async () => {
    const site = siteWith(['Menu'])
    for (const [name, input] of [
      ['get_texts', { language: 'en' }], ['set_language', { language: 'English!' }], ['set_language', { language: 'id' }], ['other', { language: 'en' }],
    ] as const) expect((await tool(site, name, input)).error).toBeString()
  })

  it('speaks the protocol', async () => {
    const site = siteWith([])
    const send = (message: unknown) => answerAssistant(site, '1', message)
    expect(await send({ id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }))
      .toMatchObject({ status: 200, body: { id: 0, result: { protocolVersion: '2025-06-18' } } })
    expect(await send({ method: 'notifications/initialized' })).toEqual({ status: 202 })
    expect(await send({ id: 2, method: 'server/discover' })).toMatchObject({ body: { error: { code: -32601 } } })
    expect((await send(null)).status).toBe(400)
  })
})

describe('translating with the connected AI', () => {
  it('splits texts over requests and keeps their order', () => {
    const texts = Array.from({ length: 90 }, (_, i) => ({ text: `t${i}` }))
    expect(batchesOf(texts).map((batch) => batch.length)).toEqual([40, 40, 10])
    expect(batchesOf([{ text: 'a'.repeat(3000) }, { text: 'b'.repeat(3000) }])).toHaveLength(2)
    expect(batchesOf(texts).flat()).toEqual(texts)
  })

  it('reads an answer with words around it, and leaves out what was not asked', () => {
    const batch = [{ text: 'Cerita' }, { text: 'Buka', sentence: 'Buka setiap hari' }]
    expect(promptFor(batch, 'Indonesian', 'English')).toContain('[1,"Buka","Buka setiap hari"]')
    expect(readAnswer('Sure:\n```json\n{"0":" Story ","1":"","7":"x"}\n```', batch)).toEqual([['Cerita', 'Story']])
    expect(() => readAnswer('I cannot', batch)).toThrow('could not be read')
  })
})
