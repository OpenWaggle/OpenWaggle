import { ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES } from '@shared/types/host-ui-machine-channels/attachments'
import * as Effect from 'effect/Effect'
import { describe, expect, it } from 'vitest'
import { attachmentImagePartArgumentSchema } from '../host-attachment-arguments'
import { decodeSessionOperationArgument } from '../host-ui-session-operation-validation'

const REFUSAL = 'Attachment image bytes must be non-empty base64 of at most one upload part.'

function decode(value: unknown) {
  return Effect.runPromise(decodeSessionOperationArgument(attachmentImagePartArgumentSchema, value))
}

describe('the base64 of a pasted image part', () => {
  // A regular expression over the whole part overflowed V8's stack at 4 MiB (Electron's Node),
  // though not Bun's; `bun run test:node-runtime:raw` runs this test on Node.
  it('accepts a full part, the largest one call carries', async () => {
    const base64 = Buffer.alloc(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES, 7).toString('base64')

    await expect(decode(base64)).resolves.toBe(base64)
  })

  it.each([
    ['one byte', Buffer.from([1]).toString('base64')],
    ['two bytes', Buffer.from([1, 2]).toString('base64')],
    ['three bytes', Buffer.from([1, 2, 3]).toString('base64')],
  ])('accepts %s', async (_case, base64) => {
    await expect(decode(base64)).resolves.toBe(base64)
  })

  it.each([
    ['nothing', ''],
    ['characters outside base64', 'not base64!'],
    ['missing padding', 'AQ'],
    ['padding in the middle', 'AQ==AQ=='],
    ['URL-safe base64', '-_8='],
    ['whitespace', 'AQID\nBA=='],
    ['a payload that is not a string', 42],
    [
      'more than one part',
      Buffer.alloc(ATTACHMENT_IMAGE_UPLOAD_CHUNK_BYTES + 3).toString('base64'),
    ],
  ])('refuses %s', async (_case, value) => {
    await expect(decode(value)).rejects.toThrow(REFUSAL)
  })
})
