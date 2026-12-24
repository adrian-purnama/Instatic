/**
 * The field list an MCP client writes for a table, and its translation into
 * stored `DataField`s.
 *
 * Storage drops a field it does not understand (`normalizeDataTableFields`),
 * which over MCP would read as "created" with a column missing. So every
 * problem is an error here, naming the field and what is wrong with it. Ids
 * that were left out are derived the way the Data workspace derives them.
 */
import { nanoid } from 'nanoid'
import { isPostTypeBuiltInFieldId } from '@core/data/fields'
import { fieldIdError, fieldIdFromLabel, slugifyOptionValue } from '@core/data/fieldIds'
import { DataFieldSchema, type DataField, type DataSelectOption } from '@core/data/schemas'
import { formatValueErrors, safeParseValue, Type, type Static } from '@core/utils/typeboxHelpers'

// `pageTree` and `fieldSchema` hold whole documents and belong to the system
// tables, so they are not offered.
const ITEM_FIELD_TYPES = [
  'text', 'longText', 'richText', 'number', 'boolean', 'date', 'dateTime',
  'select', 'multiSelect', 'url', 'email', 'media', 'relation',
] as const

const FIELD_TYPES = [...ITEM_FIELD_TYPES, 'repeater'] as const

/**
 * Advertised as an enum but checked in `parseField`: a failed union says only
 * "Expected union value", which tells the caller nothing it can act on.
 */
const typeInput = (types: readonly string[]) => Type.String({ enum: [...types] })

const fieldProps = {
  label: Type.String({ minLength: 1, maxLength: 200 }),
  id: Type.Optional(Type.String({
    maxLength: 100,
    description: 'Machine name: a lowercase letter, then letters, numbers or underscores. Derived from the label when omitted.',
  })),
  required: Type.Optional(Type.Boolean()),
  description: Type.Optional(Type.String({ maxLength: 1_000, description: 'Help text shown to the person filling the field in.' })),
  defaultValue: Type.Optional(Type.Unknown({
    description: 'A string, number or boolean to match the type. For a select: one of its option labels or values.',
  })),
  options: Type.Optional(Type.Array(Type.Object({
    label: Type.String({ minLength: 1, maxLength: 200 }),
    value: Type.Optional(Type.String({ maxLength: 200, description: 'What a form submits. Derived from the label when omitted.' })),
    color: Type.Optional(Type.String({ maxLength: 50 })),
  }, { additionalProperties: false }), { maxItems: 200, description: 'select and multiSelect only, required there.' })),
  targetTableId: Type.Optional(Type.String({ description: 'relation only, required there: the id of the table it points at.' })),
  mediaKind: Type.Optional(Type.Union([Type.Literal('image'), Type.Literal('video'), Type.Literal('any')], { description: 'media only.' })),
  allowMultiple: Type.Optional(Type.Boolean({ description: 'media and relation only.' })),
  format: Type.Optional(Type.String({ description: 'richText: "markdown" (default) or "html". number: "number", "currency" or "percent".' })),
  currency: Type.Optional(Type.String({ description: 'number with format "currency": an ISO 4217 code such as "IDR".' })),
  min: Type.Optional(Type.Number()),
  max: Type.Optional(Type.Number()),
  step: Type.Optional(Type.Number()),
  integer: Type.Optional(Type.Boolean()),
  maxLength: Type.Optional(Type.Number({ description: 'text only.' })),
  placeholder: Type.Optional(Type.String({ description: 'text only.' })),
}

const ItemFieldInputSchema = Type.Object(
  { type: typeInput(ITEM_FIELD_TYPES), ...fieldProps },
  { additionalProperties: false },
)

const FieldInputSchema = Type.Object(
  {
    type: typeInput(FIELD_TYPES),
    ...fieldProps,
    fields: Type.Optional(Type.Array(ItemFieldInputSchema, {
      maxItems: 50,
      description: 'repeater only, required there: the fields of one item.',
    })),
    itemLabelFieldId: Type.Optional(Type.String({ description: 'repeater only: the item field used as its summary.' })),
  },
  { additionalProperties: false },
)

export const FieldListInputSchema = Type.Array(FieldInputSchema, { minItems: 1, maxItems: 100 })

type FieldInput = Static<typeof FieldInputSchema>

interface FieldListContext {
  /** Ids the table already has. */
  existingIds: readonly string[]
  /** Post types carry their built-in fields themselves. */
  kind: 'data' | 'postType'
  /** Whether a relation may point at this table. */
  canTarget: (tableId: string) => boolean
}

export function parseFieldList(inputs: readonly FieldInput[], context: FieldListContext): DataField[] {
  const taken = [...context.existingIds]
  return inputs.map((input) => {
    const field = parseField(input, taken, context, FIELD_TYPES)
    if (context.kind === 'postType' && isPostTypeBuiltInFieldId(field.id)) {
      throw new Error(`Field "${input.label}": "${field.id}" is the id of a built-in post type field. Give this field another id.`)
    }
    taken.push(field.id)
    return field
  })
}

function parseField(
  input: FieldInput,
  takenIds: readonly string[],
  context: FieldListContext,
  allowedTypes: readonly string[],
): DataField {
  const fail = (message: string): never => {
    throw new Error(`Field "${input.label}": ${message}`)
  }

  const schema = allowedTypes.includes(input.type)
    ? DataFieldSchema.anyOf.find((member) => member.properties.type.const === input.type)
    : undefined
  if (!schema) return fail(`type "${input.type}" is not one of: ${allowedTypes.join(', ')}.`)

  const id = input.id?.trim() || fieldIdFromLabel(input.label)
  if (!id) fail('no id can be made from this label. Give it an id.')
  const idProblem = fieldIdError(id, takenIds)
  if (idProblem) fail(`id "${id}": ${idProblem}`)

  const candidate: Record<string, unknown> = { ...input, id, label: input.label.trim() }
  if (input.type === 'richText') candidate.format ??= 'markdown'
  if (input.type === 'select' || input.type === 'multiSelect') {
    if (!input.options?.length) fail('a select needs at least one option.')
    const options = parseOptions(input.options ?? [], fail)
    candidate.options = options
    if (input.type === 'select' && input.defaultValue !== undefined) {
      const chosen = options.find((option) => input.defaultValue === option.label || input.defaultValue === option.value)
      if (!chosen) fail(`defaultValue ${JSON.stringify(input.defaultValue)} is not one of its options.`)
      candidate.defaultValue = chosen?.id
    }
  }
  if (input.type === 'relation' && !context.canTarget(input.targetTableId ?? '')) {
    fail(input.targetTableId ? `targetTableId "${input.targetTableId}" is not a table on this site.` : 'a relation needs targetTableId.')
  }
  if (input.type === 'repeater') {
    if (!input.fields?.length) fail('a repeater needs at least one item field.')
    const itemIds: string[] = []
    candidate.fields = (input.fields ?? []).map((item) => {
      const field = parseField(item, itemIds, context, ITEM_FIELD_TYPES)
      itemIds.push(field.id)
      return field
    })
    if (input.itemLabelFieldId && !itemIds.includes(input.itemLabelFieldId)) {
      fail(`itemLabelFieldId "${input.itemLabelFieldId}" is not one of its item fields.`)
    }
  }

  const foreign = Object.keys(candidate).filter((key) => !Object.hasOwn(schema.properties, key))
  if (foreign.length > 0) fail(`${foreign.join(', ')} does not apply to a ${input.type} field.`)
  const parsed = safeParseValue(DataFieldSchema, candidate)
  if (!parsed.ok) return fail(formatValueErrors(schema, candidate))
  return parsed.value
}

function parseOptions(
  inputs: NonNullable<FieldInput['options']>,
  fail: (message: string) => never,
): DataSelectOption[] {
  const seen = new Set<string>()
  return inputs.map((input) => {
    const label = input.label.trim()
    const value = input.value?.trim() || slugifyOptionValue(label)
    if (!value) fail(`option "${label}": no value can be made from this label. Give it a value.`)
    if (seen.has(value)) fail(`two options have the value "${value}".`)
    seen.add(value)
    return { id: nanoid(), label, value, ...(input.color ? { color: input.color } : {}) }
  })
}
