/**
 * Browser-side runner for `site_set_settings`: the site-wide settings an agent
 * may change. The store is the source of truth while the editor is open, so
 * this goes through the same `updateSiteSettings` action as the settings modal.
 */

import { aiToolError, aiToolOk, type AiToolOutput, type SetSiteSettingsInput } from '@core/ai'
import type { SiteSettings } from '@core/page-tree'
import { isValidUrl } from '@core/utils/urlValidation'
import type { EditorStore } from '@site/store/types'
import { getAgentStoreApi } from './storeRef'

const getStoreState = (): EditorStore => getAgentStoreApi<EditorStore>().getState()

/** The canonical form of a BCP 47 tag (`en-us` → `en-US`), or null when invalid. */
function canonicalLanguage(value: string): string | null {
  try {
    return Intl.getCanonicalLocales(value.trim())[0] ?? null
  } catch {
    // The only throw is a RangeError for a malformed tag, which is the answer.
    return null
  }
}

function isFaviconUrl(value: string): boolean {
  return /^(?:https:\/\/|\/(?!\/))/i.test(value) && isValidUrl(value)
}

export function runSetSiteSettings(input: SetSiteSettingsInput): AiToolOutput {
  const store = getStoreState()
  if (!store.site) return aiToolError('No active site.')

  const patch: Partial<SiteSettings> = {}
  if (input.language !== undefined) {
    const language = canonicalLanguage(input.language)
    if (!language) {
      return aiToolError(`"${input.language}" is not a language tag. Use one such as "id" or "en-US".`)
    }
    patch.language = language
  }
  if (input.faviconUrl !== undefined) {
    const faviconUrl = input.faviconUrl?.trim()
    if (faviconUrl !== undefined && !isFaviconUrl(faviconUrl)) {
      return aiToolError(
        'faviconUrl must be the publicPath of a media-library image (such as /uploads/icon.png) or an https URL.',
      )
    }
    patch.faviconUrl = faviconUrl
  }
  if (Object.keys(patch).length === 0) return aiToolError('Pass language or faviconUrl.')

  store.updateSiteSettings(patch)

  const saved = getStoreState().site?.settings
  if (
    ('language' in patch && saved?.language !== patch.language) ||
    ('faviconUrl' in patch && saved?.faviconUrl !== patch.faviconUrl)
  ) {
    return aiToolError(
      'The settings were not saved: the editor could not reach the collaboration server. Try again in a moment.',
    )
  }
  return aiToolOk({ language: saved?.language ?? 'en', faviconUrl: saved?.faviconUrl ?? null })
}
