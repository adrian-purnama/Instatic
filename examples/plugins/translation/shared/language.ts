export const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/

/** The main language of a country. Only used when the browser's languages are not offered. */
const COUNTRIES: Record<string, string> = {
  ar: 'AE BH DZ EG IQ JO KW LB LY MA OM PS QA SA SD SY TN YE', bn: 'BD', cs: 'CZ', da: 'DK',
  de: 'DE AT CH LI', el: 'GR CY', en: 'US GB AU CA IE NZ SG ZA NG KE GH PH IN',
  es: 'ES AR BO CL CO CR CU DO EC GT HN MX NI PA PE PR PY SV UY VE', fa: 'IR', fi: 'FI', fil: 'PH',
  fr: 'FR BE CH LU MC SN CI CM', he: 'IL', hi: 'IN', hu: 'HU', id: 'ID', it: 'IT CH', ja: 'JP', km: 'KH',
  ko: 'KR', lo: 'LA', ms: 'MY BN', my: 'MM', nl: 'NL BE SR', no: 'NO', pl: 'PL', pt: 'PT BR AO MZ', ro: 'RO MD',
  ru: 'RU BY', sv: 'SE', ta: 'LK', th: 'TH', tr: 'TR', uk: 'UA', ur: 'PK', vi: 'VN', zh: 'CN TW HK MO',
}

const primary = (code: string) => code.toLowerCase().split('-')[0]!

function offeredFor(wanted: string, offered: readonly string[]): string | undefined {
  return (
    offered.find((code) => code.toLowerCase() === wanted.toLowerCase()) ??
    offered.find((code) => primary(code) === primary(wanted))
  )
}

/**
 * The language for a visitor: what they chose before, then their browser's
 * languages in order, then their country's, else the base. `offered` includes
 * the base language.
 */
export function pickLanguage(
  offered: readonly string[],
  base: string,
  visitor: { chosen?: string | null; browser: readonly string[]; country?: string | null },
): string {
  const chosen = visitor.chosen?.toLowerCase()
  const earlier = chosen && offered.find((code) => code.toLowerCase() === chosen)
  if (earlier) return earlier
  for (const wanted of visitor.browser) {
    const match = wanted && offeredFor(wanted, offered)
    if (match) return match
  }
  const country = visitor.country?.toUpperCase()
  if (country) {
    const local = [base, ...offered].find((code) => COUNTRIES[primary(code)]?.split(' ').includes(country))
    if (local) return local
  }
  return base
}
