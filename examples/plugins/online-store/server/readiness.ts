/** What still stands between the owner and the first sale, in the words of the setup list. */
import type { StoreConfig } from '../shared/config'
import type { MidtransKeys } from './midtrans'
import type { CatalogProblem } from './products'

export interface Check {
  id: string
  ok: boolean
  /** The shop stays closed until this is right. */
  needed: boolean
  text: string
  /** The part of the screen where it is put right. */
  where: 'settings' | 'products' | 'keys' | 'site' | 'publish'
}

const CATALOG: Record<CatalogProblem, string> = {
  no_table: 'Choose the table that holds your products, and allow the store to read it.',
  title_missing: 'The column with the product name is not chosen, or it is gone from the table.',
  price_missing: 'The column with the price is not chosen, or it is gone from the table.',
  price_not_number: 'The price column does not hold numbers.',
  for_sale_missing: 'The for-sale column is gone from the table.',
  for_sale_not_yes_no: 'The for-sale column is not a yes/no column.',
}

/** What closes the shop. Asked at every checkout, so it looks at nothing slow. */
export function shopChecks(config: StoreConfig, keys: MidtransKeys, catalogProblem: CatalogProblem | null, site: string | null): Check[] {
  const { login, checkout, order, purchases } = config.pages
  const wrongKey = keys.mode === 'live' && keys.serverKey.startsWith('SB-')
  return [
    { id: 'products', needed: true, where: 'settings', ok: !catalogProblem, text: catalogProblem ? CATALOG[catalogProblem] : 'Your product table is connected.' },
    {
      id: 'keys', needed: true, where: 'keys', ok: keys.serverKey !== '' && !wrongKey,
      text: wrongKey ? 'Real payments are on, but this is a Midtrans test key.' : keys.serverKey ? 'Your Midtrans key is saved.' : 'Enter your Midtrans Server Key.',
    },
    {
      id: 'pages', needed: true, where: 'settings', ok: Boolean(login && checkout && order && purchases),
      text: 'Choose the pages for signing in, checkout, one order and purchases.',
    },
    { id: 'seller', needed: true, where: 'settings', ok: config.seller.name !== '', text: 'Enter the shop name for the invoice.' },
    { id: 'address', needed: true, where: 'site', ok: site !== null, text: 'The website needs its public address, so Midtrans and emails can link back.' },
  ]
}
