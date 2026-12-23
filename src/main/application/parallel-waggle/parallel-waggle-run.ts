/** `run` (v1.1, ADR 0106): a new group in a project, or Ask other models about an existing Session. */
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
  refuseUnreachableGroup,
  refuseUnreachableProject,
  refuseUnreachableSessions,
} from './parallel-waggle-operation-authorization'
import { resolveRunModels } from './parallel-waggle-run-models'

/**
 * The answer of a `run`, once every member of the group is checked against the caller's reach. A
 * key the Host has seen before answers with the earlier group, and the request's own project or
 * source says nothing about that one: a caller that picks a key must reach it as it would a
 * group of its own.
 */
function startedWithinReach(
  caller: LocalSessionCallerIdentity,
  required: readonly SessionCapability[],
  outcome: Parameters<typeof started>[0],
  joined?: SessionId,
) {
  return Effect.gen(function* () {
    const result = started(outcome, joined)
    if (result.effect !== 'started' || result.group === null) return result
    const unreachable = yield* refuseUnreachableGroup(caller, result.group, required)
    return unreachable === null ? result : rejectionOf(unreachable)
  })
}

/**
 * Refuses a `run` whose key an earlier group already holds, unless every member of that group is
 * within the caller's reach. The service replays such a command (it sends again what the first try
 * left unsent), so the reach is checked before that, not after.
 */
function refuseUnreachableEarlierGroup(
  caller: LocalSessionCallerIdentity,
  idempotencyKey: string | undefined,
  required: readonly SessionCapability[],
) {
  return Effect.gen(function* () {
    if (idempotencyKey === undefined) return null
    const service = yield* ParallelWaggleService
    const earlier = yield* service.groupForKey(idempotencyKey)
    return earlier === null ? null : yield* refuseUnreachableGroup(caller, earlier, required)
  })
}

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
    // The new Attempts are Sessions started in the source's project (or Chats), so the caller needs
    // create and start there as well as read on the source. A caller scoped to single Sessions
    // (`--session`) may read the source and still not ask from it, stricter than a plain fork on
    // purpose: the group is new Sessions it holds no grant on (ADR 0106).
    const placeDenied = refuseUnreachableProject(caller, projectPath, required)
    if (placeDenied !== null) return rejectionOf(placeDenied)
    const replayDenied = yield* refuseUnreachableEarlierGroup(
      caller,
      command.idempotencyKey,
      required,
    )
    if (replayDenied !== null) return rejectionOf(replayDenied)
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
    return yield* startedWithinReach(caller, required, outcome, sessionId)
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
    const replayDenied = yield* refuseUnreachableEarlierGroup(
      caller,
      command.idempotencyKey,
      required,
    )
    if (replayDenied !== null) return rejectionOf(replayDenied)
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
    // The new group's members are Sessions in the project the caller reached above, so they are in
    // reach by construction; the check stays for a key an earlier group of another project holds.
    return yield* startedWithinReach(caller, required, outcome)
  })
}
