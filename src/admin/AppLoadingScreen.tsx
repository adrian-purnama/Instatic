import styles from './AppLoadingScreen.module.css'
import { BRAND } from '@admin/brand'

export function AppLoadingScreen() {
  return (
    <div
      className={styles.screen}
      role="status"
      aria-busy="true"
      aria-label={`Loading ${BRAND.name}`}
    >
      <BanterLoader />
    </div>
  )
}

function BanterLoader() {
  return (
    <div
      className={styles.banterLoader}
      data-loader-spinner="true"
      aria-hidden="true"
    >
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
      <div className={styles.banterBox} />
    </div>
  )
}
