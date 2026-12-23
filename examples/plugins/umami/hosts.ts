/**
 * The Umami servers this plugin works with. A site cannot add one in the
 * settings: hosts are fixed in the ZIP, so they are reviewed before install.
 * `*.` stands for any subdomain, which is all a page's policy can express;
 * `isUmamiHost` below is narrower. For another Umami server, add its host to
 * the first list and to `isUmamiHost`, and build again.
 */
export const UMAMI_SCRIPT_HOSTS = ['cloud.umami.is', '*.oursolution.id']

/** Where Umami Cloud's script sends visits. Other servers receive them themselves. */
export const UMAMI_COLLECT_HOSTS = ['gateway.umami.is']

/** Umami servers hosted by us: umami-<customer>.oursolution.id. */
const HOSTED_UMAMI = /^umami-[a-z0-9-]+\.oursolution\.id$/

/** Whether a pasted code may load its script from this host. */
export function isUmamiHost(host: string): boolean {
  return host === 'cloud.umami.is' || HOSTED_UMAMI.test(host)
}
