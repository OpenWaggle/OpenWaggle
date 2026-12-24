/**
 * The Parallel Waggle operations of callers other than the window (v1.1, ADR 0106): `run`, `wait`,
 * `read`, `fuse`, `keep`, `list`, `archive`, `rename` and `retry`. One service answers the CLI,
 * the MCP tool and the `hive` tool's action. It adds what those callers need and the window does
 * not (choosing models, waiting, reading whole replies, naming Sessions instead of members) and
 * runs the group commands the window sends, so no group rule lives twice.
 */
import {
  PARALLEL_WAGGLE_DEFAULT_WAIT_MS,
  PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION,
  PARALLEL_WAGGLE_WAIT_POLL_MS,
} from '@shared/constants/parallel-waggle'
import { matchBy } from '@openwaggle/ts-match'
import { parallelWaggleOperationCapabilities } from '@shared/domain/parallel-waggle-operation-capabilities'
import {
  type ParallelWaggleGroupId,
  ParallelWaggleMemberId,
  type SessionId,
} from '@shared/types/brand'
import type { LocalSessionCallerIdentity } from '@shared/types/local-session-profile'
import type {
  ParallelWaggleGroupSummary,
  ParallelWaggleKeepOutcome,
} from '@shared/types/parallel-waggle'
import type {
  ParallelWaggleFuseCommand,
  ParallelWaggleKeepCommand,
  ParallelWaggleOperationCommand,
  ParallelWaggleOperationOutcome,
  ParallelWaggleOperationRequest,
} from '@shared/types/parallel-waggle-operations'
import type { SessionCapability } from '@shared/types/session-capability'
import * as Effect from 'effect/Effect'
import { ParallelWaggleService } from '../../ports/parallel-waggle-service'
import { ParallelWaggleSettingsRepository } from '../../ports/parallel-waggle-settings-repository'
import {
  commandCaller,
  hideUnreadableContent,
  refuseUnreachableGroup,
  refuseUnreachableProject,
  refuseUnreachableSessions,
} from './parallel-waggle-operation-authorization'
import { changed, noGroup, rejection, rejectionOf } from './parallel-waggle-operation-outcomes'
import { runFromSession, runNewGroup } from './parallel-waggle-run'

/** Runs `use` on the group when it exists and every member is within the caller's reach. */
function onReachableGroup(
  caller: LocalSessionCallerIdentity,
  groupId: ParallelWaggleGroupId,
  required: readonly SessionCapability[],
  use: (
    group: ParallelWaggleGroupSummary,
  ) => Effect.Effect<
    ParallelWaggleOperationOutcome,
    never,
    ParallelWaggleService | ParallelWaggleSettingsRepository
  >,
) {
  return Effect.gen(function* () {
    const service = yield* ParallelWaggleService
    const group = yield* service.getGroup(groupId)
    if (group === null) return noGroup()
    const refused = yield* refuseUnreachableGroup(caller, group, required)
    return refused === null ? yield* use(group) : rejectionOf(refused)
  })
}

/** Sleeps `ms`, or until `signal` aborts. */
function sleepUnlessAborted(ms: number, signal: AbortSignal | undefined) {
  if (signal === undefined) return Effect.sleep(ms)
  return Effect.raceFirst(
    Effect.sleep(ms),
    Effect.callback<void>((resume) => {
      if (signal.aborted) {
        resume(Effect.void)
        return
      }
      const onAbort = () => resume(Effect.void)
      signal.addEventListener('abort', onAbort, { once: true })
      return Effect.sync(() => signal.removeEventListener('abort', onAbort))
    }),
  )
}

/**
 * Waits for the group to settle for `timeoutMs`; `null` waits for nothing, as `read` does. The wait
 * ends at its next look once `signal` aborts (the client that asked disconnected, as Ctrl-C of
 * `run` does), so no Host loop outlives its caller.
 */
function waitForGroup(
  groupId: ParallelWaggleGroupId,
  timeoutMs: number | null,
  signal: AbortSignal | undefined,
) {
  return Effect.gen(function* () {
    const service = yield* ParallelWaggleService
    const deadline = Date.now() + (timeoutMs ?? 0)
    while (true) {
      const inspection = yield* service.inspectGroup(groupId)
      if (inspection === null) return noGroup()
      const timedOut = timeoutMs !== null && !inspection.settled && Date.now() >= deadline
      if (inspection.settled || timedOut || timeoutMs === null || signal?.aborted === true) {
        return {
          effect: 'group',
          group: inspection.group,
          settled: inspection.settled,
          timedOut,
          replies: [...(yield* service.readReplies(inspection.group))],
        } as const satisfies ParallelWaggleOperationOutcome
      }
      yield* sleepUnlessAborted(
        Math.min(PARALLEL_WAGGLE_WAIT_POLL_MS, Math.max(0, deadline - Date.now())),
        signal,
      )
    }
  })
}

function fuse(
  caller: LocalSessionCallerIdentity,
  group: ParallelWaggleGroupSummary,
  command: ParallelWaggleFuseCommand,
  required: readonly SessionCapability[],
) {
  return Effect.gen(function* () {
    // The Fusion is a new Session in the group's project, as `hive launch` makes one: reaching the
    // members is not reaching the place it is made (a caller scoped to Session ids reaches the first).
    const placeDenied = refuseUnreachableProject(caller, group.projectPath, required)
    if (placeDenied !== null) return rejectionOf(placeDenied)
    const service = yield* ParallelWaggleService
    const settings = yield* ParallelWaggleSettingsRepository
    const chosen =
      command.sessionIds === undefined
        ? group.members.filter((member) => member.role === 'attempt' && member.state === 'done')
        : command.sessionIds.map((sessionId) =>
            group.members.find((member) => member.sessionId === sessionId),
          )
    const members = chosen.flatMap((member) => (member === undefined ? [] : [member]))
    if (members.length !== chosen.length) {
      return rejection('invalid-selection', 'A named Session is not in this group.')
    }
    const model = command.model ?? group.fusionModel ?? (yield* settings.getDefaults()).fusionModel
    if (model === null) {
      return rejection('fusion-model-required', 'Name the Fusion model with --model.')
    }
    return changed(
      yield* service.startFusion(
        {
          idempotencyKey: command.idempotencyKey ?? globalThis.crypto.randomUUID(),
          groupId: group.id,
          memberIds: members.map((member) => member.id),
          model,
          thinkingLevel: command.thinkingLevel ?? group.fusionThinkingLevel,
        },
        commandCaller(caller),
      ),
    )
  })
}

function keepOutcome(outcome: ParallelWaggleKeepOutcome) {
  if (outcome.status === 'refused') return rejection(outcome.code, outcome.message)
  return {
    effect: 'kept',
    keptSessionId: outcome.keptSessionId,
    worktrees: outcome.worktrees,
  } as const satisfies ParallelWaggleOperationOutcome
}

function keep(group: ParallelWaggleGroupSummary, command: ParallelWaggleKeepCommand) {
  return Effect.gen(function* () {
    const member = group.members.find((candidate) => candidate.sessionId === command.sessionId)
    if (member === undefined) {
      return rejection('member-not-found', 'That Session is not in this group.')
    }
    const service = yield* ParallelWaggleService
    return keepOutcome(
      yield* service.keep({
        groupId: group.id,
        memberId: ParallelWaggleMemberId(member.id),
        removeOtherWorktrees: command.removeOtherWorktrees ?? false,
      }),
    )
  })
}

function listReachable(caller: LocalSessionCallerIdentity, required: readonly SessionCapability[]) {
  return Effect.gen(function* () {
    const service = yield* ParallelWaggleService
    const groups = yield* service.listGroups()
    const reachable: ParallelWaggleGroupSummary[] = []
    for (const group of groups) {
      if ((yield* refuseUnreachableGroup(caller, group, required)) === null) reachable.push(group)
    }
    return { effect: 'listed', groups: reachable } as const satisfies ParallelWaggleOperationOutcome
  })
}

function retry(
  caller: LocalSessionCallerIdentity,
  sessionId: SessionId,
  required: readonly SessionCapability[],
) {
  return Effect.gen(function* () {
    const unreachable = yield* refuseUnreachableSessions(caller, [sessionId], required)
    if (unreachable !== null) return rejectionOf(unreachable)
    const service = yield* ParallelWaggleService
    return changed(yield* service.retryAttempt({ sessionId }, commandCaller(caller)))
  })
}

function operate(
  caller: LocalSessionCallerIdentity,
  command: ParallelWaggleOperationCommand,
  required: readonly SessionCapability[],
  signal: AbortSignal | undefined,
) {
  return matchBy(command, 'operation')
    .with('run', (run) =>
      run.fromSession === undefined
        ? runNewGroup(caller, run, required)
        : runFromSession(caller, run, run.fromSession, required),
    )
    .with('wait', (wait) =>
      onReachableGroup(caller, wait.groupId, required, () =>
        waitForGroup(wait.groupId, wait.timeoutMs ?? PARALLEL_WAGGLE_DEFAULT_WAIT_MS, signal),
      ),
    )
    .with('read', (read) =>
      onReachableGroup(caller, read.groupId, required, () =>
        waitForGroup(read.groupId, null, signal),
      ),
    )
    .with('fuse', (command) =>
      onReachableGroup(caller, command.groupId, required, (group) =>
        fuse(caller, group, command, required),
      ),
    )
    .with('keep', (command) =>
      onReachableGroup(caller, command.groupId, required, (group) => keep(group, command)),
    )
    .with('list', () => listReachable(caller, required))
    .with('archive', (command) =>
      onReachableGroup(caller, command.groupId, required, () =>
        Effect.flatMap(ParallelWaggleService, (service) =>
          Effect.map(service.archiveGroup({ groupId: command.groupId }), (outcome) =>
            changed(outcome),
          ),
        ),
      ),
    )
    .with('rename', (command) =>
      onReachableGroup(caller, command.groupId, required, () =>
        Effect.flatMap(ParallelWaggleService, (service) =>
          Effect.map(
            service.renameGroup({ groupId: command.groupId, title: command.title }),
            (outcome) => changed(outcome),
          ),
        ),
      ),
    )
    .with('retry', (command) => retry(caller, command.sessionId, required))
    .exhaustive()
}

/** Executes one `parallel-waggle-v1` request for an authenticated caller (ADR 0106). */
export function executeParallelWaggleOperation(
  input: {
    readonly caller: LocalSessionCallerIdentity
    readonly request: ParallelWaggleOperationRequest
  },
  /** Aborts when the connection that sent the request goes away. */
  signal?: AbortSignal,
) {
  return Effect.gen(function* () {
    const { request } = input
    const respond = (outcome: ParallelWaggleOperationOutcome) => ({
      contractVersion: PARALLEL_WAGGLE_OPERATIONS_CONTRACT_VERSION,
      requestId: request.requestId,
      operation: request.command.operation,
      outcome,
    })
    const required = parallelWaggleOperationCapabilities(request.command)
    const outcome = yield* operate(input.caller, request.command, required, signal)
    return respond(yield* hideUnreadableContent(input.caller, outcome))
  })
}
