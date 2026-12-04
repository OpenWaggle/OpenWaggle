import { randomUUID } from 'node:crypto'
import { SessionId } from '@shared/types/brand'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import {
  invalid,
  requiredString,
  requireOptionalArgCount,
  validateOptionalModel,
  validateOptionalThinkingLevel,
} from './host-ui-session-operation-validation'
import { dispatchNestedLocalSessionCommand } from './local-session-nested-command'

const MODEL_ARGUMENT = 1
const THINKING_LEVEL_ARGUMENT = 2
const MAX_ARGUMENTS = 3

/**
 * Creates a Chat for the person: `[firstMessage, model?, thinkingLevel?]`. The Chat has no
 * project and works in a Chat folder named from its first message, which the desktop app sends
 * next (ADR 0075). Like a draft Session's, the model and thinking level are stored on the new
 * Chat alone.
 */
export function createChat(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireOptionalArgCount(args, 1, MAX_ARGUMENTS)
    const firstMessage = yield* requiredString(args[0], 'First message')
    const model = yield* validateOptionalModel(args[MODEL_ARGUMENT])
    const thinkingLevel = yield* validateOptionalThinkingLevel(args[THINKING_LEVEL_ARGUMENT])
    const result = yield* dispatchNestedLocalSessionCommand({
      caller: { callerId: 'gui:local-user' },
      payload: {
        contract: 'session-lifecycle-v2',
        request: {
          contractVersion: SESSION_LIFECYCLE_CONTRACT_VERSION,
          requestId: randomUUID(),
          idempotencyKey: randomUUID(),
          command: {
            operation: 'create',
            chat: { firstMessage },
            ...(model || thinkingLevel
              ? {
                  specialization: {
                    ...(model ? { modelId: model } : {}),
                    ...(thinkingLevel ? { thinkingLevel } : {}),
                  },
                }
              : {}),
          },
        },
      },
    })
    if (
      result.contract !== 'session-lifecycle-v2' ||
      result.response.outcome.effect !== 'created-root'
    ) {
      return yield* invalid('Session Host rejected creating a Chat.')
    }
    const chat = yield* (yield* SessionProjectionRepository).getOptional(
      SessionId(result.response.outcome.sessionId),
    )
    return chat ?? (yield* invalid('Created Chat projection is missing.'))
  })
}
