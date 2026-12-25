/**
 * Who has which place, and when. The one thing that decides a booking.
 *
 * Each place has one record with all its blocks of time, changed only from the
 * version that was read. So of two visitors who want the same evening, one
 * write wins and the other one sees it, wherever midnight falls. A block that
 * is only held ends by itself: nobody has to come by and clear it.
 */
import type { PluginRecord } from '@instatic-cms/plugin-sdk'
import { overlaps } from '../shared/rules'
import { changeByKey, createLocks, listAll, parseJson, type Collection } from './records'

export interface Block {
  ref: string
  start: number
  /** Cleaning up included. */
  end: number
  /** Held until this minute. 0: for good. */
  until: number
}
interface Sheet { placeId: string; blocks: Block[] }

const codec = {
  read: ({ data }: PluginRecord): Sheet => ({ placeId: String(data.placeId), blocks: parseJson<Block[]>(data.blocks, []) }),
  write: (sheet: Sheet) => ({ placeId: sheet.placeId, blocks: JSON.stringify(sheet.blocks) }),
}
const counts = (block: Block, now: number) => block.until === 0 || block.until > now
/** A day is kept, so a visit that runs late is still there to be extended. */
const isOver = (block: Block, now: number) => block.end < now - 1440 || !counts(block, now)

export type SlotStore = ReturnType<typeof createSlotStore>

export function createSlotStore(collection: Collection, now: () => number) {
  const withLock = createLocks()
  const change = (placeId: string, rule: (blocks: Block[]) => Block[]) => withLock(placeId, () => changeByKey(collection, placeId, codec, (sheet) => {
    const blocks = rule(sheet.blocks)
    return blocks === sheet.blocks ? sheet : { ...sheet, blocks }
  }))

  return {
    /**
     * Gives a place to a booking for this time, or moves the time it has.
     * False when someone else is in the way; then nothing changes. `own` is an
     * unpaid booking the same visitor is about to leave for this one. Once it
     * is paid it stands in the way like any other.
     */
    async put(placeId: string, block: Block, own = ''): Promise<boolean> {
      await collection.createIfAbsent(codec.write({ placeId, blocks: [] }))
      const result = { ok: false }
      await change(placeId, (blocks) => {
        const at = now()
        const others = blocks.filter((item) => item.ref !== block.ref)
        result.ok = !others.some((item) => !(item.ref === own && item.until > 0) && counts(item, at) && overlaps(item, block))
        return result.ok ? [...others.filter((item) => !isOver(item, at)), block] : blocks
      })
      return result.ok
    },
    async free(placeId: string, ref: string): Promise<void> {
      await change(placeId, (blocks) => (blocks.some((item) => item.ref === ref) ? blocks.filter((item) => item.ref !== ref) : blocks))
    },
    /** The blocks that count now and touch this time, by place. */
    async between(start: number, end: number): Promise<Map<string, Block[]>> {
      const at = now()
      return new Map((await listAll(collection)).map(codec.read).map(({ placeId, blocks }) =>
        [placeId, blocks.filter((block) => counts(block, at) && overlaps(block, { start, end }))] as const))
    },
  }
}
