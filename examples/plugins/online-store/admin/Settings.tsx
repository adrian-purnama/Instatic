import { Alert, Button, Input, Select, Textarea } from '@instatic-cms/plugin-sdk/host-ui'
import { usePluginTableGrants, type PluginTableGrant } from '@instatic-cms/plugin-sdk/host-hooks'
import { useEffect, useRef, useState } from 'react'
import type { StoreConfig } from '../shared/config'
import { messageOf, type Call, type StoreState } from './api'
import { shrinkLogo } from './logo'

type PageKey = keyof StoreConfig['pages']
const PAGES: [PageKey, string, string][] = [
  ['login', 'Sign-in page', 'Buyers sign in before they pay.'],
  ['checkout', 'Checkout page', 'Shows the cart and the pay button.'],
  ['order', 'Order page', 'Where buyers land after paying.'],
  ['purchases', 'Purchases page', 'Where buyers open what they bought.'],
]

/** The site's own pages, to pick from. Empty when this person may not list them: then the address is typed. */
async function listPages(): Promise<string[]> {
  const response = await fetch('/admin/api/cms/data/tables/pages/rows', { headers: { accept: 'application/json' } })
  if (!response.ok) return []
  const { rows } = (await response.json()) as { rows?: { slug?: string; cells?: { slug?: unknown; templateEnabled?: unknown } }[] }
  return (rows ?? []).filter((row) => row.cells?.templateEnabled !== true).map((row) => String(row.cells?.slug ?? row.slug ?? '')).filter(Boolean)
    .map((slug) => (slug === 'index' ? '/' : `/${slug.replace(/^\/+/, '')}`)).sort()
}

export function Settings({ state, call, refresh }: { state: StoreState; call: Call; refresh: () => Promise<void> }) {
  const grants = usePluginTableGrants()
  const [config, setConfig] = useState(state.config)
  const [saved, setSaved] = useState(state.config)
  const [testBuyers, setTestBuyers] = useState(state.config.testBuyers.join('\n'))
  const [tables, setTables] = useState<PluginTableGrant[] | null>(null)
  const [pages, setPages] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const picker = useRef<HTMLInputElement>(null)

  const started = useRef(false)
  async function load() {
    const [offered, paths] = await Promise.all([grants.list().catch(() => []), listPages().catch(() => [])])
    setTables(offered)
    setPages(paths)
  }
  useEffect(() => {
    if (started.current) return
    started.current = true
    void load()
  })

  const next: StoreConfig = { ...config, testBuyers: testBuyers.split(/[\s,;]+/).filter(Boolean) }
  const changed = JSON.stringify(next) !== JSON.stringify(saved)
  useEffect(() => {
    if (!changed) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed])

  const set = (part: Partial<StoreConfig>) => setConfig({ ...config, ...part })
  const setSeller = (part: Partial<StoreConfig['seller']>) => set({ seller: { ...config.seller, ...part } })

  async function run(action: () => Promise<string>) {
    setBusy(true)
    setError('')
    setDone('')
    try {
      setDone(await action())
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }
  async function store(value: StoreConfig) {
    await call('config', { config: value })
    setSaved(value)
    setConfig(value)
    await refresh()
  }

  /** Lets the store read the table, and fills in the columns when there is only one that fits. */
  const chooseTable = (id: string) => run(async () => {
    const after = await grants.replace(id ? [id] : [])
    if (!after) return ''
    setTables(after)
    const slug = after.find((table) => table.id === id)?.slug ?? ''
    const { tables: readable } = await call<StoreState>('state')
    const columns = readable.find((table) => table.slug === slug)?.columns ?? []
    const [names, prices] = ['text', 'number'].map((type) => columns.filter((column) => column.type === type))
    await store({ ...next, products: { table: slug, title: names!.find((column) => column.id === 'title')?.id ?? names![0]?.id ?? '', price: prices!.length === 1 ? prices![0]!.id : '', forSale: '' } })
    return slug ? 'The store can read this table now. Check the columns below.' : 'The store can no longer read a table.'
  })

  const chooseLogo = (file: File | undefined) => run(async () => {
    await call('logo', { picture: file ? await shrinkLogo(file) : '' })
    await refresh()
    return file ? 'The logo is saved. New invoices show it.' : 'The logo is removed. Earlier invoices keep it.'
  })

  // The table this store reads: a renamed one is found again by its grant.
  const granted = tables?.filter((table) => table.granted) ?? []
  const current = granted.find((table) => table.slug === config.products.table) ?? (config.products.table && granted.length === 1 ? granted[0] : undefined)
  const columns = state.tables.find((table) => table.slug === current?.slug)?.columns ?? []
  const column = (type: string, value: string, none: string) => [
    { value: '', label: none },
    ...columns.filter((item) => item.type === type).map((item) => ({ value: item.id, label: item.label })),
    ...(value && !columns.some((item) => item.id === value && item.type === type) ? [{ value, label: 'This column is gone' }] : []),
  ]
  const setProducts = (part: Partial<StoreConfig['products']>) => set({ products: { ...config.products, ...(current ? { table: current.slug } : {}), ...part } })

  return (
    <>
      {error && <Alert tone="danger" title="That did not work">{error}</Alert>}
      {done && !changed && <Alert tone="success">{done}</Alert>}

      <section className="card">
        <h2>Payments</h2>
        <p>
          Buyers pay into your own Midtrans account, in rupiah. Payments are now in <b>{state.mode === 'live' ? 'live mode: real money' : 'test mode: no real money'}</b>.{' '}
          {state.hasKey ? 'A Server Key is saved' : 'No Server Key is saved yet.'}{state.hasKey && (state.hasSignatureKey ? ', and so is a Signature Secret Key.' : '. The Signature Secret Key is taken to be the same.')}
        </p>
        <p>
          {state.popup
            ? 'Your Client Key is saved: buyers pay in a window on your own page.'
            : 'Buyers go to the Midtrans page to pay, and come back afterwards. To let them pay in a window on your own page, enter your Client Key.'}
        </p>
        <p>The mode and the keys are in <a className="link" href="/admin/plugins">Plugins</a>, under OurSolution Online Store, Settings. The Server Key and the Signature Secret Key are stored encrypted, and this page never sees them.</p>
        {state.mode === 'test' && (
          <Textarea
            label="Test buyers" rows={2} value={testBuyers} onChange={setTestBuyers} placeholder="you@example.com"
            description="Email addresses of the members who may buy in test mode, one per line. A test purchase really opens the product, so everyone else finds the shop closed."
          />
        )}
        <div className="two">
          <Input
            label="Time to pay" type="number" unit="minutes" value={String(config.expiryMinutes)} onChange={(value) => set({ expiryMinutes: Number(value) })}
            description="From 20 minutes to 7 days (10080)."
          />
        </div>
        <p>The store tells Midtrans where to send its notices with every payment. If you want to enter it there too: <code>{state.noticeUrl}</code></p>
      </section>

      <section className="card">
        <h2>Products</h2>
        {tables?.length === 0 && <Alert tone="info">There is no table to choose. Make one under Data, or ask someone who may read your tables.</Alert>}
        <div className="two">
          <Select
            label="Table with your products" value={current?.id ?? ''} disabled={busy || !tables} onChange={(id) => void chooseTable(id)}
            options={[{ value: '', label: 'Choose a table' }, ...(tables ?? []).map(({ id, name }) => ({ value: id, label: name }))]}
            description="The store may read this table and no other, and never changes it. Saved at once."
          />
          <Select label="Column with the name" value={config.products.title} disabled={!current} options={column('text', config.products.title, 'Choose a column')} onChange={(title) => setProducts({ title })} />
          <Select label="Column with the price" value={config.products.price} disabled={!current} options={column('number', config.products.price, 'Choose a column')} onChange={(price) => setProducts({ price })} description="A number column, in whole rupiah." />
          <Select label="Column that says it is for sale" value={config.products.forSale} disabled={!current} options={column('boolean', config.products.forSale, 'None: everything published is for sale')} onChange={(forSale) => setProducts({ forSale })} />
          <Input label="What you call a product" value={config.noun} placeholder={config.language === 'id' ? 'buku, tiket, kursus' : 'book, ticket, course'} onChange={(noun) => set({ noun })} />
        </div>
      </section>

      <section className="card">
        <h2>Pages</h2>
        <div className="two">
          {PAGES.map(([key, label, description]) => {
            const value = config.pages[key]
            const change = (path: string) => set({ pages: { ...config.pages, [key]: path } })
            return pages.length > 0
              ? <Select key={key} label={label} description={description} value={value} onChange={change} options={[{ value: '', label: 'Choose a page' }, ...[...new Set([...pages, ...(value ? [value] : [])])].map((path) => ({ value: path, label: path }))]} />
              : <Input key={key} label={label} description={description} value={value} placeholder="/page" onChange={change} />
          })}
        </div>
      </section>

      <section className="card">
        <h2>Invoice</h2>
        <div className="two">
          <Input label="Shop name" value={config.seller.name} onChange={(name) => setSeller({ name })} />
          <Input label="Contact" value={config.seller.contact} placeholder="Phone, email or website" onChange={(contact) => setSeller({ contact })} />
          <Textarea label="Address" rows={3} value={config.seller.address} onChange={(address) => setSeller({ address })} />
          <Textarea label="Text at the bottom" rows={3} value={config.seller.footer} onChange={(footer) => setSeller({ footer })} />
          <Input label="Start of the invoice number" value={config.seller.invoicePrefix} onChange={(invoicePrefix) => setSeller({ invoicePrefix })} description={`The next ones look like ${config.seller.invoicePrefix || 'INV'}-${new Date().getFullYear()}-0001.`} />
          <div>
            <p>Logo: {state.logo ? `saved, ${state.logo.width} by ${state.logo.height}` : 'none'}</p>
            <div className="bar">
              <input ref={picker} type="file" accept="image/*" hidden onChange={(event) => { void chooseLogo(event.currentTarget.files?.[0]); event.currentTarget.value = '' }} />
              <Button variant="secondary" disabled={busy} onClick={() => picker.current?.click()}>{state.logo ? 'Replace' : 'Choose a picture'}</Button>
              {state.logo && <Button variant="ghost" disabled={busy} onClick={() => void chooseLogo(undefined)}>Remove</Button>}
            </div>
          </div>
        </div>
        <p>An invoice shows what was paid. It is not a tax invoice (faktur pajak). Letters outside the Latin alphabet are printed as a question mark.</p>
      </section>

      <section className="card">
        <h2>Emails</h2>
        <div className="two">
          <Input label="Tell me about a new sale at" value={config.noticeAddress} placeholder="you@example.com" onChange={(noticeAddress) => set({ noticeAddress })} />
          <Input label="Member field with the buyer's name" value={config.nameField} onChange={(nameField) => set({ nameField })} description="The id of the profile field under Members. Empty, or not filled in by the member: the email address is used." />
        </div>
        <p>The wording is under Email, Templates, where you can also send yourself a test. The store sends one to the buyer and one to you for every paid order.</p>
      </section>

      <section className="card">
        <h2>Language and texts</h2>
        <div className="two">
          <Select label="Language for buyers" value={config.language} options={[{ value: 'id', label: 'Indonesian' }, { value: 'en', label: 'English' }]} onChange={(language) => set({ language })} description="Of the texts below, the invoice and the emails." />
        </div>
        <details className="texts">
          <summary>Change single texts</summary>
          <div className="two">
            {state.texts.map(({ key, label, standard }) => (
              <Input key={key} label={label} value={config.texts[key] ?? ''} placeholder={config.language === state.config.language ? standard : ''} onChange={(text) => set({ texts: { ...config.texts, [key]: text } })} />
            ))}
          </div>
        </details>
      </section>

      {changed && (
        <footer>
          <span>Unsaved changes</span>
          <Button variant="ghost" disabled={busy} onClick={() => { setConfig(saved); setTestBuyers(saved.testBuyers.join('\n')); setError('') }}>Undo</Button>
          <Button variant="primary" disabled={busy} onClick={() => void run(async () => { await store(next); return 'Saved. It applies at once.' })}>Save</Button>
        </footer>
      )}
    </>
  )
}
