import type { ReactNode } from 'react'
import type { CmsPublicSite } from '@core/persistence/auth'
import panelStyles from '../AdminEntry.module.css'
import styles from './PreAuthPanel.module.css'
import { BRAND } from '@admin/brand'

interface PreAuthPanelProps {
  publicSite: CmsPublicSite
  title: string
  children: ReactNode
}

/**
 * The centred panel every signed-out admin screen sits in: brand row, title,
 * then the screen's own form.
 *
 * Brand row: when the install has picked a favicon, it replaces the default
 * icon and the site name replaces the brand name. When neither is set, the Fedier brand mark and
 * name from `@admin/brand` show.
 */
export function PreAuthPanel({ publicSite, title, children }: PreAuthPanelProps) {
  return (
    <main className={panelStyles.page}>
      <section className={panelStyles.panel} aria-labelledby="admin-entry-title">
        <div className={styles.brandRow}>
          {publicSite.faviconUrl ? (
            <img
              className={styles.brandFavicon}
              src={publicSite.faviconUrl}
              alt=""
              aria-hidden="true"
              draggable={false}
            />
          ) : (
            <img
              className={styles.brandFavicon}
              src={BRAND.markUrl}
              alt=""
              aria-hidden="true"
              draggable={false}
            />
          )}
          <span>{publicSite.name ?? BRAND.name}</span>
        </div>

        <h1 id="admin-entry-title" className={panelStyles.title}>{title}</h1>

        {children}
      </section>
    </main>
  )
}
