/**
 * Browser-side runner for `site_delete_tokens`: color tokens, font tokens and
 * installed font families, through the same store actions as the editor panels.
 *
 * Everything is resolved and checked before the first deletion, because the
 * store actions are separate mutations: a bad name halfway would otherwise
 * leave the request half done.
 */

import { aiToolError, aiToolOk, type AiToolOutput, type DeleteTokensInput } from '@core/ai'
import { normalizeFontTokenVariable } from '@core/fonts'
import type { SiteDocument } from '@core/page-tree'
import { deleteCmsFontFamily } from '@core/persistence/cmsFonts'
import { getErrorMessage } from '@core/utils/errorMessage'
import type { EditorStore } from '@site/store/types'
import { getAgentStoreApi } from './storeRef'

const getStoreState = (): EditorStore => getAgentStoreApi<EditorStore>().getState()

/** Look each distinct name up; names that match nothing are returned apart. */
function resolveNames<T>(
  names: readonly string[] | undefined,
  find: (name: string) => T | undefined,
): { found: T[]; unknown: string[] } {
  const found = new Set<T>()
  const unknown: string[] = []
  for (const name of names ?? []) {
    const match = find(name)
    if (match) found.add(match)
    else unknown.push(name)
  }
  return { found: [...found], unknown }
}

/** Accept a variable however it was read: `x`, `--x` or `var(--x)`. */
function bareVariable(name: string): string {
  return name.trim().replace(/^var\(\s*/, '').replace(/\s*\)$/, '').replace(/^--/, '')
}

/**
 * The deleted variables the site still mentions. A color also counts through
 * its generated variants (`--brand-d-1`, `--brand-30`), which go with it.
 */
function stillReferenced(site: SiteDocument, colorSlugs: string[], fontVariables: string[]): string[] {
  const text = JSON.stringify(site)
  const isUsed = (variable: string, variant: string) =>
    new RegExp(`--${variable}${variant}(?![\\w-])`).test(text)
  return [
    ...colorSlugs.filter((slug) => isUsed(slug, '(?:-(?:[dl]-)?\\d+)?')),
    ...fontVariables.filter((variable) => isUsed(variable, '')),
  ].map((variable) => `--${variable}`)
}

export async function runDeleteTokens(input: DeleteTokensInput): Promise<AiToolOutput> {
  const store = getStoreState()
  if (!store.site) return aiToolError('No active site.')
  if (!input.colorSlugs && !input.fontVariables && !input.fontFamilies) {
    return aiToolError('Pass colorSlugs, fontVariables or fontFamilies.')
  }

  const { fonts, framework } = store.site.settings
  const allFontTokens = fonts?.tokens ?? []
  const colors = resolveNames(input.colorSlugs, (name) =>
    framework?.colors?.tokens.find((token) => token.slug === bareVariable(name)))
  const fontTokens = resolveNames(input.fontVariables, (name) =>
    allFontTokens.find((token) => token.variable === normalizeFontTokenVariable(bareVariable(name))))
  const families = resolveNames(input.fontFamilies, (name) =>
    fonts?.items.find((font) => font.family.toLowerCase() === name.trim().toLowerCase()))

  const unknown = [...colors.unknown, ...fontTokens.unknown, ...families.unknown]
  if (unknown.length > 0) return aiToolError(`Nothing was deleted. Not found: ${unknown.join(', ')}.`)

  for (const font of families.found) {
    const users = allFontTokens.filter(
      (token) => token.familyId === font.id && !fontTokens.found.includes(token),
    )
    if (users.length > 0) {
      return aiToolError(
        `Nothing was deleted. "${font.family}" is still used by ${users.map((token) => token.variable).join(', ')}: ` +
          'rebind those with site_set_font_tokens, or delete them in the same call.',
      )
    }
  }

  for (const token of fontTokens.found) store.deleteFontToken(token.id)
  for (const font of families.found) store.removeFont(font.id)
  for (const token of colors.found) store.deleteFrameworkColorToken(token.id)

  // Read back rather than trusting the writes: the collab path can refuse them.
  const site = getStoreState().site
  if (!site) return aiToolError('No active site.')
  const left = new Set([
    ...(site.settings.framework?.colors?.tokens ?? []),
    ...(site.settings.fonts?.tokens ?? []),
    ...(site.settings.fonts?.items ?? []),
  ].map((item) => item.id))
  const kept = [
    ...colors.found.filter((token) => left.has(token.id)).map((token) => token.slug),
    ...fontTokens.found.filter((token) => left.has(token.id)).map((token) => token.variable),
    ...families.found.filter((font) => left.has(font.id)).map((font) => font.family),
  ]
  if (kept.length > 0) {
    return aiToolError(
      `Not deleted (${kept.join(', ')}): the editor could not reach the collaboration server. Try again in a moment.`,
    )
  }

  // A Google font owns its files on disk; a custom font points at media assets.
  // The family is already gone from the site, so a failed cleanup is a warning.
  const warnings: string[] = []
  for (const font of families.found) {
    if (font.source !== 'google') continue
    try {
      await deleteCmsFontFamily(font.family)
    } catch (err) {
      warnings.push(`The files of "${font.family}" stay on disk: ${getErrorMessage(err, 'delete failed')}`)
    }
  }

  const colorSlugs = colors.found.map((token) => token.slug)
  const fontVariables = fontTokens.found.map((token) => token.variable)
  return aiToolOk({
    deleted: { colorSlugs, fontVariables, fontFamilies: families.found.map((font) => font.family) },
    stillReferenced: stillReferenced(site, colorSlugs, fontVariables),
    ...(warnings.length > 0 ? { warnings } : {}),
  })
}
