import { describe, expect, it } from 'bun:test'
import { extractTexts } from '../../../examples/plugins/translation/server/extract'
import { pickLanguage } from '../../../examples/plugins/translation/shared/language'

const page = (body: string, head = '') => `<!DOCTYPE html><html lang="id"><head>${head}</head><body>${body}</body></html>`
const texts = (body: string) => extractTexts(page(body)).texts.map(([text]) => text)

describe('listing the texts of a page', () => {
  it('lists each text once, with the title and the page language', () => {
    const found = extractTexts(page('<h1>Halo</h1><p>Menu\n  kami</p><p>Halo</p>', '<title>Kedai &amp; Kopi</title><meta name="description" content="x">'))
    expect(found).toEqual({ title: 'Kedai & Kopi', lang: 'id', variant: '', texts: [['Kedai & Kopi'], ['Halo'], ['Menu kami']] })
  })

  it('reads entities as a browser does', () => {
    expect(texts('<p>Kopi&nbsp;&quot;enak&quot; &#8212; &#x27;ya&#39; &unknown;</p>')).toEqual([`Kopi "enak" — 'ya' &unknown;`])
  })

  it('leaves out code, what visitors type, prices and addresses', () => {
    expect(
      texts(`<script>var a = "<p>no</p>"</script><style>p{}</style><textarea>no</textarea><template><p>no</p></template>
        <!-- <p>no</p> --><b>Rp8.000</b><b>1.00</b><a>https://example.com/a</a><a>jane@example.com</a><p>ya</p>`),
    ).toEqual(['ya'])
  })

  it('lists attributes people read, button inputs and form messages', () => {
    expect(
      texts(`<img alt="Secangkir > kopi" src="a.jpg"><input type="text" placeholder="Nama" value="no"><input type=submit value="Kirim">
        <form data-instatic-success-message="Terima kasih"></form><nav aria-label='Utama'></nav>`),
    ).toEqual(['Secangkir > kopi', 'Nama', 'Kirim', 'Terima kasih', 'Utama'])
  })

  it('gives the sentence for a text that is part of one, not for links in a row', () => {
    expect(extractTexts(page('<p>Buka <b>setiap hari</b> ya</p><nav><a>Menu</a><a>Cerita</a></nav>')).texts).toEqual([
      ['Buka', 'Buka setiap hari ya'],
      ['setiap hari', 'Buka setiap hari ya'],
      ['ya', 'Buka setiap hari ya'],
      ['Menu'],
      ['Cerita'],
    ])
  })

  it('tells later pages of a list apart', () => {
    const list = (n: number) => extractTexts(page(`<ul data-instatic-loop="a" data-instatic-loop-page="${n}"></ul>`)).variant
    expect([list(1), list(2)]).toEqual(['', 'a:2'])
  })
})

describe('choosing a language', () => {
  const offered = ['id', 'en', 'pt-BR']
  it.each([
    ['the earlier choice first', { chosen: 'id', browser: ['en'], country: 'US' }, 'id'],
    ['a choice in any letter case', { chosen: 'pt-br', browser: ['en'] }, 'pt-BR'],
    ['a choice no longer offered is ignored', { chosen: 'fr', browser: ['en'] }, 'en'],
    ['the browser before the country', { browser: ['fr', 'en-GB'], country: 'ID' }, 'en'],
    ['the base language when the browser prefers it', { browser: ['id-ID', 'en'] }, 'id'],
    ['another region of the same language', { browser: ['pt-PT'] }, 'pt-BR'],
    ['the country when no browser language is offered', { browser: ['fr'], country: 'au' }, 'en'],
    ['the base language otherwise', { browser: [''], country: 'XX' }, 'id'],
  ])('%s', (_name, visitor, expected) => {
    expect(pickLanguage(offered, 'id', visitor)).toBe(expected)
  })
})
