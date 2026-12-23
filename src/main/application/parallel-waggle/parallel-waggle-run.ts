/** `run` (v1.1, ADR 0105): a new group in a project, or Ask other models about an existing Session. */
import type { SessionId } from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type { ParallelWaggleRunCommand } from '@shared/types/parallel-waggle-operations'
import type { SessionCapability } from '@shared/types/session-capability'
import * as Effect from 'effect/Effect'
import { ParallelWaggleService } from '../../ports/parallel-waggle-service'
import { SessionAuthorizationTargetRepository } from '../../ports/session-authorization-target-repository'
import { rejection, rejectionOf, started } from './parallel-waggle-operation-outcomes'
import {
  commandCaller,
  refuseUnreachableProject,
  refuseUnreachableSessions,
} from './parallel-waggle-operation-authorization'
import { resolveRunModels } from './parallel-waggle-run-models'

export function runFromSession(
  caller: LocalSessionCallerIdentity,
  command: ParallelWaggleRunCommand,
  sessionId: SessionId,
  required: readonly SessionCapability[],
) {
  return Effect.gen(function* () {
    if (command.prompt !== undefined || command.projectPath !== undefined) {
      return rejection(
        'invalid-selection',
        'The message and the project come from the Session; leave out the prompt and the project.',
      )
    }
    if (command.workspace === 'shared-folder') {
      return rejection(
        'invalid-selection',
        'Each Attempt gets its own worktree, so the shared folder is not offered here.',
      )
    }
    const unreachable = yield* refuseUnreachableSessions(caller, [sessionId], required)
    if (unreachable !== null) return rejectionOf(unreachable)
    const targets = yield* SessionAuthorizationTargetRepository
    const source = yield* targets.resolve(sessionId).pipe(Effect.option)
    if (source._tag === 'None') {
      return rejection('source-not-eligible', 'That Session does not exist.')
    }
    const projectPath = source.value.projectPath ?? null
    const chatDenied = refuseUnreachableProject(caller, projectPath, required)
    if (chatDenied !== null) return rejectionOf(chatDenied)
    const models = yield* resolveRunModels(command, projectPath)
    if ('status' in models) return rejection(models.code, models.message)
    const service = yield* ParallelWaggleService
    const outcome = yield* service.askOtherModels(
      {
        idempotencyKey: command.idempotencyKey ?? globalThis.crypto.randomUUID(),
        sessionId,
        ...(command.messageNodeId === undefined ? {} : { messageNodeId: command.messageNodeId }),
        models: models.models,
        ...(command.fusion === undefined ? {} : { fusion: command.fusion }),
        ...(command.title === undefined ? {} : { title: command.title }),
      },
      commandCaller(caller),
    )
    return started(outcome, sessionId)
  })
}

export function runNewGroup(
  caller: LocalSessionCallerIdentity,
  command: ParallelWaggleRunCommand,
  required: readonly SessionCapability[],
) {
  return Effect.gen(function* () {
    if (command.messageNodeId !== undefined) {
      return rejection('invalid-selection', 'A message to ask about needs a Session to ask from.')
    }
    const text = command.prompt?.trim() ?? ''
    if (text === '') {
      return rejection('prompt-required', 'Write the message to send to every model.')
    }
    const projectPath = command.projectPath
    if (projectPath === undefined) return rejection('project-required', 'Name the project folder.')
    const unreachable = refuseUnreachableProject(caller, projectPath, required)
    if (unreachable !== null) return rejectionOf(unreachable)
    const models = yield* resolveRunModels(command, projectPath)
    if ('status' in models) return rejection(models.code, models.message)
    const service = yield* ParallelWaggleService
    const outcome = yield* service.createGroup(
      {
        idempotencyKey: command.idempotencyKey ?? globalThis.crypto.randomUUID(),
        projectPath,
        prompt: { text: command.prompt ?? text, attachments: [] },
        models: models.models,
        ...(command.workspace === undefined ? {} : { workspace: command.workspace }),
        ...(command.fusion === undefined ? {} : { fusion: command.fusion }),
        ...(command.title === undefined ? {} : { title: command.title }),
      },
      commandCaller(caller),
    )
    return started(outcome)
  })
}
