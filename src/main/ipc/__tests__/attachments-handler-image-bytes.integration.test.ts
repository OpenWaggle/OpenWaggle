import { decodeUnknownExactOrThrow } from '@shared/schema'
import { preparedAttachmentSchema } from '@shared/schemas/validation'
import { beforeEach, describe, expect, it } from 'vitest'
import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import {
  files,
  hostOperation,
  resetAttachmentHandlerMocks,
} from './attachments-handler.test-harness'

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_BASE64 = Buffer.from(PNG_BYTES).toString('base64')

describe('attachments:prepare-image-from-base64 in the Session Host', () => {
  beforeEach(async () => {
    await resetAttachmentHandlerMocks()
  })

  it('prepares a pasted image whose bytes are the only copy', async () => {
    const handler = await hostOperation('attachments:prepare-image-from-base64')

    const result = decodeUnknownExactOrThrow(
      preparedAttachmentSchema,
      await handler(PNG_BASE64, 'pasted-image.png', 'image/png'),
    )

    expect(result).toMatchObject({
      kind: 'image',
      origin: 'session-resource',
      name: 'pasted-image.png',
      mimeType: 'image/png',
      sizeBytes: PNG_BYTES.byteLength,
    })
    expect(files.get(result.path)?.content).toEqual(Buffer.from(PNG_BYTES))
  })

  it('types an untyped blob by its file name', async () => {
    const handler = await hostOperation('attachments:prepare-image-from-base64')

    const result = decodeUnknownExactOrThrow(
      preparedAttachmentSchema,
      await handler(PNG_BASE64, 'dropped.png', ''),
    )

    expect(result).toMatchObject({ kind: 'image', name: 'dropped.png', mimeType: 'image/png' })
  })

  it('names the file when neither its type nor its name is an image', async () => {
    const handler = await hostOperation('attachments:prepare-image-from-base64')

    await expect(handler(PNG_BASE64, 'blob', '')).rejects.toThrow(
      'Unsupported Session image type: blob',
    )
  })

  it('refuses bytes that are not an image the app can attach', async () => {
    const handler = await hostOperation('attachments:prepare-image-from-base64')

    await expect(handler(PNG_BASE64, 'notes.txt', 'text/plain')).rejects.toThrow(
      'Unsupported Session image type: text/plain',
    )
  })

  // The window sends bytes as base64, one upload part at most per call (ADR 0079).
  it.each([
    ['no bytes', ''],
    ['bytes that are not base64', 'not base64!'],
    ['a payload that is not a string', 42],
    [
      'more than one upload part',
      Buffer.alloc(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES + 3).toString('base64'),
    ],
  ])('refuses %s', async (_case, payload) => {
    const handler = await hostOperation('attachments:prepare-image-from-base64')

    await expect(handler(payload, 'pasted-image.png', 'image/png')).rejects.toThrow(
      'Attachment image bytes must be non-empty base64 of at most one upload part.',
    )
  })

  it('writes an image larger than one call in parts and prepares it once the last one lands', async () => {
    const image = Buffer.concat([Buffer.from(PNG_BYTES), Buffer.alloc(16, 7)])
    const uploadId = '11111111-1111-4111-8111-111111111111'
    const begin = await hostOperation('attachments:begin-image-upload')
    const appendPart = await hostOperation('attachments:upload-image-chunk')
    const prepare = await hostOperation('attachments:prepare-image-from-base64')

    await begin(uploadId, image.byteLength)
    await expect(
      appendPart(uploadId, 0, image.subarray(0, 10).toString('base64')),
    ).resolves.toEqual({ receivedBytes: 10 })
    const result = decodeUnknownExactOrThrow(
      preparedAttachmentSchema,
      await prepare(image.subarray(10).toString('base64'), 'big.png', 'image/png', {
        uploadId,
        offset: 10,
      }),
    )

    expect(result).toMatchObject({ name: 'big.png', origin: 'session-resource', sizeBytes: 24 })
    expect(files.get(result.path)?.content).toEqual(image)
    expect([...files.keys()].some((filePath) => filePath.endsWith('/upload.part'))).toBe(false)
  })

  it('refuses a part that arrives out of order, and an upload ID that is not one', async () => {
    const uploadId = '22222222-2222-4222-8222-222222222222'
    const begin = await hostOperation('attachments:begin-image-upload')
    const appendPart = await hostOperation('attachments:upload-image-chunk')

    await begin(uploadId, 64)
    await appendPart(uploadId, 0, PNG_BASE64)

    await expect(appendPart(uploadId, 3, PNG_BASE64)).rejects.toThrow('arrived out of order')
    await expect(appendPart('not-a-uuid', 0, PNG_BASE64)).rejects.toThrow(
      'Image upload ID must be a UUID.',
    )
  })
})
