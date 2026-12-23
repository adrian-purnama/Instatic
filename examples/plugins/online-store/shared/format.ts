/** Rupiah and Jakarta time, by hand: the plugin sandbox has no `Intl`. */
import type { Language } from './texts'

/** Rp1.250.000 */
export function rupiah(amount: number): string {
  return `${amount < 0 ? '-' : ''}Rp${String(Math.abs(Math.round(amount))).replace(/\B(?=(\d{3})+$)/g, '.')}`
}

const MONTHS: Record<Language, string[]> = {
  id: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
}

/** The same moment with its UTC parts reading as Jakarta time, which has no summer time. */
const jakarta = (at: string) => new Date(Date.parse(at) + 7 * 3_600_000)

export const jakartaYear = (at: string) => jakarta(at).getUTCFullYear()

export function longDate(at: string, language: Language): string {
  const date = jakarta(at)
  return `${date.getUTCDate()} ${MONTHS[language][date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

const WAYS: Record<string, Record<Language, string>> = {
  qris: { id: 'QRIS', en: 'QRIS' },
  gopay: { id: 'GoPay', en: 'GoPay' },
  shopeepay: { id: 'ShopeePay', en: 'ShopeePay' },
  bank_transfer: { id: 'transfer bank', en: 'bank transfer' },
  echannel: { id: 'Mandiri Bill', en: 'Mandiri Bill' },
  credit_card: { id: 'kartu', en: 'card' },
  cstore: { id: 'gerai retail', en: 'store counter' },
}
/** The way to pay as people call it. One that is not in the list keeps Midtrans' own name. */
export const paidBy = (method: string, language: Language) => (Object.hasOwn(WAYS, method) ? WAYS[method]![language] : method.replace(/_/g, ' '))
