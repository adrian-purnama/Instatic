/**
 * Fedier fork: the name, mark and links the admin shows in place of
 * Instatic's own. Every rebranded spot reads from here, so an upstream
 * merge touches as little as possible. Instatic's MIT LICENSE stays as is.
 */
export const BRAND = {
  name: 'Our Solution',
  /** Served from public/, so it works before sign-in. */
  markUrl: '/brand-mark.png',
  helpUrl: 'https://oursolution.id/support',
  supportUrl: 'https://oursolution.id/support',
} as const
