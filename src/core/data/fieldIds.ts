/**
 * How a field or select option gets its machine name from the label a person
 * (or an agent) gave it. The Data workspace and the MCP table tools both use
 * these rules, so a table is wired the same way whoever made it.
 */
import { nanoid } from 'nanoid'

/**
 * Field ids must start with a lowercase letter so they stay safe as token
 * and binding keys, but the body accepts any letter case.
 *
 * camelCase is deliberately allowed: the storage schema puts no pattern on
 * `id` at all (`FieldCommonProps.id` is a bare `Type.String()`), the API
 * accepts camelCase today, and three of the built-in post-type fields —
 * `featuredMedia`, `seoTitle`, `seoDescription` — are themselves camelCase.
 * Rejecting it here was the only thing forcing a second convention into
 * tables that already carry the first.
 */
const FIELD_ID_PATTERN = /^[a-z][a-zA-Z0-9_]*$/

export function slugifyOptionValue(label: string): string {
  return label
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

export function fieldIdFromLabel(label: string): string {
  const normalized = slugifyOptionValue(
    label.normalize('NFKD').replace(/\p{Diacritic}/gu, ''),
  )
  if (!normalized) return ''
  return /^[a-z]/.test(normalized) ? normalized : `field_${normalized}`
}

export function makeOption(label: string): { id: string; label: string; value: string } {
  return { id: nanoid(), label, value: slugifyOptionValue(label) }
}

export function fieldIdError(id: string, existingIds: readonly string[]): string | null {
  if (!id) return null
  if (!FIELD_ID_PATTERN.test(id)) return 'Must start with a lowercase letter, then letters, numbers or underscores.'
  if (existingIds.includes(id)) return 'This ID is already in use.'
  return null
}
