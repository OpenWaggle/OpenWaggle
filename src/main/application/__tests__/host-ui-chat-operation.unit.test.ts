import { SessionId } from '@shared/types/brand'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SessionProjectionRepository,
  type SessionProjectionRepositoryShape,
} from '../../ports/session-projection-repository'

const { dispatchNestedMock } = vi.hoisted(() => ({ dispatchNestedMock: vi.fn() }))

vi.mock('../local-session-nested-command', () => ({
  dispatchNestedLocalSessionCommand: dispatchNestedMock,
}))

import { dispatchHostBackedSessionGuiOperation } from '../host-ui-session-operation-dispatcher'

const chat = { id: SessionId('session-chat'), projectPath: null, chatFolderPath: '/chats/a' }

function run(args: readonly unknown[]) {
  const repository = SessionProjectionRepository.of(
    fromPartial<SessionProjectionRepositoryShape>({
      getOptional: (id: SessionId) => Effect.succeed(id === chat.id ? fromAny(chat) : null),
    }),
  )
  const effect = dispatchHostBackedSessionGuiOperation('sessions:create-chat', args).pipe(
    Effect.provideService(SessionProjectionRepository, repository),
  )
  return Effect.runPromise(fromAny<Effect.Effect<unknown, unknown>, typeof effect>(effect))
}

describe('creating a Chat from the desktop app', () => {
  beforeEach(() => {
    dispatchNestedMock.mockReset().mockReturnValue(
      Effect.succeed({
        contract: 'session-lifecycle-v2',
        response: {
          outcome: {
            operation: 'create',
            effect: 'created-root',
            sessionId: 'session-chat',
            workspaceId: 'workspace-chat',
          },
        },
      }),
    )
  })

  it('creates a Session with no project as the person, named from the first message', async () => {
    await expect(run(['Split the rent', 'openai/gpt-5.4', 'high'])).resolves.toEqual(chat)
    expect(dispatchNestedMock).toHaveBeenCalledWith({
      caller: { callerId: 'gui:local-user' },
      payload: {
        contract: 'session-lifecycle-v2',
        request: expect.objectContaining({
          command: {
            operation: 'create',
            chat: { firstMessage: 'Split the rent' },
            specialization: { modelId: 'openai/gpt-5.4', thinkingLevel: 'high' },
          },
        }),
      },
    })
  })

  it('refuses a first message that is not text', async () => {
    await expect(run([42])).rejects.toThrow('First message must be a non-empty string.')
    expect(dispatchNestedMock).not.toHaveBeenCalled()
  })
})
