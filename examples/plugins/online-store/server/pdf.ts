/**
 * An invoice as a PDF, written by hand: the sandbox has no PDF library and
 * one page of text, lines and a picture needs none. The two fonts are part of
 * every PDF reader, so nothing is embedded; their letters are the Western
 * European ones (WinAnsi), and any other letter is printed as `?`.
 */
import { longDate, paidBy, rupiah } from '../shared/format'
import type { Language } from '../shared/texts'
import type { Invoice } from './invoice'

export interface Logo {
  width: number
  height: number
  /** JPEG, RGB. */
  jpeg: Uint8Array
}

const WORDS: Record<Language, Record<'title' | 'number' | 'date' | 'order' | 'from' | 'to' | 'item' | 'price' | 'total' | 'paidWith' | 'paid' | 'refunded' | 'test' | 'page', string>> = {
  id: {
    title: 'INVOICE', number: 'Nomor', date: 'Tanggal', order: 'Pesanan', from: 'Dari', to: 'Untuk', item: 'Rincian', price: 'Harga', total: 'Total',
    paidWith: 'Dibayar dengan', paid: 'LUNAS', refunded: 'DANA DIKEMBALIKAN', test: 'CONTOH - PEMBAYARAN UJI, BUKAN BUKTI BAYAR', page: 'Halaman',
  },
  en: {
    title: 'INVOICE', number: 'Number', date: 'Date', order: 'Order', from: 'From', to: 'To', item: 'Item', price: 'Price', total: 'Total',
    paidWith: 'Paid with', paid: 'PAID', refunded: 'REFUNDED', test: 'SAMPLE - TEST PAYMENT, NOT A PROOF OF PAYMENT', page: 'Page',
  },
}

// Widths of the characters 32 to 126, in thousandths of the font size (Adobe's Helvetica metrics).
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
]
/** Characters of WinAnsi outside Latin-1. */
const EXTRA: Record<string, number> = {
  '€': 128, '‚': 130, '„': 132, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153, 'Š': 138, 'š': 154, 'Ž': 142, 'ž': 158, 'Œ': 140, 'œ': 156,
}

/** The text's bytes in the PDF's own character set. */
function encode(text: string): number[] {
  return Array.from(text.normalize('NFC'), (char) => {
    const code = char.codePointAt(0)!
    if (code === 160 || code === 9 || code === 10) return 32
    if ((code >= 32 && code < 127) || (code > 160 && code < 256)) return code
    return EXTRA[char] ?? 63
  })
}

function widthOf(text: string, size: number, bold = false): number {
  const widths = bold ? BOLD : REGULAR
  // An accented letter is as wide as its plain one; the few others are close to a digit.
  return (encode(text).reduce((sum, code) => {
    const base = code < 127 ? code : String.fromCharCode(code).normalize('NFD').charCodeAt(0)
    return sum + (widths[base - 32] ?? 556)
  }, 0) * size) / 1000
}

/** Breaks a text into lines that fit, and a word that is wider than a line in pieces. */
export function wrap(text: string, size: number, width: number, bold = false): string[] {
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word
      if (widthOf(longer, size, bold) <= width) {
        line = longer
        continue
      }
      if (line) lines.push(line)
      line = ''
      for (const char of word) {
        if (line && widthOf(line + char, size, bold) > width) {
          lines.push(line)
          line = ''
        }
        line += char
      }
    }
    lines.push(line)
  }
  return lines
}

const PAGE = { width: 595, height: 842 }
const LEFT = 50
const RIGHT = PAGE.width - 50
const BOTTOM = 70

export function invoicePdf(invoice: Invoice, options: { logo?: Logo | null; refunded?: boolean } = {}): Uint8Array {
  const words = WORDS[invoice.language]
  const { logo } = options
  const pages: string[] = []
  let ops: string[] = []
  let y = 0

  const n = (value: number) => String(Math.round(value * 100) / 100)
  // Text goes in as hex, so no character of a title can end the string and become an instruction.
  const hex = (text: string) => encode(text).map((byte) => byte.toString(16).padStart(2, '0')).join('')
  function write(text: string, x: number, at: number, size: number, style: { bold?: boolean; grey?: number; right?: boolean } = {}) {
    const from = style.right ? x - widthOf(text, size, style.bold) : x
    ops.push(`BT ${n(style.grey ?? 0.1)} g /${style.bold ? 'B' : 'R'} ${size} Tf ${n(from)} ${n(at)} Td <${hex(text)}> Tj ET`)
  }
  const line = (at: number, grey = 0.8) => ops.push(`${n(grey)} G 0.7 w ${LEFT} ${n(at)} m ${RIGHT} ${n(at)} l S`)

  function startPage() {
    if (ops.length > 0) pages.push(ops.join('\n'))
    ops = []
    y = PAGE.height - 60
  }
  function itemHeads() {
    write(words.item, LEFT, y, 9, { bold: true, grey: 0.4 })
    write(words.price, RIGHT, y, 9, { bold: true, grey: 0.4, right: true })
    y -= 8
    line(y)
    y -= 18
  }

  startPage()
  // The shop on the left, what this paper is on the right.
  let left = y
  if (logo) {
    const scale = Math.min(150 / logo.width, 48 / logo.height)
    const [width, height] = [logo.width * scale, logo.height * scale]
    ops.push(`q ${n(width)} 0 0 ${n(height)} ${LEFT} ${n(y - height + 14)} cm /L Do Q`)
    left = y - height
  }
  write(words.title, RIGHT, y - 6, 22, { bold: true, right: true })
  const facts: [string, string][] = [
    [words.number, invoice.number],
    [words.date, longDate(invoice.issuedAt, invoice.language)],
    [words.order, invoice.orderRef],
  ]
  let right = y - 30
  for (const [name, value] of facts) {
    write(value, RIGHT, right, 10, { right: true })
    write(name, RIGHT - widthOf(value, 10) - 8, right, 10, { grey: 0.45, right: true })
    right -= 15
  }
  y = Math.min(left, right) - 22

  // From and to, side by side.
  const column = (RIGHT - LEFT - 30) / 2
  const parties = [
    { x: LEFT, head: words.from, name: invoice.seller.name, rest: [invoice.seller.address, invoice.seller.contact] },
    { x: LEFT + column + 30, head: words.to, name: invoice.buyer.name || invoice.buyer.email, rest: invoice.buyer.name ? [invoice.buyer.email] : [] },
  ]
  const ends = parties.map(({ x, head, name, rest }) => {
    let at = y
    write(head, x, at, 9, { bold: true, grey: 0.4 })
    at -= 15
    for (const part of wrap(name, 11, column, true)) {
      write(part, x, at, 11, { bold: true })
      at -= 14
    }
    for (const part of rest.filter(Boolean).flatMap((text) => wrap(text, 10, column))) {
      write(part, x, at, 10, { grey: 0.25 })
      at -= 13
    }
    return at
  })
  y = Math.min(...ends) - 24

  itemHeads()
  for (const item of invoice.lines) {
    const pieces = item.quantity ?? 1
    const parts = [...wrap(item.title, 10.5, RIGHT - LEFT - 120), ...(pieces > 1 ? [`${pieces} x ${rupiah(item.price)}`] : [])]
    if (y - parts.length * 14 < BOTTOM) {
      startPage()
      itemHeads()
    }
    write(rupiah(item.price * pieces), RIGHT, y, 10.5, { right: true })
    for (const part of parts) {
      write(part, LEFT, y, 10.5)
      y -= 14
    }
    y -= 4
    line(y, 0.9)
    y -= 16
  }

  const footer = invoice.seller.footer ? wrap(invoice.seller.footer, 9, RIGHT - LEFT) : []
  if (y - 70 - footer.length * 12 < BOTTOM) startPage()
  y -= 4
  write(words.total, RIGHT - 130, y, 12, { bold: true, right: true })
  write(rupiah(invoice.total), RIGHT, y, 14, { bold: true, right: true })
  y -= 26
  write(options.refunded ? words.refunded : words.paid, LEFT, y + 26, 14, { bold: true, grey: 0.35 })
  if (invoice.method) {
    write(`${words.paidWith} ${paidBy(invoice.method, invoice.language)}`, RIGHT, y, 9, { grey: 0.45, right: true })
  }
  y -= 26
  for (const part of footer) {
    write(part, LEFT, y, 9, { grey: 0.4 })
    y -= 12
  }
  pages.push(ops.join('\n'))

  const stamped = pages.map((content, index) => {
    ops = [content]
    if (invoice.mode === 'test') write(words.test, LEFT, 30, 9, { bold: true, grey: 0.35 })
    if (pages.length > 1) write(`${words.page} ${index + 1}/${pages.length}`, RIGHT, 30, 9, { grey: 0.45, right: true })
    return ops.join('\n')
  })
  return assemble(stamped, logo ?? null, invoice)
}

/** The file around the pages: numbered objects, then the table that says where each starts. */
function assemble(pages: string[], logo: Logo | null, invoice: Invoice): Uint8Array {
  const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))
  const chunks: Uint8Array[] = []
  const starts: number[] = []
  let size = 0
  const put = (chunk: Uint8Array) => {
    chunks.push(chunk)
    size += chunk.length
  }
  const object = (dictionary: string, stream?: Uint8Array) => {
    starts.push(size)
    put(ascii(`${starts.length} 0 obj\n${dictionary}\n`))
    if (stream) {
      put(ascii('stream\n'))
      put(stream)
      put(ascii('\nendstream\n'))
    }
    put(ascii('endobj\n'))
  }
  // A PDF text in UTF-16, for the name in the reader's title bar.
  const title = `FEFF${Array.from({ length: invoice.number.length }, (_, i) => invoice.number.charCodeAt(i).toString(16).padStart(4, '0')).join('')}`

  put(Uint8Array.from([...ascii('%PDF-1.4\n%'), 226, 227, 207, 211, 10]))
  const first = logo ? 7 : 6
  object('<< /Type /Catalog /Pages 2 0 R >>')
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + i * 2} 0 R`).join(' ')}] >>`)
  object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  object(`<< /Title <${title}> >>`)
  if (logo) {
    object(
      `<< /Type /XObject /Subtype /Image /Width ${logo.width} /Height ${logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.jpeg.length} >>`,
      logo.jpeg,
    )
  }
  for (const [index, content] of pages.entries()) {
    const stream = ascii(content)
    object(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Contents ${first + index * 2 + 1} 0 R ` +
        `/Resources << /Font << /R 3 0 R /B 4 0 R >>${logo ? ' /XObject << /L 6 0 R >>' : ''} >> >>`,
    )
    object(`<< /Length ${stream.length} >>`, stream)
  }
  const table = size
  put(ascii(`xref\n0 ${starts.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}`))
  put(ascii(`trailer\n<< /Size ${starts.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${table}\n%%EOF\n`))

  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** The size of a JPEG a PDF can show as it is: 8 bits, three colours. Null for anything else. */
export function readJpeg(bytes: Uint8Array): Logo | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!
    if (marker >= 0xc0 && marker <= 0xc2) {
      const [height, width] = [(bytes[at + 5]! << 8) | bytes[at + 6]!, (bytes[at + 7]! << 8) | bytes[at + 8]!]
      return bytes[at + 4] === 8 && bytes[at + 9] === 3 && width > 0 && height > 0 ? { width, height, jpeg: bytes } : null
    }
    if (length < 2) return null
    at += 2 + length
  }
  return null
}
