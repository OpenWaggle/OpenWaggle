import { randomUUID } from 'node:crypto'
import { Schema } from '@shared/schema'
import { SessionId, sessionIdSchema } from '@shared/types/brand'
import type { OwnedChatFolder } from '@shared/types/chat-folder'
import { SESSION_LIFECYCLE_CONTRACT_VERSION } from '@shared/types/session-lifecycle'
import * as Effect from 'effect/Effect'
import { SessionProjectionRepository } from '../ports/session-projection-repository'
import { SessionWorkspaceResourceRepository } from '../ports/session-workspace-resource-repository'
import { countChatFolderFiles } from './chat-folder-file-count'
import { sessionInputTextArgumentSchema } from './host-ui-argument-schemas'
import {
  decodeSessionOperationArgument,
  invalid,
  requireArgCount,
  requireOptionalArgCount,
  validateOptionalModel,
  validateOptionalThinkingLevel,
  validateSessionId,
} from './host-ui-session-operation-validation'
import { dispatchNestedLocalSessionCommand } from './local-session-nested-command'

const MODEL_ARGUMENT = 1
const THINKING_LEVEL_ARGUMENT = 2
const MAX_ARGUMENTS = 3

/**
 * Creates a Chat for the person: `[firstMessage, model?, thinkingLevel?]`. The Chat has no
 * project and works in a Chat folder named from its first message, which the desktop app sends
 * next (ADR 0076). The first message is any text a Session takes, blank for a message of
 * attachments alone. Like a draft Session's, the model and thinking level are stored on the new
 * Chat alone.
 */
export function createChat(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireOptionalArgCount(args, 1, MAX_ARGUMENTS)
    const firstMessage = yield* decodeSessionOperationArgument(
      sessionInputTextArgumentSchema('First message'),
      args[0],
    )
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

/**
 * `[sessionId]`: the Chat folder the Session owns and how many files it holds, for the delete
 * dialog, or null when it owns none (ADR 0076).
 */
export function readChatFolderContents(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const sessionId = yield* validateSessionId(args[0])
    const folder = yield* (yield* SessionWorkspaceResourceRepository).getOwnedChatFolderPath(
      sessionId,
    )
    if (folder === null) return null
    const count = yield* Effect.tryPromise({
      try: () => countChatFolderFiles(folder),
      catch: (cause) => new Error('Failed to count the files in the Chat folder.', { cause }),
    })
    return {
      path: folder,
      fileCount: count?.fileCount ?? null,
      fileCountCapped: count?.fileCountCapped ?? false,
    } satisfies OwnedChatFolder
  })
}

const sessionIdsSchema = Schema.Array(sessionIdSchema)

/**
 * `[sessionIds]`: how many of the Sessions own a Chat folder, which deleting them moves to the
 * Trash, for the confirmation of a delete of several Sessions or of a project's (ADR 0076).
 */
export function countOwnedChatFolders(args: readonly unknown[]) {
  return Effect.gen(function* () {
    yield* requireArgCount(args, 1)
    const sessionIds = yield* decodeSessionOperationArgument(sessionIdsSchema, args[0])
    return yield* (yield* SessionWorkspaceResourceRepository).countOwnedChatFolders(sessionIds)
  })
}
