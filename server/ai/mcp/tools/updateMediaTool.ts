/**
 * Edit the details of a picture that is already in the Media library.
 * `media_upload` takes alt text for a new one; this is the same write for one
 * that was uploaded before, by hand or by an earlier call.
 */
import { Type, type Static } from '@core/utils/typeboxHelpers'
import type { AiTool } from '../../runtime/types'
import { updateMediaAssetMetadata } from '../../../repositories/media'

const MAX_TEXT_CHARS = 4_096

const UpdateMediaInput = Type.Object(
  {
    mediaId: Type.String({ minLength: 1, description: 'Media asset id, from content_list_media or media_upload.' }),
    altText: Type.Optional(Type.String({ maxLength: MAX_TEXT_CHARS, description: 'Accessible alt text. An empty string clears it.' })),
    title: Type.Optional(Type.String({ maxLength: MAX_TEXT_CHARS })),
    caption: Type.Optional(Type.String({ maxLength: MAX_TEXT_CHARS })),
    tags: Type.Optional(Type.Array(Type.String({ maxLength: 100 }), {
      maxItems: 50,
      description: 'Replaces every tag on the asset.',
    })),
  },
  { additionalProperties: false },
)

export const updateMediaMcpTool: AiTool = {
  name: 'media_update',
  description:
    'Change the alt text, title, caption or tags of a media asset that is already in the library. Only the fields you send change. Published pages pick up new alt text on the next site_publish. Requires the connector to have media.write.',
  scope: 'content',
  execution: 'server',
  mutates: true,
  requiredCapabilities: ['media.write'],
  inputSchema: UpdateMediaInput,
  handler: async (input, ctx) => {
    const { mediaId, ...patch } = input as Static<typeof UpdateMediaInput>
    if (Object.keys(patch).length === 0) {
      throw new Error('Provide at least one of altText, title, caption or tags.')
    }
    const asset = await updateMediaAssetMetadata(ctx.db, mediaId, patch)
    if (!asset) throw new Error(`Media asset ${mediaId} not found.`)
    return {
      id: asset.id,
      filename: asset.filename,
      publicPath: asset.publicPath,
      altText: asset.altText,
      title: asset.title,
      caption: asset.caption,
      tags: asset.tags,
    }
  },
}
