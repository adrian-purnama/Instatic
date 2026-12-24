/** Also asked for, so the texts of the site's 404 page are listed. */
const NOT_FOUND = '/404'
const MAX_PAGES = 500
const AT_ONCE = 4
const NOT_PAGES = /^\/(admin|_instatic|uploads)(\/|$)|\.[a-z0-9]{2,5}$/i

let checked = false
/** Whether the site was checked since the admin was opened. */
export const isChecked = () => checked

/**
 * Open every page of the public site as a visitor would, following its links.
 * A page that was not finished yet is rendered by this, which lists its texts.
 * Returns the known pages that no longer exist.
 */
export async function checkSite(known: string[]): Promise<string[]> {
  checked = true
  const queue = [...new Set(['/', NOT_FOUND, ...known])]
  const found = new Set(queue)
  const gone: string[] = []

  async function open(path: string) {
    const response = await fetch(path, { credentials: 'omit', cache: 'no-store' })
    if (response.status === 404 && path !== NOT_FOUND && known.includes(path)) gone.push(path)
    if (!response.headers.get('content-type')?.startsWith('text/html')) return
    const html = new DOMParser().parseFromString(await response.text(), 'text/html')
    for (const link of html.querySelectorAll('a[href]')) {
      let url: URL
      try {
        url = new URL(link.getAttribute('href')!, new URL(path, location.origin))
      } catch {
        continue
      }
      const next = url.pathname.replace(/(.)\/+$/, '$1')
      if (url.origin !== location.origin || NOT_PAGES.test(next) || found.has(next) || found.size >= MAX_PAGES) continue
      found.add(next)
      queue.push(next)
    }
  }

  async function work() {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      // One page that fails is not a reason to stop; it counts as still there.
      await open(path).catch(() => undefined)
    }
  }
  while (queue.length > 0) await Promise.all(Array.from({ length: AT_ONCE }, work))
  return gone
}
