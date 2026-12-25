import { definePlugin, permissions } from '@instatic-cms/plugin-sdk'
import { BOOKING_CSS } from './shared/markup'

const facts = [
  { name: 'booking', label: 'Booking number', sample: 'BK-7F2M9QX4' },
  { name: 'place', label: 'Place', sample: 'Table 4' },
  { name: 'when', label: 'Day and time', sample: '25 December 2026, 19:00 - 21:00' },
  { name: 'total', label: 'Price', sample: 'Rp150.000' },
]
const bookingLink = { name: 'bookingLink', label: 'Link to the booking', sample: 'https://example.com/my-booking?booking=BK-7F2M9QX4', kind: 'link' as const }
const adminLink = { name: 'adminLink', label: 'Link to the admin', sample: 'https://example.com/admin', kind: 'link' as const }

/** One email in both languages, each as [subject, first line]. */
function email(key: string, label: string, description: string, words: { id: [string, string]; en: [string, string] }, toOwner = false) {
  return (['id', 'en'] as const).map((language) => {
    const [subject, line] = words[language]
    const button = toOwner ? (language === 'id' ? '[Buka admin]({adminLink})' : '[Open the admin]({adminLink})') : language === 'id' ? '[Lihat pesananmu]({bookingLink})' : '[See your booking]({bookingLink})'
    return {
      key: `${key}-${language}`, label: `${label} (${language === 'id' ? 'Indonesian' : 'English'})`, description,
      variables: [...facts, toOwner ? adminLink : bookingLink], subject, body: `${line}\n\n**{place}**\n\n{when}\n\n${button}`,
    }
  })
}

export default definePlugin({
  id: 'oursolution.booking',
  name: 'OurSolution Booking',
  version: '1.0.1',
  description: 'Visitors book your tables, rooms or courts on a map of your place, by time or by night. A down payment goes through your own Midtrans account. Rupiah only.',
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
    permissions.visitorsIp,
    permissions.networkOutbound,
    permissions.frontendAssets,
  ],
  networkAllowedHosts: ['app.midtrans.com', 'api.midtrans.com', 'app.sandbox.midtrans.com', 'api.sandbox.midtrans.com'],
  memberDataExport: true,
  frontend: {
    assets: [
      // A module has names of its own. As a plain script it shares them with the
      // other plugins on the page, and Online Store's `ask` would replace ours.
      { kind: 'script', src: 'frontend/booking.js', placement: 'head-end', strategy: 'module' },
      { kind: 'style-inline', placement: 'head', content: BOOKING_CSS },
    ],
    // Midtrans' payment window: its script, and the frame that script opens.
    origins: { scripts: ['app.midtrans.com', 'app.sandbox.midtrans.com'], frames: ['app.midtrans.com', 'app.sandbox.midtrans.com'] },
  },
  settings: [
    {
      id: 'mode', label: 'Payments', type: 'select', default: 'test',
      options: [{ value: 'test', label: 'Test: no real money' }, { value: 'live', label: 'Live: real payments' }],
      description: 'Each has its own keys.',
    },
    { id: 'serverKey', label: 'Midtrans Server Key', type: 'password', secret: true, description: 'Only needed for places with a payment.' },
    { id: 'signatureKey', label: 'Midtrans Signature Secret Key', type: 'password', secret: true, description: 'Leave it empty when Midtrans does not show one.' },
    { id: 'clientKey', label: 'Midtrans Client Key', type: 'text', description: 'Optional: pay in a window on your own page. Visitors can see this key.' },
  ],
  setupSteps: [
    { title: 'Do you take payments?', text: 'Without a down payment you need no keys at all. Close this window and open Booking in the menu.' },
    { title: 'Open your Midtrans dashboard', text: 'Pick Sandbox for test payments or Production for real ones, at the top left.', link: { label: 'Open Midtrans', url: 'https://dashboard.midtrans.com' } },
    { title: 'Copy the keys', text: 'They are under Settings, Access Keys. The Online Store plugin can use the same keys.' },
    { title: 'Paste them here and save', text: 'Choose the same mode here: Test with Sandbox keys, Live with Production keys.' },
  ],
  mail: {
    templates: [
      ...email('confirmed', 'Booking confirmed', 'To the visitor, when the booking is certain.', {
        id: ['Pesanan {booking} dikonfirmasi', 'Terima kasih! Tempatmu sudah kami siapkan.'], en: ['Booking {booking} is confirmed', 'Thank you! Your place is reserved.'],
      }),
      ...email('asked', 'Request received', 'To the visitor, when you still have to say yes.', {
        id: ['Permintaan {booking} kami terima', 'Terima kasih! Kami periksa dulu, lalu kamu dapat email lagi.'], en: ['We received request {booking}', 'Thank you! We will check it and email you again.'],
      }),
      ...email('declined', 'Request declined', 'To the visitor, when you said no or did not answer in time.', {
        id: ['Pesanan {booking} tidak bisa kami terima', 'Maaf, permintaanmu tidak bisa kami terima.'], en: ['We cannot accept booking {booking}', 'Sorry, we cannot accept your request.'],
      }),
      ...email('cancelled', 'Booking cancelled by you', 'To the visitor, when you cancel their booking.', {
        id: ['Pesanan {booking} dibatalkan', 'Maaf, pesananmu kami batalkan.'], en: ['Booking {booking} is cancelled', 'Sorry, we had to cancel your booking.'],
      }),
      ...email('reminder', 'Reminder', 'To the visitor, some hours before the start.', {
        id: ['Sampai jumpa: {when}', 'Kami tunggu kedatanganmu!'], en: ['See you soon: {when}', 'We look forward to your visit!'],
      }),
      ...email('new-booking', 'New booking', 'To you, for every new booking or request.', {
        id: ['Pesanan baru: {place}, {when}', 'Ada pesanan baru, nomor **{booking}**.'], en: ['New booking: {place}, {when}', 'There is a new booking, number **{booking}**.'],
      }, true),
      ...email('visitor-cancelled', 'Cancelled by the visitor', 'To you, when a visitor cancels.', {
        id: ['Dibatalkan pengunjung: {place}, {when}', 'Pengunjung membatalkan pesanan **{booking}**.'], en: ['Cancelled by the visitor: {place}, {when}', 'The visitor cancelled booking **{booking}**.'],
      }, true),
    ],
  },
  resources: [
    {
      id: 'config', title: 'Choices', uniqueField: 'key',
      fields: [{ id: 'key', label: 'Key', type: 'text', required: true }, { id: 'value', label: 'Value (JSON)', type: 'longtext' }],
    },
    {
      id: 'slots', title: 'Taken times', uniqueField: 'placeId',
      fields: [{ id: 'placeId', label: 'Place', type: 'text', required: true }, { id: 'blocks', label: 'Times (JSON)', type: 'longtext' }],
    },
    {
      id: 'bookings', title: 'Bookings', uniqueField: 'ref',
      fields: [
        { id: 'ref', label: 'Booking number', type: 'text', required: true },
        { id: 'key', label: 'Key of its page', type: 'text' },
        { id: 'mode', label: 'Test or live', type: 'text' },
        { id: 'status', label: 'Status', type: 'text' },
        { id: 'source', label: 'Booked by', type: 'text' },
        { id: 'placeId', label: 'Place id', type: 'text' },
        { id: 'place', label: 'Place', type: 'text' },
        { id: 'area', label: 'Area', type: 'text' },
        { id: 'by', label: 'By time or by night', type: 'text' },
        { id: 'startAt', label: 'Start (minutes since 1970)', type: 'number' },
        { id: 'endAt', label: 'End (minutes since 1970)', type: 'number' },
        { id: 'gap', label: 'Kept free after (minutes)', type: 'number' },
        { id: 'people', label: 'People', type: 'number' },
        { id: 'memberId', label: 'Member', type: 'text' },
        { id: 'name', label: 'Name', type: 'text' },
        { id: 'email', label: 'Email', type: 'text' },
        { id: 'phone', label: 'Phone', type: 'text' },
        { id: 'note', label: 'Note', type: 'longtext' },
        { id: 'total', label: 'Price', type: 'number' },
        { id: 'due', label: 'Paid when booking', type: 'number' },
        { id: 'hourly', label: 'Price of an extra hour', type: 'number' },
        { id: 'payment', label: 'Payment (JSON)', type: 'longtext' },
        { id: 'placedAt', label: 'Booked on', type: 'text' },
        { id: 'visit', label: 'Visit', type: 'text' },
        { id: 'startedAt', label: 'Visit started', type: 'text' },
        { id: 'endedAt', label: 'Visit ended', type: 'text' },
        { id: 'slot', label: 'Has its place', type: 'text' },
        { id: 'message', label: 'Message to the visitor', type: 'longtext' },
        { id: 'notes', label: 'Notes (JSON)', type: 'longtext' },
        { id: 'mail', label: 'Emails (JSON)', type: 'longtext' },
        { id: 'unfinished', label: 'Something is still to be done', type: 'boolean' },
      ],
    },
  ],
  adminPages: [
    { id: 'booking', title: 'Booking', navLabel: 'Booking', icon: 'menu-icon.svg', content: { kind: 'app', heading: 'Booking', entry: 'admin/booking.js' } },
  ],
})
