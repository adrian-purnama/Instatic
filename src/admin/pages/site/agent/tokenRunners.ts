/**
 * Browser-side runners for the design-system token write tools:
 * set_color_tokens, set_font_tokens, set_type_scale, set_spacing_scale.
 *
 * Split out of `executor.ts` so each file keeps one responsibility: the
 * executor owns HTML/node/class/page mutations + dispatch; this module owns the
 * framework-token + font-token surface. Each runner validates its raw input
 * with TypeBox (Constraint #272), then dispatches to the editor-store framework
 * / font actions. All four are create-or-update — keyed by color slug, font
 * variable, or scale group — so re-running patches in place.
 *
 * `set_font_tokens` can add a font before binding it: a Google web font through
 * `/admin/api/cms/fonts/install` (the server downloads the woff2 files) or an
 * uploaded one through `/fonts/custom` (media-library files). Both routes are
 * gated by `site.style.edit` via the session cookie and return a `FontEntry`,
 * which is merged into the library.
 */

import { parseValue, type Static } from '@core/utils/typeboxHelpers'
import {
  aiToolError,
  aiToolOk,
  type AiToolOutput,
  SetColorTokensInputSchema,
  SetFontTokensInputSchema,
  SetTypeScaleInputSchema,
  SetSpacingScaleInputSchema,
} from '@core/ai'
import { installCmsGoogleFont, registerCustomFont } from '@core/persistence/cmsFonts'
import { getErrorMessage } from '@core/utils/errorMessage'
import { normalizeFontTokenVariable, type FontEntry, type SiteFontsSettings } from '@core/fonts'
import type { EditorStore } from '@site/store/types'
import { getAgentStoreApi } from './storeRef'

const getStoreState = (): EditorStore => getAgentStoreApi<EditorStore>().getState()

// The token tool input schemas are the single source of truth in `@core/ai`
// (`src/core/ai/toolSchemas.ts`) — the SAME schemas the server advertises in
// `server/ai/tools/site/writeTools.ts`. Imported above; validated with
// `parseValue` below.

// ---------------------------------------------------------------------------
// Runners
// ---------------------------------------------------------------------------

const SCALE_NOT_SAVED =
  'The scale was not saved: the editor could not reach the collaboration server. Try again in a moment.'

/** Build the `--<prefix>-<step>` variable list a scale group generates. */
function generatedScaleVars(namingConvention: string, steps: string): string[] {
  return steps
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((step) => `--${namingConvention}-${step}`)
}

export function runSetColorTokens(rawInput: unknown): AiToolOutput {
  const input = parseValue(SetColorTokensInputSchema, rawInput)
  const store = getStoreState()
  if (!store.site) return aiToolError('No active site.')

  // One mutation for the whole palette, not one per token. Create-or-update is
  // keyed by normalized slug inside the batch, so re-runs patch the existing
  // token instead of minting `primary-2`. Batching is a correctness
  // requirement, not an optimization: a per-token loop lets the collab write
  // gate close midway and silently drop every remaining token.
  const { tokens, accepted } = store.upsertFrameworkColorTokens(
    input.tokens.map((t) => ({
      slug: t.slug,
      lightValue: t.lightValue,
      ...(t.category !== undefined ? { category: t.category } : {}),
      ...(t.darkValue !== undefined ? { darkValue: t.darkValue } : {}),
      ...(t.darkModeEnabled !== undefined ? { darkModeEnabled: t.darkModeEnabled } : {}),
    })),
  )
  if (!accepted) {
    return aiToolError(
      'Color tokens were not saved: the editor could not reach the collaboration server. Try again in a moment.',
    )
  }
  return aiToolOk({
    tokens: tokens.map((t) => ({ ...t, ref: `var(--${t.slug})` })),
  })
}

type FontTokenInput = Static<typeof SetFontTokensInputSchema>['tokens'][number]

/** The reason a token's font source cannot be used, or null when it can. */
function fontSourceError(t: FontTokenInput, fonts: SiteFontsSettings | null | undefined): string | null {
  if (t.googleFamily && t.customFamily) {
    return `Font token "${t.name}": pass googleFamily or customFamily, not both.`
  }
  if (Boolean(t.customFamily) !== Boolean(t.files)) {
    return `Font token "${t.name}": customFamily and files go together.`
  }
  if (t.googleFamily || t.customFamily || !t.familyId) return null
  const items = fonts?.items ?? []
  if (items.some((font) => font.id === t.familyId)) return null
  const installed = items.map((font) => `${font.family} (${font.id})`).join(', ') || 'none'
  return `Font token "${t.name}": no installed font has familyId "${t.familyId}". Installed: ${installed}.`
}

/** Install or register the font a token names; null when it names none. */
async function addNamedFont(t: FontTokenInput): Promise<FontEntry | null> {
  if (t.googleFamily) {
    return installCmsGoogleFont({
      family: t.googleFamily,
      variants: t.variants ?? ['400', '700'],
      subsets: t.subsets ?? ['latin'],
    })
  }
  if (t.customFamily && t.files) {
    return registerCustomFont({ family: t.customFamily, files: t.files })
  }
  return null
}

export async function runSetFontTokens(rawInput: unknown): Promise<AiToolOutput> {
  const input = parseValue(SetFontTokensInputSchema, rawInput)
  const store = getStoreState()
  if (!store.site) return aiToolError('No active site.')
  const results: Array<{
    name: string
    variable: string
    ref: string
    installed?: string
    action: 'created' | 'updated'
  }> = []

  // Check every token before the first install, so a bad one changes nothing.
  for (const t of input.tokens) {
    const sourceError = fontSourceError(t, store.site.settings.fonts)
    if (sourceError) return aiToolError(sourceError)
  }

  for (const t of input.tokens) {
    // Be lenient with model-authored args: the tool description asks for
    // googleFamily XOR familyId, but models sometimes send both after reading
    // existing site state. Installing the named family is the clearer intent,
    // so prefer it and ignore the stale/preexisting id.
    let familyId = t.familyId
    let installed: string | undefined
    try {
      const font = await addNamedFont(t)
      if (font) {
        const committed = store.addFont(font)
        familyId = committed.id
        installed = committed.family
      }
    } catch (err) {
      return aiToolError(
        `Failed to install font "${t.googleFamily ?? t.customFamily}": ${getErrorMessage(err, 'install failed')}`,
      )
    }

    // Create-or-update by normalized variable (defaults from the name).
    const desiredVar = normalizeFontTokenVariable(t.variable ?? t.name)
    const existing = getStoreState().site?.settings.fonts?.tokens ?? []
    const match = desiredVar ? existing.find((e) => e.variable === desiredVar) : undefined
    if (match) {
      store.updateFontToken(match.id, {
        name: t.name,
        ...(t.fallback !== undefined ? { fallback: t.fallback } : {}),
        ...(familyId !== undefined ? { familyId } : {}),
      })
      results.push({
        name: t.name,
        variable: match.variable,
        ref: `var(--${match.variable})`,
        ...(installed ? { installed } : {}),
        action: 'updated',
      })
    } else {
      const created = store.createFontToken({
        name: t.name,
        ...(t.variable !== undefined ? { variable: t.variable } : {}),
        ...(t.fallback !== undefined ? { fallback: t.fallback } : {}),
        ...(familyId != null ? { familyId } : {}),
      })
      results.push({
        name: created.name,
        variable: created.variable,
        ref: `var(--${created.variable})`,
        ...(installed ? { installed } : {}),
        action: 'created',
      })
    }
  }

  // Read back rather than trusting the writes: a refused mutation leaves the
  // token absent while the loop above still recorded it as created, which is
  // how a site ends up referencing `var(--font-x)` that was never installed.
  const saved = new Set(
    (getStoreState().site?.settings.fonts?.tokens ?? []).map((token) => token.variable),
  )
  const lost = results.filter((r) => !saved.has(r.variable)).map((r) => r.variable)
  if (lost.length > 0) {
    return aiToolError(
      `Font tokens were not saved (${lost.join(', ')}): the editor could not reach the collaboration server. Try again in a moment.`,
    )
  }
  return aiToolOk({ tokens: results })
}

export function runSetTypeScale(rawInput: unknown): AiToolOutput {
  const input = parseValue(SetTypeScaleInputSchema, rawInput)
  const store = getStoreState()
  if (!store.site) return aiToolError('No active site.')

  const groups = store.site.settings.framework?.typography?.groups ?? []
  const groupAlias = input.groupId ? normalizeScaleGroupAlias(input.groupId, 'text') : null
  const matchedGroup = input.groupId
    ? groups.find((g) => g.id === input.groupId) ??
      groups.find((g) => g.namingConvention === input.groupId)
    : groups[0]
  let groupId = matchedGroup?.id
  if (input.groupId && !groupId && !groupAlias) {
    return aiToolError(`Typography group not found: ${input.groupId}`)
  }
  let action: 'created' | 'updated' = 'updated'
  if (!groupId) {
    groupId = store.createFrameworkTypographyGroup().id
    action = 'created'
  }

  store.updateFrameworkTypographyGroup(groupId, {
    ...(input.namingConvention !== undefined
      ? { namingConvention: input.namingConvention }
      : action === 'created' && groupAlias
        ? { namingConvention: groupAlias }
        : {}),
    ...(input.steps !== undefined ? { steps: input.steps } : {}),
    ...(input.baseScaleIndex !== undefined ? { baseScaleIndex: input.baseScaleIndex } : {}),
    ...(input.min ? { min: input.min } : {}),
    ...(input.max ? { max: input.max } : {}),
  })

  const group = getStoreState().site?.settings.framework?.typography?.groups.find(
    (g) => g.id === groupId,
  )
  // Read back rather than trusting the write: a mutation the collab path
  // refused leaves no group behind, and answering with the requested steps
  // would report a scale the site does not have.
  if (!group) return aiToolError(SCALE_NOT_SAVED)
  const namingConvention = group?.namingConvention ?? input.namingConvention ?? 'text'
  const steps = group?.steps ?? input.steps ?? ''
  return aiToolOk({
    groupId,
    action,
    namingConvention,
    generatedVars: generatedScaleVars(namingConvention, steps),
  })
}

export function runSetSpacingScale(rawInput: unknown): AiToolOutput {
  const input = parseValue(SetSpacingScaleInputSchema, rawInput)
  const store = getStoreState()
  if (!store.site) return aiToolError('No active site.')

  const groups = store.site.settings.framework?.spacing?.groups ?? []
  const groupAlias = input.groupId ? normalizeScaleGroupAlias(input.groupId, 'space') : null
  const matchedGroup = input.groupId
    ? groups.find((g) => g.id === input.groupId) ??
      groups.find((g) => g.namingConvention === input.groupId)
    : groups[0]
  let groupId = matchedGroup?.id
  if (input.groupId && !groupId && !groupAlias) {
    return aiToolError(`Spacing group not found: ${input.groupId}`)
  }
  let action: 'created' | 'updated' = 'updated'
  if (!groupId) {
    groupId = store.createFrameworkSpacingGroup().id
    action = 'created'
  }

  store.updateFrameworkSpacingGroup(groupId, {
    ...(input.namingConvention !== undefined
      ? { namingConvention: input.namingConvention }
      : action === 'created' && groupAlias
        ? { namingConvention: groupAlias }
        : {}),
    ...(input.steps !== undefined ? { steps: input.steps } : {}),
    ...(input.baseScaleIndex !== undefined ? { baseScaleIndex: input.baseScaleIndex } : {}),
    ...(input.min ? { min: input.min } : {}),
    ...(input.max ? { max: input.max } : {}),
  })

  const group = getStoreState().site?.settings.framework?.spacing?.groups.find(
    (g) => g.id === groupId,
  )
  // See the matching read-back in `runSetTypeScale`.
  if (!group) return aiToolError(SCALE_NOT_SAVED)
  const namingConvention = group?.namingConvention ?? input.namingConvention ?? 'space'
  const steps = group?.steps ?? input.steps ?? ''
  return aiToolOk({
    groupId,
    action,
    namingConvention,
    generatedVars: generatedScaleVars(namingConvention, steps),
  })
}

function normalizeScaleGroupAlias(value: string, fallback: 'text' | 'space'): string | null {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'root') return fallback
  if (normalized === fallback) return fallback
  if (fallback === 'text' && normalized === 'typography') return 'text'
  if (fallback === 'space' && normalized === 'spacing') return 'space'
  return null
}
