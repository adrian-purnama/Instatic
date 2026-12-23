import { Alert, Button, EmptyState, Input, Select, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { useState } from 'react'
import type { DeliveryItem } from '../server/delivery'
import { rupiah } from '../shared/format'
import { messageOf, type Call, type Product } from './api'

const count = (items: DeliveryItem[]) => (items.length === 1 ? '1 item' : `${items.length} items`)

export function Products({ products, call, refresh }: { products: Product[]; call: Call; refresh: () => Promise<void> }) {
  if (products.length === 0) {
    return <EmptyState title="No published products" body="Choose your table under Settings, and publish at least one product in it." />
  }
  return (
    <>
      <p className="note">
        What a buyer gets after paying. Names and prices come from your table and are changed there. A product without anything to open cannot be bought.
        Anyone who has a link can open it, so use links that are hard to guess, such as an unlisted video or a shared folder.
      </p>
      <div className="rows">{products.map((product) => <ProductRow key={product.id} product={product} call={call} refresh={refresh} />)}</div>
    </>
  )
}

function ProductRow({ product, call, refresh }: { product: Product; call: Call; refresh: () => Promise<void> }) {
  /** Null until something is changed. */
  const [draft, setDraft] = useState<DeliveryItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const items = draft ?? product.items
  const change = (index: number, part: Partial<DeliveryItem>) => setDraft(items.map((item, at) => (at === index ? { ...item, ...part } : item)))
  const move = (index: number, by: number) => {
    const next = [...items]
    next.splice(index + by, 0, ...next.splice(index, 1))
    setDraft(next)
  }
  async function save() {
    setBusy(true)
    setError('')
    try {
      await call('delivery', { product: product.id, items })
      await refresh()
      setDraft(null)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }
  const state = product.price === null ? 'Not for sale' : product.items.length === 0 ? 'Not ready' : count(product.items)

  return (
    <details className="product">
      <summary>
        <b>{product.title}<small>{product.path}</small></b>
        <span className="amount">{product.price === null ? '' : rupiah(product.price)}</span>
        <span className="pill" data-strong={state === 'Not ready' ? '' : undefined} data-quiet={state === 'Not for sale' ? '' : undefined}>{state}</span>
      </summary>
      <div className="inside">
        {product.price === null && <Alert tone="info">It is marked as not for sale, or its price is empty, zero or not a whole number of rupiah.</Alert>}
        {items.map((item, index) => (
          <div className="item" key={index}>
            <Select label="Kind" value={item.kind} onChange={(kind) => change(index, { kind })} options={[{ value: 'link', label: 'Link' }, { value: 'text', label: 'Text' }]} />
            <Input label="Name" value={item.label} placeholder={item.kind === 'link' ? 'Part 1: getting started' : 'Your code'} onChange={(label) => change(index, { label })} />
            <div className="move">
              <Button variant="ghost" size="xs" ariaLabel={`Move ${item.label || 'item'} up`} disabled={index === 0} onClick={() => move(index, -1)}>Up</Button>
              <Button variant="ghost" size="xs" ariaLabel={`Move ${item.label || 'item'} down`} disabled={index === items.length - 1} onClick={() => move(index, 1)}>Down</Button>
              <Button variant="ghost" size="xs" ariaLabel={`Remove ${item.label || 'item'}`} onClick={() => setDraft(items.filter((_, at) => at !== index))}>Remove</Button>
            </div>
            <div className="value">
              {item.kind === 'link'
                ? <Input label="Address" value={item.value} placeholder="https://" onChange={(value) => change(index, { value })} />
                : <Textarea label="Text" value={item.value} rows={3} onChange={(value) => change(index, { value })} />}
            </div>
          </div>
        ))}
        {error && <Alert tone="danger" title="Not saved">{error}</Alert>}
        <div className="bar">
          <Button variant="secondary" onClick={() => setDraft([...items, { kind: 'link', label: '', value: '' }])}>Add an item</Button>
          {draft && <Button variant="primary" disabled={busy} onClick={() => void save()}>Save</Button>}
          {draft && <Button variant="ghost" disabled={busy} onClick={() => { setDraft(null); setError('') }}>Undo</Button>}
        </div>
      </div>
    </details>
  )
}
