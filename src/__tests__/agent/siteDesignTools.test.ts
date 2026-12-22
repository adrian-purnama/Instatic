/**
 * Browser-side executor tests for the tools that replace manual clicks in the
 * editor: uploaded fonts and unbinding in set_font_tokens, delete_tokens,
 * delete_code_asset, and set_settings.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { useEditorStore } from '@site/store/store'
import { executeAgentTool } from '@site/agent'
import type { FontEntry } from '@core/fonts'
import '@modules/base'

const realFetch = globalThis.fetch
let requests: Array<{ url: string; method: string; body: unknown }> = []

/** Answer every request with one response, and record what was asked. */
function stubFetch(body: unknown, status: number): void {
  // @ts-expect-error — test seam: replace the global fetch with a stub.
  globalThis.fetch = async (url: string, init?: RequestInit) => {
    requests.push({
      url: String(url),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }
}

function font(patch: Partial<FontEntry>): FontEntry {
  return {
    id: 'font_1',
    source: 'custom',
    family: 'Kopi Sans',
    variants: ['400'],
    subsets: ['latin'],
    files: [{ variant: '400', subset: 'latin', path: '/uploads/kopi.woff2', format: 'woff2', mediaAssetId: 'media_1' }],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  }
}

const store = () => useEditorStore.getState()
const settings = () => store().site!.settings
const fontToken = (variable: string) => settings().fonts?.tokens?.find((t) => t.variable === variable)

beforeEach(() => {
  requests = []
  useEditorStore.setState({ site: null, _historyPast: [], _historyFuture: [] })
  store().createSite('Test')
})

afterEach(() => {
  globalThis.fetch = realFetch
})

describe('site_set_font_tokens — uploaded and unbound fonts', () => {
  it('registers a font from media files and binds the token to it', async () => {
    stubFetch({ font: font({}) }, 201)
    const files = [{ mediaAssetId: 'media_1', variant: '400' }]
    const result = await executeAgentTool('site_set_font_tokens', {
      tokens: [{ name: 'Heading', variable: 'font-heading', customFamily: 'Kopi Sans', files }],
    })

    expect(result.error).toBeUndefined()
    expect(requests).toEqual([
      { url: '/admin/api/cms/fonts/custom', method: 'POST', body: { family: 'Kopi Sans', files } },
    ])
    expect(fontToken('font-heading')!.familyId).toBe('font_1')
  })

  it('unbinds a token with familyId null and keeps its fallback', async () => {
    store().addFont(font({}))
    await executeAgentTool('site_set_font_tokens', { tokens: [{ name: 'Body', familyId: 'font_1', fallback: 'serif' }] })
    expect(fontToken('font-body')!.familyId).toBe('font_1')

    const result = await executeAgentTool('site_set_font_tokens', { tokens: [{ name: 'Body', familyId: null }] })
    expect(result.ok).toBe(true)
    expect(fontToken('font-body')!.familyId).toBeUndefined()
    expect(fontToken('font-body')!.fallback).toBe('serif')
  })

  it.each([
    ['an unknown familyId', { familyId: 'font_x' }, 'Kopi Sans (font_1)'],
    ['a custom family without files', { customFamily: 'X' }, 'go together'],
    ['two font sources', { googleFamily: 'Inter', customFamily: 'X', files: [{ mediaAssetId: 'm', variant: '400' }] }, 'not both'],
  ])('refuses %s before anything is installed', async (_name, bad, message) => {
    store().addFont(font({}))
    stubFetch({ font: font({ id: 'font_inter', source: 'google', family: 'Inter' }) }, 201)
    const result = await executeAgentTool('site_set_font_tokens', {
      tokens: [{ name: 'Heading', googleFamily: 'Inter' }, { name: 'Body', ...bad }],
    })

    expect(result.ok).toBe(false)
    expect(result.error).toContain(message)
    expect(requests).toEqual([])
    expect(settings().fonts!.items.map((f) => f.id)).toEqual(['font_1'])
  })
})

describe('site_delete_tokens', () => {
  beforeEach(async () => {
    store().addFont(font({ id: 'font_inter', source: 'google', family: 'Inter' }))
    await executeAgentTool('site_set_font_tokens', { tokens: [{ name: 'Accent', familyId: 'font_inter' }] })
    await executeAgentTool('site_set_color_tokens', {
      tokens: [{ slug: 'brand', lightValue: '#f00' }, { slug: 'brand-soft', lightValue: '#fcc' }],
    })
  })

  it('deletes tokens and the font they used in one call, with the Google files', async () => {
    stubFetch({ ok: true }, 200)
    const result = await executeAgentTool('site_delete_tokens', {
      colorSlugs: ['var(--brand)'], fontVariables: ['--accent'], fontFamilies: ['inter'],
    })

    expect(result.error).toBeUndefined()
    expect(result.data).toEqual({
      deleted: { colorSlugs: ['brand'], fontVariables: ['font-accent'], fontFamilies: ['Inter'] },
      stillReferenced: [],
    })
    expect(settings().framework!.colors!.tokens.map((t) => t.slug)).toEqual(['brand-soft'])
    expect(settings().fonts!.items).toEqual([])
    expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual(['DELETE /admin/api/cms/fonts/family/Inter'])
  })

  it('names deleted variables the site still uses, not a longer name', async () => {
    await executeAgentTool('site_apply_css', {
      operation: 'merge',
      css: '.a { color: var(--brand-d-1); } .b { color: var(--brand-soft); }',
    })
    const used = await executeAgentTool('site_delete_tokens', { colorSlugs: ['brand'] })
    expect(used.data).toMatchObject({ stillReferenced: ['--brand'] })

    await executeAgentTool('site_set_color_tokens', { tokens: [{ slug: 'bra', lightValue: '#000' }] })
    const unused = await executeAgentTool('site_delete_tokens', { colorSlugs: ['bra'] })
    expect(unused.data).toMatchObject({ stillReferenced: [] })
  })

  it('deletes nothing when one name is unknown', async () => {
    const result = await executeAgentTool('site_delete_tokens', { colorSlugs: ['brand', 'nope'] })
    expect(result.error).toContain('nope')
    expect(settings().framework!.colors!.tokens).toHaveLength(2)
  })

  it('refuses a font family that a remaining token uses', async () => {
    const result = await executeAgentTool('site_delete_tokens', { colorSlugs: ['brand'], fontFamilies: ['Inter'] })
    expect(result.error).toContain('accent')
    expect(settings().fonts!.items).toHaveLength(1)
    expect(settings().framework!.colors!.tokens).toHaveLength(2)
  })

  it('reports files that could not be removed as a warning', async () => {
    stubFetch({ error: 'disk busy' }, 500)
    const result = await executeAgentTool('site_delete_tokens', { fontVariables: ['accent'], fontFamilies: ['Inter'] })
    expect(result.ok).toBe(true)
    expect(result.data).toMatchObject({ warnings: [expect.stringContaining('disk busy')] })
  })

  it('refuses an empty call', async () => {
    expect((await executeAgentTool('site_delete_tokens', {})).ok).toBe(false)
  })
})

describe('site_delete_code_asset', () => {
  it('deletes the file and its runtime config', async () => {
    await executeAgentTool('site_write_code_asset', { path: 'src/scripts/a.js', type: 'script', content: 'a()' })
    const id = store().site!.files.find((f) => f.path === 'src/scripts/a.js')!.id
    expect(store().siteRuntime.scripts[id]).toBeDefined()

    const result = await executeAgentTool('site_delete_code_asset', { path: 'src/scripts/a.js' })
    expect(result.data).toEqual({ deleted: { fileId: id, path: 'src/scripts/a.js', type: 'script' } })
    expect(store().site!.files.some((f) => f.id === id)).toBe(false)
    expect(store().siteRuntime.scripts[id]).toBeUndefined()
  })

  it('refuses an unknown path', async () => {
    expect((await executeAgentTool('site_delete_code_asset', { path: 'src/scripts/x.js' })).error).toContain('not found')
  })
})

describe('site_set_settings', () => {
  it('saves a canonical language and a favicon, and leaves the rest alone', async () => {
    const before = settings()
    const result = await executeAgentTool('site_set_settings', { language: 'id-id', faviconUrl: '/uploads/icon.png' })
    expect(result.data).toEqual({ language: 'id-ID', faviconUrl: '/uploads/icon.png' })
    expect(settings()).toEqual({ ...before, language: 'id-ID', faviconUrl: '/uploads/icon.png' })
  })

  it('clears the favicon with null and keeps the language', async () => {
    await executeAgentTool('site_set_settings', { language: 'id', faviconUrl: '/uploads/icon.png' })
    const result = await executeAgentTool('site_set_settings', { faviconUrl: null })
    expect(result.data).toEqual({ language: 'id', faviconUrl: null })
    expect(settings().faviconUrl).toBeUndefined()
  })

  it.each([
    [{}],
    [{ language: 'not a tag' }],
    [{ faviconUrl: 'javascript:alert(1)' }],
    [{ faviconUrl: '//evil.example/x.png' }],
    [{ faviconUrl: 'icon.png' }],
  ])('refuses %p', async (input) => {
    const before = settings()
    expect((await executeAgentTool('site_set_settings', input)).ok).toBe(false)
    expect(settings()).toEqual(before)
  })
})
