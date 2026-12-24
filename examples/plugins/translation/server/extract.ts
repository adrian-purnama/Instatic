import { BUTTON_INPUT, isTranslatable, normalize, SKIPPED, TEXT_ATTRIBUTES } from '../shared/text'

/** A text, and the whole sentence it is part of when that is more than the text. */
export type PageText = [text: string, sentence?: string]

export interface PageTexts {
  title: string
  lang: string
  texts: PageText[]
  /** Which page of a paginated list this is; '' for the first. */
  variant: string
}

const TOKEN = /<!--[\s\S]*?-->|<[!/]?[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">])*>/g
const ATTRIBUTE = /([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g
/** Elements that are part of a sentence. Any other one ends it. */
const INLINE = /^(a|abbr|b|bdi|cite|code|del|em|i|ins|kbd|mark|q|s|small|span|strong|sub|sup|time|u|var)$/
const VOID_INLINE = /^(br|img|wbr)$/

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…',
  mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•',
  middot: '·', times: '×', deg: '°', euro: '€', pound: '£', yen: '¥', larr: '←', rarr: '→', shy: '\u00ad',
  eacute: 'é', egrave: 'è', agrave: 'à', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ',
  ccedil: 'ç', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß',
}

function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name]! : whole
    const point = dec ? Number(dec) : parseInt(hex, 16)
    return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : whole
  })
}

function readAttributes(tag: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const [, name, double, single, bare] of tag.matchAll(ATTRIBUTE)) {
    found.set(name!.toLowerCase(), decode(double ?? single ?? bare ?? ''))
  }
  return found
}

/** Every text a visitor of this page can read, once each, in page order. */
export function extractTexts(html: string): PageTexts {
  const texts = new Map<string, string | undefined>()
  const variant: string[] = []
  let title = ''
  let lang = ''
  let inBody = false

  // The sentence being read: its text so far, and the texts it is made of.
  let sentence = ''
  let parts: string[] = []
  let inlineDepth = 0
  let hasOwnText = false

  const add = (raw: string, context?: string) => {
    const text = normalize(raw)
    if (isTranslatable(text) && !texts.get(text)) texts.set(text, context)
  }
  const endSentence = () => {
    // Links side by side in a menu are not a sentence: one has text of its own.
    const context = parts.length > 1 && hasOwnText ? normalize(sentence) : undefined
    for (const part of parts) add(part, context)
    sentence = ''
    parts = []
    inlineDepth = 0
    hasOwnText = false
  }
  const read = (raw: string) => {
    if (!inBody || !raw) return
    const text = decode(raw)
    sentence += text
    if (!text.trim()) return
    parts.push(text)
    if (inlineDepth === 0) hasOwnText = true
  }

  let end = 0
  TOKEN.lastIndex = 0
  for (let match = TOKEN.exec(html); match; match = TOKEN.exec(html)) {
    read(html.slice(end, match.index))
    end = TOKEN.lastIndex
    const tag = match[0]
    if (tag.startsWith('<!')) continue
    const closing = tag[1] === '/'
    const name = /^<\/?([a-zA-Z][^\s/>]*)/.exec(tag)![1]!.toLowerCase()

    if (INLINE.test(name)) inlineDepth = Math.max(0, inlineDepth + (closing ? -1 : 1))
    else if (name === 'br') sentence += ' '
    else if (!VOID_INLINE.test(name)) endSentence()
    if (closing) continue

    const attributes = readAttributes(tag)
    if (name === 'html') lang = attributes.get('lang') ?? ''
    if (name === 'body') inBody = true
    if (inBody) {
      for (const attribute of TEXT_ATTRIBUTES) add(attributes.get(attribute) ?? '')
      if (name === 'input' && BUTTON_INPUT.test(attributes.get('type') ?? '')) add(attributes.get('value') ?? '')
      for (const [attribute, value] of attributes) {
        // Shown by the form's script once it is sent.
        if (/^data-instatic-[a-z-]+-message$/.test(attribute)) add(value)
      }
      const loopPage = attributes.get('data-instatic-loop-page')
      if (loopPage && loopPage !== '1') variant.push(`${attributes.get('data-instatic-loop') ?? ''}:${loopPage}`)
    }

    if (SKIPPED.test(name)) {
      const rest = new RegExp(`</${name}\\s*>`, 'gi')
      rest.lastIndex = end
      const close = rest.exec(html)
      if (name === 'title' && !inBody && close) {
        title = normalize(decode(html.slice(end, close.index)))
        add(title)
      }
      end = close ? rest.lastIndex : html.length
      TOKEN.lastIndex = end
    }
  }
  read(html.slice(end))
  endSentence()

  return {
    title,
    lang,
    variant: variant.join(' '),
    texts: [...texts].map(([text, context]) => (context && context !== text ? [text, context] : [text])),
  }
}
