import type { CSSProperties } from 'react'
import { PackageSolidIcon } from 'pixel-art-icons/icons/package-solid'
import styles from './PluginNavIcon.module.css'

/**
 * The icon of a plugin's admin page: the plugin's own SVG when it ships one,
 * else the generic package. The SVG is only a mask, so it takes the menu's text
 * colour in every state and theme, and nothing inside the file can run.
 */
export function PluginNavIcon({ url, size }: { url?: string; size: number }) {
  if (!url) return <PackageSolidIcon size={size} aria-hidden="true" />
  return (
    <span
      className={styles.icon}
      data-plugin-nav-icon=""
      aria-hidden="true"
      style={{ '--plugin-nav-icon': `url("${url}")`, '--plugin-nav-icon-size': `${size}px` } as CSSProperties}
    />
  )
}
