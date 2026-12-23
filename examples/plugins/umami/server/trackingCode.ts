import { isUmamiHost } from '../hosts'

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const SCRIPT_URL = /^https:\/\/([a-z0-9.-]+)(\/[A-Za-z0-9._/-]+)$/

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  return match ? (match[1] ?? match[2] ?? '').trim() : null
}

/**
 * A clean Umami tag built from a pasted tracking or recorder code, or the reason it was refused.
 * Only the script address and the website id are taken over; the pasted text
 * itself never reaches a page.
 */
export function readTrackingCode(pasted: string): { tag: string } | { problem: string } {
  const opening = /<script\b[^>]*>/i.exec(pasted)?.[0]
  if (!opening) return { problem: 'It has no <script> tag.' }
  const src = attribute(opening, 'src')
  const url = src ? SCRIPT_URL.exec(src) : null
  if (!url) return { problem: 'The script address must start with https://.' }
  if (!isUmamiHost(url[1]!)) return { problem: `${url[1]} is not a Umami server this plugin allows.` }
  const websiteId = attribute(opening, 'data-website-id')
  if (!websiteId || !UUID.test(websiteId)) return { problem: 'It has no valid data-website-id.' }
  return { tag: `<script defer src="${src}" data-website-id="${websiteId}"></script>` }
}

/**
 * The tags for a page, and why a pasted code was left out. The recorder waits
 * for the tracking script, so without that one it is left out too.
 */
export function readCodes(tracking: string, recorder: string): { tags: string; problems: string[] } {
  const tags: string[] = []
  const problems: string[] = []
  for (const [label, pasted] of [['Tracking', tracking], ['Recorder', recorder]] as const) {
    if (!pasted.trim()) continue
    const code = readTrackingCode(pasted)
    if ('problem' in code) problems.push(`${label} code not used. ${code.problem}`)
    else if (label === 'Recorder' && tags.length === 0) problems.push('Recorder code not used. It needs the tracking code too.')
    else tags.push(code.tag)
  }
  return { tags: tags.join(''), problems }
}
