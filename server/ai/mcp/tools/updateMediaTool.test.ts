import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createCapabilityTestHarness, type CapabilityTestHarness } from '../../../../src/__tests__/helpers/capabilityHarness'
import { MAIN_SCOPE } from '../../../branches/scope'
import { executeAiTool } from '../../drivers/http/execTool'
import type { CoreCapability } from '@core/capabilities'
import { updateMediaMcpTool } from './updateMediaTool'

let harness: CapabilityTestHarness

beforeEach(async () => {
  harness = await createCapabilityTestHarness()
  await harness.db`
    insert into media_assets (id, filename, mime_type, size_bytes, storage_path, public_path, alt_text, title)
    values ('m1', 'cup.jpg', 'image/jpeg', 10, 'cup.jpg', '/uploads/cup.jpg', 'Old', 'Cup')
  `
})

afterEach(async () => {
  await harness.cleanup()
})

function update(input: unknown, capabilities: CoreCapability[] = ['ai.tools.write', 'media.write']) {
  return executeAiTool(updateMediaMcpTool, input, { callBrowser: async () => ({ ok: false }) }, new AbortController().signal, {
    db: harness.db,
    branch: MAIN_SCOPE,
    userId: 'u1',
    capabilities,
    scope: 'content',
    conversationId: 'c1',
    snapshot: null,
  })
}

describe('media_update', () => {
  it('changes only the fields it is sent', async () => {
    const result = await update({ mediaId: 'm1', altText: 'A cup of coffee', tags: ['Menu', 'menu'] })
    expect(result).toMatchObject({ ok: true, data: { id: 'm1', altText: 'A cup of coffee', title: 'Cup', tags: ['menu'] } })
    expect(await update({ mediaId: 'm1', altText: '' })).toMatchObject({ ok: true, data: { altText: '', title: 'Cup' } })
  })

  it('is refused without media.write', async () => {
    expect((await update({ mediaId: 'm1', altText: 'x' }, ['ai.tools.write', 'media.read'])).error).toMatch(/not permitted/)
  })

  it('names an empty change, an unknown key and a missing asset', async () => {
    expect((await update({ mediaId: 'm1' })).error).toMatch(/at least one/)
    expect((await update({ mediaId: 'm1', alt: 'x' })).error).toMatch(/altText/)
    expect((await update({ mediaId: 'nope', altText: 'x' })).error).toMatch(/not found/)
  })
})
