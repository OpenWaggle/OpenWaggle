import { decodeUnknownExactOrThrow } from '@shared/schema'
import { localSessionCommandPayloadSchema } from '@shared/schemas/local-session-protocol'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it, vi } from 'vitest'
import { SessionControlAttachmentService } from '../../ports/session-control-attachment-service'
import { prepareLocalGuiAttachments } from '../local-ui-session-service'

function attachmentService(prepare: SessionControlAttachmentService['Service']['prepare']) {
  return Layer.succeed(SessionControlAttachmentService, {
    assertCapacity: () => Effect.void,
    discardUnbound: () => Effect.void,
    prepare,
    bind: () => Effect.die('unused'),
    cleanupUnreferenced: () => Effect.die('unused'),
    resolve: () => Effect.die('unused'),
    release: () => Effect.die('unused'),
  })
}

function preparation(forChat?: true) {
  const payload = decodeUnknownExactOrThrow(localSessionCommandPayloadSchema, {
    contract: 'local-attachments-v1',
    request: {
      requestId: 'prepare-1',
      entries: [{ path: '/Users/me/budget.xlsx' }],
      ...(forChat ? { forChat } : {}),
    },
  })
  if (payload.contract !== 'local-attachments-v1') throw new Error('Expected attachments.')
  return payload
}

describe('Local attachment preparation for a Chat', () => {
  it('asks the attachment store to take any file type only when the window prepares for a Chat', async () => {
    const prepare = vi.fn<SessionControlAttachmentService['Service']['prepare']>(() =>
      Effect.succeed([]),
    )
    const caller = { callerId: 'gui:local-user', workingDirectory: '/Users/me' }

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* prepareLocalGuiAttachments({ caller, payload: preparation(true) })
        yield* prepareLocalGuiAttachments({ caller, payload: preparation() })
      }).pipe(Effect.provide(attachmentService(prepare))),
    )

    expect(prepare.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ forChat: true }),
      expect.not.objectContaining({ forChat: expect.anything() }),
    ])
  })
})
