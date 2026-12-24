import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'

const facts = [
  { name: 'order', label: 'Order number', sample: 'K7F2M9QX4T8B' },
  { name: 'invoice', label: 'Invoice number', sample: 'INV-2026-0001' },
  { name: 'total', label: 'Total', sample: 'Rp150.000' },
]
const buyerLinks = [
  { name: 'orderLink', label: 'Link to the order', sample: 'https://example.com/order?order=K7F2M9QX4T8B', kind: 'link' as const },
  { name: 'purchasesLink', label: 'Link to the purchases page', sample: 'https://example.com/purchases', kind: 'link' as const },
]
const adminLink = { name: 'adminLink', label: 'Link to the admin', sample: 'https://example.com/admin', kind: 'link' as const }

export default definePlugin({
  id: 'oursolution.store',
  name: 'OurSolution Online Store',
  version: '1.2.0',
  description: 'Sell what is in one of your tables. Buyers pay through your own Midtrans account and get their purchase and invoice online. Rupiah only.',
  icon: 'icon.svg',
  permissions: [
    permissions.adminNavigation,
    permissions.editorCode,
    permissions.cmsStorage,
    permissions.cmsRoutes,
    permissions.cmsRoutesPublic,
    permissions.cmsHooks,
    permissions.cmsSchedule,
    permissions.membersRead,
    permissions.mailSend,
    permissions.mailSendExternal,
    permissions.cmsContentRead,
    permissions.networkOutbound,
    permissions.frontendAssets,
  ],
  // The table is the owner's to name and to give: they pick it in the plugin's own screen.
  contentAccess: [{ table: '@owner-granted', modes: ['read'] }],
  networkAllowedHosts: ['app.midtrans.com', 'api.midtrans.com', 'app.sandbox.midtrans.com', 'api.sandbox.midtrans.com'],
  memberDataExport: true,
  frontend: {
    assets: [{ kind: 'script', src: 'frontend/store.js', placement: 'head-end', strategy: 'defer' }],
    // Midtrans' payment window: its script, and the frame that script opens.
    origins: { scripts: ['app.midtrans.com', 'app.sandbox.midtrans.com'], frames: ['app.midtrans.com', 'app.sandbox.midtrans.com'] },
  },
  settings: [
    {
      id: 'mode', label: 'Payments', type: 'select', default: 'test',
      options: [{ value: 'test', label: 'Test: no real money' }, { value: 'live', label: 'Live: real payments' }],
      description: 'Each has its own keys. Enter the keys of the one you choose here.',
    },
    {
      id: 'serverKey', label: 'Midtrans Server Key', type: 'password', secret: true,
      description: 'In Midtrans: Settings, Access Keys.',
    },
    {
      id: 'signatureKey', label: 'Midtrans Signature Secret Key', type: 'password', secret: true,
      description: 'In the same place. Leave it empty when Midtrans does not show one: it is then the same as the Server Key.',
    },
    {
      id: 'clientKey', label: 'Midtrans Client Key', type: 'text',
      description: 'In the same place. With it, buyers pay in a window on your own page. Without it, they go to the Midtrans page and back. Visitors can see this key, so never enter the Server Key here.',
    },
  ],
  mail: {
    templates: [
      {
        key: 'order-paid-id', label: 'Order paid (Indonesian)', description: 'To the buyer, when the payment is in.',
        variables: [...facts, ...buyerLinks],
        subject: 'Pembayaran diterima: pesanan {order}',
        body: 'Terima kasih! Pembayaran {total} untuk pesanan **{order}** sudah kami terima.\n\n[Buka pembelianmu]({purchasesLink})\n\nInvoice {invoice} bisa diunduh di [halaman pesanan]({orderLink}).',
      },
      {
        key: 'order-paid-en', label: 'Order paid (English)', description: 'To the buyer, when the payment is in.',
        variables: [...facts, ...buyerLinks],
        subject: 'Payment received: order {order}',
        body: 'Thank you! We received your payment of {total} for order **{order}**.\n\n[Open your purchase]({purchasesLink})\n\nYou can download invoice {invoice} on the [order page]({orderLink}).',
      },
      {
        key: 'new-sale-id', label: 'New sale (Indonesian)', description: 'To the shop, when an order is paid.',
        variables: [...facts, adminLink],
        subject: 'Penjualan baru: {total}',
        body: 'Pesanan **{order}** sudah dibayar: {total}.\n\nInvoice: {invoice}\n\n[Buka admin]({adminLink})',
      },
      {
        key: 'new-sale-en', label: 'New sale (English)', description: 'To the shop, when an order is paid.',
        variables: [...facts, adminLink],
        subject: 'New sale: {total}',
        body: 'Order **{order}** is paid: {total}.\n\nInvoice: {invoice}\n\n[Open the admin]({adminLink})',
      },
      {
        key: 'order-news-id', label: 'News about an order (Indonesian)', description: 'To the buyer, when you mark an order as done and choose to email them.',
        variables: [facts[0]!, buyerLinks[0]!],
        subject: 'Kabar pesanan {order}',
        body: 'Ada kabar baru tentang pesanan **{order}**.\n\n[Lihat pesananmu]({orderLink})',
      },
      {
        key: 'order-news-en', label: 'News about an order (English)', description: 'To the buyer, when you mark an order as done and choose to email them.',
        variables: [facts[0]!, buyerLinks[0]!],
        subject: 'News about order {order}',
        body: 'There is news about order **{order}**.\n\n[See your order]({orderLink})',
      },
    ],
  },
  resources: [
    {
      id: 'config', title: 'Choices', uniqueField: 'key',
      fields: [{ id: 'key', label: 'Key', type: 'text', required: true }, { id: 'value', label: 'Value (JSON)', type: 'longtext' }],
    },
    {
      id: 'logos', title: 'Invoice logos', uniqueField: 'key',
      fields: [{ id: 'key', label: 'Key', type: 'text', required: true }, { id: 'picture', label: 'Picture (JPEG)', type: 'longtext' }],
    },
    {
      id: 'delivery', title: 'Products', uniqueField: 'productId',
      fields: [
        { id: 'productId', label: 'Product', type: 'text', required: true },
        { id: 'type', label: 'Kind of delivery', type: 'text' },
        { id: 'items', label: 'Items (JSON)', type: 'longtext' },
        { id: 'again', label: 'Can be bought again', type: 'boolean' },
        { id: 'parts', label: 'Parts (JSON)', type: 'longtext' },
      ],
    },
    {
      id: 'stock', title: 'Stock', uniqueField: 'productId',
      fields: [
        { id: 'productId', label: 'Product', type: 'text', required: true },
        { id: 'on', label: 'Counted', type: 'boolean' },
        { id: 'count', label: 'Pieces', type: 'number' },
        { id: 'holds', label: 'Held for orders (JSON)', type: 'longtext' },
        { id: 'sold', label: 'Last orders taken off (JSON)', type: 'longtext' },
      ],
    },
    {
      id: 'orders', title: 'Orders', uniqueField: 'ref',
      fields: [
        { id: 'ref', label: 'Order number', type: 'text', required: true },
        { id: 'mode', label: 'Test or live', type: 'text' },
        { id: 'status', label: 'Status', type: 'text' },
        { id: 'memberId', label: 'Member', type: 'text' },
        { id: 'buyerName', label: 'Name', type: 'text' },
        { id: 'buyerEmail', label: 'Email', type: 'text' },
        { id: 'total', label: 'Total', type: 'number' },
        { id: 'placedAt', label: 'Placed', type: 'text' },
        { id: 'paidAt', label: 'Paid', type: 'text' },
        { id: 'invoice', label: 'Invoice', type: 'text' },
        { id: 'lines', label: 'Products (JSON)', type: 'longtext' },
        { id: 'fees', label: 'Fees (JSON)', type: 'longtext' },
        { id: 'answers', label: 'Answers (JSON)', type: 'longtext' },
        { id: 'attempts', label: 'Payment pages (JSON)', type: 'longtext' },
        { id: 'notes', label: 'Notes (JSON)', type: 'longtext' },
        { id: 'stock', label: 'Where the counted pieces are', type: 'text' },
        { id: 'task', label: 'To do', type: 'text' },
        { id: 'news', label: 'News for the buyer', type: 'longtext' },
        { id: 'mail', label: 'Emails (JSON)', type: 'longtext' },
        { id: 'unfinished', label: 'Something is still to be done', type: 'boolean' },
      ],
    },
    {
      id: 'invoices', title: 'Invoices', uniqueField: 'key',
      fields: [
        { id: 'key', label: 'Key', type: 'text', required: true },
        { id: 'series', label: 'Series', type: 'text' },
        { id: 'number', label: 'Number', type: 'text' },
        { id: 'orderRef', label: 'Order', type: 'text' },
        { id: 'document', label: 'Invoice (JSON)', type: 'longtext' },
      ],
    },
  ],
  adminPages: [
    { id: 'store', title: 'Online Store', navLabel: 'Online Store', icon: 'menu-icon.svg', content: { kind: 'app', heading: 'Online Store', entry: 'admin/store.js' } },
  ],
})
