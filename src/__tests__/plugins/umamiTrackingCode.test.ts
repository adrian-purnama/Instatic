import { describe, expect, it } from 'bun:test'
import { readCodes, readTrackingCode } from '../../../examples/plugins/umami/server/trackingCode'

const ID = '94db1cb1-74f4-4a40-ad6c-962362670409'

describe('Umami tracking code', () => {
  it('takes over the script address and website id, and nothing else', () => {
    const pasted = `<script defer src="https://cloud.umami.is/script.js" data-website-id="${ID}" onload="alert(1)"></script><script>alert(2)</script>`
    expect(readTrackingCode(pasted)).toEqual({
      tag: `<script defer src="https://cloud.umami.is/script.js" data-website-id="${ID}"></script>`,
    })
  })

  it.each([
    ['plain text', 'hello'],
    ['another host', `<script src="https://evil.example/script.js" data-website-id="${ID}"></script>`],
    ['a lookalike host', `<script src="https://cloud.umami.is.evil.example/s.js" data-website-id="${ID}"></script>`],
    ['a user in the address', `<script src="https://cloud.umami.is@evil.example/s.js" data-website-id="${ID}"></script>`],
    ['a hosted site that is not Umami', `<script src="https://web-jane.oursolution.id/s.js" data-website-id="${ID}"></script>`],
    ['http', `<script src="http://cloud.umami.is/script.js" data-website-id="${ID}"></script>`],
    ['no website id', '<script src="https://cloud.umami.is/script.js"></script>'],
    ['a bad website id', '<script src="https://cloud.umami.is/script.js" data-website-id="1"></script>'],
  ])('refuses %s', (_name, pasted) => {
    expect(readTrackingCode(pasted)).toHaveProperty('problem')
  })

  const own = (file: string) =>
    `<script defer src="https://umami-jane2.oursolution.id/${file}" data-website-id="${ID}"></script>`

  it('adds the recorder after the tracking script, from our own Umami servers', () => {
    expect(readCodes(own('script.js'), own('recorder.js'))).toEqual({
      tags: own('script.js') + own('recorder.js'),
      problems: [],
    })
    expect(readCodes(own('script.js'), '  ')).toEqual({ tags: own('script.js'), problems: [] })
    expect(readCodes('', '')).toEqual({ tags: '', problems: [] })
  })

  it('leaves the recorder out without a working tracking code', () => {
    const { tags, problems } = readCodes('hello', own('recorder.js'))
    expect(tags).toBe('')
    expect(problems).toHaveLength(2)
  })
})
