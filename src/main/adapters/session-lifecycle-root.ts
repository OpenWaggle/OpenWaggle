import type * as SqlClient from 'effect/sql/SqlClient'
import { chatFirstMessage, isChatLifecycleCommand } from '@shared/types/session-lifecycle'
import { isLocalUserCallerId } from '@shared/utils/local-user-caller'
import * as Effect from 'effect/Effect'
import { SessionLifecyclePreparationError } from '../errors'
import type { PrepareSessionLifecycleInput } from '../ports/session-lifecycle-preparation-service'
import { makeChatFolder } from './session-lifecycle-chat-folder'
import { forkedChatTitle, lifecycleRootForCommand } from './session-lifecycle-workspace-plan'

/**
 * Only the person (or a Scheduled task acting for them, held to the limits of its agent's reach)
 * makes a Chat (ADR 0076), and a fork of a Chat is one.
 */
function mayMakeChat(input: PrepareSessionLifecycleInput) {
  return (
    isLocalUserCallerId(input.callerId) &&
    (input.callerAuthorityScope === undefined || input.callerAuthorityScope.all === true)
  )
}

/**
 * Where the new Session is rooted. A Chat, and a fork of one (ADR 0106), makes a Chat folder of its
 * own, named from its first message or its source's title; any other command roots at its project,
 * or for a Worker of a Chat at the Chat folder it shares (ADR 0076). `ownsChatFolder` says which.
 */
export function prepareLifecycleRoot(
  sql: SqlClient.SqlClient,
  input: PrepareSessionLifecycleInput,
  onFolder: (folderPath: string) => void,
) {
  return Effect.gen(function* () {
    const command = input.request.command
    const sessionId = input.identities.sessionId
    if (isChatLifecycleCommand(command)) {
      const rootPath = yield* makeChatFolder(chatFirstMessage(command), sessionId, onFolder)
      return { root: { rootPath, chat: true }, ownsChatFolder: true }
    }
    const forkedTitle = yield* forkedChatTitle(sql, command)
    if (forkedTitle !== null) {
      if (!mayMakeChat(input)) {
        return yield* Effect.fail(
          new SessionLifecyclePreparationError({
            operation: 'fork-chat-not-permitted',
            cause: new Error('Only the person makes a Chat, and a fork of a Chat is one.'),
          }),
        )
      }
      const rootPath = yield* makeChatFolder(forkedTitle, sessionId, onFolder)
      return { root: { rootPath, chat: true }, ownsChatFolder: true }
    }
    return { root: yield* lifecycleRootForCommand(sql, command), ownsChatFolder: false }
  })
}
