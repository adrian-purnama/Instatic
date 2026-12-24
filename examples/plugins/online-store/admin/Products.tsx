/**
 * One row per product. Opened, it shows only the parts its owner added, and
 * one button to add another: a product nobody touched is an empty page.
 */
import { Alert, Button, Checkbox, EmptyState, Input, Select, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { useState, type ReactNode } from 'react'
import type { DeliveryItem } from '../server/setups'
import { rupiah } from '../shared/format'
import type { Detail, Parts } from '../shared/parts'
import { messageOf, type Call, type Product, type StoreState } from './api'
import { EntryForm, LISTS, type EntryOf, type ListName } from './lists'

type PartName = 'items' | 'task' | 'stock' | 'quantity' | ListName | 'details'
const PARTS: Record<PartName, { title: string; about: string }> = {
  items: { title: 'Something to open', about: 'Links and texts the buyer gets as soon as it is paid.' },
  task: { title: 'Something I do', about: 'You pack, send or prepare it. Paid orders wait under To do.' },
  stock: { title: 'Stock', about: 'Count how many are left, and stop selling at zero.' },
  quantity: { title: 'More than one per order', about: 'Let buyers choose how many, with a lowest and a highest number.' },
  questions: { title: 'Questions', about: 'What the buyer fills in before paying: anything you like.' },
  fees: { title: 'Fees', about: 'Shipping, packing or anything else on top of the price.' },
  tags: { title: 'Tags', about: 'Your own labels, such as food, online or fragile.' },
  details: { title: 'Details', about: 'Weight, size, product code or any fact about it.' },
}
const PART_NAMES = Object.keys(PARTS) as PartName[]

/** What is being edited: the saved product, with numbers as they are typed. */
interface Draft {
  parts: Parts
  items: DeliveryItem[]
  shown: PartName[]
  left: string
  min: string
  max: string
}
function draftOf({ parts, items, stock }: Product): Draft {
  const has: Record<PartName, boolean> = {
    items: items.length > 0, task: parts.task !== null, stock: stock !== null, quantity: parts.quantity !== null,
    questions: parts.questions.length > 0, fees: parts.fees.length > 0, tags: parts.tags.length > 0, details: parts.details.length > 0,
  }
  return {
    parts, items, shown: PART_NAMES.filter((name) => has[name]), left: stock ? String(stock.left) : '',
    min: String(parts.quantity?.min ?? 1), max: parts.quantity?.max ? String(parts.quantity.max) : '',
  }
}

export function Products({ state, call, refresh }: { state: StoreState; call: Call; refresh: () => Promise<void> }) {
  if (state.products.length === 0) {
    return <EmptyState title="No published products" body="Choose your table under Settings, and publish at least one product in it." />
  }
  return (
    <>
      <p className="note">Names and prices come from your table and are changed there. Here you add only what a product needs.</p>
      <div className="rows">{state.products.map((product) => <ProductRow key={product.id} product={product} state={state} call={call} refresh={refresh} />)}</div>
    </>
  )
}

const many = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
function summaryOf({ items, parts, stock }: Product) {
  return [
    items.length > 0 && `${many(items.length, 'thing')} to open`, parts.task !== null && (parts.task || 'something you do'), stock && `${stock.left} left`,
    parts.questions.length > 0 && many(parts.questions.length, 'question'), parts.fees.length > 0 && many(parts.fees.length, 'fee'),
    parts.tags.length > 0 && many(parts.tags.length, 'tag'), parts.details.length > 0 && many(parts.details.length, 'detail'),
  ].filter(Boolean).join(', ')
}

function ProductRow({ product, state, call, refresh }: { product: Product; state: StoreState; call: Call; refresh: () => Promise<void> }) {
  /** Null until something is changed. */
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const now = draft ?? draftOf(product)
  const { parts, items, shown } = now
  const change = (part: Partial<Draft>) => setDraft({ ...now, ...part })
  const set = (part: Partial<Parts>) => change({ parts: { ...parts, ...part } })
  const status = product.price === null ? 'Not for sale' : !product.ready ? 'Not ready' : product.stock?.left === 0 ? 'Sold out' : 'For sale'

  const add = (name: PartName) => change({
    shown: PART_NAMES.filter((item) => item === name || shown.includes(item)),
    ...(name === 'items' ? { items: [{ kind: 'link', label: '', value: '' }] } : {}),
    parts: { ...parts, ...(name === 'task' ? { task: '' } : {}), ...(name === 'details' ? { details: [{ label: '', value: '', hidden: false }] } : {}) },
  })
  const remove = (name: PartName) => change({
    shown: shown.filter((item) => item !== name),
    ...(name === 'items' ? { items: [] } : {}),
    parts: { ...parts, ...(name === 'task' ? { task: null } : name === 'items' || name === 'stock' || name === 'quantity' ? {} : { [name]: [] }) },
  })
  async function save() {
    setBusy(true)
    setError('')
    try {
      if (shown.includes('stock') && !/^\d+$/.test(now.left.trim())) throw new Error('Enter how many are left, or remove the stock.')
      await call('product', {
        product: product.id, items,
        parts: { ...parts, quantity: shown.includes('quantity') ? { min: Number(now.min || 1), max: now.max.trim() ? Number(now.max) : null } : null },
        stock: shown.includes('stock') ? { left: Number(now.left), was: product.stock?.left ?? null } : null,
      })
      await refresh()
      setDraft(null)
    } catch (err) {
      setError(messageOf(err))
      // A sale may have changed the stock meanwhile: the draft stays, and is next compared with the new number.
      await refresh().catch(() => undefined)
    } finally {
      setBusy(false)
    }
  }
  const saveEntry = async (name: ListName, entry: EntryOf<ListName>) => {
    await call('config', { config: { [name]: [...state.config[name], entry] } })
    await refresh()
    set({ [name]: [...parts[name], entry.id] })
  }

  const bodies: Record<PartName, () => ReactNode> = {
    items: () => <Items items={items} change={(next) => change({ items: next })} />,
    task: () => (
      <Input
        label="What do you do after the payment?" value={parts.task ?? ''} placeholder="Pack and send it" onChange={(task) => set({ task })}
        description="Only you see this. The order stays under To do until you mark it as done. Then you can tell the buyer something, such as a tracking number."
      />
    ),
    stock: () => (
      <div className="two">
        <Input
          label="Left to sell" type="number" value={now.left} onChange={(left) => change({ left })}
          description={product.stock?.held ? `${product.stock.held} more are kept for buyers who are paying now.` : 'Goes down with every sale. A piece is kept for a buyer while they pay.'}
        />
      </div>
    ),
    quantity: () => (
      <div className="two">
        <Input label="At least" type="number" value={now.min} onChange={(min) => change({ min })} />
        <Input label="At most" type="number" value={now.max} placeholder="No limit" onChange={(max) => change({ max })} />
      </div>
    ),
    questions: () => <Pick name="questions" state={state} picked={parts.questions} pick={(questions) => set({ questions })} make={(entry) => saveEntry('questions', entry)} />,
    fees: () => <Pick name="fees" state={state} picked={parts.fees} pick={(fees) => set({ fees })} make={(entry) => saveEntry('fees', entry)} />,
    tags: () => <Pick name="tags" state={state} picked={parts.tags} pick={(tags) => set({ tags })} make={(entry) => saveEntry('tags', entry)} />,
    details: () => <Details details={parts.details} change={(details) => set({ details })} />,
  }

  return (
    <details className="product">
      <summary>
        <b>{product.title}<small>{summaryOf(product) || 'Nothing added yet'}</small></b>
        <span className="amount">{product.price === null ? '' : rupiah(product.price)}</span>
        <span className="pill" data-strong={status === 'Not ready' ? '' : undefined} data-quiet={status === 'Not for sale' ? '' : undefined}>{status}</span>
      </summary>
      <div className="inside">
        {product.price === null && <Alert tone="info">It is marked as not for sale, or its price is empty, zero or not a whole number of rupiah.</Alert>}
        {!shown.includes('items') && !shown.includes('task') && (
          <p className="note">To sell it, say what happens after the payment: add <b>Something to open</b>, <b>Something I do</b>, or both. The rest is up to you.</p>
        )}
        {shown.map((name) => (
          <section className="part" key={name} aria-label={PARTS[name].title}>
            <div className="head"><h3>{PARTS[name].title}</h3><Button variant="ghost" size="sm" ariaLabel={`Remove ${PARTS[name].title}`} onClick={() => remove(name)}>Remove</Button></div>
            {bodies[name]()}
          </section>
        ))}
        {shown.length < PART_NAMES.length && <AddMenu names={PART_NAMES.filter((name) => !shown.includes(name))} add={add} startOpen={shown.length === 0} />}
        <Select
          label="How often can one account buy it?" value={parts.again ? 'again' : 'once'} onChange={(value) => set({ again: value === 'again' })}
          options={[{ value: 'once', label: 'Once: the buyer has it from then on' }, { value: 'again', label: 'Again and again: each purchase is a new order' }]}
        />
        {error && <Alert tone="danger" title="Not saved">{error}</Alert>}
        {draft && (
          <div className="bar">
            <Button variant="primary" disabled={busy} onClick={() => void save()}>Save</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setDraft(null); setError('') }}>Undo</Button>
          </div>
        )}
      </div>
    </details>
  )
}

function AddMenu({ names, add, startOpen }: { names: PartName[]; add: (name: PartName) => void; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen)
  if (!open) return <div className="bar"><Button variant="secondary" onClick={() => setOpen(true)}>Add something</Button></div>
  return (
    <div className="menu" role="group" aria-label="Add something">
      {names.map((name) => (
        <button key={name} type="button" onClick={() => { add(name); setOpen(false) }}><b>{PARTS[name].title}</b><small>{PARTS[name].about}</small></button>
      ))}
    </div>
  )
}

function Items({ items, change }: { items: DeliveryItem[]; change: (items: DeliveryItem[]) => void }) {
  const put = (index: number, part: Partial<DeliveryItem>) => change(items.map((item, at) => (at === index ? { ...item, ...part } : item)))
  const up = (index: number) => {
    const next = [...items]
    next.splice(index - 1, 0, ...next.splice(index, 1))
    change(next)
  }
  return (
    <>
      {items.map((item, index) => (
        <div className="item" key={index}>
          <Select label="Kind" value={item.kind} onChange={(kind) => put(index, { kind })} options={[{ value: 'link', label: 'Link' }, { value: 'text', label: 'Text' }]} />
          <Input label="Name" value={item.label} placeholder={item.kind === 'link' ? 'Part 1: getting started' : 'Your code'} onChange={(label) => put(index, { label })} />
          <div className="move">
            {index > 0 && <Button variant="ghost" size="sm" ariaLabel={`Move ${item.label || 'item'} up`} onClick={() => up(index)}>Up</Button>}
            {items.length > 1 && <Button variant="ghost" size="sm" ariaLabel={`Remove ${item.label || 'item'}`} onClick={() => change(items.filter((_, at) => at !== index))}>Remove</Button>}
          </div>
          <div className="value">
            {item.kind === 'link'
              ? <Input label="Address" value={item.value} placeholder="https://" onChange={(value) => put(index, { value })} />
              : <Textarea label="Text" value={item.value} rows={3} onChange={(value) => put(index, { value })} />}
          </div>
        </div>
      ))}
      <div className="bar">
        <Button variant="ghost" size="sm" onClick={() => change([...items, { kind: 'link', label: '', value: '' }])}>Add another</Button>
        <span className="note">Whoever has a link can open it, so use links that are hard to guess.</span>
      </div>
    </>
  )
}

/** Ideas only: any name will do. */
const DETAIL_IDEAS = ['Weight', 'Size', 'Product code']
function Details({ details, change }: { details: Detail[]; change: (details: Detail[]) => void }) {
  const put = (index: number, part: Partial<Detail>) => change(details.map((detail, at) => (at === index ? { ...detail, ...part } : detail)))
  const add = (label: string) => change([...details.filter((detail) => detail.label || detail.value), { label, value: '', hidden: false }])
  return (
    <>
      {details.map((detail, index) => (
        <div className="detail" key={index}>
          <Input label="Name" value={detail.label} placeholder="Weight" onChange={(label) => put(index, { label })} />
          <Input label="Value" value={detail.value} placeholder="250 g" onChange={(value) => put(index, { value })} />
          <Checkbox label="Only I see it" checked={detail.hidden} onChange={(hidden) => put(index, { hidden })} />
          <Button variant="ghost" size="sm" ariaLabel={`Remove ${detail.label || 'detail'}`} onClick={() => change(details.filter((_, at) => at !== index))}>Remove</Button>
        </div>
      ))}
      <div className="bar">
        {DETAIL_IDEAS.filter((idea) => !details.some(({ label }) => label === idea)).map((idea) => <Button key={idea} variant="ghost" size="sm" onClick={() => add(idea)}>+ {idea}</Button>)}
        <Button variant="ghost" size="sm" onClick={() => add('')}>+ Something else</Button>
      </div>
    </>
  )
}

/** Ticks from one of the shop's lists, and a way to add to that list without leaving the product. */
function Pick<Name extends ListName>({ name, state, picked, pick, make }: {
  name: Name; state: StoreState; picked: string[]; pick: (ids: string[]) => void; make: (entry: EntryOf<Name>) => Promise<void>
}) {
  const kind = LISTS[name]
  const entries = state.config[name] as EntryOf<Name>[]
  const [making, setMaking] = useState(entries.length === 0)
  return (
    <>
      {entries.length > 0 && (
        <div className="picks">
          {entries.map((entry) => {
            const always = 'always' in entry && entry.always
            return (
              <Checkbox
                key={entry.id} label={(kind.nameOf as (item: EntryOf<Name>) => string)(entry)} description={(kind.summary as (item: EntryOf<Name>) => string)(entry)}
                checked={always || picked.includes(entry.id)} disabled={always}
                onChange={(on) => pick(on ? [...picked, entry.id] : picked.filter((id) => id !== entry.id))}
              />
            )
          })}
        </div>
      )}
      {making
        ? <EntryForm name={name} start={kind.make() as EntryOf<Name>} cancel={() => setMaking(false)} save={async (entry) => { await make(entry); setMaking(false) }} />
        : <div className="bar"><Button variant="ghost" size="sm" onClick={() => setMaking(true)}>New {kind.one}</Button></div>}
    </>
  )
}
