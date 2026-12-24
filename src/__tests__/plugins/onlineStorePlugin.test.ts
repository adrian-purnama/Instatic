/** The Online Store example plugin: what a buyer pays, when a product opens, and who sees what. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { buyer, CLIENT_KEY, createStore, SERVER_KEY, SIGNATURE_KEY, SITE, type FakeTable, type StoreHarness } from '../helpers/onlineStoreHarness'
import { configProblem, readConfig } from '../../../examples/plugins/online-store/shared/config'
import { longDate, rupiah } from '../../../examples/plugins/online-store/shared/format'
import { fromBase64, toBase64 } from '../../../examples/plugins/online-store/server/bytes'
import { invoicePdf, readJpeg, wrap } from '../../../examples/plugins/online-store/server/pdf'
import { readItems } from '../../../examples/plugins/online-store/server/setups'
import { feesOf, readAnswers, readParts, type Question } from '../../../examples/plugins/online-store/shared/parts'

const row = (id: string, cells: Record<string, unknown>) => ({ id, slug: id, status: 'published', cells, published: { slug: id, cells: { ...cells } } })
const table = (): FakeTable => ({
  slug: 'workshops', name: 'Workshops', routeBase: '/learn',
  fields: [{ id: 'c1', label: 'Name', type: 'text' }, { id: 'c2', label: 'Fee', type: 'number' }, { id: 'c3', label: 'Open', type: 'boolean' }],
  rows: [
    row('clay', { c1: 'Clay basics', c2: 150_000, c3: true }), row('glaze', { c1: 'Glazing', c2: 75_000, c3: true }),
    row('kiln', { c1: 'Kiln', c2: 90_000, c3: false }), row('empty', { c1: 'Nothing to open yet', c2: 10_000, c3: true }),
    row('odd', { c1: 'Odd price', c2: 99.5, c3: true }),
  ],
})
const CONFIG = {
  language: 'en', noun: 'workshop', products: { table: 'workshops', title: 'c1', price: 'c2', forSale: 'c3' },
  pages: { login: '/sign-in', checkout: '/pay', order: '/order', purchases: '/mine' },
  seller: { name: 'Clay House', address: 'Jl. Contoh 1', contact: '0800', invoicePrefix: 'CH', footer: '' },
  noticeAddress: 'owner@example.test', expiryMinutes: 60,
}

/** Saves a product with a video to open, unless `items` says otherwise. */
async function setUp(product: string, parts: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const items = [{ kind: 'link', label: 'Video', value: `https://video.example/${product}` }]
  return store.call('admin', 'POST', '/product', { product, items, parts, ...more })
}

let store: StoreHarness
const ana = buyer('ana')
const budi = buyer('budi')

async function configure(change: Record<string, unknown> = {}) {
  expect((await store.call('admin', 'POST', '/config', { config: { ...CONFIG, ...change } })).status).toBe(200)
}
const pay = (slugs: string[], total: number, member = ana) => store.call('member', 'POST', '/checkout', { slugs, total }, member)
async function order(slugs = ['clay'], total = 150_000, member = ana) {
  const { status, json } = await pay(slugs, total, member)
  expect(status).toBe(200)
  return { ref: String(json.ref), id: store.midtrans.pages.at(-1)!.id }
}
async function paid(slugs?: string[], total?: number, member = ana) {
  const made = await order(slugs, total, member)
  store.midtrans.payments.set(made.id, { transaction_status: 'settlement' })
  expect((await store.notice(made.id)).status).toBe(200)
  return made
}
const view = async (ref: string, member = ana) => (await store.call('member', 'GET', `/order?order=${ref}`, {}, member)).json.order as Record<string, unknown>
const purchases = async (member = ana) => (await store.call('member', 'GET', '/purchases', {}, member)).json.purchases as { title: string; items: unknown[] }[]
const forOwner = async (ref: string) => ((await store.call('admin', 'GET', `/sales?search=${ref}`)).json.orders as Record<string, unknown>[])[0]!
const closed = async () => (await pay(['clay'], 150_000, buyer('someone'))).json.error

beforeEach(async () => {
  store = await createStore([table()])
  await configure()
  for (const product of ['clay', 'glaze', 'kiln', 'odd']) {
    await setUp(product)
  }
})
afterEach(() => store.close())

describe('what a buyer is charged', () => {
  it('is the published price, whatever the browser says', async () => {
    expect((await pay(['clay'], 1)).json.error).toBe('price_changed')
    expect(store.midtrans.pages).toHaveLength(0)
    await order(['clay', 'glaze'], 225_000)
    expect(store.midtrans.pages[0]!.amount).toBe(225_000)
  })

  it('ignores a price that is edited but not published', async () => {
    store.tables[0]!.rows[0]!.cells.c2 = 1000
    expect((await pay(['clay'], 1000)).json.error).toBe('price_changed')
    await order(['clay'], 150_000)
  })

  it('refuses what cannot be sold and names it', async () => {
    store.tables[0]!.rows[1]!.status = 'draft'
    const { status, json } = await pay(['clay', 'glaze', 'kiln', 'empty', 'odd', 'gone'], 1)
    expect([status, json.error, json.slugs]).toEqual([409, 'unavailable', ['glaze', 'kiln', 'empty', 'odd', 'gone']])
  })

  it('closes the shop when a column is gone or no longer holds numbers', async () => {
    const [products] = store.tables
    const fields = products!.fields
    products!.fields = fields.filter((field) => field.id !== 'c2')
    expect(await closed()).toBe('closed')
    products!.fields = fields.map((field) => (field.id === 'c2' ? { ...field, type: 'text' } : field))
    expect(await closed()).toBe('closed')
    products!.fields = fields.filter((field) => field.id !== 'c3')
    expect(await closed()).toBe('closed')
    products!.fields = fields.map((field) => ({ ...field, label: `New ${field.label}` }))
    expect(await closed()).toBeUndefined()
  })

  it('goes on selling when the table is renamed, and stops when it is taken back', async () => {
    store.tables[0]!.slug = 'classes'
    await order()
    store.tables.length = 0
    expect(await closed()).toBe('closed')
  })

  it('is closed without a key, a public address, or with a test key for real payments', async () => {
    store.settings.serverKey = 'SB-Mid-server-x'
    expect(await closed()).toBe('closed')
    store.settings.serverKey = ''
    expect(await closed()).toBe('closed')
    store.settings.serverKey = 'key'
    store.site.url = null
    expect(await closed()).toBe('closed')
  })
})

describe('one cart, one payment', () => {
  it('goes back to the open page, also from two tabs at once', async () => {
    const answers = await Promise.all([pay(['clay'], 150_000), pay(['clay'], 150_000), pay(['clay'], 150_000)])
    expect(new Set(answers.map(({ json }) => json.url)).size).toBe(1)
    expect(store.midtrans.pages).toHaveLength(1)
  })

  it('opens a second page for the same order after a failure, and a new order for a new cart', async () => {
    store.midtrans.down = true
    expect((await pay(['clay'], 150_000)).status).toBe(502)
    store.midtrans.down = false
    const second = await order()
    expect(second.id).toBe(`${second.ref}-2`)
    expect((await order(['glaze'], 75_000)).ref).not.toBe(second.ref)
  })

  it('does not sell the same product twice to one person', async () => {
    await paid()
    const { json } = await pay(['clay', 'glaze'], 225_000)
    expect([json.error, json.slugs]).toEqual(['owned', ['clay']])
    await order(['clay'], 150_000, budi)
  })

  it('sells a product the owner lets people buy again, each time as its own order', async () => {
    await setUp('clay', { again: true }, { items: [{ kind: 'text', label: 'Session', value: 'We will call you.' }] })
    const first = await paid()
    const { json } = await store.call('public', 'GET', '/products?slugs=clay', {}, ana)
    expect(json.products).toMatchObject([{ slug: 'clay', state: 'ready' }])
    const second = await paid()
    expect(second.ref).not.toBe(first.ref)
    const orders = await Promise.all([first, second].map(({ ref }) => forOwner(ref)))
    expect(orders.map(({ status, notes }) => [status, notes])).toEqual([['delivered', []], ['delivered', []]])
    expect(new Set(orders.map(({ invoice }) => invoice)).size).toBe(2)
    expect(await purchases()).toHaveLength(1)
  })

  it('goes back to once per person when the owner changes that', async () => {
    const save = (again: unknown) => setUp('clay', { again })
    await save(true)
    await paid()
    await save('true')
    expect((await pay(['clay'], 150_000)).json.error).toBe('owned')
    const state = (await store.call('admin', 'GET', '/state')).json.products as { parts: { again: boolean } }[]
    expect(state.map(({ parts }) => parts.again)).toEqual(state.map(() => false))
  })

  it('gives the window and the page the same payment, also when it is opened again', async () => {
    const { json } = await pay(['clay'], 150_000)
    const { id } = store.midtrans.pages[0]!
    expect(json).toMatchObject({ token: `token-${id}`, url: expect.stringContaining(id) })
    expect((await pay(['clay'], 150_000)).json).toEqual(json)
    expect(await view(String(json.ref))).toMatchObject({ payUrl: json.url, payToken: json.token })
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    await store.notice(id)
    expect(await view(String(json.ref))).toMatchObject({ payUrl: '', payToken: '' })
  })

  it('tells Midtrans where to send the notice and the buyer', async () => {
    const { ref } = await order()
    const page = store.midtrans.pages[0]!
    expect(page.notice).toBe(`${SITE}/_instatic/plugins/oursolution.store/notify`)
    expect(page.body.callbacks).toEqual({ finish: `${SITE}/order?order=${ref}` })
  })
})

describe('a payment notice', () => {
  it('opens the product, numbers the invoice and sends both emails, once', async () => {
    const { ref, id } = await paid()
    await Promise.all([store.notice(id), store.notice(id), store.notice(id)])
    expect(await view(ref)).toMatchObject({ status: 'delivered', invoice: `CH-${new Date().getUTCFullYear()}-0001`, payUrl: '' })
    expect(await purchases()).toEqual([{ title: 'Clay basics', path: '/learn/clay', items: [{ kind: 'link', label: 'Video', value: 'https://video.example/clay' }] }] as never)
    expect(store.sent.map(({ template, to }) => [template, to])).toEqual([['order-paid-en', { member: 'ana' }], ['new-sale-en', { address: 'owner@example.test' }]])
    expect(store.collections.get('invoices')!.rows).toHaveLength(1)
  })

  it('is refused when Midtrans did not sign it', async () => {
    const { ref, id } = await order()
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    expect((await store.notice(id, { signature_key: 'a'.repeat(128) })).status).toBe(403)
    expect((await store.call('public', 'POST', '/notify', { order_id: id })).status).toBe(403)
    expect(store.midtrans.asked).toBe(0)
    expect((await view(ref)).status).toBe('waiting')
  })

  it('counts for nothing by itself: Midtrans is asked', async () => {
    const { ref, id } = await order()
    expect((await store.notice(id)).status).toBe(200)
    store.midtrans.payments.set(id, { transaction_status: 'pending', status_code: '201' })
    expect((await store.notice(id)).status).toBe(200)
    expect((await view(ref)).status).toBe('waiting')
  })

  it('is asked for again when Midtrans cannot be reached', async () => {
    const { ref, id } = await order()
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    store.midtrans.down = true
    expect((await store.notice(id)).status).toBe(503)
    store.midtrans.down = false
    await store.notice(id)
    expect((await view(ref)).status).toBe('delivered')
  })

  it('about something else is accepted and ignored', async () => {
    expect((await store.notice('payment_notif_test_G1_1')).status).toBe(200)
    expect((await store.notice('ZZZZZZZZZZZZ-1')).status).toBe(200)
  })

  it('with another amount or currency opens nothing and asks the owner', async () => {
    for (const [slug, total, wrong] of [['clay', 150_000, { gross_amount: '1000.00' }], ['glaze', 75_000, { currency: 'USD' }]] as const) {
      const { ref, id } = await order([slug], total)
      store.midtrans.payments.set(id, { transaction_status: 'settlement', ...wrong })
      await store.notice(id)
      expect(await forOwner(ref)).toMatchObject({ status: 'attention', notes: ['wrong_amount'], invoice: '' })
    }
    expect(await purchases()).toEqual([])
    expect(store.sent).toEqual([])
  })

  it('that comes after the time to pay still opens the product', async () => {
    const { ref, id } = await order()
    store.midtrans.payments.set(id, { transaction_status: 'expire', status_code: '407' })
    await store.notice(id)
    expect((await view(ref)).status).toBe('expired')
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    await store.notice(id)
    expect((await view(ref)).status).toBe('delivered')
  })

  it('about a held or refused card leaves the order waiting', async () => {
    const { ref, id } = await order()
    for (const payment of [{ transaction_status: 'capture', fraud_status: 'challenge' }, { transaction_status: 'deny', status_code: '202' }]) {
      store.midtrans.payments.set(id, payment)
      await store.notice(id)
      expect((await view(ref)).status).toBe('waiting')
    }
    store.midtrans.payments.set(id, { transaction_status: 'capture', fraud_status: 'accept' })
    await store.notice(id)
    expect((await view(ref)).status).toBe('delivered')
  })
})

describe('money that goes back', () => {
  it('closes the product after a full refund, not after a part', async () => {
    const { ref, id } = await paid()
    store.midtrans.payments.set(id, { transaction_status: 'partial_refund' })
    await store.notice(id)
    expect(await forOwner(ref)).toMatchObject({ status: 'delivered', notes: ['partial_refund'] })
    store.midtrans.payments.set(id, { transaction_status: 'refund' })
    await store.notice(id)
    expect((await view(ref)).status).toBe('refunded')
    expect(await purchases()).toEqual([])
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    await store.notice(id)
    expect((await view(ref)).status).toBe('refunded')
  })

  it('keeps the product when only one of two payments is returned', async () => {
    const first = await order()
    store.midtrans.payments.set(first.id, { transaction_status: 'expire' })
    // The page is closed, the buyer tries again, and then both payments arrive.
    const stored = store.collections.get('orders')!.rows[0]!
    stored.data.attempts = String(stored.data.attempts).replace(/"expiresAt":"[^"]+"/, '"expiresAt":"2020-01-01T00:00:00.000Z"')
    const second = await order()
    expect(second.ref).toBe(first.ref)
    for (const { id } of [first, second]) {
      store.midtrans.payments.set(id, { transaction_status: 'settlement' })
      await store.notice(id)
    }
    expect(await forOwner(first.ref)).toMatchObject({ status: 'delivered', notes: ['paid_twice'] })
    store.midtrans.payments.set(first.id, { transaction_status: 'refund' })
    await store.notice(first.id)
    expect((await view(first.ref)).status).toBe('delivered')
    expect(store.collections.get('invoices')!.rows).toHaveLength(1)
  })

  it('counts a card payment that was cancelled after it was paid as returned', async () => {
    const { ref, id } = await paid()
    store.midtrans.payments.set(id, { transaction_status: 'cancel' })
    await store.notice(id)
    expect((await view(ref)).status).toBe('refunded')
  })

  it('can be marked by the owner when it was returned by bank transfer', async () => {
    const { ref } = await paid()
    expect((await store.call('admin', 'POST', '/sales/refunded', { order: ref })).status).toBe(200)
    expect(await purchases()).toEqual([])
    await order()
  })
})

describe('what was missed is made up for', () => {
  it('finds a payment whose notice never came', async () => {
    const { ref, id } = await order()
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    await store.hourly()
    expect((await view(ref)).status).toBe('delivered')
  })

  it('finds it when the buyer returns to the order page', async () => {
    const { ref, id } = await order()
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    const { json } = await store.call('member', 'POST', '/order/check', { order: ref }, ana)
    expect(json.order).toMatchObject({ status: 'delivered' })
  })

  it('ends an order whose time has passed, but not while Midtrans is silent', async () => {
    const { ref } = await order()
    const stored = store.collections.get('orders')!.rows[0]!
    stored.data.attempts = String(stored.data.attempts).replace(/"expiresAt":"[^"]+"/, '"expiresAt":"2020-01-01T00:00:00.000Z"')
    store.midtrans.down = true
    await store.hourly()
    expect((await view(ref)).status).toBe('waiting')
    store.midtrans.down = false
    await store.hourly()
    expect((await view(ref)).status).toBe('expired')
  })

  it('delivers when email fails, and sends the email later', async () => {
    store.site.mailDown = true
    const { ref } = await paid()
    expect((await view(ref)).status).toBe('delivered')
    expect(await purchases()).toHaveLength(1)
    expect(store.sent).toHaveLength(0)
    store.site.mailDown = false
    await store.hourly()
    await store.hourly()
    expect(store.sent).toHaveLength(2)
  })

  it('shows the owner an email that bounced, and sends it again on request', async () => {
    const { ref } = await paid()
    await store.emit('mail.failed', { reference: `${ref}.buyer`, reason: 'recipient_rejected' })
    expect((await forOwner(ref)).mail).toMatchObject({ buyer: 'failed', seller: 'sent' })
    await store.call('admin', 'POST', '/sales/email', { order: ref })
    expect(store.sent.map(({ template }) => template)).toEqual(['order-paid-en', 'new-sale-en', 'order-paid-en'])
  })
})

describe('who sees what', () => {
  it('shows an order, its invoice and its product to the buyer only', async () => {
    const { ref } = await paid()
    for (const [method, path] of [['GET', `/order?order=${ref}`], ['GET', `/invoice?order=${ref}`]] as const) {
      expect((await store.call('member', method, path, {}, budi)).status).toBe(404)
    }
    expect((await store.call('member', 'POST', '/order/check', { order: ref }, budi)).status).toBe(404)
    expect((await store.call('member', 'GET', '/orders', {}, budi)).json.orders).toEqual([])
    expect(await purchases(budi)).toEqual([])
    const invoice = await store.call('member', 'GET', `/invoice?order=${ref}`, {}, ana)
    expect(invoice.headers['content-type']).toBe('application/pdf')
  })

  it('never shows what a product opens before it is bought', async () => {
    const { ref } = await order()
    const answers = await Promise.all([
      store.call('public', 'GET', '/products?slugs=clay,kiln'), store.call('public', 'GET', '/shop'),
      store.call('member', 'GET', `/order?order=${ref}`, {}, ana), store.call('member', 'GET', '/purchases', {}, ana),
    ])
    expect(JSON.stringify(answers)).not.toContain('video.example')
    expect(answers[0]!.json.products).toEqual([{ slug: 'clay', state: 'ready', title: 'Clay basics', price: 150_000, path: '/learn/clay', min: 1, max: 1, left: null, tags: [], details: [] }, { slug: 'kiln', state: 'unavailable' }])
    expect(JSON.stringify(answers)).not.toContain('throwaway')
  })

  it('shows visitors a client key, and never a secret one entered in its place', async () => {
    const shown = async (clientKey: string) => {
      store.settings.clientKey = clientKey
      const { json } = await store.call('public', 'GET', '/shop')
      const { popup, checks } = (await store.call('admin', 'GET', '/state')).json as { popup: boolean; checks: { id: string }[] }
      return [json.clientKey, popup, checks.some(({ id }) => id === 'clientKey')]
    }
    expect(await shown('')).toEqual(['', false, false])
    expect(await shown(` ${CLIENT_KEY} `)).toEqual([CLIENT_KEY, true, false])
    for (const wrong of [SERVER_KEY, SIGNATURE_KEY, 'Mid-server-other', 'something-else', 'SB-Mid-client-test', `${CLIENT_KEY}"><script>`]) {
      expect(await shown(wrong)).toEqual(['', false, true])
    }
    store.settings.mode = 'test'
    expect(await shown('SB-Mid-client-test')).toEqual(['SB-Mid-client-test', true, false])
  })

  it('in test mode sells to test buyers only, and test purchases open nothing later', async () => {
    store.settings.mode = 'test'
    expect((await pay(['clay'], 150_000)).json.error).toBe('closed')
    await configure({ testBuyers: ['Ana@Example.test'] })
    const { ref } = await paid()
    expect(await purchases()).toHaveLength(1)
    expect((await view(ref)).invoice).toStartWith('TEST-CH-')
    store.settings.mode = 'live'
    expect(await purchases()).toEqual([])
    const real = await paid()
    expect((await view(real.ref)).invoice).toBe(`CH-${new Date().getUTCFullYear()}-0001`)
  })

  it('forgets a buyer who left, keeps the invoice, and asks the owner about money that comes later', async () => {
    const done = await paid()
    const open = await order(['glaze'], 75_000)
    await store.emit('member.deleted', { memberId: 'ana' })
    expect(JSON.stringify(store.collections.get('orders')!.rows)).not.toContain('ana@example.test')
    const invoice = await store.call('admin', 'GET', `/sales/invoice?order=${done.ref}`)
    expect(invoice.status).toBe(200)
    store.midtrans.payments.set(open.id, { transaction_status: 'settlement' })
    await store.notice(open.id)
    expect(await forOwner(open.ref)).toMatchObject({ status: 'attention', notes: ['buyer_deleted'] })
  })

  it('gives a member their own orders in the data export', async () => {
    const { ref } = await paid()
    expect(JSON.stringify(await store.exportOf('ana'))).toContain(ref)
    expect(JSON.stringify(await store.exportOf('budi'))).not.toContain(ref)
  })
})

describe('invoices', () => {
  it('are numbered without gaps when many are paid at once', async () => {
    const members = Array.from({ length: 12 }, (_, index) => buyer(`m${index}`))
    const made = []
    for (const member of members) made.push(await order(['clay'], 150_000, member))
    for (const { id } of made) store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    await Promise.all(made.flatMap(({ id }) => [store.notice(id), store.notice(id)]))
    const numbers = store.collections.get('invoices')!.rows.map((item) => String(item.data.number).slice(-4)).sort()
    expect(numbers).toEqual(members.map((_, index) => String(index + 1).padStart(4, '0')))
  })

  it('stay as they were issued', async () => {
    const { ref } = await paid()
    await configure({ seller: { ...CONFIG.seller, name: 'New name' } })
    store.tables[0]!.rows[0]!.published!.cells.c1 = 'New title'
    const document = String(store.collections.get('invoices')!.rows.find((item) => item.data.orderRef === ref)!.data.document)
    expect(document).toContain('Clay House')
    expect(document).toContain('Clay basics')
  })
})

describe('the invoice file', () => {
  const invoice = (lines: { title: string; price: number }[]) => ({
    number: 'CH-2026-0001', orderRef: 'K7F2M9QX4T8B', mode: 'live' as const, issuedAt: '2026-12-23T03:00:00.000Z', language: 'en' as const, logo: '',
    seller: { name: 'Clay House', address: 'Jl. Contoh 1', contact: '', footer: '' }, buyer: { name: 'Ana', email: 'ana@example.test' },
    lines, total: lines.reduce((sum, line) => sum + line.price, 0), method: 'qris',
  })
  const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1')

  it('says where every object starts, and has a page for every page of lines', () => {
    const file = latin1(invoicePdf(invoice(Array.from({ length: 80 }, (_, index) => ({ title: `Product ${index}`, price: 1000 })))))
    const starts = [...file.matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]))
    starts.forEach((start, index) => expect(file.slice(start)).toStartWith(`${index + 1} 0 obj`))
    expect(file.match(/\/Type \/Page /g)!.length).toBeGreaterThan(1)
    expect(Number(/startxref\n(\d+)/.exec(file)![1])).toBe(file.indexOf('xref\n0 '))
  })

  it('prints a title as text, never as an instruction', () => {
    const file = latin1(invoicePdf(invoice([{ title: ') Tj ET endstream (', price: 1 }])))
    expect(file).not.toContain(') Tj')
    expect(file.match(/endstream/g)).toHaveLength(1)
  })

  it('takes only a picture it can show', () => {
    expect(readJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull()
    expect(readJpeg(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 20, 0, 40, 3, 0, 0, 0, 0]))).toMatchObject({ width: 40, height: 20 })
  })

  it('breaks long text without losing any', () => {
    const text = `${'word '.repeat(60)}${'x'.repeat(300)}`
    expect(wrap(text, 10, 100).join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''))
  })
})

describe('the orders export', () => {
  it('holds every order, and no cell a spreadsheet would run', async () => {
    await paid(undefined, undefined, { ...ana, profile: { name: '=HYPERLINK("x")' } })
    const { body } = await store.call('admin', 'GET', '/sales/export')
    expect(String(body).split('\r\n')).toHaveLength(3)
    expect(String(body)).toContain(`"'=HYPERLINK(""x"")"`)
  })
})

describe('settings', () => {
  const problem = (change: Record<string, unknown>) => configProblem(readConfig({ ...CONFIG, ...change }))
  it('are checked before they are kept', () => {
    expect(problem({})).toBeNull()
    for (const login of ['https://evil.example', '//evil.example', '/\\evil.example', 'sign-in', '/a?b']) expect(problem({ pages: { login } })).not.toBeNull()
    expect(problem({ expiryMinutes: 5 })).not.toBeNull()
    expect(problem({ noticeAddress: 'nobody' })).not.toBeNull()
    expect(problem({ seller: { invoicePrefix: 'A/B' } })).not.toBeNull()
    expect(readConfig({ extra: 1, texts: { add: 'Beli', nope: 'x' } }).texts).toEqual({ add: 'Beli' })
  })

  it('refuse a link that runs code', () => {
    const link = (value: string) => 'items' in readItems([{ kind: 'link', label: 'a', value }])
    expect(['https://a.example/x', '/files/a.pdf'].map(link)).toEqual([true, true])
    expect(['javascript:alert(1)', 'data:text/html,x', '//evil.example', 'a.example'].map(link)).toEqual([false, false, false, false])
  })
})

describe('small parts', () => {
  it('writes rupiah and Jakarta dates', () => {
    expect([rupiah(0), rupiah(999), rupiah(1_250_000)]).toEqual(['Rp0', 'Rp999', 'Rp1.250.000'])
    expect(longDate('2026-12-31T17:30:00.000Z', 'id')).toBe('1 Januari 2027')
  })

  it('writes and reads base64 as everyone does', () => {
    for (let length = 0; length < 40; length++) {
      const bytes = crypto.getRandomValues(new Uint8Array(length))
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'))
      expect(fromBase64(toBase64(bytes))).toEqual(bytes)
    }
    expect(fromBase64('a*==')).toBeNull()
  })
})

// -- Version 1.2: the parts of a product.

type Json = Record<string, unknown>
const QUESTIONS = [
  { id: 'mother', label: "Mother's name", type: 'text', required: true, always: false, help: '', choices: [] },
  { id: 'size', label: 'Size', type: 'choice', required: false, always: false, help: '', choices: ['S', 'M'] },
  { id: 'rules', label: 'I agree', type: 'agree', required: true, always: true, help: '', choices: [] },
]
const FEES = [{ id: 'ship', name: 'Shipping', amount: 20_000, per: 'order' }, { id: 'box', name: 'Box', amount: 5000, per: 'piece' }]
const TAGS = [{ id: 'food', name: 'Food', visible: true, warn: false }, { id: 'frag', name: 'Fragile', visible: false, warn: true }]
const buy = (items: Json[], total: number, answers: Json = {}, member = ana) => store.call('member', 'POST', '/checkout', { items, total, answers }, member)
const left = async (slug = 'clay', member: typeof ana | null = null) => ((await store.call('public', 'GET', `/products?slugs=${slug}`, {}, member)).json.products as Json[])[0]!
const forState = async (id = 'clay') => ((await store.call('admin', 'GET', '/state')).json.products as Json[]).find((product) => product.id === id)!
async function expire() {
  for (const row of store.collections.get('orders')!.rows) row.data.attempts = String(row.data.attempts).replace(/"expiresAt":"[^"]+"/g, '"expiresAt":"2020-01-01T00:00:00.000Z"')
  await store.hourly()
}

describe('nothing is forced', () => {
  it('sells a parcel without an address or a fee, and a download that asks for a name', async () => {
    await configure({ questions: [QUESTIONS[0]] })
    await setUp('glaze', { task: 'Pack and send' }, { items: [] })
    expect((await buy([{ slug: 'glaze', quantity: null }], 75_000)).status).toBe(200)
    await setUp('clay', { questions: ['mother'] })
    const refused = await buy([{ slug: 'clay', quantity: null }], 150_000)
    expect([refused.status, refused.json.error, refused.json.questions]).toEqual([409, 'answers', ['mother']])
    expect((await buy([{ slug: 'clay', quantity: null }], 150_000, { mother: 'Sri' })).status).toBe(200)
  })

  it('keeps a product from version 1.1 as it was', async () => {
    const setups = store.collections.get('delivery')!
    setups.rows.find((item) => item.data.productId === 'clay')!.data = { productId: 'clay', type: 'online', items: JSON.stringify([{ kind: 'text', label: 'Code', value: 'x' }]), again: true }
    await paid()
    await paid()
    expect(await forState()).toMatchObject({ parts: { again: true, quantity: null, questions: [], task: null }, stock: null, ready: true })
  })

  it('shows an order from version 1.1', async () => {
    const { ref } = await paid()
    const { data } = store.collections.get('orders')!.rows[0]!
    data.lines = JSON.stringify([{ productId: 'clay', slug: 'clay', title: 'Clay basics', price: 150_000 }])
    data.mail = JSON.stringify({ buyer: 'sent', seller: 'sent', tries: 1 })
    for (const key of ['fees', 'answers', 'stock', 'task', 'news']) delete data[key]
    expect(await view(ref)).toMatchObject({ status: 'delivered', lines: [{ title: 'Clay basics', price: 150_000, quantity: 1 }], fees: [], answers: [], task: '', opens: true })
    expect(await forOwner(ref)).toMatchObject({ mail: { news: 'none' }, lines: [{ warnings: [], details: [], task: null }] })
    await store.hourly()
    expect(await purchases()).toHaveLength(1)
  })

  it('refuses parts that make no sense, and drops what it does not know', () => {
    expect(readParts({ quantity: { min: 5, max: 2 } })).toHaveProperty('problem')
    expect(readParts({ quantity: { min: 0, max: null } })).toHaveProperty('problem')
    expect(readParts({ quantity: { min: 1.5, max: null } })).toHaveProperty('problem')
    expect(readParts({ details: [{ label: 'Weight', value: '' }] })).toHaveProperty('problem')
    expect(readParts({ tags: ['food', 'food', 7, '../x'], address: true })).toEqual({ parts: { again: false, quantity: null, questions: [], fees: [], tags: ['food'], details: [], task: null } })
  })

  it('lets each screen save its own part of the settings', async () => {
    await configure({ tags: TAGS })
    await store.call('admin', 'POST', '/config', { config: { fees: FEES } })
    const { config } = (await store.call('admin', 'GET', '/state')).json as { config: Json }
    expect(config).toMatchObject({ noun: 'workshop', tags: TAGS, fees: FEES })
    for (const wrong of [{ fees: [{ ...FEES[0], amount: 0 }] }, { questions: [{ ...QUESTIONS[1], choices: [] }] }, { tags: [{ ...TAGS[0], name: ' ' }] }]) {
      expect((await store.call('admin', 'POST', '/config', { config: wrong })).status).toBe(400)
    }
  })
})

describe('how many', () => {
  it('charges price times quantity, within the limits of the product', async () => {
    await setUp('clay', { quantity: { min: 2, max: 5 } })
    for (const quantity of [1, 6, 0, -2]) expect((await buy([{ slug: 'clay', quantity }], 150_000 * quantity)).json).toMatchObject({ error: 'quantity', slugs: ['clay'] })
    for (const quantity of [2.5, '2', [2]]) expect((await buy([{ slug: 'clay', quantity }], 300_000)).status).toBe(400)
    expect((await buy([{ slug: 'clay', quantity: 3 }], 150_000)).json.error).toBe('price_changed')
    expect((await buy([{ slug: 'clay', quantity: 3 }, { slug: 'clay', quantity: 3 }], 900_000)).status).toBe(400)
    expect((await buy([{ slug: 'clay', quantity: 3 }], 450_000)).status).toBe(200)
    expect(store.midtrans.pages[0]!.body.item_details).toEqual([{ id: 'clay', name: 'Clay basics', price: 150_000, quantity: 3 }])
  })

  it('is one for a product without that part, and the lowest when a page does not say', async () => {
    expect((await buy([{ slug: 'clay', quantity: 2 }], 300_000)).json.error).toBe('quantity')
    await setUp('clay', { quantity: { min: 2, max: null } })
    const { json } = await pay(['clay'], 300_000)
    expect((await view(String(json.ref))).lines).toEqual([{ title: 'Clay basics', price: 150_000, quantity: 2 }])
  })
})

describe('stock', () => {
  const count = (left: number, was: number | null = null, parts: Json = {}) => setUp('clay', parts, { stock: { left, was } })

  it('is kept while a buyer pays, goes down when it is paid and comes back when it is not', async () => {
    await count(2, null, { quantity: { min: 1, max: null } })
    expect(await left()).toMatchObject({ left: 2, max: 2, state: 'ready' })
    const { json } = await buy([{ slug: 'clay', quantity: 2 }], 300_000)
    expect(await left()).toMatchObject({ left: 0, state: 'soldout' })
    expect(await left('clay', ana)).toMatchObject({ left: 2, state: 'ready' })
    expect(await forState()).toMatchObject({ stock: { left: 0, held: 2 } })
    expect((await pay(['clay'], 150_000, budi)).json.error).toBe('quantity')
    await expire()
    expect((await view(String(json.ref))).status).toBe('expired')
    expect(await left()).toMatchObject({ left: 2 })
    await paid(['clay'], 150_000, budi)
    expect(await forState()).toMatchObject({ stock: { left: 1, held: 0 } })
    await store.hourly()
    expect(await forState()).toMatchObject({ stock: { left: 1, held: 0 } })
  })

  it('sells the last one to one buyer only, however many press at once', async () => {
    await count(1)
    const members = Array.from({ length: 8 }, (_, index) => buyer(`m${index}`))
    const answers = await Promise.all(members.map((member) => pay(['clay'], 150_000, member)))
    expect(answers.filter(({ status }) => status === 200)).toHaveLength(1)
    expect(answers.filter(({ json }) => json.error === 'quantity')).toHaveLength(7)
    expect(store.midtrans.pages).toHaveLength(1)
    expect(await forState()).toMatchObject({ stock: { left: 0, held: 1 } })
  })

  it('does not stand in the way of a buyer who changes their cart', async () => {
    await count(1)
    const first = await order()
    const second = await order(['clay', 'glaze'], 225_000)
    expect(second.ref).not.toBe(first.ref)
    expect(await forState()).toMatchObject({ stock: { left: 0, held: 1 } })
    for (const { id } of [first, second]) {
      store.midtrans.payments.set(id, { transaction_status: 'settlement' })
      await store.notice(id)
    }
    // Both were paid for, there was one: the owner hears of it.
    expect((await forOwner(second.ref)).notes).toContain('oversold')
    expect(await forState()).toMatchObject({ stock: { left: 0, held: 0 } })
  })

  it('gives back what it took when another product of the order ran out', async () => {
    await count(5)
    await setUp('glaze', {}, { stock: { left: 1, was: null } })
    await pay(['glaze'], 75_000, budi)
    // Ana's page still showed one left when she pressed: the checkout looks again.
    expect((await pay(['clay', 'glaze'], 225_000)).json).toMatchObject({ error: 'quantity', slugs: ['glaze'] })
    expect(await forState()).toMatchObject({ stock: { left: 5, held: 0 } })
  })

  it('counts a payment that comes after the time to pay', async () => {
    await count(1)
    const { ref, id } = await order()
    await expire()
    expect(await left()).toMatchObject({ left: 1 })
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    await store.notice(id)
    expect(await view(ref)).toMatchObject({ status: 'delivered' })
    expect(await forState()).toMatchObject({ stock: { left: 0, held: 0 } })
  })

  it('is taken off once, also when the work after a payment broke off halfway', async () => {
    await count(5)
    await paid()
    const { data } = store.collections.get('orders')!.rows[0]!
    Object.assign(data, { stock: 'held', unfinished: true })
    await store.hourly()
    expect(data).toMatchObject({ stock: 'held' })
    expect(store.collections.get('orders')!.rows[0]!.data).toMatchObject({ stock: 'sold', unfinished: false, notes: '[]' })
    expect(await forState()).toMatchObject({ stock: { left: 4, held: 0 } })
  })

  it('is not overwritten by an owner who did not see the last sale', async () => {
    await count(5)
    await paid()
    const refused = await count(5, 5)
    expect([refused.status, String(refused.json.error)]).toEqual([409, expect.stringContaining('4 left')])
    expect((await count(9, 4)).status).toBe(200)
    expect(await left()).toMatchObject({ left: 9 })
    expect((await count(-1, 9)).status).toBe(400)
  })

  it('is unlimited again once the owner takes it off', async () => {
    await count(0)
    expect(await left()).toMatchObject({ state: 'soldout' })
    await setUp('clay')
    expect(await left()).toMatchObject({ state: 'ready', left: null })
    await order()
  })
})

describe('questions', () => {
  beforeEach(async () => {
    await configure({ questions: QUESTIONS })
    await setUp('clay', { questions: ['size', 'mother', 'gone'], again: true })
  })
  const quote = async (items: string, member: typeof ana | null = ana) => (await store.call('public', 'GET', `/quote?items=${items}`, {}, member)).json

  it('are asked per product and per shop, in the order of the shop', async () => {
    const ids = async (items: string) => ((await quote(items)).questions as Json[]).map(({ id }) => id)
    expect(await ids('clay')).toEqual(['mother', 'size', 'rules'])
    expect(await ids('glaze:1')).toEqual(['rules'])
  })

  it('come back with the order, with the words they were asked in', async () => {
    const { json } = await buy([{ slug: 'clay', quantity: null }], 150_000, { mother: ' Sri ', size: 'M', rules: 'yes', extra: 'ignored' })
    await configure({ questions: [] })
    const answers = [{ id: 'mother', label: "Mother's name", type: 'text', value: 'Sri' }, { id: 'size', label: 'Size', type: 'choice', value: 'M' }, { id: 'rules', label: 'I agree', type: 'agree', value: 'yes' }]
    expect(await view(String(json.ref))).toMatchObject({ answers })
    expect(await forOwner(String(json.ref))).toMatchObject({ answers })
    expect(String((await store.call('admin', 'GET', '/sales/export')).body)).toContain("Mother's name: Sri")
  })

  it('are filled in with what the buyer said before, but never with what someone else said', async () => {
    await buy([{ slug: 'clay', quantity: null }], 150_000, { mother: 'Sri', rules: 'yes' })
    expect((await quote('clay')).answers).toEqual({ mother: 'Sri' })
    expect((await quote('clay', budi)).answers).toEqual({})
    expect((await quote('clay', null)).answers).toEqual({})
  })

  it('leave with the member', async () => {
    const { json } = await buy([{ slug: 'clay', quantity: null }], 150_000, { mother: 'Sri', rules: 'yes' })
    expect(JSON.stringify(await store.exportOf('ana'))).toContain('Sri')
    await store.emit('member.deleted', { memberId: 'ana' })
    expect(JSON.stringify([...store.collections.values()].map(({ rows }) => rows))).not.toContain('Sri')
    expect((await forOwner(String(json.ref))).answers).toEqual([])
  })

  it('take only an answer that fits', () => {
    const wrong = (type: Question['type'], value: unknown) => 'wrong' in readAnswers({ q: value }, [{ id: 'q', label: 'Q', type, required: true, always: true, help: '', choices: ['S'] }])
    const good: [Question['type'], unknown][] = [['phone', '+62 812-3456-789'], ['email', 'a@b.id'], ['number', '-2,5'], ['date', '2026-12-24'], ['choice', 'S'], ['yesno', 'no'], ['agree', 'yes'], ['long', 'a\nb'], ['text', '0']]
    const bad: [Question['type'], unknown][] = [['phone', 'call me'], ['email', 'a@b'], ['number', '1e9'], ['date', '24-12-2026'], ['choice', 'XL'], ['yesno', 'maybe'], ['agree', 'no'], ['text', '  '], ['text', { a: 1 }], ['text', undefined]]
    expect(good.filter(([type, value]) => wrong(type, value))).toEqual([])
    expect(bad.filter(([type, value]) => !wrong(type, value))).toEqual([])
  })
})

describe('fees', () => {
  it('are added once per order or for every piece, and reach the invoice', async () => {
    await configure({ fees: FEES })
    await setUp('clay', { fees: ['ship', 'box'], quantity: { min: 1, max: 9 } })
    await setUp('glaze', { fees: ['ship'] })
    const { json } = await store.call('public', 'GET', '/quote?items=clay:2,glaze:1')
    expect(json).toMatchObject({ fees: [{ name: 'Shipping', amount: 20_000 }, { name: 'Box', amount: 10_000 }], total: 405_000 })
    const items = [{ slug: 'clay', quantity: 2 }, { slug: 'glaze', quantity: 1 }]
    expect((await buy(items, 375_000)).json.error).toBe('price_changed')
    const { json: made } = await buy(items, 405_000)
    const { id, amount } = store.midtrans.pages.at(-1)!
    expect(amount).toBe(405_000)
    store.midtrans.payments.set(id, { transaction_status: 'settlement' })
    await store.notice(id)
    expect(await view(String(made.ref))).toMatchObject({ status: 'delivered', total: 405_000 })
    expect(JSON.parse(String(store.collections.get('invoices')!.rows[0]!.data.document)).lines).toEqual([
      { title: 'Clay basics', price: 150_000, quantity: 2 }, { title: 'Glazing', price: 75_000, quantity: 1 }, { title: 'Shipping', price: 20_000 }, { title: 'Box', price: 10_000 },
    ])
  })

  it('are not charged for a product without them', () => {
    expect(feesOf([{ fees: [], quantity: 3 }], FEES as never)).toEqual([])
    expect(feesOf([{ fees: ['gone'], quantity: 3 }], FEES as never)).toEqual([])
  })
})

describe('tags and details', () => {
  it('show visitors only what is meant for them, and warn the owner on the order', async () => {
    await configure({ tags: TAGS })
    await setUp('clay', { tags: ['food', 'frag'], details: [{ label: 'Weight', value: '250 g', hidden: false }, { label: 'Shelf', value: 'B4', hidden: true }] })
    const shown = await left()
    expect(shown).toMatchObject({ tags: ['Food'], details: [{ label: 'Weight', value: '250 g' }] })
    expect(JSON.stringify(shown)).not.toContain('B4')
    const { ref } = await paid()
    expect(await forOwner(ref)).toMatchObject({ lines: [{ warnings: ['Fragile'], details: [{ label: 'Weight' }, { label: 'Shelf' }] }] })
    expect(JSON.stringify(await view(ref))).not.toMatch(/B4|Fragile/)
  })
})

describe('something the owner does', () => {
  beforeEach(() => setUp('clay', { task: 'Pack and send' }, { items: [] }))
  const todo = async () => (await store.call('admin', 'GET', '/state')).json.todo
  const setTask = (ref: string, change: Json) => store.call('admin', 'POST', '/sales/task', { order: ref, ...change })

  it('waits once it is paid, and is done when they say so', async () => {
    const waiting = await order()
    expect(await todo()).toBe(0)
    expect((await setTask(waiting.ref, { done: true, news: 'x', email: true })).json).toMatchObject({ order: { task: '', news: '' } })
    const { ref } = await paid(['clay'], 150_000, budi)
    expect(await todo()).toBe(1)
    expect(await view(ref, budi)).toMatchObject({ task: 'open', opens: false })
    expect(store.sent[0]!.variables.purchasesLink).toBe(`${SITE}/order?order=${ref}`)
    store.sent.length = 0
    await setTask(ref, { done: true, news: 'JNE 0123456789', email: true })
    expect(await view(ref, budi)).toMatchObject({ task: 'done', news: 'JNE 0123456789' })
    expect(store.sent).toMatchObject([{ template: 'order-news-en', to: { member: 'budi' }, variables: { order: ref } }])
    expect(await todo()).toBe(0)
    expect(await purchases(budi)).toEqual([])
  })

  it('sends no email when the owner does not want one, and never tells the buyer the task', async () => {
    const { ref } = await paid()
    store.sent.length = 0
    await setTask(ref, { done: true, news: '', email: false })
    expect(store.sent).toEqual([])
    expect(JSON.stringify(await view(ref))).not.toContain('Pack and send')
  })

  it('is over when the money went back', async () => {
    const { ref } = await paid()
    await store.call('admin', 'POST', '/sales/refunded', { order: ref })
    expect(await todo()).toBe(0)
  })
})
