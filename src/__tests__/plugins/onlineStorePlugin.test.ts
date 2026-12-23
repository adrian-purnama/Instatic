/** The Online Store example plugin: what a buyer pays, when a product opens, and who sees what. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { buyer, createStore, SITE, type FakeTable, type StoreHarness } from '../helpers/onlineStoreHarness'
import { configProblem, readConfig } from '../../../examples/plugins/online-store/shared/config'
import { longDate, rupiah } from '../../../examples/plugins/online-store/shared/format'
import { fromBase64, toBase64 } from '../../../examples/plugins/online-store/server/bytes'
import { invoicePdf, readJpeg, wrap } from '../../../examples/plugins/online-store/server/pdf'
import { readItems } from '../../../examples/plugins/online-store/server/delivery'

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
    await store.call('admin', 'POST', '/delivery', { product, items: [{ kind: 'link', label: 'Video', value: `https://video.example/${product}` }] })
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
    expect(answers[0]!.json.products).toEqual([{ slug: 'clay', state: 'ready', title: 'Clay basics', price: 150_000, path: '/learn/clay' }, { slug: 'kiln', state: 'unavailable' }])
    expect(JSON.stringify(answers)).not.toContain('throwaway')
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
