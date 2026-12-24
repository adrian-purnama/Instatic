/**
 * Questions, tags and fees: made once for the whole shop, picked per product.
 * The same three editors serve the tab that manages them and the small "make a
 * new one" form inside a product.
 */
import { Alert, Button, Checkbox, Input, Select, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { useState, type ReactNode } from 'react'
import { rupiah } from '../shared/format'
import { QUESTION_TYPES, type Fee, type Question, type QuestionType, type Tag } from '../shared/parts'

export interface ShopLists { questions: Question[]; tags: Tag[]; fees: Fee[] }
export type ListName = keyof ShopLists
export type EntryOf<Name extends ListName> = ShopLists[Name][number]

const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 12)

interface ListKind<Entry> {
  one: string
  title: string
  about: string
  empty: string
  make: () => Entry
  nameOf: (entry: Entry) => string
  /** The entry in a few words, behind its name. */
  summary: (entry: Entry) => string
  Fields: (props: { entry: Entry; change: (part: Partial<Entry>) => void }) => ReactNode
}

function QuestionFields({ entry, change }: { entry: Question; change: (part: Partial<Question>) => void }) {
  return (
    <>
      <div className="two">
        <Input label="Question" value={entry.label} placeholder="Delivery address, mother's name, size…" onChange={(label) => change({ label })} />
        <Select<QuestionType>
          label="Kind of answer" value={entry.type} onChange={(type) => change({ type })}
          options={(Object.entries(QUESTION_TYPES) as [QuestionType, string][]).map(([value, label]) => ({ value, label }))}
        />
      </div>
      {entry.type === 'choice' && (
        <Textarea label="What to pick from, one per line" rows={3} value={entry.choices.join('\n')} onChange={(text) => change({ choices: text.split('\n') })} />
      )}
      <Input label="Help under the question (optional)" value={entry.help} onChange={(help) => change({ help })} />
      <div className="ticks">
        <Checkbox label="Must be answered" checked={entry.required} onChange={(required) => change({ required })} />
        <Checkbox label="Ask with every order, whatever is in it" checked={entry.always} onChange={(always) => change({ always })} />
      </div>
    </>
  )
}
function TagFields({ entry, change }: { entry: Tag; change: (part: Partial<Tag>) => void }) {
  return (
    <>
      <Input label="Tag" value={entry.name} placeholder="Food, fragile, online, handmade…" onChange={(name) => change({ name })} />
      <div className="ticks">
        <Checkbox label="Visitors may see it" checked={entry.visible} onChange={(visible) => change({ visible })} />
        <Checkbox label="Warn me about it on the order" checked={entry.warn} onChange={(warn) => change({ warn })} />
      </div>
    </>
  )
}
function FeeFields({ entry, change }: { entry: Fee; change: (part: Partial<Fee>) => void }) {
  return (
    <div className="three">
      <Input label="Fee" value={entry.name} placeholder="Shipping, packing, service…" onChange={(name) => change({ name })} />
      <Input label="Amount" type="number" prefix="Rp" value={entry.amount ? String(entry.amount) : ''} onChange={(amount) => change({ amount: Number(amount) })} />
      <Select
        label="Charged" value={entry.per} onChange={(per) => change({ per })}
        options={[{ value: 'order', label: 'Once per order' }, { value: 'piece', label: 'For every piece' }]}
      />
    </div>
  )
}

export const LISTS: { [Name in ListName]: ListKind<EntryOf<Name>> } = {
  questions: {
    one: 'question', title: 'Questions for the buyer', about: 'Anything you want to know before someone pays. Answers are saved with the order.', empty: 'You ask nothing yet: buyers only sign in and pay.',
    make: () => ({ id: newId(), label: '', type: 'text', help: '', required: true, always: false, choices: [] }), nameOf: (entry) => entry.label,
    summary: (entry) => [QUESTION_TYPES[entry.type], entry.required ? 'must be answered' : 'may be skipped', entry.always ? 'asked with every order' : ''].filter(Boolean).join(', '),
    Fields: QuestionFields,
  },
  tags: {
    one: 'tag', title: 'Tags', about: 'Your own labels. A tag can show on the product\'s page, warn you on the order, or both.', empty: 'No tags yet.',
    make: () => ({ id: newId(), name: '', visible: true, warn: false }), nameOf: (entry) => entry.name,
    summary: (entry) => [entry.visible ? 'Visitors see it' : 'Only you see it', entry.warn ? 'warns on the order' : ''].filter(Boolean).join(', '),
    Fields: TagFields,
  },
  fees: {
    one: 'fee', title: 'Fees', about: 'Added on top of the price. Buyers see each fee by name before they pay, and it is on the invoice.', empty: 'No fees: buyers pay the price and nothing more.',
    make: () => ({ id: newId(), name: '', amount: 0, per: 'order' }), nameOf: (entry) => entry.name,
    summary: (entry) => `${rupiah(entry.amount)} ${entry.per === 'piece' ? 'for every piece' : 'per order'}`,
    Fields: FeeFields,
  },
}

/** One entry being made or changed. `save` rejects with words for the owner. */
export function EntryForm<Name extends ListName>({ name, start, save, cancel }: {
  name: Name; start: EntryOf<Name>; save: (entry: EntryOf<Name>) => Promise<void>; cancel: () => void
}) {
  const { Fields, one } = LISTS[name] as unknown as ListKind<EntryOf<Name>>
  const [entry, setEntry] = useState(start)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit() {
    setBusy(true)
    setError('')
    try {
      await save(entry)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
      setBusy(false)
    }
  }
  return (
    <div className="form">
      <Fields entry={entry} change={(part) => setEntry({ ...entry, ...part })} />
      {error && <Alert tone="danger" title="Not saved">{error}</Alert>}
      <div className="bar">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>Save this {one}</Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={cancel}>Cancel</Button>
      </div>
    </div>
  )
}
