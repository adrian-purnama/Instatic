import type { ServerPluginApi, ServerPluginMember, ServerPluginRouteContext } from '@instatic-cms/plugin-sdk'
import { configProblem, readConfig, type StoreConfig } from '../shared/config'
import { rupiah } from '../shared/format'
import { buyerTexts, DEFAULT_TEXTS } from '../shared/texts'
import { fromBase64, hashHex } from './bytes'
import { createDeliveryStore, readItems } from './delivery'
import { createInvoiceStore } from './invoice'
import { parseMailReference } from './mail'
import { isSignedByMidtrans, MidtransError, parsePaymentId, type MidtransKeys } from './midtrans'
import { openAttempt, type OrderStatus } from './order'
import { createOrderStore, type StoredOrder } from './orders'
import { invoicePdf, readJpeg, type Logo } from './pdf'
import { openCatalog } from './products'
import { shopChecks } from './readiness'
import { parseJson, putByKey } from './records'
import { createShop, MAX_CART, type CheckoutResult } from './shop'

const MAX_LOGO_BYTES = 300_000
const PAGE_SIZE = 50
const STATUSES: OrderStatus[] = ['waiting', 'delivered', 'expired', 'cancelled', 'refunded', 'attention']

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    __response: true, status, body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', ...headers },
  }
}
const refuse = (status: number, error: string) => answer(status, { error })
const file = (name: string, type: string, body: string | Uint8Array) => ({
  __response: true, status: 200, body,
  headers: {
    'content-type': type, 'content-disposition': `attachment; filename="${name}"`,
    'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
  },
})
const queryOf = (ctx: ServerPluginRouteContext) => new URL(ctx.req.url).searchParams

export async function activate(api: ServerPluginApi): Promise<void> {
  const records = api.cms.storage.collection('config')
  const logos = api.cms.storage.collection('logos')
  const orders = createOrderStore(api.cms.storage.collection('orders'))
  const invoices = createInvoiceStore(api.cms.storage.collection('invoices'))
  const delivery = createDeliveryStore(api.cms.storage.collection('delivery'))

  // -- Settings.

  const config = async (): Promise<StoreConfig> => readConfig(parseJson((await records.getByKey('store'))?.data.value, {}))
  const logoKey = async () => String((await records.getByKey('logo'))?.data.value ?? '')
  function keys(): MidtransKeys {
    const { mode, serverKey, signatureKey } = api.cms.settings.getAll()
    const server = String(serverKey ?? '').trim()
    return { mode: mode === 'live' ? 'live' : 'test', serverKey: server, signatureKey: String(signatureKey ?? '').trim() || server }
  }
  async function checks() {
    const settings = await config()
    const opened = await openCatalog(api.cms.content, settings.products)
    return shopChecks(settings, keys(), 'problem' in opened ? opened.problem : null, await api.cms.site.publicUrl())
  }
  const closedBecause = async () => (await checks()).find((check) => check.needed && !check.ok)?.text ?? null

  const shop = createShop({ api, orders, invoices, delivery, config, keys, closedBecause, logo: logoKey })

  async function readLogo(key: string): Promise<Logo | null> {
    const data = key ? (await logos.getByKey(key))?.data.picture : null
    const bytes = typeof data === 'string' ? fromBase64(data) : null
    return bytes && readJpeg(bytes)
  }
  async function invoiceFile(order: StoredOrder) {
    const invoice = await invoices.ofOrder(order.ref)
    if (!invoice) return refuse(404, 'This order has no invoice yet.')
    const pdf = invoicePdf(invoice, { logo: await readLogo(invoice.logo), refunded: order.status === 'refunded' })
    return file(`${invoice.number}.pdf`, 'application/pdf', pdf)
  }
  async function slowDown(key: string, limit: number, windowMs: number) {
    const slot = await api.cms.rateLimit.take(key, limit, windowMs)
    return slot.ok ? null : answer(429, { error: 'tooMany' }, { 'retry-after': String(Math.ceil(slot.retryAfterMs / 1000)) })
  }

  // -- The site: anyone.

  await api.cms.routes.public.get('/shop', async ({ member }) => {
    const settings = await config()
    const { mode } = keys()
    return answer(200, {
      open: !(await closedBecause()) && (mode === 'live' || member === null || (await shop.mayBuy(member))),
      test: mode === 'test',
      signedIn: member !== null,
      language: settings.language,
      pages: settings.pages,
      texts: buyerTexts(settings),
    })
  }, { summary: 'What the shop\'s site script needs: open or closed, pages and texts.', input: 'None.' })

  await api.cms.routes.public.get('/products', async (ctx) => {
    const slugs = [...new Set((queryOf(ctx).get('slugs') ?? '').split(',').filter(Boolean))].slice(0, MAX_CART)
    const [products, owned] = await Promise.all([shop.sellable(slugs), ctx.member ? shop.ownedIds(ctx.member.id) : new Set<string>()])
    return answer(200, {
      products: products.map((product, index) => (product
        ? { slug: product.slug, state: owned.has(product.id) ? 'owned' : 'ready', title: product.title, price: product.price, path: product.path }
        : { slug: slugs[index], state: 'unavailable' })),
    })
  }, { summary: 'Current name and price of products, by address.', input: 'Query: slugs, separated by commas.' })

  await api.cms.routes.public.post('/notify', async ({ body }) => {
    const { signatureKey } = keys()
    if (!(await isSignedByMidtrans(body, signatureKey))) return refuse(403, 'Not signed by Midtrans.')
    const id = parsePaymentId(body.order_id)
    // Signed, but not ours: Midtrans' own test notice, or another shop on the same account.
    if (!id) return { ok: true }
    try {
      await shop.settle(id.ref, id.attempt)
      return { ok: true }
    } catch (err) {
      api.plugin.log(`The notice about order ${id.ref} could not be checked:`, err instanceof Error ? err.message : String(err))
      // Midtrans sends it again.
      return refuse(503, 'Try again later.')
    }
  }, { summary: 'Payment notices from Midtrans.', input: 'The JSON Midtrans sends.' })

  // -- The site: a signed-in buyer. Every answer is about their own orders only.

  async function ownOrder(member: ServerPluginMember, ref: unknown): Promise<StoredOrder | null> {
    const order = typeof ref === 'string' && ref.length <= 40 ? await orders.get(ref) : null
    return order && order.memberId !== '' && order.memberId === member.id ? order : null
  }
  const forBuyer = (order: StoredOrder) => ({
    ref: order.ref, status: order.status, test: order.mode === 'test', placedAt: order.placedAt, total: order.total, invoice: order.invoice,
    lines: order.lines.map(({ title, price }) => ({ title, price })),
    payUrl: order.status === 'waiting' && order.mode === keys().mode ? (openAttempt(order, new Date().toISOString())?.url ?? '') : '',
  })

  await api.cms.routes.member.post('/checkout', async ({ member, body }) => {
    const slow = await slowDown(`checkout ${member!.id}`, 20, 600_000)
    if (slow) return slow
    const slugs = Array.isArray(body.slugs) ? body.slugs : []
    if (slugs.length > MAX_CART || !slugs.every((slug) => typeof slug === 'string' && slug.length <= 300)) return refuse(400, 'failed')
    const result: CheckoutResult = await shop.checkout(member!, [...new Set(slugs as string[])], Number(body.total))
    if ('url' in result) return answer(200, result)
    return answer(result.refused === 'failed' ? 502 : 409, { error: result.refused, slugs: result.slugs ?? [] })
  })

  await api.cms.routes.member.get('/orders', async ({ member }) => answer(200, { orders: (await orders.ofMember(member!.id)).map(forBuyer) }))

  await api.cms.routes.member.get('/order', async (ctx) => {
    const order = await ownOrder(ctx.member!, queryOf(ctx).get('order'))
    return order ? answer(200, { order: forBuyer(order) }) : refuse(404, 'notFound')
  })

  // The buyer is back from paying, perhaps before the notice: ask Midtrans now.
  await api.cms.routes.member.post('/order/check', async ({ member, body }) => {
    const order = await ownOrder(member!, body.order)
    if (!order) return refuse(404, 'notFound')
    if (order.status !== 'waiting') return answer(200, { order: forBuyer(order) })
    const slow = await slowDown(`check ${member!.id}`, 30, 300_000)
    if (slow) return slow
    const checked = await shop.check(order.ref).catch(() => order)
    return answer(200, { order: forBuyer(checked ?? order) })
  })

  await api.cms.routes.member.get('/purchases', async ({ member }) => answer(200, { purchases: await shop.purchases(member!.id) }))

  await api.cms.routes.member.get('/invoice', async (ctx) => {
    const order = await ownOrder(ctx.member!, queryOf(ctx).get('order'))
    if (!order) return refuse(404, 'notFound')
    return (await slowDown(`invoice ${ctx.member!.id}`, 30, 300_000)) ?? invoiceFile(order)
  })

  // -- The owner's screen. Orders name buyers, so they need more than looking at plugins.

  await api.cms.routes.get('/state', 'plugins.configure', async () => {
    const settings = await config()
    const [granted, opened, contents, status] = await Promise.all([
      api.cms.content.tables.list(), openCatalog(api.cms.content, settings.products), delivery.all(), checks(),
    ])
    const tables = await Promise.all(granted.map(async ({ slug, name }) => ({
      slug, name, columns: ((await api.cms.content.tables.get(slug))?.fields ?? []).map(({ id, label, type }) => ({ id, label, type })),
    })))
    const rows = 'catalog' in opened ? await opened.catalog.list() : []
    const products = rows.map(({ id, title, path, product }) => ({ id, title, path, price: product?.price ?? null, items: contents.get(id) ?? [] }))
    const { mode, serverKey, signatureKey } = keys()
    const logo = await readLogo(await logoKey())
    return answer(200, {
      config: settings, tables, products,
      checks: [
        ...status,
        { id: 'delivery', needed: false, where: 'products', ok: products.some((item) => item.price !== null && item.items.length > 0), text: 'Give at least one product something to open.' },
        ...(mode === 'test' ? [{ id: 'testers', needed: false, where: 'settings', ok: settings.testBuyers.length > 0, text: 'Test mode: enter who may make test purchases.' }] : []),
        { id: 'notice', needed: false, where: 'settings', ok: settings.noticeAddress !== '', text: 'Enter where to email you about a new sale.' },
      ],
      mode, hasKey: serverKey !== '', hasSignatureKey: signatureKey !== serverKey,
      noticeUrl: `${(await api.cms.site.publicUrl()) ?? ''}/_instatic/plugins/${api.plugin.id}/notify`,
      logo: logo && { width: logo.width, height: logo.height },
      texts: Object.entries(DEFAULT_TEXTS).map(([key, [label, id, en]]) => ({ key, label, standard: settings.language === 'en' ? en : id })),
    })
  })

  await api.cms.routes.post('/config', 'plugins.configure', async ({ body }) => {
    const next = readConfig(body.config)
    const problem = configProblem(next)
    if (problem) return refuse(400, problem)
    await putByKey(records, { key: 'store', value: JSON.stringify(next) })
    return { ok: true }
  })

  /** A picture is kept under its own fingerprint, so an old invoice still finds the logo it was issued with. */
  await api.cms.routes.post('/logo', 'plugins.configure', async ({ body }) => {
    const picture = typeof body.picture === 'string' ? body.picture : ''
    let key = ''
    if (picture) {
      const bytes = picture.length <= MAX_LOGO_BYTES * 1.4 ? fromBase64(picture) : null
      if (!bytes || bytes.length > MAX_LOGO_BYTES || !readJpeg(bytes)) return refuse(400, 'This picture cannot be used on an invoice.')
      key = await hashHex('SHA-256', picture)
      await logos.createIfAbsent({ key, picture })
    }
    await putByKey(records, { key: 'logo', value: key })
    return { ok: true }
  })

  await api.cms.routes.post('/delivery', 'plugins.configure', async ({ body }) => {
    const productId = typeof body.product === 'string' ? body.product : ''
    if (!productId || productId.length > 200) return refuse(400, 'Choose a product.')
    const result = readItems(body.items)
    if ('problem' in result) return refuse(400, result.problem)
    await delivery.save(productId, result.items)
    return { ok: true }
  })

  const forOwner = (order: StoredOrder) => ({
    ref: order.ref, mode: order.mode, status: order.status, placedAt: order.placedAt, paidAt: order.paidAt, buyerName: order.buyerName,
    buyerEmail: order.buyerEmail, total: order.total, invoice: order.invoice, notes: order.notes, mail: order.mail,
    lines: order.lines.map(({ title, price }) => ({ title, price })),
    method: order.attempts.find((attempt) => attempt.method)?.method ?? '',
  })
  const filterOf = (query: URLSearchParams) => ({
    status: STATUSES.find((status) => status === query.get('status')),
    mode: (['test', 'live'] as const).find((mode) => mode === query.get('mode')),
    search: (query.get('search') ?? '').slice(0, 100),
  })

  await api.cms.routes.get('/sales', 'plugins.configure', async (ctx) => {
    const query = queryOf(ctx)
    const page = await orders.page(filterOf(query), PAGE_SIZE, Math.max(0, Math.floor(Number(query.get('offset')) || 0)))
    return answer(200, { orders: page.orders.map(forOwner), total: page.total })
  })

  await api.cms.routes.get('/sales/export', 'plugins.configure', async (ctx) => {
    // A cell that starts like a formula is made plain text, so a buyer's name cannot run in the owner's spreadsheet.
    const cell = (value: string | number) => {
      const text = String(value)
      return `"${(typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`
    }
    const rows = await orders.matching(filterOf(queryOf(ctx)))
    const lines = [
      ['Order', 'Mode', 'Status', 'Placed', 'Paid', 'Invoice', 'Name', 'Email', 'Products', 'Total (IDR)'],
      ...rows.map((order) => [
        order.ref, order.mode, order.status, order.placedAt, order.paidAt, order.invoice, order.buyerName, order.buyerEmail,
        order.lines.map((line) => `${line.title} (${rupiah(line.price)})`).join('; '), order.total,
      ]),
    ]
    return file('orders.csv', 'text/csv; charset=utf-8', `\uFEFF${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`)
  })

  await api.cms.routes.get('/sales/invoice', 'plugins.configure', async (ctx) => {
    const order = await orders.get(queryOf(ctx).get('order') ?? '')
    return order ? invoiceFile(order) : refuse(404, 'This order does not exist.')
  })

  async function act(body: Record<string, unknown>, action: (ref: string) => Promise<StoredOrder | null>) {
    try {
      const order = await action(String(body.order ?? ''))
      return order ? answer(200, { order: forOwner(order) }) : refuse(404, 'This order does not exist.')
    } catch (err) {
      if (!(err instanceof MidtransError)) throw err
      return refuse(502, err.status === 401 ? 'Midtrans did not accept your Server Key.' : 'Midtrans did not answer. Try again in a moment.')
    }
  }
  await api.cms.routes.post('/sales/check', 'plugins.configure', ({ body }) => act(body, (ref) => shop.check(ref, { all: true })))
  await api.cms.routes.post('/sales/refunded', 'plugins.configure', ({ body }) => act(body, shop.refundByOwner))
  await api.cms.routes.post('/sales/email', 'plugins.configure', ({ body }) => act(body, shop.sendAgain))

  // -- In the background.

  await api.cms.schedule.register({ id: 'catch-up', cadence: { interval: 'hourly' }, overlap: 'skip', maxDurationMs: 60_000, handler: () => shop.catchUp() })
  await api.cms.schedule.register({
    id: 'deleted-members', cadence: { interval: 'hourly' }, overlap: 'skip', maxDurationMs: 60_000,
    // Members who left while the plugin was not listening.
    async handler() {
      let cursor = ((await records.getByKey('deleted-members'))?.data.value as string | undefined) || null
      for (;;) {
        const page = await api.cms.members.deletedSince(cursor, { limit: 200 })
        for (const id of page.ids) await shop.forget(id)
        cursor = page.nextCursor
        await putByKey(records, { key: 'deleted-members', value: cursor ?? '' })
        if (page.ids.length < 200) return
      }
    },
  })
  await api.cms.hooks.on('member.deleted', ({ memberId }) => shop.forget(memberId))
  await api.cms.hooks.on('mail.failed', async ({ reference }) => {
    const mail = parseMailReference(reference)
    if (mail) await shop.mailFailed(mail.ref, mail.recipient)
  })
  await api.cms.members.exportProvider(async (memberId) => ({
    title: 'Orders and invoices',
    data: await Promise.all((await orders.ofMember(memberId)).map(async (order) => ({ ...forBuyer(order), name: order.buyerName, email: order.buyerEmail, invoiceDocument: await invoices.ofOrder(order.ref) }))),
  }))
}
