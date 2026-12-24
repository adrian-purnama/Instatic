/** The words buyers read on the site. The owner can reword each; `{noun}` becomes the shop's own word for a product, `{count}` a number. */
export type Language = 'id' | 'en'

const TEXTS = {
  add: ['Button: add to cart', 'Tambah ke keranjang', 'Add to cart'],
  inCart: ['Button: already in the cart', 'Lihat keranjang', 'View cart'],
  owned: ['Button: already bought', 'Sudah dibeli, buka', 'Already yours, open it'],
  unavailable: ['Button: cannot be bought now', 'Belum tersedia', 'Not available yet'],
  soldOut: ['Button: sold out', 'Habis', 'Sold out'],
  left: ['How many are left', 'Sisa {count}', '{count} left'],
  quantity: ['Name of the box for how many', 'Jumlah', 'Quantity'],
  choose: ['Question: nothing picked yet', 'Pilih…', 'Choose…'],
  yes: ['Question: yes', 'Ya', 'Yes'],
  no: ['Question: no', 'Tidak', 'No'],
  added: ['Message: added to the cart', 'Masuk ke keranjang.', 'Added to your cart.'],
  removed: ['Message: removed from the cart', 'Dihapus dari keranjang.', 'Removed from your cart.'],
  opening: ['Message: opening the payment page', 'Membuka halaman pembayaran…', 'Opening the payment page…'],
  notFinished: ['Message: closed the payment window without paying', 'Pembayaran belum selesai. Kamu bisa membayar lagi kapan saja.', 'The payment is not finished. You can pay again any time.'],
  signIn: ['Message: sign in first', 'Masuk dulu untuk membayar.', 'Sign in to pay.'],
  closed: ['Message: the shop takes no payments now', 'Pembayaran sedang ditutup. Coba lagi nanti.', 'Payments are closed right now. Try again later.'],
  empty: ['Message: the cart is empty', 'Keranjangmu masih kosong.', 'Your cart is empty.'],
  priceChanged: ['Message: a price changed', 'Harga berubah. Periksa totalnya, lalu bayar lagi.', 'A price has changed. Check the total, then pay again.'],
  someUnavailable: ['Message: something in the cart cannot be bought', 'Ada {noun} yang tidak bisa dibeli dan sudah kami keluarkan dari keranjang.', 'A {noun} in your cart is not available and was taken out.'],
  notEnough: ['Message: fewer left than in the cart', 'Stoknya berubah. Periksa jumlahnya, lalu bayar lagi.', 'The stock has changed. Check the quantities, then pay again.'],
  answers: ['Message: a question is not answered yet', 'Lengkapi dulu isian yang ditandai.', 'Fill in the marked fields first.'],
  alreadyOwned: ['Message: something in the cart was already bought', 'Ada {noun} yang sudah kamu miliki dan sudah kami keluarkan dari keranjang.', 'You already have a {noun} in your cart. It was taken out.'],
  tooMany: ['Message: too many tries', 'Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.', 'Too many tries. Wait a moment, then try again.'],
  failed: ['Message: something went wrong', 'Ada yang salah. Coba lagi.', 'Something went wrong. Try again.'],
  test: ['Notice: test mode', 'Mode uji: tidak ada uang sungguhan yang berpindah.', 'Test mode: no real money moves.'],
  waiting: ['Order: waiting for payment', 'Menunggu pembayaran', 'Waiting for payment'],
  delivered: ['Order: paid', 'Lunas', 'Paid'],
  expired: ['Order: time to pay has passed', 'Waktu bayar habis', 'Payment time has passed'],
  cancelled: ['Order: cancelled', 'Dibatalkan', 'Cancelled'],
  refunded: ['Order: refunded', 'Dana dikembalikan', 'Refunded'],
  attention: ['Order: being checked by the shop', 'Sedang diperiksa toko', 'Being checked by the shop'],
  preparing: ['Order: you still have something to do', 'Sedang disiapkan', 'Being prepared'],
  done: ['Order: you did it', 'Selesai', 'Done'],
  notFound: ['Message: the order was not found', 'Pesanan ini tidak ditemukan di akunmu.', 'This order was not found in your account.'],
  required: ['Question: note behind one that must be answered', '(wajib)', '(required)'],
  noPurchases: ['Message: nothing bought yet', 'Belum ada pembelian.', 'Nothing bought yet.'],
} satisfies Record<string, [label: string, id: string, en: string]>

export type TextKey = keyof typeof TEXTS
export const DEFAULT_TEXTS: Record<TextKey, readonly [label: string, id: string, en: string]> = TEXTS

const NOUN: Record<Language, string> = { id: 'produk', en: 'product' }

export function buyerTexts(config: { language: Language; noun: string; texts: Partial<Record<TextKey, string>> }): Record<TextKey, string> {
  const noun = config.noun || NOUN[config.language]
  return Object.fromEntries(
    (Object.keys(TEXTS) as TextKey[]).map((key) => {
      const text = config.texts[key] || TEXTS[key][config.language === 'id' ? 1 : 2]
      return [key, text.split('{noun}').join(noun)]
    }),
  ) as Record<TextKey, string>
}
