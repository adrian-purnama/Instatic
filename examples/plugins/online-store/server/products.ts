/** The products: rows of a table the owner chose and gave the plugin, read as visitors see them. */
import type { ServerPluginApi } from '@instatic-cms/plugin-sdk'
import type { StoreConfig } from '../shared/config'

export interface Product {
  id: string
  slug: string
  title: string
  /** Whole rupiah, above zero. */
  price: number
  /** The product's own page on the site. */
  path: string
}

export type CatalogProblem = 'no_table' | 'title_missing' | 'price_missing' | 'price_not_number' | 'for_sale_missing' | 'for_sale_not_yes_no'

export interface Catalog {
  tableSlug: string
  tableName: string
  /** The product with this address, or null when it cannot be sold: not published, not for sale, no valid price. */
  bySlug: (slug: string) => Promise<Product | null>
  /** Every published product, also the ones that cannot be sold, with the reason. */
  list: () => Promise<{ id: string; slug: string; title: string; path: string; product: Product | null }[]>
}

type ContentApi = ServerPluginApi['cms']['content']

/**
 * The owner's table, checked before anything is sold from it. When a column
 * was removed or changed its kind, the answer is a problem, so the shop
 * closes instead of guessing a price.
 */
export async function openCatalog(content: ContentApi, config: StoreConfig['products']): Promise<{ catalog: Catalog } | { problem: CatalogProblem }> {
  const granted = await content.tables.list()
  // A renamed table keeps its grant: when it is the only one, it is still the one the owner meant.
  const summary = granted.find((table) => table.slug === config.table) ?? (config.table && granted.length === 1 ? granted[0] : undefined)
  const table = summary && (await content.tables.get(summary.slug))
  if (!table) return { problem: 'no_table' }
  const kind = (id: string) => table.fields.find((field) => field.id === id)?.type
  if (kind(config.title) !== 'text') return { problem: 'title_missing' }
  if (!kind(config.price)) return { problem: 'price_missing' }
  if (kind(config.price) !== 'number') return { problem: 'price_not_number' }
  if (config.forSale && !kind(config.forSale)) return { problem: 'for_sale_missing' }
  if (config.forSale && kind(config.forSale) !== 'boolean') return { problem: 'for_sale_not_yes_no' }

  const rows = content.table(table.slug)
  const base = table.routeBase.replace(/\/+$/, '')

  /** The published version: an edited price that is not published yet is never charged. */
  async function published(entry: { id: string; status: string }) {
    if (entry.status !== 'published') return null
    const snapshot = await content.getPublishedSnapshot(entry.id)
    if (!snapshot) return null
    const title = String(snapshot.cells[config.title] ?? '').trim().slice(0, 200)
    const price = snapshot.cells[config.price]
    const path = `${base}/${encodeURIComponent(snapshot.slug)}`
    const sellable = title !== '' && typeof price === 'number' && Number.isInteger(price) && price > 0 && price < 1e12 &&
      (!config.forSale || snapshot.cells[config.forSale] === true)
    const product = sellable ? { id: entry.id, slug: snapshot.slug, title, price, path } : null
    return { id: entry.id, slug: snapshot.slug, title: title || snapshot.slug, path, product }
  }

  return {
    catalog: {
      tableSlug: table.slug,
      tableName: table.name,
      async bySlug(slug) {
        const entry = await rows.getBySlug(slug)
        const row = entry && (await published(entry))
        // The draft may already carry another address than the page visitors came from.
        return row && row.slug === slug ? row.product : null
      },
      async list() {
        const entries: { id: string; status: string }[] = []
        for (;;) {
          const page = await rows.list({ status: 'published', limit: 500, offset: entries.length })
          entries.push(...page.entries)
          if (page.entries.length === 0 || entries.length >= page.totalCount) break
        }
        const all = await Promise.all(entries.map(published))
        return all.filter((row) => row !== null)
      },
    },
  }
}
