/** The shop's own questions, tags and fees. Every change is saved at once. */
import { Button } from '@instatic-cms/plugin-sdk/host-ui'
import { useState } from 'react'
import type { Call, Product, StoreState } from './api'
import { EntryForm, LISTS, type EntryOf, type ListName } from './lists'

export function Extras({ state, call, refresh }: { state: StoreState; call: Call; refresh: () => Promise<void> }) {
  return (
    <>
      <p className="note">Questions, tags and fees, all optional. Make them here or inside a product, then pick them per product.</p>
      {(['questions', 'tags', 'fees'] as const).map((name) => (
        <List key={name} name={name} entries={state.config[name] as EntryOf<typeof name>[]} products={state.products} save={async (entries) => { await call('config', { config: { [name]: entries } }); await refresh() }} />
      ))}
    </>
  )
}

function List<Name extends ListName>({ name, entries, products, save }: {
  name: Name; entries: EntryOf<Name>[]; products: Product[]; save: (entries: EntryOf<Name>[]) => Promise<void>
}) {
  const kind = LISTS[name]
  const nameOf = kind.nameOf as (entry: EntryOf<Name>) => string
  const about = kind.summary as (entry: EntryOf<Name>) => string
  /** The id being changed, or `new`. */
  const [open, setOpen] = useState('')
  const [removing, setRemoving] = useState('')
  const [error, setError] = useState('')
  const usedBy = (id: string) => products.filter((product) => product.parts[name].includes(id)).length
  const attempt = (next: EntryOf<Name>[]) => save(next).then(() => setRemoving(''), (err: Error) => setError(err.message))
  const move = (index: number) => {
    const next = [...entries]
    next.splice(index - 1, 0, ...next.splice(index, 1))
    void attempt(next)
  }

  return (
    <section className="card">
      <div className="head">
        <div><h2>{kind.title}</h2><p>{kind.about}</p></div>
        {open !== 'new' && <Button variant="secondary" size="sm" onClick={() => setOpen('new')}>New {kind.one}</Button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {open === 'new' && (
        <EntryForm name={name} start={kind.make() as EntryOf<Name>} cancel={() => setOpen('')} save={async (entry) => { await save([...entries, entry]); setOpen('') }} />
      )}
      {entries.length === 0 && open !== 'new' && <p>{kind.empty}</p>}
      {entries.length > 0 && (
        <ul className="entries">
          {entries.map((entry, index) => {
            const uses = usedBy(entry.id)
            if (open === entry.id) {
              return <li key={entry.id}><EntryForm name={name} start={entry} cancel={() => setOpen('')} save={async (next) => { await save(entries.map((item) => (item.id === entry.id ? next : item))); setOpen('') }} /></li>
            }
            return (
              <li key={entry.id}>
                <span><b>{nameOf(entry)}</b><small>{about(entry)}{uses > 0 && `, on ${uses === 1 ? '1 product' : `${uses} products`}`}</small></span>
                {removing === entry.id ? (
                  <span className="acts">
                    <span className="note">{uses > 0 ? `Also leaves ${uses === 1 ? '1 product' : `${uses} products`}.` : 'Remove it?'}</span>
                    <Button variant="destructive" size="sm" onClick={() => void attempt(entries.filter((item) => item.id !== entry.id))}>Remove</Button>
                    <Button variant="ghost" size="sm" onClick={() => setRemoving('')}>Keep</Button>
                  </span>
                ) : (
                  <span className="acts">
                    {index > 0 && <Button variant="ghost" size="sm" ariaLabel={`Move ${nameOf(entry)} up`} onClick={() => move(index)}>Up</Button>}
                    <Button variant="ghost" size="sm" ariaLabel={`Change ${nameOf(entry)}`} onClick={() => setOpen(entry.id)}>Change</Button>
                    <Button variant="ghost" size="sm" ariaLabel={`Remove ${nameOf(entry)}`} onClick={() => setRemoving(entry.id)}>Remove</Button>
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
