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

const moved = {
  id: SessionId('session-chat'),
  projectPath: '/projects/gosafe',
  movedFromChat: { chatFolderPath: '/chats/a', projectPath: '/projects/gosafe', movedAt: 5 },
}

function run(args: readonly unknown[]) {
  const repository = SessionProjectionRepository.of(
    fromPartial<SessionProjectionRepositoryShape>({
      getOptional: (id: SessionId) => Effect.succeed(id === moved.id ? fromAny(moved) : null),
    }),
  )
  const effect = dispatchHostBackedSessionGuiOperation('sessions:move-to-project', args).pipe(
    Effect.provideService(SessionProjectionRepository, repository),
  )
  return Effect.runPromise(fromAny<Effect.Effect<unknown, unknown>, typeof effect>(effect))
}

describe('moving a Chat to a project from the desktop app', () => {
  beforeEach(() => {
    dispatchNestedMock.mockReset().mockReturnValue(
      Effect.succeed({
        contract: 'local-ui-v1',
        response: { requestId: 'request', effect: 'moved-to-project', sessionId: 'session-chat' },
      }),
    )
  })

  it('moves the Chat as the person and returns the same Session, now in the project', async () => {
    await expect(run(['session-chat', '/projects/gosafe'])).resolves.toEqual(moved)
    expect(dispatchNestedMock).toHaveBeenCalledWith({
      caller: { callerId: 'gui:local-user', workingDirectory: expect.any(String) },
      payload: {
        contract: 'local-ui-v1',
        request: {
          requestId: expect.any(String),
          command: {
            operation: 'move-to-project',
            sessionId: 'session-chat',
            projectPath: '/projects/gosafe',
          },
        },
      },
    })
  })

  it('refuses a call without a project', async () => {
    await expect(run(['session-chat'])).rejects.toThrow()
    expect(dispatchNestedMock).not.toHaveBeenCalled()
  })
})
