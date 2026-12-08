import { decodeUnknownOrThrow } from '@shared/schema'
import { describe, expect, it } from 'vitest'
import { messageInputSchema } from '../session-control-commands'

function input(modelId: string) {
  return { text: 'Try again on another model.', attachmentIds: [], modelId }
}

describe('The model a message or start sets', () => {
  it('is a canonical provider/model reference, as the desktop model picker sends', () => {
    expect(
      decodeUnknownOrThrow(messageInputSchema, input('openrouter/z-ai/glm-5.3')),
    ).toMatchObject({ modelId: 'openrouter/z-ai/glm-5.3' })
  })

  it('refuses an empty model', () => {
    expect(() => decodeUnknownOrThrow(messageInputSchema, input(''))).toThrow()
  })

  it.each(['glm-5.3', 'opus', '/glm-5.3', 'openrouter/'])(
    'refuses %j, which names no provider and model',
    (modelId) => {
      expect(() => decodeUnknownOrThrow(messageInputSchema, input(modelId))).toThrow(
        'modelId must be a canonical provider/model reference.',
      )
    },
  )
})
